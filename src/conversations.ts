// Helpers for the visitor's list of conversations. The home screen shows the first
// HOME_CONVERSATION_LIMIT, so its actions stay in view; "See older conversations" opens the full
// list, which `searchConversations` filters.

import type { Conversation } from './types';

/** How many conversations the home screen lists before "See older conversations". */
export const HOME_CONVERSATION_LIMIT = 3;

export function isFinished(conversation: Pick<Conversation, 'status'>): boolean {
  return conversation.status === 'solved' || conversation.status === 'closed';
}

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
