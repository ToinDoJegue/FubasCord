// =========================================================================
// MELHORIAS DE ÁUDIO, VOLUME INDIVIDUAL E DETECÇÃO DE VOZ (VAD)
// =========================================================================
import { DEFAULT_AUDIO_PREFS } from './config.js';
import { state } from './state.js';
import { normUser, logNetEvent, showToast, escapeHtml, ic } from './utils.js';
import { acquireMicrophone } from './webrtc.js';

export function getAudioPrefsStorageKey() {
  const uname = state.currentUser ? normUser(state.currentUser.username) : '';
  return uname ? `fubascord_audio_prefs_${uname}` : 'fubascord_audio_prefs_guest';
}

export function loadUserAudioPrefs() {
  try {
    const raw = localStorage.getItem(getAudioPrefsStorageKey()) || localStorage.getItem('fubascord_audio_prefs_guest');
    if (raw) {
      state.audioPrefs = { ...DEFAULT_AUDIO_PREFS, ...JSON.parse(raw) };
    } else {
      state.audioPrefs = { ...DEFAULT_AUDIO_PREFS };
    }
  } catch (e) {
    state.audioPrefs = { ...DEFAULT_AUDIO_PREFS };
  }
}

export function saveUserAudioPrefs() {
  try {
    localStorage.setItem(getAudioPrefsStorageKey(), JSON.stringify(state.audioPrefs));
  } catch (e) {}
}

export function teardownMicPipeline() {
  if (state.micPipeline) {
    try { state.micPipeline.source.disconnect(); } catch (e) {}
    try { state.micPipeline.highpass.disconnect(); } catch (e) {}
    try { state.micPipeline.lowpass.disconnect(); } catch (e) {}
    try { state.micPipeline.compressor.disconnect(); } catch (e) {}
    try { state.micPipeline.gateGain.disconnect(); } catch (e) {}
    try { state.micPipeline.boostGain.disconnect(); } catch (e) {}
    state.micPipeline = null;
  }
}

export function buildProcessedMicStream(sourceStream) {
  teardownMicPipeline();
  try {
    const ctx = ensureVadAudioCtx();
    if (!ctx) return sourceStream;

    const source = ctx.createMediaStreamSource(sourceStream);
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';

    const compressor = ctx.createDynamicsCompressor();
    const gateGain = ctx.createGain();
    gateGain.gain.value = 1.0;

    const boostGain = ctx.createGain();
    const destination = ctx.createMediaStreamDestination();

    source.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(compressor);
    compressor.connect(gateGain);
    gateGain.connect(boostGain);
    boostGain.connect(destination);

    state.micPipeline = { ctx, source, highpass, lowpass, compressor, gateGain, boostGain, destination };
    syncMicPipelineNodes();

    const outStream = destination.stream;
    outStream.getAudioTracks().forEach(t => { t.enabled = !state.isMuted; });
    return outStream;
  } catch (err) {
    console.warn('Falha ao criar pipeline de áudio, usando stream direto:', err);
    return sourceStream;
  }
}

export function syncMicPipelineNodes() {
  if (!state.micPipeline) return;
  const { ctx, highpass, lowpass, compressor, gateGain, boostGain } = state.micPipeline;
  const now = ctx.currentTime;

  if (state.audioPrefs.voiceClarity) {
    // Corta ruído grave de cooler/ventilador (<90Hz) e chiado agudo (>11kHz) + nivela a voz
    highpass.frequency.setTargetAtTime(90, now, 0.02);
    lowpass.frequency.setTargetAtTime(11500, now, 0.02);
    compressor.threshold.setTargetAtTime(-26, now, 0.02);
    compressor.knee.setTargetAtTime(20, now, 0.02);
    compressor.ratio.setTargetAtTime(4, now, 0.02);
    compressor.attack.setTargetAtTime(0.003, now, 0.02);
    compressor.release.setTargetAtTime(0.2, now, 0.02);
  } else {
    highpass.frequency.setTargetAtTime(10, now, 0.02);
    lowpass.frequency.setTargetAtTime(20000, now, 0.02);
    compressor.threshold.setTargetAtTime(0, now, 0.02);
    compressor.ratio.setTargetAtTime(1, now, 0.02);
  }

  if (!state.audioPrefs.noiseGate) {
    gateGain.gain.setTargetAtTime(1.0, now, 0.02);
  }

  const gainVal = Math.max(0, Math.min(2.0, Number(state.audioPrefs.micGain || 100) / 100));
  boostGain.gain.setTargetAtTime(gainVal, now, 0.02);
}

export async function applyAudioPrefsLive(reacquireHardware = false) {
  saveUserAudioPrefs();
  syncMicPipelineNodes();

  if (!state.rawMicStream && !state.localMicStream) return;

  const rawTrack = state.rawMicStream?.getAudioTracks()[0];
  if (rawTrack && !reacquireHardware) {
    try {
      await rawTrack.applyConstraints({
        noiseSuppression: Boolean(state.audioPrefs.noiseSuppression),
        echoCancellation: Boolean(state.audioPrefs.echoCancellation),
        autoGainControl: Boolean(state.audioPrefs.autoGainControl)
      });
      logNetEvent('MIC', `Filtros atualizados ao vivo: NS=${state.audioPrefs.noiseSuppression} EC=${state.audioPrefs.echoCancellation} AGC=${state.audioPrefs.autoGainControl} Clarity=${state.audioPrefs.voiceClarity}`);
      return;
    } catch (err) {
      reacquireHardware = true;
    }
  }

  if (reacquireHardware && (state.connectedVoiceChannelId || state.rawMicStream)) {
    if (state.rawMicStream) {
      state.rawMicStream.getTracks().forEach(t => t.stop());
      state.rawMicStream = null;
    }
    if (state.localMicStream) {
      state.localMicStream.getTracks().forEach(t => t.stop());
      state.localMicStream = null;
    }
    const freshStream = await acquireMicrophone(true);
    if (freshStream) {
      const newAudioTrack = freshStream.getAudioTracks()[0];
      if (newAudioTrack) {
        Object.values(state.peerConnections).forEach(entry => {
          const sender = entry.pc.getSenders().find(s => s.track && s.track.kind === 'audio' && s !== entry.screenAudioSender);
          if (sender) {
            sender.replaceTrack(newAudioTrack).catch(() => {});
          }
        });
      }
      if (state.micLoopbackAudioEl) {
        state.micLoopbackAudioEl.srcObject = freshStream;
        state.micLoopbackAudioEl.play().catch(() => {});
      }
    }
  }
}

export const updateAudioPrefToggle = async (key, checked) => {
  state.audioPrefs[key] = Boolean(checked);
  const needsHardwareConstraint = ['noiseSuppression', 'echoCancellation', 'autoGainControl'].includes(key);
  await applyAudioPrefsLive(false);
  if (needsHardwareConstraint && state.micPreviewStream && !state.connectedVoiceChannelId) {
    window.startAudioSettingsMeter(true);
  }
  showToast(checked ? 'Melhoria de áudio ativada' : 'Melhoria de áudio desativada');
};

export const updateAudioPrefSlider = (key, val) => {
  const num = Number(val);
  state.audioPrefs[key] = num;
  saveUserAudioPrefs();
  syncMicPipelineNodes();
  const lbl = document.getElementById(`lbl-audio-${key}`);
  if (lbl) lbl.textContent = key === 'micGain' ? `${num}%` : `${num}`;
  if (key === 'gateThreshold') {
    const marker = document.getElementById('audio-gate-threshold-marker');
    if (marker) marker.style.left = `${Math.min(98, Math.round(num * 2.2))}%`;
  }
};

export const updateAudioPrefDevice = async (deviceId) => {
  state.audioPrefs.deviceId = deviceId || 'default';
  await applyAudioPrefsLive(true);
  window.startAudioSettingsMeter(true);
  showToast('Microfone alterado!');
};

export const resetAudioPrefsDefault = async () => {
  state.audioPrefs = { ...DEFAULT_AUDIO_PREFS };
  await applyAudioPrefsLive(true);
  window.openProfileModal('audio');
  showToast('Configurações de áudio restauradas para o padrão recomendado!');
};

export const stopAudioSettingsPreview = () => {
  if (state.micPreviewAnimFrame) {
    cancelAnimationFrame(state.micPreviewAnimFrame);
    state.micPreviewAnimFrame = null;
  }
  if (state.micLoopbackAudioEl) {
    state.micLoopbackAudioEl.pause();
    state.micLoopbackAudioEl.srcObject = null;
    state.micLoopbackAudioEl = null;
  }
  if (state.micPreviewStream && state.micPreviewStream !== state.rawMicStream) {
    state.micPreviewStream.getTracks().forEach(t => t.stop());
  }
  state.micPreviewStream = null;
};

export const toggleMicLoopbackTest = async () => {
  const btn = document.getElementById('btn-mic-loopback');
  if (state.micLoopbackAudioEl) {
    state.micLoopbackAudioEl.pause();
    state.micLoopbackAudioEl.srcObject = null;
    state.micLoopbackAudioEl = null;
    if (btn) {
      btn.className = 'px-3 py-1.5 rounded bg-[#1d2340] hover:bg-[#6f7dff] text-white text-xs font-semibold cursor-pointer transition';
      btn.textContent = 'Ouvir Minha Voz';
    }
    return;
  }

  let streamToPlay = state.localMicStream;
  if (!streamToPlay || !streamToPlay.getAudioTracks().some(t => t.readyState === 'live')) {
    streamToPlay = await acquireMicrophone(true);
  }
  if (!streamToPlay) return;

  state.micLoopbackAudioEl = new Audio();
  state.micLoopbackAudioEl.srcObject = streamToPlay;
  state.micLoopbackAudioEl.volume = 1.0;
  state.micLoopbackAudioEl.play().catch(() => {});
  if (btn) {
    btn.className = 'px-3 py-1.5 rounded bg-[#2ec98a] hover:bg-[#24ab74] text-white text-xs font-semibold cursor-pointer transition';
    btn.textContent = 'Parar Retorno';
  }
  window.startAudioSettingsMeter(false);
};

export const startAudioSettingsMeter = async (forceReacquire = false) => {
  if (state.micPreviewAnimFrame) {
    cancelAnimationFrame(state.micPreviewAnimFrame);
    state.micPreviewAnimFrame = null;
  }
  try {
    let baseStream = state.rawMicStream;
    if (!baseStream || !baseStream.getAudioTracks().some(t => t.readyState === 'live') || forceReacquire) {
      if (state.micPreviewStream && state.micPreviewStream !== state.rawMicStream) {
        state.micPreviewStream.getTracks().forEach(t => t.stop());
      }
      const constraints = {
        echoCancellation: Boolean(state.audioPrefs.echoCancellation),
        noiseSuppression: Boolean(state.audioPrefs.noiseSuppression),
        autoGainControl: Boolean(state.audioPrefs.autoGainControl)
      };
      if (state.audioPrefs.deviceId && state.audioPrefs.deviceId !== 'default') {
        constraints.deviceId = { ideal: state.audioPrefs.deviceId };
      }
      state.micPreviewStream = await navigator.mediaDevices.getUserMedia({ audio: constraints, video: false });
      baseStream = state.micPreviewStream;
    }

    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter(d => d.kind === 'audioinput');
    const sel = document.getElementById('audio-device-select');
    if (sel && mics.length > 0) {
      sel.innerHTML = `<option value="default">Padrão do Sistema</option>` + mics.map((m, i) => `
        <option value="${escapeHtml(m.deviceId)}" ${state.audioPrefs.deviceId === m.deviceId ? 'selected' : ''}>${escapeHtml(m.label || `Microfone ${i + 1}`)}</option>
      `).join('');
    }

    const ctx = ensureVadAudioCtx();
    if (!ctx || !baseStream) return;
    const src = ctx.createMediaStreamSource(baseStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const arr = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      const bar = document.getElementById('audio-settings-meter');
      if (!bar) {
        try { src.disconnect(); } catch (e) {}
        return;
      }
      analyser.getByteFrequencyData(arr);
      let sum = 0;
      for (let i = 0; i < arr.length; i++) sum += arr[i];
      const avg = sum / arr.length;
      const pct = Math.min(100, Math.round(avg * 2.2));
      bar.style.width = `${pct}%`;
      const gated = state.audioPrefs.noiseGate && avg < (state.audioPrefs.gateThreshold || 14);
      bar.style.backgroundColor = gated ? '#6c7397' : '#2ec98a';
      state.micPreviewAnimFrame = requestAnimationFrame(tick);
    };
    tick();
  } catch (e) {}
};

// =========================================================================
// VOLUME INDIVIDUAL POR PARTICIPANTE & DETECÇÃO REAL DE VOZ (VAD)
// =========================================================================
export function getPeerVolume(rawUsername) {
  const key = normUser(rawUsername);
  const saved = state.peerVolumes[key];
  return typeof saved === 'number' && !Number.isNaN(saved) ? Math.max(0, Math.min(100, saved)) : 100;
}

export const setPeerVolume = (rawPeerUsername, val, e) => {
  if (e) e.stopPropagation();
  const key = normUser(rawPeerUsername);
  const vol = Math.max(0, Math.min(100, Number(val)));
  state.peerVolumes[key] = vol;
  try {
    localStorage.setItem('fubascord_peer_volumes', JSON.stringify(state.peerVolumes));
  } catch (err) {}

  const audioEl = document.getElementById('remote-audio-' + key);
  if (audioEl) {
    audioEl.volume = vol / 100;
    audioEl.muted = state.isDeafened || vol === 0;
  }

  document.querySelectorAll(`[data-peer-vol-label="${key}"]`).forEach(el => {
    el.textContent = `${vol}%`;
  });
  document.querySelectorAll(`[data-peer-vol-icon="${key}"]`).forEach(el => {
    el.innerHTML = ic(vol === 0 ? 'volume-off' : (vol < 50 ? 'volume-low' : 'volume'), 'w-4 h-4');
  });
  document.querySelectorAll(`[data-peer-vol-slider="${key}"]`).forEach(el => {
    if (Number(el.value) !== vol) el.value = vol;
  });
};

export const togglePeerLocalMute = (rawPeerUsername, e) => {
  if (e) e.stopPropagation();
  const key = normUser(rawPeerUsername);
  const current = getPeerVolume(key);
  window.setPeerVolume(key, current === 0 ? 100 : 0);
};

export function ensureVadAudioCtx() {
  if (!state.vadAudioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) state.vadAudioCtx = new AudioCtx();
  }
  if (state.vadAudioCtx && state.vadAudioCtx.state === 'suspended') {
    state.vadAudioCtx.resume().catch(() => {});
  }
  return state.vadAudioCtx;
}

export function registerVadStream(rawKey, stream) {
  const key = normUser(rawKey);
  if (!key || !stream || stream.getAudioTracks().length === 0) return;
  unregisterVadStream(key);

  try {
    const ctx = ensureVadAudioCtx();
    if (!ctx) return;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.45;
    source.connect(analyser);
    state.vadAnalysers[key] = {
      source,
      analyser,
      data: new Uint8Array(analyser.frequencyBinCount),
      lastSpokeAt: 0
    };
    startVadLoop();
  } catch (err) {
    console.warn('VAD init error:', err);
  }
}

export function unregisterVadStream(rawKey) {
  const key = normUser(rawKey);
  if (state.vadAnalysers[key]) {
    try { state.vadAnalysers[key].source.disconnect(); } catch (e) {}
    delete state.vadAnalysers[key];
  }
  if (state.speakingPeers[key]) {
    state.speakingPeers[key] = false;
    applySpeakingVisualsForUser(key, false);
  }
}

export function applySpeakingVisualsForUser(key, isSpeaking) {
  document.querySelectorAll(`[data-speaking-avatar="${CSS.escape(key)}"]`).forEach(el => {
    el.classList.toggle('speaking-ring', isSpeaking);
  });
  document.querySelectorAll(`[data-speaking-card="${CSS.escape(key)}"]`).forEach(el => {
    el.classList.toggle('speaking-card', isSpeaking);
    el.classList.toggle('border-[#1f2542]', !isSpeaking);
  });
  if (state.currentUser && key === normUser(state.currentUser.username)) {
    const meAv = document.getElementById('me-avatar');
    if (meAv) meAv.classList.toggle('speaking-ring', isSpeaking);
  }
}

export function startVadLoop() {
  if (state.vadLoopTimer) return;
  state.vadLoopTimer = setInterval(() => {
    const now = Date.now();
    const me = state.currentUser ? normUser(state.currentUser.username) : '';

    Object.entries(state.vadAnalysers).forEach(([key, entry]) => {
      const isMe = key === me;
      const peerMuted = isMe
        ? (state.isMuted || state.isDeafened)
        : Boolean(state.voiceStatesMap[key]?.isMuted);

      let active = false;
      if (!peerMuted && state.connectedVoiceChannelId) {
        entry.analyser.getByteFrequencyData(entry.data);
        let sum = 0;
        for (let i = 0; i < entry.data.length; i++) sum += entry.data[i];
        const avg = sum / entry.data.length;
        const threshold = isMe ? (state.audioPrefs.noiseGate ? Number(state.audioPrefs.gateThreshold || 14) : 12) : 12;
        if (avg > threshold) {
          entry.lastSpokeAt = now;
          active = true;
        } else if (now - entry.lastSpokeAt < 260) {
          active = true;
        }

        if (isMe && state.micPipeline) {
          const targetGate = (!state.audioPrefs.noiseGate || active) ? 1.0 : 0.0;
          state.micPipeline.gateGain.gain.setTargetAtTime(targetGate, state.micPipeline.ctx.currentTime, active ? 0.012 : 0.06);
        }
      } else if (isMe && state.micPipeline && state.audioPrefs.noiseGate) {
        state.micPipeline.gateGain.gain.setTargetAtTime(0.0, state.micPipeline.ctx.currentTime, 0.04);
      }

      if (Boolean(state.speakingPeers[key]) !== active) {
        state.speakingPeers[key] = active;
        applySpeakingVisualsForUser(key, active);
      }
    });
  }, 90);
}

export function stopVadLoop() {
  if (state.vadLoopTimer) {
    clearInterval(state.vadLoopTimer);
    state.vadLoopTimer = null;
  }
  Object.keys(state.vadAnalysers).forEach(k => unregisterVadStream(k));
  state.vadAnalysers = {};
  state.speakingPeers = {};
}
