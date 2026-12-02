// =========================================================================
// CHECKLIST INICIAL, TESTADOR P2P E REPORTADOR DE PROBLEMAS
// =========================================================================
import { RTC_CONFIG } from './config.js';
import { state } from './state.js';
import { normUser, logNetEvent, copyTextSafe, formatBytesCompact, showToast, escapeHtml } from './utils.js';
import { docPath, getDoc } from './firebase.js';
import { getPeerVolume } from './audio.js';
import { destroyPeerEntry, ensurePeerEntry } from './webrtc.js';
import { openModal } from './modals.js';

export async function runIceProbe() {
  const result = {
    host: false,
    srflx: false,
    relay: false,
    relayIps: [],
    errors: [],
    testedAt: new Date().toLocaleTimeString('pt-BR')
  };
  try {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pc.createDataChannel('probe');
    pc.onicecandidate = (ev) => {
      if (ev.candidate && ev.candidate.candidate) {
        const c = ev.candidate.candidate;
        if (c.includes('typ host')) result.host = true;
        if (c.includes('typ srflx')) result.srflx = true;
        if (c.includes('typ relay')) {
          result.relay = true;
          const match = c.match(/(\d+\.\d+\.\d+\.\d+)/);
          if (match && !result.relayIps.includes(match[1])) {
            result.relayIps.push(match[1]);
          }
        }
      }
    };
    pc.onicecandidateerror = (ev) => {
      if (ev.errorCode) {
        result.errors.push(`${ev.errorCode} ${ev.errorText || ''} (${ev.url || ''})`);
      }
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await new Promise(r => setTimeout(r, 2600));
    pc.close();
  } catch (err) {
    result.errors.push(err.message);
  }
  state.lastIceProbe = result;
  logNetEvent('PROBE', `ICE Probe concluído: host=${result.host} srflx=${result.srflx} relay=${result.relay} (${result.relayIps.join(', ')})`);
  return result;
}

export async function collectPeerDiagnostics() {
  const me = state.currentUser ? normUser(state.currentUser.username) : '';
  const occupants = Object.values(state.voiceStatesMap).filter(v => v.channelId === state.connectedVoiceChannelId && normUser(v.username) !== me);
  const allPeerKeys = Array.from(new Set([...occupants.map(o => normUser(o.username)), ...Object.keys(state.peerConnections)]));
  const list = [];

  for (const peerKey of allPeerKeys) {
    const entry = state.peerConnections[peerKey];
    const pc = entry?.pc;
    const vState = state.voiceStatesMap[peerKey];
    const uInfo = state.usersMap[peerKey];
    const info = {
      username: peerKey,
      name: vState?.name || uInfo?.name || peerKey,
      emoji: vState?.emoji || uInfo?.emoji || '😎',
      color: vState?.color || uInfo?.color || '#5865f2',
      isMutedRemote: Boolean(vState?.isMuted),
      isStreamingRemote: Boolean(vState?.isStreaming),
      localVolumePct: getPeerVolume(peerKey),
      hasPc: Boolean(pc),
      connectionState: pc?.connectionState || 'none',
      iceConnectionState: pc?.iceConnectionState || 'none',
      iceGatheringState: pc?.iceGatheringState || 'none',
      signalingState: pc?.signalingState || 'none',
      route: null,
      audioIn: null,
      audioOut: null,
      videoIn: null,
      videoOut: null,
      remoteTracks: {
        audio: (state.remoteStreams[peerKey]?.audio?.getAudioTracks() || []).map(t => `${t.readyState}${t.muted ? '(muted)' : ''}`),
        video: (state.remoteStreams[peerKey]?.screen?.getVideoTracks() || []).map(t => `${t.readyState}${t.muted ? '(muted)' : ''}`)
      },
      diagnosis: ''
    };

    if (pc) {
      try {
        const stats = await pc.getStats();
        const candidates = {};
        stats.forEach(r => {
          if (r.type === 'local-candidate' || r.type === 'remote-candidate') {
            candidates[r.id] = r;
          }
        });
        stats.forEach(r => {
          if (r.type === 'candidate-pair' && (r.nominated || r.state === 'succeeded')) {
            const lc = candidates[r.localCandidateId];
            const rc = candidates[r.remoteCandidateId];
            if (lc && rc) {
              const lcAddr = lc.address || lc.ip || '';
              const rcAddr = rc.address || rc.ip || '';
              const relayUsed = lc.candidateType === 'relay' || rc.candidateType === 'relay';
              const isOracle = lcAddr === '129.148.57.27' || rcAddr === '129.148.57.27' || (lc.url && lc.url.includes('129.148.57.27'));
              info.route = {
                state: r.state,
                rttMs: r.currentRoundTripTime != null ? Math.round(r.currentRoundTripTime * 1000) : null,
                availableOutKbps: r.availableOutgoingBitrate ? Math.round(r.availableOutgoingBitrate / 1000) : null,
                localType: `${lc.candidateType}/${lc.protocol || 'udp'}`,
                remoteType: `${rc.candidateType}/${rc.protocol || 'udp'}`,
                localAddress: lcAddr || null,
                remoteAddress: rcAddr || null,
                relayUsed,
                isOracle
              };
            }
          }
          if (r.type === 'inbound-rtp' && r.kind === 'audio') {
            info.audioIn = {
              bytes: r.bytesReceived || 0,
              packets: r.packetsReceived || 0,
              lost: r.packetsLost || 0,
              jitterMs: r.jitter != null ? Math.round(r.jitter * 1000) : 0
            };
          }
          if (r.type === 'outbound-rtp' && r.kind === 'audio') {
            info.audioOut = {
              bytes: r.bytesSent || 0,
              packets: r.packetsSent || 0
            };
          }
          if (r.type === 'inbound-rtp' && r.kind === 'video') {
            info.videoIn = {
              bytes: r.bytesReceived || 0,
              framesDecoded: r.framesDecoded || 0,
              framesDropped: r.framesDropped || 0,
              width: r.frameWidth || 0,
              height: r.frameHeight || 0,
              fps: r.framesPerSecond != null ? Math.round(r.framesPerSecond) : 0,
              lost: r.packetsLost || 0
            };
          }
          if (r.type === 'outbound-rtp' && r.kind === 'video') {
            info.videoOut = {
              bytes: r.bytesSent || 0,
              framesEncoded: r.framesEncoded || 0,
              width: r.frameWidth || 0,
              height: r.frameHeight || 0,
              fps: r.framesPerSecond != null ? Math.round(r.framesPerSecond) : 0,
              limitation: r.qualityLimitationReason || 'none'
            };
          }
        });
      } catch (e) {}
    }

    if (!pc) {
      info.diagnosis = 'SEM CONEXÃO P2P: Aguardando negociação ou clique em Reconectar.';
    } else if (info.connectionState === 'failed' || info.iceConnectionState === 'failed') {
      info.diagnosis = 'FALHA ICE/NAT: Roteador/Firewall bloqueou rota direta e TURN falhou.';
    } else if (info.connectionState === 'connected' || info.iceConnectionState === 'connected' || info.iceConnectionState === 'completed') {
      const viaLabel = info.route?.relayUsed
        ? (info.route.isOracle ? 'Via Servidor TURN São Paulo 129.148.57.27' : 'Via TURN Relay')
        : 'Via P2P Direto';
      const pingPart = info.route?.rttMs != null ? ` · ${info.route.rttMs}ms` : '';

      if (info.localVolumePct === 0) {
        info.diagnosis = `ATENÇÃO (${viaLabel}${pingPart}): Você silenciou o volume local deste participante (0%).`;
      } else if (info.isStreamingRemote && state.watchingStreamId === peerKey && (!info.videoIn || info.videoIn.fps === 0)) {
        info.diagnosis = `CONECTADO (${viaLabel}${pingPart}) — Áudio OK, mas vídeo da live está em 0 FPS / aguardando quadros.`;
      } else if (info.audioIn && info.audioIn.bytes > 0) {
        info.diagnosis = `OK (${viaLabel}${pingPart}) — Recebendo áudio normalmente.`;
      } else {
        info.diagnosis = `CONECTADO (${viaLabel}${pingPart}), mas 0 bytes de áudio recebidos (participante mutado ou sem microfone).`;
      }
    } else {
      info.diagnosis = 'NEGOCIANDO: Tentando fechar conexão direta ou via TURN São Paulo (129.148.57.27)...';
    }
    list.push(info);
  }
  return list;
}

export async function buildFullDiagnosticReport() {
  const peers = await collectPeerDiagnostics();
  const stageVid = document.getElementById('stage-video');
  const descEl = document.getElementById('report-problem-desc');
  return {
    app: 'FubasCord Diagnostic Report',
    generatedAt: new Date().toISOString(),
    localTime: new Date().toLocaleString('pt-BR'),
    problemDescription: descEl ? descEl.value.trim() : '',
    environment: {
      url: window.location.href,
      isSecureContext: window.isSecureContext,
      userAgent: navigator.userAgent,
      onLine: navigator.onLine
    },
    me: state.currentUser ? {
      username: normUser(state.currentUser.username),
      connectedVoiceChannelId: state.connectedVoiceChannelId,
      voiceViewMode: state.voiceViewMode,
      isMuted: state.isMuted,
      isDeafened: state.isDeafened,
      isSharingScreen: state.isSharingScreen,
      watchingStreamId: state.watchingStreamId,
      audioPrefs: { ...state.audioPrefs },
      localMicTracks: (state.localMicStream?.getAudioTracks() || []).map(t => ({ label: t.label, state: t.readyState, enabled: t.enabled, muted: t.muted })),
      localScreenTracks: (state.localScreenStream?.getTracks() || []).map(t => ({ kind: t.kind, label: t.label, state: t.readyState, enabled: t.enabled })),
      stageVideoState: stageVid ? {
        hasSrcObject: Boolean(stageVid.srcObject),
        readyState: stageVid.readyState,
        paused: stageVid.paused,
        muted: stageVid.muted,
        videoWidth: stageVid.videoWidth,
        videoHeight: stageVid.videoHeight
      } : null
    } : null,
    iceServersConfigured: RTC_CONFIG.iceServers.map(s => s.urls),
    lastIceProbe: state.lastIceProbe,
    roomOccupants: Object.values(state.voiceStatesMap)
      .filter(v => v.channelId === state.connectedVoiceChannelId)
      .map(v => ({ user: v.username, channel: v.channelId, muted: v.isMuted, streaming: v.isStreaming })),
    peers,
    recentEvents: state.netEventLogs.slice(-60)
  };
}

export const reconnectSinglePeer = async (peerUsername) => {
  const target = normUser(peerUsername);
  if (!target || !state.connectedVoiceChannelId) return;
  logNetEvent('ACTION', `Reconexão manual solicitada com @${target}`);
  destroyPeerEntry(target);
  ensurePeerEntry(target);
  showToast(`🔄 Reconectando com @${target}...`);
  setTimeout(() => window.refreshPeerReportView(), 400);
};

export const reconnectAllPeers = async () => {
  if (!state.connectedVoiceChannelId || !state.currentUser) {
    showToast('Entre em uma sala de voz primeiro.');
    return;
  }
  const me = normUser(state.currentUser.username);
  const targets = Object.values(state.voiceStatesMap)
    .filter(v => v.channelId === state.connectedVoiceChannelId && normUser(v.username) !== me)
    .map(v => normUser(v.username));
  logNetEvent('ACTION', `Reconexão geral solicitada para ${targets.length} participante(s)`);
  targets.forEach(t => {
    destroyPeerEntry(t);
    ensurePeerEntry(t);
  });
  showToast(`🔄 Reconectando todos os participantes (${targets.length})...`);
  setTimeout(() => window.refreshPeerReportView(), 500);
};

export const triggerIceProbeInModal = async () => {
  const badge = document.getElementById('probe-status-text');
  if (badge) badge.textContent = 'Testando STUN e TURN Oracle SP (129.148.57.27)...';
  await runIceProbe();
  window.refreshPeerReportView();
  showToast('Teste de servidor TURN concluído!');
};

export const refreshPeerReportView = async () => {
  const container = document.getElementById('peer-report-list');
  const probeEl = document.getElementById('probe-status-text');
  const logsEl = document.getElementById('peer-report-logs');
  const jsonPreviewEl = document.getElementById('peer-report-json-preview');
  if (!container) return;

  if (probeEl) {
    if (!state.lastIceProbe) {
      probeEl.innerHTML = '<span class="text-[#949ba4]">Ainda não testado — clique em ⚡ Testar TURN</span>';
    } else {
      const hasOracle = state.lastIceProbe.relayIps.includes('129.148.57.27');
      const relayBadge = state.lastIceProbe.relay
        ? `<span class="text-[#23a55a] font-bold">TURN=${hasOracle ? 'Oracle SP OK (129.148.57.27)' : `OK (${state.lastIceProbe.relayIps.join(', ')})`}</span>`
        : '<span class="text-[#f23f43] font-bold">TURN=FALHOU (relay=false)</span>';
      probeEl.innerHTML = `STUN=${state.lastIceProbe.srflx ? '<span class="text-[#23a55a] font-bold">OK</span>' : '<span class="text-[#f23f43] font-bold">FALHOU</span>'} · ${relayBadge} <span class="text-[#949ba4]">(${state.lastIceProbe.testedAt})</span>`;
    }
  }

  const peers = await collectPeerDiagnostics();
  if (peers.length === 0) {
    container.innerHTML = `
      <div class="bg-[#1e1f22] rounded-lg p-4 text-center text-xs text-[#949ba4]">
        ${state.connectedVoiceChannelId ? 'Nenhum outro membro conectado nesta sala de voz no momento.' : 'Entre em uma sala de voz para inspecionar a conexão P2P detalhada com seus amigos.'}
      </div>
    `;
  } else {
    container.innerHTML = peers.map(p => {
      const isOk = p.connectionState === 'connected' || p.iceConnectionState === 'connected' || p.iceConnectionState === 'completed';
      const isFail = p.connectionState === 'failed' || p.iceConnectionState === 'failed';
      const stateColor = isOk ? 'text-[#23a55a]' : (isFail ? 'text-[#f23f43]' : 'text-[#f0b232]');
      const diagBg = isOk ? 'bg-[#23a55a]/10 border-[#23a55a]/30 text-[#dbdee1]' : (isFail ? 'bg-[#f23f43]/15 border-[#f23f43]/40 text-[#f23f43]' : 'bg-[#f0b232]/10 border-[#f0b232]/30 text-[#f0b232]');

      const routeLabel = p.route ? `${p.route.localType} ↔ ${p.route.remoteType}` : 'aguardando';
      const pingLabel = p.route?.rttMs != null ? `${p.route.rttMs} ms` : '-- ms';
      const bwLabel = p.route?.availableOutKbps ? `${p.route.availableOutKbps} kbps` : '--';

      const aInText = p.audioIn ? `${formatBytesCompact(p.audioIn.bytes)} · ${p.audioIn.packets} pkts` : '0 B · 0 pkts';
      const aLossJitter = p.audioIn ? `Perda: ${p.audioIn.lost} · Jitter: ${p.audioIn.jitterMs}ms` : 'Perda: 0 · Jitter: 0ms';
      const aOutText = p.audioOut ? `${formatBytesCompact(p.audioOut.bytes)} (${p.audioOut.packets} pkts)` : '0 B';

      const vInRes = p.videoIn && p.videoIn.width ? `${p.videoIn.width}×${p.videoIn.height} @ ${p.videoIn.fps}fps` : 'Sem vídeo ativo';
      const vInFrames = p.videoIn ? `Decod.: ${p.videoIn.framesDecoded}f · Drop: ${p.videoIn.framesDropped}f · Perda: ${p.videoIn.lost}` : `Tracks: ${p.remoteTracks.video.join(',') || 'nenhuma'}`;

      const vOutRes = p.videoOut && p.videoOut.framesEncoded > 0
        ? `${p.videoOut.width || '?'}×${p.videoOut.height || '?'} @ ${p.videoOut.fps}fps (${p.videoOut.framesEncoded}f)`
        : 'Não enviando tela';
      const vOutLim = p.videoOut ? `Limitação: ${p.videoOut.limitation} · ${formatBytesCompact(p.videoOut.bytes)}` : 'Limitação: none';

      return `
        <div class="bg-[#1e1f22] border border-[#35373c] rounded-lg p-3 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span style="background:${p.color}" class="w-7 h-7 rounded-full flex items-center justify-center text-xs text-white shrink-0">${escapeHtml(p.emoji)}</span>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="text-xs font-bold text-white">${escapeHtml(p.name)}</span>
                  <span class="text-[11px] text-[#949ba4]">@${escapeHtml(p.username)}</span>
                  ${p.isMutedRemote ? `<span class="text-[10px] bg-[#f23f43]/20 text-[#f23f43] px-1.5 py-0.2 rounded font-semibold">🔇 Mutado</span>` : ''}
                  ${p.isStreamingRemote ? `<span class="text-[10px] bg-[#f23f43] text-white px-1.5 py-0.2 rounded font-extrabold">AO VIVO</span>` : ''}
                </div>
                <p class="text-[10px] text-[#949ba4] font-mono">Sig: ${p.signalingState} · Gather: ${p.iceGatheringState} · Vol. Local: ${p.localVolumePct}%</p>
              </div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <span class="text-[11px] font-mono font-bold ${stateColor}">${p.connectionState} / ${p.iceConnectionState}</span>
              <button type="button" onclick="reconnectSinglePeer('${p.username}')" class="px-2.5 py-1 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-[10px] font-semibold cursor-pointer transition">🔄 Reconectar</button>
            </div>
          </div>

          <div class="border rounded px-2.5 py-1.5 text-[11px] font-medium ${diagBg}">
            ${escapeHtml(p.diagnosis)}
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[10px] font-mono">
            <div class="bg-[#232428] border border-[#2b2d31] rounded p-2 space-y-0.5">
              <div class="text-[#949cf7] font-sans font-bold uppercase text-[10px]">🌐 Rota & Latência</div>
              <div class="text-white">Ping (RTT): <span class="text-[#23a55a] font-bold">${pingLabel}</span> · Banda: ${bwLabel}</div>
              <div class="text-[#b5bac1] truncate" title="${escapeHtml(routeLabel)}">Par: ${escapeHtml(routeLabel)}</div>
              <div class="text-[#949ba4] truncate">IPs: ${escapeHtml(p.route?.localAddress || '?')} ↔ ${escapeHtml(p.route?.remoteAddress || '?')}</div>
            </div>

            <div class="bg-[#232428] border border-[#2b2d31] rounded p-2 space-y-0.5">
              <div class="text-[#23a55a] font-sans font-bold uppercase text-[10px]">🎙️ Áudio (Voz Recebida / Enviada)</div>
              <div class="text-white">IN: ${aInText}</div>
              <div class="text-[#b5bac1]">${aLossJitter}</div>
              <div class="text-[#949ba4]">OUT: ${aOutText} · Track: ${escapeHtml(p.remoteTracks.audio.join(',') || 'nenhuma')}</div>
            </div>

            <div class="bg-[#232428] border border-[#2b2d31] rounded p-2 space-y-0.5">
              <div class="text-[#f0b232] font-sans font-bold uppercase text-[10px]">🖥️ Vídeo Recebido (Live IN)</div>
              <div class="text-white">${escapeHtml(vInRes)}</div>
              <div class="text-[#b5bac1]">${escapeHtml(vInFrames)}</div>
              <div class="text-[#949ba4]">Dados: ${p.videoIn ? formatBytesCompact(p.videoIn.bytes) : '0 B'}</div>
            </div>

            <div class="bg-[#232428] border border-[#2b2d31] rounded p-2 space-y-0.5">
              <div class="text-[#eb459e] font-sans font-bold uppercase text-[10px]">📤 Vídeo Enviado (Sua Tela OUT)</div>
              <div class="text-white">${escapeHtml(vOutRes)}</div>
              <div class="text-[#b5bac1]">${escapeHtml(vOutLim)}</div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  if (logsEl) {
    logsEl.textContent = state.netEventLogs.slice(-40).map(l => `[${l.t}] [${l.cat}] ${l.msg}`).join('\n') || 'Sem eventos registrados ainda.';
  }

  if (jsonPreviewEl && jsonPreviewEl.offsetParent !== null) {
    const fullRep = await buildFullDiagnosticReport();
    jsonPreviewEl.textContent = JSON.stringify(fullRep, null, 2);
  }
};

export const copyDiagnosticReport = async () => {
  if (!state.lastIceProbe) await runIceProbe();
  const report = await buildFullDiagnosticReport();
  const json = JSON.stringify(report, null, 2);
  copyTextSafe(json);
  showToast('📋 Relatório técnico completo copiado! Cole no chat para análise.');
};

export const downloadDiagnosticReport = async () => {
  if (!state.lastIceProbe) await runIceProbe();
  const report = await buildFullDiagnosticReport();
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `fubascord-report-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('⬇️ Relatório .json completo baixado!');
};

export const openPeerReportModal = () => {
  openModal(`
    <div class="p-5 space-y-3.5 max-h-[90vh] overflow-y-auto">
      <div class="flex items-center justify-between gap-2">
        <div>
          <h3 class="text-lg font-bold text-white">🛠️ Testador P2P & Reportador Completo</h3>
          <p class="text-xs text-[#949ba4]">Telemetria detalhada de voz, vídeo, FPS, perda de pacotes, rota TURN e logs</p>
        </div>
        <button type="button" onclick="closeModal()" class="text-[#949ba4] hover:text-white cursor-pointer">✕</button>
      </div>

      <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
        <div class="min-w-0">
          <p class="text-[11px] font-bold uppercase text-[#949ba4]">Teste de Servidor STUN / TURN (Oracle SP)</p>
          <p id="probe-status-text" class="text-xs text-white mt-0.5">Aguardando teste...</p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <button type="button" onclick="refreshPeerReportView()" class="px-2.5 py-1.5 rounded bg-[#383a40] hover:bg-[#43464d] text-white text-xs font-semibold cursor-pointer">🔄 Atualizar</button>
          <button type="button" onclick="reconnectAllPeers()" class="px-2.5 py-1.5 rounded bg-[#f0b232]/20 hover:bg-[#f0b232]/35 text-[#f0b232] text-xs font-semibold cursor-pointer">🔧 Reconectar Todos</button>
          <button type="button" onclick="triggerIceProbeInModal()" class="px-3 py-1.5 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer">⚡ Testar TURN</button>
        </div>
      </div>

      <div class="space-y-2">
        <p class="text-[11px] font-bold uppercase text-[#949ba4]">Conexões Ativas & Métricas em Tempo Real</p>
        <div id="peer-report-list" class="space-y-2.5"></div>
      </div>

      <div class="space-y-1.5">
        <label class="block text-[11px] font-bold uppercase text-[#949ba4]">📝 Reportar Problema (descreva o que aconteceu)</label>
        <input id="report-problem-desc" type="text" placeholder="Ex: Não escuto o Kassak / Live do Maykiin travando FPS" class="w-full bg-[#1e1f22] text-white rounded px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-[#5865f2]" />
      </div>

      <div class="space-y-1">
        <p class="text-[11px] font-bold uppercase text-[#949ba4]">Últimos Eventos Técnicos (até 40 registros)</p>
        <pre id="peer-report-logs" class="bg-[#111214] text-[#b5bac1] text-[10px] font-mono p-2.5 rounded-lg max-h-36 overflow-y-auto whitespace-pre-wrap selectable"></pre>
      </div>

      <details ontoggle="if(this.open) refreshPeerReportView()" class="bg-[#232428] border border-[#35373c] rounded-lg px-3 py-2">
        <summary class="text-[11px] font-bold uppercase text-[#949cf7] cursor-pointer select-none">🔎 Inspecionar JSON Completo do Relatório</summary>
        <pre id="peer-report-json-preview" class="mt-2 bg-[#111214] text-[#23a55a] text-[10px] font-mono p-2.5 rounded max-h-48 overflow-y-auto whitespace-pre-wrap selectable">Carregando...</pre>
      </details>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#26272d]">
        <button type="button" onclick="downloadDiagnosticReport()" class="px-3 py-2 rounded bg-[#383a40] hover:bg-[#43464d] text-white text-xs font-semibold cursor-pointer">⬇️ Baixar .json</button>
        <div class="flex items-center gap-2">
          <button type="button" onclick="copyDiagnosticReport()" class="px-4 py-2 rounded bg-[#23a55a] hover:bg-[#1a8245] text-white text-xs font-semibold cursor-pointer">📋 Copiar Relatório Completo</button>
        </div>
      </div>
    </div>
  `, 'max-w-2xl');

  if (!state.lastIceProbe) runIceProbe().then(() => window.refreshPeerReportView());
  window.refreshPeerReportView();
  if (state.peerReportRefreshTimer) clearInterval(state.peerReportRefreshTimer);
  state.peerReportRefreshTimer = setInterval(() => window.refreshPeerReportView(), 2000);
};

// =========================================================================
// CHECKLIST INTERATIVO DE DIAGNÓSTICO (MICROFONE, ÁUDIO, FIREWALL E REDE)
// =========================================================================
export const stopDiagnosticsMic = () => {
  if (state.diagAnimFrame) {
    cancelAnimationFrame(state.diagAnimFrame);
    state.diagAnimFrame = null;
  }
  if (state.diagMicStream) {
    state.diagMicStream.getTracks().forEach(t => t.stop());
    state.diagMicStream = null;
  }
};

export const playDiagTestBeep = () => {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(523.25, ctx.currentTime);
    osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.14);
    osc.frequency.setValueAtTime(783.99, ctx.currentTime + 0.28);
    gain.gain.setValueAtTime(0.14, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.52);

    const el = document.getElementById('diag-speaker-status');
    if (el) {
      el.className = 'text-xs font-bold text-[#23a55a]';
      el.textContent = '✅ Som tocado! Se você ouviu 3 notas, o áudio está liberado.';
    }
  } catch (e) {
    showToast('Clique na tela antes de testar o áudio.');
  }
};

export const runFullDiagnostics = async () => {
  window.stopDiagnosticsMic();

  const setCheck = (id, statusState, text) => {
    const badge = document.getElementById(`diag-badge-${id}`);
    const desc = document.getElementById(`diag-desc-${id}`);
    if (badge) {
      if (statusState === 'ok') {
        badge.className = 'px-2 py-0.5 rounded text-[11px] font-bold bg-[#23a55a]/20 text-[#23a55a]';
        badge.textContent = '✓ OK';
      } else if (statusState === 'warn') {
        badge.className = 'px-2 py-0.5 rounded text-[11px] font-bold bg-[#f0b232]/20 text-[#f0b232]';
        badge.textContent = '⚠ Atenção';
      } else if (statusState === 'err') {
        badge.className = 'px-2 py-0.5 rounded text-[11px] font-bold bg-[#f23f43]/20 text-[#f23f43]';
        badge.textContent = '✕ Falhou';
      } else {
        badge.className = 'px-2 py-0.5 rounded text-[11px] font-bold bg-[#5865f2]/20 text-[#949cf7]';
        badge.textContent = 'Testando...';
      }
    }
    if (desc && text) desc.textContent = text;
  };

  const isSecure = window.isSecureContext;
  setCheck('https', isSecure ? 'ok' : 'err', isSecure
    ? `Conexão segura ativa (${window.location.protocol}//)`
    : 'Site sem HTTPS! O navegador bloqueia microfone e tela em HTTP.');

  setCheck('firebase', 'loading', 'Medindo resposta do servidor em tempo real...');
  if (state.isCloudReady && state.db) {
    const t0 = performance.now();
    try {
      await getDoc(docPath('settings', 'security'));
      const ms = Math.round(performance.now() - t0);
      setCheck('firebase', ms < 450 ? 'ok' : 'warn', `Servidor conectado (${ms}ms de resposta)`);
    } catch (e) {
      setCheck('firebase', 'err', 'Falha ao ler banco de dados (verifique restrição de API Key)');
    }
  } else {
    setCheck('firebase', 'err', 'Não conectado ao Firebase.');
  }

  setCheck('mic', 'loading', 'Solicitando acesso ao microfone...');
  try {
    state.diagMicStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    const track = state.diagMicStream.getAudioTracks()[0];
    setCheck('mic', 'ok', `Microfone ativo: ${track?.label || 'Padrão do sistema'} — Fale agora para testar a barra!`);

    const audioCtxTest = new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtxTest.createMediaStreamSource(state.diagMicStream);
    const analyser = audioCtxTest.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const dataArr = new Uint8Array(analyser.frequencyBinCount);

    const tickMeter = () => {
      const bar = document.getElementById('diag-mic-meter');
      if (!bar || !state.diagMicStream) return;
      analyser.getByteFrequencyData(dataArr);
      let sum = 0;
      for (let i = 0; i < dataArr.length; i++) sum += dataArr[i];
      const avg = Math.min(100, Math.round((sum / dataArr.length) * 2.2));
      bar.style.width = `${avg}%`;
      state.diagAnimFrame = requestAnimationFrame(tickMeter);
    };
    tickMeter();
  } catch (err) {
    setCheck('mic', 'err', 'Bloqueado! Clique no cadeado ao lado do link na barra de endereço e mude Microfone para Permitir.');
  }

  setCheck('webrtc', 'loading', 'Testando portas UDP / STUN / TURN no seu roteador...');
  const probe = await runIceProbe();
  if (probe.srflx && probe.relay) {
    const hasOracle = probe.relayIps.includes('129.148.57.27');
    setCheck('webrtc', 'ok', hasOracle
      ? 'Excelente! Conexão direta (STUN) e servidor TURN Oracle SP (129.148.57.27) liberados.'
      : 'Excelente! Conexão direta (STUN) e ponte de emergência (TURN) liberadas.');
  } else if (probe.relay) {
    setCheck('webrtc', 'warn', 'Rede restrita (CGNAT/Wi-Fi): usando ponte TURN.');
  } else if (probe.srflx) {
    setCheck('webrtc', 'ok', 'Conexão direta P2P liberada no seu roteador.');
  } else {
    setCheck('webrtc', 'err', 'Roteador/Firewall bloqueando WebRTC! Tente usar aba anônima ou desativar VPN/Antivírus.');
  }
};

export const openDiagnosticsModal = () => {
  openModal(`
    <div class="p-5 space-y-3.5 max-h-[90vh] overflow-y-auto">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-lg font-bold text-white">🩺 Checklist de Verificação Inicial</h3>
          <p class="text-xs text-[#949ba4]">Confirme se microfone, som e roteador estão liberados antes da call</p>
        </div>
        <button type="button" onclick="closeModal()" class="text-[#949ba4] hover:text-white cursor-pointer">✕</button>
      </div>

      <div class="space-y-2.5">
        <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-white">1. Conexão Segura (HTTPS)</span>
            <span id="diag-badge-https" class="px-2 py-0.5 rounded text-[11px] font-bold bg-[#35373c] text-[#b5bac1]">Aguardando</span>
          </div>
          <p id="diag-desc-https" class="text-[11px] text-[#949ba4] mt-1">Necessário para liberar áudio e vídeo no navegador.</p>
        </div>

        <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-white">2. Servidor em Tempo Real (Firebase)</span>
            <span id="diag-badge-firebase" class="px-2 py-0.5 rounded text-[11px] font-bold bg-[#35373c] text-[#b5bac1]">Aguardando</span>
          </div>
          <p id="diag-desc-firebase" class="text-[11px] text-[#949ba4] mt-1">Sincronização das salas, chat e sinalização da chamada.</p>
        </div>

        <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-white">3. Microfone & Captação de Voz</span>
            <span id="diag-badge-mic" class="px-2 py-0.5 rounded text-[11px] font-bold bg-[#35373c] text-[#b5bac1]">Aguardando</span>
          </div>
          <p id="diag-desc-mic" class="text-[11px] text-[#949ba4]">Fale perto do microfone para ver o nível abaixo subir.</p>
          <div class="w-full h-2.5 bg-[#1e1f22] rounded-full overflow-hidden">
            <div id="diag-mic-meter" class="h-full bg-[#23a55a] transition-all duration-75" style="width: 0%"></div>
          </div>
        </div>

        <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3 flex items-center justify-between gap-2">
          <div>
            <span class="text-xs font-bold text-white block">4. Saída de Áudio (Fone / Caixa)</span>
            <p id="diag-speaker-status" class="text-[11px] text-[#949ba4] mt-0.5">Clique ao lado para tocar um som de teste.</p>
          </div>
          <button type="button" onclick="playDiagTestBeep()" class="px-3 py-1.5 rounded bg-[#383a40] hover:bg-[#5865f2] text-white text-xs font-semibold cursor-pointer shrink-0 transition">🔊 Ouvir Bip</button>
        </div>

        <div class="bg-[#232428] border border-[#35373c] rounded-lg p-3">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-white">5. Roteador / Firewall (Sem Delay)</span>
            <span id="diag-badge-webrtc" class="px-2 py-0.5 rounded text-[11px] font-bold bg-[#35373c] text-[#b5bac1]">Aguardando</span>
          </div>
          <p id="diag-desc-webrtc" class="text-[11px] text-[#949ba4] mt-1">Verifica se seu Wi-Fi libera conexão P2P e TURN Oracle SP.</p>
        </div>
      </div>

      <div class="flex items-center justify-between pt-2 border-t border-[#26272d]">
        <button type="button" onclick="runFullDiagnostics()" class="px-3.5 py-2 rounded bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold cursor-pointer">🔄 Rodar Teste Novamente</button>
        <button type="button" onclick="closeModal()" class="px-4 py-2 rounded bg-[#23a55a] hover:bg-[#1a8245] text-white text-xs font-semibold cursor-pointer">Tudo Pronto</button>
      </div>
    </div>
  `);
  setTimeout(() => runFullDiagnostics(), 150);
};
