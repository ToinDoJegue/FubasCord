// =========================================================================
// MOTOR WEBRTC: VOZ, TRANSMISSÃO DE TELA E SINALIZAÇÃO P2P/TURN
// =========================================================================
import { RTC_CONFIG } from './config.js';
import { state } from './state.js';
import { normUser, logNetEvent, playTone, showToast, canAccessVoice, canSeeServer, inCinemaChannel } from './utils.js';
import { preferStereoOpus } from './cinemaSync.js';
import { colPath, docPath, setDoc, updateDoc, deleteDoc, addDoc, rebuildActiveVoiceStates } from './firebase.js';
import {
  buildProcessedMicStream, teardownMicPipeline,
  getPeerVolume, ensureVadAudioCtx, registerVadStream, unregisterVadStream, stopVadLoop,
  applySpeakingVisualsForUser
} from './audio.js';
import { adaptWebRTCQuality } from './network.js';
import { renderServers, renderChannels, renderVoiceStage, renderMeBar, updateLiveJumpBanner } from './ui.js';

export async function acquireMicrophone(forceReacquire = false) {
  if (!forceReacquire && state.localMicStream && state.localMicStream.getAudioTracks().some(t => t.readyState === 'live')) {
    return state.localMicStream;
  }
  try {
    const audioConstraints = {
      echoCancellation: Boolean(state.audioPrefs.echoCancellation),
      noiseSuppression: Boolean(state.audioPrefs.noiseSuppression),
      autoGainControl: Boolean(state.audioPrefs.autoGainControl),
      channelCount: 1,
      latency: 0.01
    };
    if (state.audioPrefs.deviceId && state.audioPrefs.deviceId !== 'default') {
      audioConstraints.deviceId = { ideal: state.audioPrefs.deviceId };
    }

    state.rawMicStream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
      video: false
    });
    state.rawMicStream.getAudioTracks().forEach(t => { t.enabled = !state.isMuted; });

    state.localMicStream = buildProcessedMicStream(state.rawMicStream);
    state.localMicStream.getAudioTracks().forEach(t => { t.enabled = !state.isMuted; });

    if (state.currentUser) {
      registerVadStream(normUser(state.currentUser.username), state.rawMicStream);
    }
    logNetEvent('MIC', `Microfone capturado: ${state.rawMicStream.getAudioTracks()[0]?.label || 'padrão'} (NS=${state.audioPrefs.noiseSuppression}, Clarity=${state.audioPrefs.voiceClarity})`);
    return state.localMicStream;
  } catch (err) {
    logNetEvent('MIC', `Erro ao capturar microfone: ${err.name} - ${err.message}`);
    showToast('Microfone não permitido! Abra o Checklist no topo para liberar.');
    return null;
  }
}

export function destroyPeerEntry(rawPeerUsername) {
  const peerUsername = normUser(rawPeerUsername);
  unregisterVadStream(peerUsername);
  if (state.peerConnections[peerUsername]) {
    logNetEvent('PEER', `Encerrando conexão com @${peerUsername}`);
    try { state.peerConnections[peerUsername].pc.close(); } catch (e) {}
    delete state.peerConnections[peerUsername];
  }
  delete state.remoteStreams[peerUsername];
  const audioEl = document.getElementById('remote-audio-' + peerUsername);
  if (audioEl) audioEl.remove();
}

export function ensurePeerEntry(rawPeerUsername) {
  const peerUsername = normUser(rawPeerUsername);
  if (state.peerConnections[peerUsername]) return state.peerConnections[peerUsername];

  logNetEvent('PEER', `Criando RTCPeerConnection com @${peerUsername}`);
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const entry = {
    pc,
    makingOffer: false,
    ignoreOffer: false,
    pendingCandidates: [],
    screenVideoSender: null,
    screenAudioSender: null
  };
  state.peerConnections[peerUsername] = entry;
  state.remoteStreams[peerUsername] = {
    audio: new MediaStream(),
    screen: new MediaStream()
  };

  if (state.localMicStream) {
    state.localMicStream.getAudioTracks().forEach(track => {
      pc.addTrack(track, state.localMicStream);
    });
  }

  if (state.isSharingScreen && state.localScreenStream) {
    const vTrack = state.localScreenStream.getVideoTracks()[0];
    if (vTrack) entry.screenVideoSender = pc.addTrack(vTrack, state.localScreenStream);
    const aTrack = state.localScreenStream.getAudioTracks()[0];
    if (aTrack) entry.screenAudioSender = pc.addTrack(aTrack, state.localScreenStream);
  }

  pc.onnegotiationneeded = async () => {
    try {
      if (!state.isCloudReady || !state.currentUser || !state.connectedVoiceChannelId) return;
      entry.makingOffer = true;
      await pc.setLocalDescription();
      logNetEvent('SIG', `Enviando ${pc.localDescription.type} para @${peerUsername}`);
      await addDoc(colPath('webrtcSignals'), {
        from: normUser(state.currentUser.username),
        to: peerUsername,
        type: 'description',
        description: JSON.stringify(pc.localDescription),
        timestamp: Date.now()
      });
    } catch (err) {
      logNetEvent('ERROR', `Erro na negociação com @${peerUsername}: ${err.message}`);
      console.warn('Negotiation error:', err);
    } finally {
      entry.makingOffer = false;
    }
  };

  pc.onicecandidate = async ({ candidate }) => {
    if (candidate && state.isCloudReady && state.currentUser) {
      await addDoc(colPath('webrtcSignals'), {
        from: normUser(state.currentUser.username),
        to: peerUsername,
        type: 'candidate',
        candidate: JSON.stringify(candidate),
        timestamp: Date.now()
      });
    }
  };

  pc.onicecandidateerror = (ev) => {
    logNetEvent('ICE-ERR', `@${peerUsername}: ${ev.errorCode || ''} ${ev.errorText || ''} (${ev.url || ''})`);
  };

  pc.ontrack = (event) => {
    const track = event.track;
    const incomingStream = event.streams && event.streams[0];
    const isScreen = track.kind === 'video' || (incomingStream && incomingStream.getVideoTracks().length > 0);
    logNetEvent('TRACK', `Recebido ${track.kind} (${isScreen ? 'tela' : 'voz'}) de @${peerUsername} [state=${track.readyState}, muted=${track.muted}]`);

    if (isScreen) {
      // Telão: filme não precisa de latência baixa. Um buffer de ~0,4 s evita travadas e quadros pulados.
      if (inCinemaChannel()) {
        try { event.receiver.jitterBufferTarget = 400; } catch (e) {}
      }
      const targetScreen = state.remoteStreams[peerUsername].screen;
      targetScreen.getTracks().filter(t => t.kind === track.kind && t.id !== track.id).forEach(old => targetScreen.removeTrack(old));
      if (!targetScreen.getTracks().some(t => t.id === track.id)) {
        targetScreen.addTrack(track);
      }
      track.onunmute = () => {
        logNetEvent('TRACK', `Track ${track.kind} (tela) de @${peerUsername} ativada (onunmute)`);
        if (state.watchingStreamId === peerUsername) {
          attachStreamToStage(targetScreen, peerUsername);
        }
      };
      track.onended = () => {
        logNetEvent('TRACK', `Track ${track.kind} (tela) de @${peerUsername} finalizada`);
        targetScreen.removeTrack(track);
      };
      if (state.watchingStreamId === peerUsername) {
        attachStreamToStage(targetScreen, peerUsername);
      }
    } else if (track.kind === 'audio') {
      const targetAudio = state.remoteStreams[peerUsername].audio;
      targetAudio.getAudioTracks().filter(t => t.id !== track.id).forEach(old => targetAudio.removeTrack(old));
      if (!targetAudio.getTracks().some(t => t.id === track.id)) {
        targetAudio.addTrack(track);
      }
      attachRemoteVoiceAudio(peerUsername, targetAudio);
    }
  };

  pc.oniceconnectionstatechange = () => {
    logNetEvent('ICE', `@${peerUsername} -> iceConnectionState=${pc.iceConnectionState}`);
    if (pc.iceConnectionState === 'failed') {
      try { pc.restartIce(); } catch (e) {}
    }
  };

  pc.onconnectionstatechange = () => {
    logNetEvent('CONN', `@${peerUsername} -> connectionState=${pc.connectionState}`);
  };

  pc.onsignalingstatechange = () => {
    logNetEvent('SIG', `@${peerUsername} -> signalingState=${pc.signalingState}`);
  };

  return entry;
}

export async function handleIncomingSignal(signalId, sig) {
  if (state.processedSignals.has(signalId)) return;
  state.processedSignals.add(signalId);
  deleteDoc(docPath('webrtcSignals', signalId)).catch(() => {});

  if (!state.connectedVoiceChannelId || !state.currentUser) return;
  const peerUsername = normUser(sig.from);
  const me = normUser(state.currentUser.username);
  if (peerUsername === me) return;

  if (sig.type === 'request-stream') {
    logNetEvent('SIG', `@${peerUsername} pediu reconexão da transmissão de tela`);
    if (state.isSharingScreen && state.localScreenStream) {
      destroyPeerEntry(peerUsername);
      ensurePeerEntry(peerUsername);
    }
    return;
  }

  if (sig.type === 'viewer-quality') {
    state.peerRequestedQuality[peerUsername] = { res: sig.res || 'auto', fps: sig.fps || 'auto' };
    logNetEvent('SCREEN', `@${peerUsername} escolheu qualidade: ${sig.res}p / ${sig.fps}fps`);
    adaptWebRTCQuality();
    return;
  }

  const entry = ensurePeerEntry(peerUsername);
  const pc = entry.pc;
  const polite = me < peerUsername;

  try {
    if (sig.type === 'description' || sig.type === 'offer' || sig.type === 'answer') {
      const rawDesc = sig.description ? JSON.parse(sig.description) : { type: sig.type, sdp: sig.sdp };
      // Telão: pede áudio Opus estéreo e com bitrate de filme (o padrão é mono, pensado para voz)
      if (inCinemaChannel() && rawDesc?.sdp) rawDesc.sdp = preferStereoOpus(rawDesc.sdp);
      const description = new RTCSessionDescription(rawDesc);

      const offerCollision = description.type === 'offer' && (entry.makingOffer || pc.signalingState !== 'stable');
      entry.ignoreOffer = !polite && offerCollision;
      if (entry.ignoreOffer) {
        logNetEvent('SIG', `Colisão de offer com @${peerUsername} ignorada (impolite)`);
        return;
      }

      await pc.setRemoteDescription(description);
      logNetEvent('SIG', `Aplicado ${description.type} remoto de @${peerUsername}`);

      if (entry.pendingCandidates.length > 0) {
        const queued = entry.pendingCandidates.splice(0);
        for (const c of queued) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(c));
          } catch (err) {
            logNetEvent('ICE-ERR', `addIceCandidate(fila) @${peerUsername}: ${err.message}`);
          }
        }
      }

      if (description.type === 'offer') {
        await pc.setLocalDescription();
        await addDoc(colPath('webrtcSignals'), {
          from: me,
          to: peerUsername,
          type: 'description',
          description: JSON.stringify(pc.localDescription),
          timestamp: Date.now()
        });
      }
    } else if (sig.type === 'candidate' && sig.candidate) {
      const parsedCand = JSON.parse(sig.candidate);
      if (!pc.remoteDescription || !pc.remoteDescription.type) {
        entry.pendingCandidates.push(parsedCand);
      } else {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(parsedCand));
        } catch (err) {
          if (!entry.ignoreOffer) {
            logNetEvent('ICE-ERR', `addIceCandidate @${peerUsername}: ${err.message}`);
            console.warn('ICE candidate error:', err);
          }
        }
      }
    }
  } catch (err) {
    logNetEvent('ERROR', `Erro ao processar sinal de @${peerUsername}: ${err.message}`);
    console.warn('Sinal WebRTC:', err);
  }
}

export function syncWebRTCPeers() {
  const me = normUser(state.currentUser.username);
  const roomPeers = Object.values(state.voiceStatesMap)
    .filter(v => v.channelId === state.connectedVoiceChannelId && normUser(v.username) !== me)
    .map(v => normUser(v.username));

  Object.keys(state.peerConnections).forEach(existing => {
    if (!roomPeers.includes(existing)) {
      destroyPeerEntry(existing);
    }
  });

  roomPeers.forEach(peer => {
    if (!state.peerConnections[peer] && me < peer) {
      ensurePeerEntry(peer);
    }
  });
}

export function attachRemoteVoiceAudio(peerUsername, stream) {
  if (state.currentUser && peerUsername === normUser(state.currentUser.username)) return;
  const pool = document.getElementById('remote-audio-pool');
  let audioEl = document.getElementById('remote-audio-' + peerUsername);
  if (!audioEl) {
    audioEl = document.createElement('audio');
    audioEl.id = 'remote-audio-' + peerUsername;
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    pool.appendChild(audioEl);
  }
  audioEl.srcObject = stream;
  const savedVol = getPeerVolume(peerUsername);
  audioEl.muted = state.isDeafened || savedVol === 0;
  audioEl.volume = savedVol / 100;
  audioEl.play().catch((err) => {
    logNetEvent('AUDIO', `Autoplay bloqueado para @${peerUsername}: ${err.message}`);
    showToast('Clique na tela para liberar o áudio da chamada.');
  });
  registerVadStream(peerUsername, stream);
}

export function closeAllWebRTC() {
  stopVadLoop();
  teardownMicPipeline();
  Object.keys(state.peerConnections).forEach(k => destroyPeerEntry(k));
  state.peerConnections = {};
  state.remoteStreams = {};
  document.getElementById('remote-audio-pool').innerHTML = '';
  if (state.rawMicStream) {
    state.rawMicStream.getTracks().forEach(t => t.stop());
    state.rawMicStream = null;
  }
  if (state.localMicStream) {
    state.localMicStream.getTracks().forEach(t => t.stop());
    state.localMicStream = null;
  }
  if (state.localScreenStream) {
    state.localScreenStream.getTracks().forEach(t => t.stop());
    state.localScreenStream = null;
  }
}

// =========================================================================
// SALA DE VOZ & COMPARTILHAMENTO DE TELA AO VIVO
// =========================================================================
export const joinVoiceChannel = async (channelId, { movedByAdmin = false } = {}) => {
  if (!state.currentUser) return;
  const srv = state.serversMap[state.activeServerId];
  const ch = srv?.channels?.find(c => c.id === channelId);
  if (!ch) return;
  if (!movedByAdmin && !canAccessVoice(srv, ch)) { showToast('Esta roda de voz é só para alguns cargos.'); return; }

  const me = normUser(state.currentUser.username);
  const wasConnected = state.connectedVoiceChannelId === channelId;
  // Música: a roda que deixei fica sem fila se ninguém mais estiver lá; a nova, se eu chegar sozinho
  const prevChannel = state.connectedVoiceChannelId;
  if (prevChannel && prevChannel !== channelId) window.clearMusicIfAlone?.(state.voiceStatesMap[me]?.serverId || state.activeServerId, prevChannel);
  if (!wasConnected) window.clearMusicIfAlone?.(state.activeServerId, channelId);
  state.isJoiningVoice = true;
  state.connectedVoiceChannelId = channelId;
  state.connectedVoiceServerId = state.activeServerId;
  state.voiceViewMode = 'voice';
  state.watchingStreamId = null;
  ensureVadAudioCtx();
  logNetEvent('VOICE', `Entrando no canal ${ch.name} (${channelId})`);

  try {
    await acquireMicrophone();
    document.querySelectorAll('#remote-audio-pool audio').forEach(a => a.play().catch(() => {}));

    const now = Date.now();
    const myState = {
      username: me,
      name: state.currentUser.name,
      emoji: state.currentUser.emoji,
      color: state.currentUser.color,
      serverId: state.activeServerId,
      channelId: channelId,
      isMuted: state.isMuted,
      isDeafened: state.isDeafened,
      isStreaming: state.isSharingScreen,
      joinedAt: now,
      lastPing: now
    };
    state.rawVoiceStates[me] = myState;
    rebuildActiveVoiceStates();

    if (state.isCloudReady) {
      await setDoc(docPath('voiceStates', me), myState);
    }

    document.getElementById('voice-connected-panel').classList.remove('hidden');
    document.getElementById('voice-channel-label').textContent = `${ch.name} / ${srv.name}`;

    if (!wasConnected) {
      playTone(520, 0.08, 'sine', 0);
      playTone(680, 0.11, 'sine', 0.08);
      showToast(`Conectado por voz em ${ch.name}`);
    }

    syncWebRTCPeers();
    window.closeMobileDrawers();
    renderChannels();
    renderVoiceStage();
  } finally {
    state.isJoiningVoice = false;
  }
};

export const disconnectVoice = async () => {
  logNetEvent('VOICE', `Saindo do canal de voz (${state.connectedVoiceChannelId || 'nenhum'})`);
  if (state.currentUser && state.connectedVoiceChannelId) {
    const myServer = state.voiceStatesMap[normUser(state.currentUser.username)]?.serverId || state.activeServerId;
    window.clearMusicIfAlone?.(myServer, state.connectedVoiceChannelId);
  }
  if (state.isSharingScreen) await stopScreenShare(true);
  closeAllWebRTC();
  if (state.currentUser) {
    const me = normUser(state.currentUser.username);
    delete state.rawVoiceStates[me];
    rebuildActiveVoiceStates();
    if (state.isCloudReady) {
      await deleteDoc(docPath('voiceStates', me)).catch(() => {});
    }
  }
  state.connectedVoiceChannelId = null;
  state.connectedVoiceServerId = null;
  state.watchingStreamId = null;
  state.voiceViewMode = 'text';

  document.getElementById('voice-connected-panel').classList.add('hidden');
  playTone(440, 0.09, 'sine', 0);
  playTone(310, 0.12, 'sine', 0.09);
  showToast('Desconectado da sala de voz');
  renderChannels();
  renderVoiceStage();
  updateLiveJumpBanner();
};

export const focusCurrentVoiceRoom = () => {
  if (!state.connectedVoiceChannelId) return;
  state.voiceViewMode = 'voice';
  renderChannels();
  renderVoiceStage();
};

export const returnToTextChat = () => {
  state.voiceViewMode = 'text';
  renderChannels();
  renderVoiceStage();
};

export const watchMemberStream = async (rawStreamerUsername) => {
  const streamerUsername = normUser(rawStreamerUsername);
  const vState = state.voiceStatesMap[streamerUsername];
  if (!vState || !vState.isStreaming) return;
  logNetEvent('SCREEN', `Clicou para assistir tela de @${streamerUsername}`);
  if (state.connectedVoiceChannelId !== vState.channelId) {
    // A live pode estar em outra sala: abre a sala dona dessa roda antes de entrar
    const srv = Object.values(state.serversMap).find(s => s?.channels?.some(c => c.id === vState.channelId));
    if (!srv || !canSeeServer(srv)) { showToast('Essa transmissão está numa sala que você não pode ver.'); return; }
    state.activeServerId = srv.id;
    renderServers();
    await window.joinVoiceChannel(vState.channelId);
    if (state.connectedVoiceChannelId !== vState.channelId) return; // não conseguiu entrar (cargo, microfone…)
  }
  state.watchingStreamId = streamerUsername;
  state.voiceViewMode = 'voice';
  renderChannels();
  renderVoiceStage();

  const me = normUser(state.currentUser.username);
  if (streamerUsername === me && state.localScreenStream) {
    attachStreamToStage(state.localScreenStream, me);
  } else if (state.remoteStreams[streamerUsername] && state.remoteStreams[streamerUsername].screen.getVideoTracks().some(t => t.readyState === 'live')) {
    attachStreamToStage(state.remoteStreams[streamerUsername].screen, streamerUsername);
  } else {
    await window.retryWatchStream();
  }
};

export const retryWatchStream = async () => {
  if (!state.watchingStreamId || !state.currentUser || !state.isCloudReady) return;
  const me = normUser(state.currentUser.username);
  if (state.watchingStreamId === me) return;

  logNetEvent('SCREEN', `Solicitando request-stream para @${state.watchingStreamId}`);
  destroyPeerEntry(state.watchingStreamId);
  document.getElementById('stage-waiting-overlay').classList.remove('hidden');

  await addDoc(colPath('webrtcSignals'), {
    from: me,
    to: state.watchingStreamId,
    type: 'request-stream',
    timestamp: Date.now()
  });
};

export const jumpToActiveLive = () => {
  const liveUser = Object.values(state.voiceStatesMap).find(v => v.serverId === state.activeServerId && v.isStreaming);
  if (liveUser) window.watchMemberStream(liveUser.username);
};

export function attachStreamToStage(stream, rawStreamerUsername) {
  const streamerUsername = normUser(rawStreamerUsername);
  const videoEl = document.getElementById('stage-video');
  const waitingEl = document.getElementById('stage-waiting-overlay');
  const isSelf = state.currentUser && streamerUsername === normUser(state.currentUser.username);

  if (videoEl.srcObject !== stream) {
    videoEl.srcObject = stream;
  }
  videoEl.muted = isSelf || state.isDeafened;
  if (!isSelf) {
    videoEl.volume = (document.getElementById('stream-volume')?.value || 80) / 100;
  }
  if (videoEl.paused) {
    videoEl.play().catch((err) => {
      if (err.name !== 'AbortError') {
        logNetEvent('VIDEO', `video.play() falhou para @${streamerUsername}: ${err.message}`);
      }
    });
  }

  const hasLiveVideo = stream && stream.getVideoTracks().some(t => t.readyState === 'live');
  logNetEvent('VIDEO', `Anexado stream de @${streamerUsername} ao palco (hasLiveVideo=${hasLiveVideo})`);
  if (hasLiveVideo) {
    waitingEl.classList.add('hidden');
  } else {
    waitingEl.classList.remove('hidden');
  }
}

export const toggleScreenShare = async () => {
  if (state.isSharingScreen) {
    await stopScreenShare();
  } else {
    await startScreenShare();
  }
};

export async function startScreenShare() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    showToast('Seu navegador não suporta compartilhamento de tela.');
    return;
  }

  if (!state.connectedVoiceChannelId) {
    const srv = state.serversMap[state.activeServerId];
    const firstVoice = srv?.channels?.find(c => c.type === 'voice');
    if (!firstVoice) {
      showToast('Crie um canal de voz primeiro.');
      return;
    }
    await window.joinVoiceChannel(firstVoice.id);
  }

  const cinema = inCinemaChannel();
  const capRes = state.streamQuality.res === '720' ? 720 : 1080;
  const capWidth = capRes === 720 ? 1280 : 1920;
  // Filme é 24 fps: no telão 30 fps bastam e sobra banda para a nitidez
  const capFps = cinema || state.streamQuality.fps === '30' ? 30 : 60;

  try {
    state.localScreenStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        cursor: cinema ? 'never' : 'always',
        width: { ideal: capWidth, max: capWidth },
        height: { ideal: capRes, max: capRes },
        frameRate: { ideal: capFps, max: capFps }
      },
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        suppressLocalAudioPlayback: false
      },
      systemAudio: 'include',
      selfBrowserSurface: 'exclude',
      ...(cinema ? { preferCurrentTab: false, surfaceSwitching: 'include' } : {})
    });
  } catch (err) {
    logNetEvent('SCREEN', `Compartilhamento cancelado/erro: ${err.message}`);
    showToast('Compartilhamento de tela cancelado.');
    return;
  }

  const me = normUser(state.currentUser.username);
  state.isSharingScreen = true;
  state.watchingStreamId = me;
  state.voiceViewMode = 'voice';
  logNetEvent('SCREEN', `Iniciando transmissão de tela (${capRes}p ${capFps}fps)`);

  const videoTrack = state.localScreenStream.getVideoTracks()[0];
  const audioTrack = state.localScreenStream.getAudioTracks()[0] || null;
  if (videoTrack) {
    try { videoTrack.contentHint = 'motion'; } catch (e) {}
    if (cinema && audioTrack) { try { audioTrack.contentHint = 'music'; } catch (e) {} }
    videoTrack.onended = () => stopScreenShare(true);
  }

  Object.values(state.peerConnections).forEach(entry => {
    if (videoTrack) {
      entry.screenVideoSender = entry.pc.addTrack(videoTrack, state.localScreenStream);
    }
    if (audioTrack) {
      entry.screenAudioSender = entry.pc.addTrack(audioTrack, state.localScreenStream);
    }
  });

  setTimeout(() => adaptWebRTCQuality(), 500);

  if (state.isCloudReady) {
    await updateDoc(docPath('voiceStates', me), {
      isStreaming: true,
      streamMaxRes: capRes,
      streamMaxFps: capFps,
      lastPing: Date.now()
    });
  }

  attachStreamToStage(state.localScreenStream, me);

  playTone(620, 0.08, 'sine', 0);
  playTone(840, 0.12, 'sine', 0.08);
  showToast(cinema ? 'Telão ligado! A roda já pode controlar o filme.' : 'Você está AO VIVO transmitindo sua tela!');
  renderChannels();
  renderVoiceStage();
}

export async function stopScreenShare(silent = false) {
  Object.values(state.peerConnections).forEach(entry => {
    if (entry.screenVideoSender) {
      try { entry.pc.removeTrack(entry.screenVideoSender); } catch (e) {}
      entry.screenVideoSender = null;
    }
    if (entry.screenAudioSender) {
      try { entry.pc.removeTrack(entry.screenAudioSender); } catch (e) {}
      entry.screenAudioSender = null;
    }
  });

  if (state.localScreenStream) {
    state.localScreenStream.getTracks().forEach(t => t.stop());
    state.localScreenStream = null;
  }

  const me = state.currentUser ? normUser(state.currentUser.username) : '';
  state.isSharingScreen = false;
  if (state.watchingStreamId === me) state.watchingStreamId = null;

  if (state.isCloudReady && me && state.connectedVoiceChannelId) {
    await updateDoc(docPath('voiceStates', me), { isStreaming: false, lastPing: Date.now() }).catch(() => {});
  }

  const videoEl = document.getElementById('stage-video');
  videoEl.srcObject = null;
  window.onCinemaStreamEnded?.();
  if (!silent) showToast('Transmissão de tela encerrada.');
  renderChannels();
  renderVoiceStage();
}

export const stopWatchingOrSharing = () => {
  const me = state.currentUser ? normUser(state.currentUser.username) : '';
  if (state.isSharingScreen && state.watchingStreamId === me) {
    stopScreenShare();
  } else {
    state.watchingStreamId = null;
    document.getElementById('stage-video').srcObject = null;
    renderVoiceStage();
  }
};

export const updateStreamVolume = (val) => {
  if (state.currentUser && state.watchingStreamId === normUser(state.currentUser.username)) return;
  const videoEl = document.getElementById('stage-video');
  videoEl.volume = val / 100;
  videoEl.muted = Number(val) === 0 || state.isDeafened;
};

export const fullscreenStageVideo = () => {
  const box = document.getElementById('live-player-box');
  if (box.requestFullscreen) box.requestFullscreen();
};

export const toggleMute = async () => {
  state.isMuted = !state.isMuted;
  if (!state.isMuted && !state.localMicStream) {
    await acquireMicrophone();
  }
  if (state.rawMicStream) {
    state.rawMicStream.getAudioTracks().forEach(t => { t.enabled = !state.isMuted; });
  }
  if (state.localMicStream) {
    state.localMicStream.getAudioTracks().forEach(t => { t.enabled = !state.isMuted; });
  }
  if (state.isMuted && state.currentUser) {
    const meKey = normUser(state.currentUser.username);
    state.speakingPeers[meKey] = false;
    applySpeakingVisualsForUser(meKey, false);
  }
  if (state.isCloudReady && state.currentUser && state.connectedVoiceChannelId) {
    await updateDoc(docPath('voiceStates', normUser(state.currentUser.username)), { isMuted: state.isMuted, lastPing: Date.now() }).catch(() => {});
  }
  renderMeBar();
  renderVoiceStage();
  showToast(state.isMuted ? 'Microfone silenciado' : 'Microfone ativado');
};

export const toggleDeafen = async () => {
  state.isDeafened = !state.isDeafened;
  if (state.isDeafened) state.isMuted = true;
  window.refreshMusicAudio?.();
  if (state.rawMicStream) {
    state.rawMicStream.getAudioTracks().forEach(t => { t.enabled = !state.isMuted; });
  }
  if (state.localMicStream) {
    state.localMicStream.getAudioTracks().forEach(t => { t.enabled = !state.isMuted; });
  }
  document.querySelectorAll('#remote-audio-pool audio').forEach(el => {
    const pKey = el.id.replace('remote-audio-', '');
    el.muted = state.isDeafened || getPeerVolume(pKey) === 0;
  });
  const stageVid = document.getElementById('stage-video');
  if (stageVid) stageVid.muted = state.isDeafened || (state.currentUser && state.watchingStreamId === normUser(state.currentUser.username));

  if (state.isCloudReady && state.currentUser && state.connectedVoiceChannelId) {
    await updateDoc(docPath('voiceStates', normUser(state.currentUser.username)), { isMuted: state.isMuted, isDeafened: state.isDeafened, lastPing: Date.now() }).catch(() => {});
  }
  renderMeBar();
  renderVoiceStage();
  showToast(state.isDeafened ? 'Áudio desativado' : 'Áudio reativado');
};

export async function applyVideoQualityChange() {
  const me = state.currentUser ? normUser(state.currentUser.username) : '';
  const isSelfStream = state.isSharingScreen && state.watchingStreamId === me;

  if (isSelfStream) {
    const capRes = state.streamQuality.res === '720' ? 720 : 1080;
    const capFps = state.streamQuality.fps === '30' ? 30 : 60;
    if (state.isCloudReady && me) {
      await updateDoc(docPath('voiceStates', me), {
        streamMaxRes: capRes,
        streamMaxFps: capFps,
        lastPing: Date.now()
      }).catch(() => {});
    }
    await adaptWebRTCQuality();
    showToast(`Qualidade da transmissão: ${state.streamQuality.res === 'auto' ? 'Auto' : state.streamQuality.res + 'p'} · ${state.streamQuality.fps === 'auto' ? 'Auto FPS' : state.streamQuality.fps + 'fps'}`);
  } else if (state.watchingStreamId && state.isCloudReady && me) {
    await addDoc(colPath('webrtcSignals'), {
      from: me,
      to: state.watchingStreamId,
      type: 'viewer-quality',
      res: state.viewerQuality.res,
      fps: state.viewerQuality.fps,
      timestamp: Date.now()
    }).catch(() => {});
    showToast(`Qualidade ajustada: ${state.viewerQuality.res === 'auto' ? 'Auto' : state.viewerQuality.res + 'p'} · ${state.viewerQuality.fps === 'auto' ? 'Auto FPS' : state.viewerQuality.fps + 'fps'}`);
  }
}

export const setVideoQualityRes = async (val) => {
  const me = state.currentUser ? normUser(state.currentUser.username) : '';
  if (state.isSharingScreen && state.watchingStreamId === me) {
    state.streamQuality.res = val;
  } else {
    state.viewerQuality.res = val;
  }
  await applyVideoQualityChange();
};

export const setVideoQualityFps = async (val) => {
  const me = state.currentUser ? normUser(state.currentUser.username) : '';
  if (state.isSharingScreen && state.watchingStreamId === me) {
    state.streamQuality.fps = val;
  } else {
    state.viewerQuality.fps = val;
  }
  await applyVideoQualityChange();
};
