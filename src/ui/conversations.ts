import type { Conversation } from '../types';

/** How many conversations the home screen lists before "View all", so its actions stay in view. */
export const HOME_CONVERSATION_LIMIT = 3;

/** Lower-cases and strips accents, so "cafe" finds "Café". */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Conversations whose subject or last message contain every word of `query`, in their
 * existing order. An empty query returns them all.
 */
export function searchConversations(conversations: Conversation[], query: string): Conversation[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return conversations;
  }

  return conversations.filter((conversation) => {
    const haystack = fold(`${conversation.subject ?? ''} ${conversation.last_message_preview ?? ''}`);

    return words.every((word) => haystack.includes(word));
  });
}
