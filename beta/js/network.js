// =========================================================================
// MONITORAMENTO DE REDE, QUALIDADE ADAPTATIVA E FAILOVER (GITHUB <-> PC)
// =========================================================================
import { state } from './state.js';
import { showToast, inCinemaChannel } from './utils.js';
import { cinemaQualityPlan } from './cinemaSync.js';
import { openNetworkModal } from './modals.js';

export function updateNetworkBadges() {
  const activePing = state.netStats.webrtcRtt ?? state.netStats.githubPing ?? state.netStats.pcPing;
  const isPoor = (activePing !== null && activePing > 180) || state.netStats.packetLoss > 4;
  const isMedium = (activePing !== null && activePing > 95) || state.netStats.packetLoss > 1.5;

  const color = isPoor ? '#ff5a6a' : (isMedium ? '#ffb84a' : '#2ec98a');
  const label = isPoor ? 'Rede Instável' : (isMedium ? 'Rede Média' : 'Rede OK');
  const pingText = activePing !== null ? `${Math.round(activePing)}ms` : 'P2P';

  const dot1 = document.getElementById('net-pill-dot');
  const lbl1 = document.getElementById('net-pill-label');
  const png1 = document.getElementById('net-pill-ping');
  if (dot1) dot1.style.backgroundColor = color;
  if (lbl1) lbl1.textContent = label;
  if (png1) png1.textContent = pingText;

  const dot2 = document.getElementById('stage-net-dot');
  const png2 = document.getElementById('stage-net-ping');
  if (dot2) dot2.style.backgroundColor = color;
  if (png2) png2.textContent = pingText;
}

export async function probeHostLatency(url) {
  if (!url || !url.startsWith('http')) return { online: null, ping: null };
  const start = performance.now();
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 3500);
  try {
    await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
    clearTimeout(timeout);
    return { online: true, ping: Math.max(1, Math.round(performance.now() - start)) };
  } catch (e) {
    clearTimeout(timeout);
    return { online: false, ping: null };
  }
}

export async function checkHostsHealth(manualTrigger = false) {
  if (state.netConfig.githubUrl) {
    const res = await probeHostLatency(state.netConfig.githubUrl);
    state.netStats.githubOnline = res.online;
    state.netStats.githubPing = res.ping;
  } else {
    state.netStats.githubOnline = null;
    state.netStats.githubPing = null;
  }

  if (state.netConfig.pcBackupUrl) {
    const res = await probeHostLatency(state.netConfig.pcBackupUrl);
    state.netStats.pcOnline = res.online;
    state.netStats.pcPing = res.ping;
  } else {
    state.netStats.pcOnline = null;
    state.netStats.pcPing = null;
  }

  state.netStats.lastCheck = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  updateNetworkBadges();

  if (state.netConfig.autoFailover && state.netConfig.githubUrl && state.netConfig.pcBackupUrl) {
    const onGithub = window.location.origin.includes('github.io');
    const onPc = state.netConfig.pcBackupUrl && window.location.href.startsWith(state.netConfig.pcBackupUrl);

    if (onGithub && state.netStats.githubOnline === false && state.netStats.pcOnline === true) {
      showToast('GitHub instável! Alternando automaticamente para o Backup no PC...');
      setTimeout(() => { window.location.href = state.netConfig.pcBackupUrl; }, 1500);
    } else if (onPc && state.netStats.pcOnline === false && state.netStats.githubOnline === true) {
      showToast('GitHub voltou! Alternando para hospedagem principal...');
      setTimeout(() => { window.location.href = state.netConfig.githubUrl; }, 1500);
    }
  }

  if (manualTrigger) {
    openNetworkModal();
    showToast('Teste de latência concluído!');
  }
}

export async function adaptWebRTCQuality() {
  const peerIds = Object.keys(state.peerConnections);
  if (peerIds.length === 0) {
    state.netStats.webrtcRtt = null;
    state.netStats.packetLoss = 0;
    state.netStats.qualityMode = 'Auto · 1080p · 60fps';
    updateNetworkBadges();
    return;
  }

  let maxRtt = 0;
  let totalLost = 0;
  let totalPackets = 0;

  for (const peerId of peerIds) {
    const entry = state.peerConnections[peerId];
    const pc = entry?.pc;
    if (!pc) continue;

    if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
      try { pc.restartIce(); } catch (e) {}
    }

    try {
      const stats = await pc.getStats();
      stats.forEach(report => {
        if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.currentRoundTripTime) {
          maxRtt = Math.max(maxRtt, report.currentRoundTripTime * 1000);
        }
        if (report.type === 'inbound-rtp') {
          totalLost += (report.packetsLost || 0);
          totalPackets += (report.packetsReceived || 0) + (report.packetsLost || 0);
        }
      });
    } catch (e) {}

    if (state.isSharingScreen && state.localScreenStream) {
      const videoSender = pc.getSenders().find(s => s.track && s.track.kind === 'video');
      if (videoSender) {
        try {
          const params = videoSender.getParameters();
          if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
          const peerCount = Math.max(1, peerIds.length);
          params.degradationPreference = 'maintain-framerate';

          const trackSettings = videoSender.track.getSettings ? videoSender.track.getSettings() : {};
          const sourceHeight = trackSettings.height || 1080;

          // 1. Teto definido pelo transmissor (ou automático por rede)
          const autoRes = (maxRtt > 160 || peerCount >= 3) ? 720 : 1080;
          const autoFps = (maxRtt > 130 || peerCount >= 3) ? 30 : 60;

          let targetRes = state.streamQuality.res === 'auto' ? autoRes : Number(state.streamQuality.res);
          let targetFps = state.streamQuality.fps === 'auto' ? autoFps : Number(state.streamQuality.fps);

          // 2. Se o espectador escolheu uma qualidade menor, limita apenas para ele
          const req = state.peerRequestedQuality[peerId];
          if (req) {
            if (req.res && req.res !== 'auto') targetRes = Math.min(targetRes, Number(req.res));
            if (req.fps && req.fps !== 'auto') targetFps = Math.min(targetFps, Number(req.fps));
          }

          // 3. Calcula escala e bitrate adequados
          const scaleDown = sourceHeight > targetRes ? Number((sourceHeight / targetRes).toFixed(2)) : 1.0;
          let bitrate = 2500000;
          if (targetRes >= 1080 && targetFps >= 60) bitrate = 4500000;
          else if (targetRes >= 1080) bitrate = 3200000;
          else if (targetRes <= 720 && targetFps >= 60) bitrate = 2600000;
          else bitrate = 1800000;

          if (maxRtt > 180 && state.streamQuality.res === 'auto' && (!req || req.res === 'auto')) {
            bitrate = Math.round(bitrate * 0.65);
          }

          // Telão: 30 fps, nitidez em primeiro lugar e bitrate de filme
          const cinema = inCinemaChannel();
          if (cinema) {
            const plan = cinemaQualityPlan({ peers: peerCount, rtt: maxRtt, res: req?.res && req.res !== 'auto' ? req.res : state.streamQuality.res });
            targetRes = plan.height;
            targetFps = plan.fps;
            bitrate = plan.bitrate;
            params.degradationPreference = plan.degradation;
          }

          params.encodings[0].maxBitrate = bitrate;
          params.encodings[0].maxFramerate = targetFps;
          params.encodings[0].scaleResolutionDownBy = Math.max(1.0, sourceHeight > targetRes ? Number((sourceHeight / targetRes).toFixed(2)) : 1.0);
          await videoSender.setParameters(params);

          if (cinema) {
            const screenAudio = state.localScreenStream.getAudioTracks()[0];
            const audioSender = screenAudio && pc.getSenders().find(s => s.track === screenAudio);
            if (audioSender) {
              const ap = audioSender.getParameters();
              if (!ap.encodings || ap.encodings.length === 0) ap.encodings = [{}];
              if (ap.encodings[0].maxBitrate !== 192000) {
                ap.encodings[0].maxBitrate = 192000;
                await audioSender.setParameters(ap).catch(() => {});
              }
            }
          }

          const modeTag = cinema ? 'Telão' : ((state.streamQuality.res === 'auto' && state.streamQuality.fps === 'auto') ? 'Auto' : 'Manual');
          state.netStats.qualityMode = `${modeTag} · ${targetRes}p · ${targetFps}fps`;
        } catch (e) {}
      }
    }
  }

  state.netStats.webrtcRtt = maxRtt > 0 ? maxRtt : state.netStats.webrtcRtt;
  state.netStats.packetLoss = totalPackets > 0 ? Number(((totalLost / totalPackets) * 100).toFixed(1)) : 0;
  const qEl = document.getElementById('stage-quality-label');
  if (qEl) qEl.textContent = state.netStats.qualityMode;
  updateNetworkBadges();
}

export function startNetworkMonitor() {
  if (state.networkMonitorTimer) clearInterval(state.networkMonitorTimer);
  checkHostsHealth(false);
  state.networkMonitorTimer = setInterval(() => {
    adaptWebRTCQuality();
  }, 3000);
  setInterval(() => {
    checkHostsHealth(false);
  }, 20000);
}
