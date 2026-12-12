// =========================================================================
// ESTADO GLOBAL CENTRALIZADO DA APLICAÇÃO
// =========================================================================
import { DEFAULT_AUDIO_PREFS, DEFAULT_INVITE_CODE } from './config.js';

let savedPeerVolumes = {};
try {
  savedPeerVolumes = JSON.parse(localStorage.getItem('fubascord_peer_volumes') || '{}');
} catch (e) {
  savedPeerVolumes = {};
}

export const state = {
  // Firebase / Backend
  db: null,
  auth: null,
  isCloudReady: false,

  // Usuário, Servidores e Chat
  currentUser: null,
  pendingSavedUser: null,
  usersMap: {},
  serversMap: {},
  messagesList: [],
  rawVoiceStates: {},
  voiceStatesMap: {},

  activeServerId: 'srv-geral',
  activeChannelId: 'ch-geral',
  replyToMessage: null,
  pendingImageData: null,
  membersDrawerOpen: false,

  // Voz & Transmissão
  connectedVoiceChannelId: null,
  connectedVoiceServerId: null,
  isJoiningVoice: false,
  voiceViewMode: 'text',
  watchingStreamId: null,
  isSharingScreen: false,
  isMuted: false,
  isDeafened: false,

  // Qualidade de vídeo escolhida (transmissor e espectador)
  streamQuality: { res: 'auto', fps: 'auto' },
  viewerQuality: { res: 'auto', fps: 'auto' },
  peerRequestedQuality: {},

  // Volumes individuais e VAD
  peerVolumes: savedPeerVolumes,
  speakingPeers: {},
  vadAudioCtx: null,
  vadAnalysers: {},
  vadLoopTimer: null,

  // Preferências individuais de áudio
  audioPrefs: { ...DEFAULT_AUDIO_PREFS },
  rawMicStream: null,
  micPipeline: null,
  micLoopbackAudioEl: null,
  micPreviewStream: null,
  micPreviewAnimFrame: null,

  // WebRTC
  localMicStream: null,
  localScreenStream: null,
  peerConnections: {},
  remoteStreams: {},
  processedSignals: new Set(),
  roomPhotoCache: {},

  // Cadastro & Presença
  selectedRegEmoji: '😎',
  selectedRegColor: '#6f7dff',
  presenceHeartbeatTimer: null,

  // Segurança / Admin
  securityConfig: {
    registrationsOpen: true,
    roomCreationOpen: true,
    inviteCode: DEFAULT_INVITE_CODE,
    updatedBy: ''
  },

  // Monitor de Rede e Diagnóstico
  netConfig: {
    githubUrl: window.location.origin.includes('github.io') ? window.location.href.split('#')[0].split('?')[0] : '',
    pcBackupUrl: '',
    autoFailover: true,
    preferredHost: 'github'
  },
  netStats: {
    githubPing: null,
    githubOnline: null,
    pcPing: null,
    pcOnline: null,
    webrtcRtt: null,
    packetLoss: 0,
    qualityMode: 'Auto · 1080p · 60fps',
    lastCheck: null
  },
  networkMonitorTimer: null,
  netEventLogs: [],
  lastIceProbe: null,
  peerReportRefreshTimer: null,

  // Checklist & UI Audio
  diagMicStream: null,
  diagAnimFrame: null,
  audioCtx: null
};
