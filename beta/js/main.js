// =========================================================================
// PONTO DE ENTRADA DO FUBASCORD (MÓDULOS ES NATIVOS)
// =========================================================================
import { state } from './state.js';
import { initBackend } from './firebase.js';
import { checkHostsHealth } from './network.js';
import { showToast, applyTheme, getSavedTheme } from './utils.js';
import { startAuthScene } from './authScene.js';
import { initAdblockOffer } from './adblockOffer.js';
import {
  updateAudioPrefToggle, updateAudioPrefSlider, updateAudioPrefDevice, resetAudioPrefsDefault,
  stopAudioSettingsPreview, toggleMicLoopbackTest, startAudioSettingsMeter,
  setPeerVolume, togglePeerLocalMute
} from './audio.js';
import {
  reconnectSinglePeer, reconnectAllPeers, triggerIceProbeInModal, refreshPeerReportView,
  copyDiagnosticReport, downloadDiagnosticReport, openPeerReportModal,
  stopDiagnosticsMic, playDiagTestBeep, runFullDiagnostics, openDiagnosticsModal
} from './diagnostics.js';
import {
  adminKickFromVoice, adminTogglePromoteUser, adminDeleteUserProfile, confirmAdminDeleteUser,
  toggleRegistrationsLock, handleSaveInviteCode, handleSaveNetworkConfig, switchToHost
} from './admin.js';
import {
  renderAuthPickers, selectRegEmoji, selectRegColor, switchAuthTab, handleRegister, handleLogin,
  continueSavedSession, clearSavedSession, logoutUser, setAutoLoginPreference, switchAccountKeepSaved
} from './auth.js';
import {
  joinVoiceChannel, disconnectVoice, focusCurrentVoiceRoom, returnToTextChat,
  watchMemberStream, retryWatchStream, jumpToActiveLive, toggleScreenShare,
  stopWatchingOrSharing, updateStreamVolume, fullscreenStageVideo, toggleMute, toggleDeafen,
  setVideoQualityRes, setVideoQualityFps
} from './webrtc.js';
import {
  renderMessages, selectServer, selectTextChannel, handleSendMessage, toggleReaction, deleteMessage,
  startReply, cancelReply, handleImageSelected, clearPendingImage, toggleEmojiPicker, insertEmoji,
  openMobileLeft, closeMobileDrawers, toggleMembersDrawer
} from './ui.js';
import {
  closeModal, closeModalOnBackdrop, openNetworkModal, openInviteModal, copyInviteLink, copyInviteCode,
  openProfileModal, handleSaveProfile,
  openCreateChannelModal, handleCreateChannel, openImageLightbox,
  refreshProfileAvatarPreview, selectProfileColor, handleProfilePhotoSelected, removeProfilePhoto, selectTheme
} from './modals.js';
import {
  openCreateServerModal, handleCreateServer, toggleRoomCreationLock,
  openServerSettingsModal, handleSaveServerSettings, refreshRoomPhotoPreview, handleRoomPhotoSelected, removeRoomPhoto,
  confirmDeleteRoom, deleteRoom, openEditChannelModal, handleSaveChannelEdit, toggleVoiceAccessRoles
} from './rooms.js';
import {
  ensureMusicChannels, openMusicSettingsModal, saveMusicSettings, addMusicFromText, skipMusic, removeQueuedMusic, clearMusicQueue,
  clearMusicIfAlone, setMusicVolume, toggleMusicMute, syncMusicSubscription, handleMusicLinkSubmit, refreshMusicAudio,
  voteMusicVideo, allowAdClick
} from './music.js';
import {
  initCinema, syncCinemaSubscription, onCinemaStreamEnded, cinemaTogglePlay, cinemaSkip, cinemaSeekPreview, cinemaSeekCommit,
  cinemaStartProjecting, cinemaOpenNext, cinemaClearNext, openCinemaHelp, openCinemaCatalog, cinemaCatalogService, cinemaCatalogType,
  cinemaCatalogSearch, cinemaCatalogMore, cinemaCatalogBack, cinemaCatalogOpen, cinemaPickFromCatalog, openCinemaSettingsModal, saveCinemaSettings,
  cinemaOpenStreaming, cinemaToggleRemote, cinemaRemoteType, cinemaRemoteKey, cinemaRemoteNav
} from './cinema.js';
import { openMemberMenu, closeMemberMenu, toggleMemberAdmin, assignMemberRole, openRolesModal, pickRoleColor, handleCreateRole, deleteRole, refreshVoiceSeats, voiceDragStart, voiceDragEnd, voiceDragOver, voiceDragLeave, voiceDrop } from './members.js';

// Aplica o tema salvo neste aparelho antes de qualquer coisa aparecer
applyTheme(getSavedTheme());
startAuthScene();

Object.assign(window, {
  initCinema, syncCinemaSubscription, onCinemaStreamEnded, cinemaTogglePlay, cinemaSkip, cinemaSeekPreview, cinemaSeekCommit,
  cinemaStartProjecting, cinemaOpenNext, cinemaClearNext, openCinemaHelp, openCinemaCatalog, cinemaCatalogService, cinemaCatalogType,
  cinemaCatalogSearch, cinemaCatalogMore, cinemaCatalogBack, cinemaCatalogOpen, cinemaPickFromCatalog, openCinemaSettingsModal, saveCinemaSettings,
  cinemaOpenStreaming, cinemaToggleRemote, cinemaRemoteType, cinemaRemoteKey, cinemaRemoteNav,
  ensureMusicChannels, openMusicSettingsModal, saveMusicSettings, addMusicFromText, skipMusic, removeQueuedMusic, clearMusicQueue,
  clearMusicIfAlone, setMusicVolume, toggleMusicMute, syncMusicSubscription, handleMusicLinkSubmit, refreshMusicAudio,
  voteMusicVideo, allowAdClick,
  toggleRoomCreationLock, refreshRoomPhotoPreview, handleRoomPhotoSelected, removeRoomPhoto, confirmDeleteRoom, deleteRoom, toggleVoiceAccessRoles,
  openMemberMenu, closeMemberMenu, toggleMemberAdmin, assignMemberRole, openRolesModal, pickRoleColor, handleCreateRole, deleteRole, refreshVoiceSeats,
  voiceDragStart, voiceDragEnd, voiceDragOver, voiceDragLeave, voiceDrop,
  checkHostsHealth,
  showToast,
  renderMessages,
  updateAudioPrefToggle,
  updateAudioPrefSlider,
  updateAudioPrefDevice,
  resetAudioPrefsDefault,
  stopAudioSettingsPreview,
  toggleMicLoopbackTest,
  startAudioSettingsMeter,
  setPeerVolume,
  togglePeerLocalMute,
  reconnectSinglePeer,
  reconnectAllPeers,
  triggerIceProbeInModal,
  refreshPeerReportView,
  copyDiagnosticReport,
  downloadDiagnosticReport,
  openPeerReportModal,
  stopDiagnosticsMic,
  playDiagTestBeep,
  runFullDiagnostics,
  openDiagnosticsModal,
  adminKickFromVoice,
  adminTogglePromoteUser,
  adminDeleteUserProfile,
  confirmAdminDeleteUser,
  toggleRegistrationsLock,
  handleSaveInviteCode,
  handleSaveNetworkConfig,
  switchToHost,
  selectRegEmoji,
  selectRegColor,
  switchAuthTab,
  handleRegister,
  handleLogin,
  continueSavedSession,
  clearSavedSession,
  logoutUser,
  setAutoLoginPreference,
  switchAccountKeepSaved,
  joinVoiceChannel,
  disconnectVoice,
  focusCurrentVoiceRoom,
  returnToTextChat,
  watchMemberStream,
  retryWatchStream,
  jumpToActiveLive,
  toggleScreenShare,
  stopWatchingOrSharing,
  updateStreamVolume,
  fullscreenStageVideo,
  toggleMute,
  toggleDeafen,
  setVideoQualityRes,
  setVideoQualityFps,
  selectServer,
  selectTextChannel,
  handleSendMessage,
  toggleReaction,
  deleteMessage,
  startReply,
  cancelReply,
  handleImageSelected,
  clearPendingImage,
  toggleEmojiPicker,
  insertEmoji,
  closeModal,
  closeModalOnBackdrop,
  openNetworkModal,
  openInviteModal,
  copyInviteLink,
  copyInviteCode,
  openProfileModal,
  handleSaveProfile,
  openCreateServerModal,
  handleCreateServer,
  openCreateChannelModal,
  handleCreateChannel,
  openImageLightbox,
  renderAuthPickers,
  refreshProfileAvatarPreview,
  selectProfileColor,
  handleProfilePhotoSelected,
  removeProfilePhoto,
  selectTheme,
  openServerSettingsModal,
  handleSaveServerSettings,
  openEditChannelModal,
  handleSaveChannelEdit,
  openMobileLeft,
  closeMobileDrawers,
  toggleMembersDrawer
});

window.__FUBASCORD_STATE__ = state;

initCinema();
initAdblockOffer();
initBackend();
