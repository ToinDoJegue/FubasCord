// =========================================================================
// CONFIGURAÇÕES GLOBAIS: FIREBASE, VM ORACLE (TURN) E CONSTANTES
// =========================================================================

export const GITHUB_CONFIG = {
  apiKey: "AIzaSyD5D9dBV50PY1OJsDtZmufIVbfOyI1Hf7o",
  authDomain: "fubascord.firebaseapp.com",
  projectId: "fubascord",
  storageBucket: "fubascord.firebasestorage.app",
  messagingSenderId: "445713812896",
  appId: "1:445713812896:web:aa8bb02b8d36d6021728c5",
  measurementId: "G-X2K3DHM64D"
};

export const APP_ID = typeof __app_id !== 'undefined' ? __app_id : 'fubascord-prod-v1';

export const firebaseConfig = typeof __firebase_config !== 'undefined'
  ? JSON.parse(__firebase_config)
  : (GITHUB_CONFIG.apiKey ? GITHUB_CONFIG : null);

// Configuração WebRTC + Servidor TURN Dedicado na Oracle Cloud (São Paulo)
export const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:129.148.57.27:3478' },
    {
      urls: [
        'turn:129.148.57.27:3478?transport=udp',
        'turn:129.148.57.27:3478?transport=tcp'
      ],
      username: 'fubas',
      credential: 'FubasTurn2026'
    }
  ],
  iceCandidatePoolSize: 10
};

export const AVATAR_EMOJIS = ['😎', '🦊', '🐱', '🐼', '🐸', '🦁', '🐙', '👾', '🚀', '🎮', '🎧', '🔥'];
export const AVATAR_COLORS = ['#5865f2', '#23a55a', '#f23f43', '#f0b232', '#eb459e', '#00a8fc'];
export const QUICK_EMOJIS = ['😂', '🔥', '❤️', '👍', '👀', '🎉', '💀', '😭', '🤝', '🚀', '💯', '😮', '🤣', '👏'];
export const DEFAULT_INVITE_CODE = 'FUBA2026';

export const DEFAULT_AUDIO_PREFS = {
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  voiceClarity: true,
  noiseGate: false,
  gateThreshold: 14,
  micGain: 100,
  deviceId: 'default'
};
