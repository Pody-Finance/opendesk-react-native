export { OpenDesk, needsEmail } from './client';
export type { AIReply, IncomingMessage, OpenDeskOptions, OpenDeskState, VerifyState } from './client';
export { HOME_CONVERSATION_LIMIT, isFinished, searchConversations } from './conversations';
export { OpenDeskApi } from './api';
export type { Fetcher, OpenDeskApiOptions } from './api';
export { OpenDeskError } from './errors';
export { OpenDeskRealtime, phoenixSocketFactory } from './realtime';
export type { RealtimeChannel, RealtimeSocket, SocketFactory } from './realtime';
export { keychainStorage, memoryStorage, secureStoreStorage } from './storage';
export type { ExpoSecureStoreModule, KeychainModule, TokenStorage } from './storage';
export { expoAudioSound } from './sound';
export type { ExpoAudioModule, ExpoAudioPlayer } from './sound';
export {
  OpenDeskProvider,
  useConversation,
  useConversations,
  useOpenDesk,
  useOpenDeskState,
  useUnreadCount,
} from './react';
export type { ConversationView, OpenDeskProviderProps } from './react';
export { OpenDeskChat } from './ui/OpenDeskChat';
export type { OpenDeskChatProps } from './ui/OpenDeskChat';
export { OpenDeskLauncher } from './ui/OpenDeskLauncher';
export type { OpenDeskLauncherProps } from './ui/OpenDeskLauncher';
export { defaultStrings } from './ui/strings';
export { extractSources, parseHtml, parseMarkdown, parseText } from './ui/rich';
export type { Block, Inline, Source } from './ui/rich';
export { RichText } from './ui/RichText';
export { linkParts, shortLabel } from './ui/links';
export type { TextPart } from './ui/links';
export type { ChatStrings } from './ui/strings';
export type * from './types';
