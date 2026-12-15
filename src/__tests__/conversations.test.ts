import { describe, expect, it } from 'vitest';
import type { Conversation } from '../types';
import { searchConversations } from '../ui/conversations';

function conversation(id: string, subject: string, preview: string): Conversation {
  return { id, subject, status: 'open', last_message_at: '2026-10-24T10:00:00Z', last_message_preview: preview, ai_handoff: false };
}

const conversations = [
  conversation('c1', 'Refund for order #1042', 'Your refund is on its way'),
  conversation('c2', 'Delivery delay', 'The courier says Friday'),
  conversation('c3', 'Café voucher', 'Here is your code'),
  conversation('c4', '', 'Can I change my delivery address?'),
];

describe('searchConversations', () => {
  it('returns everything for an empty or blank query', () => {
    expect(searchConversations(conversations, '')).toBe(conversations);
    expect(searchConversations(conversations, '   ')).toBe(conversations);
  });

  it('matches the subject or the last message, ignoring case', () => {
    expect(searchConversations(conversations, 'DELIVERY').map((c) => c.id)).toEqual(['c2', 'c4']);
    expect(searchConversations(conversations, 'friday').map((c) => c.id)).toEqual(['c2']);
  });

  it('needs every word to match', () => {
    expect(searchConversations(conversations, 'refund 1042').map((c) => c.id)).toEqual(['c1']);
    expect(searchConversations(conversations, 'refund friday')).toEqual([]);
  });

  it('ignores accents both ways', () => {
    expect(searchConversations(conversations, 'cafe').map((c) => c.id)).toEqual(['c3']);
    expect(searchConversations([conversation('c5', 'Resume', 'résumé attached')], 'résumé').map((c) => c.id)).toEqual(['c5']);
  });
});
