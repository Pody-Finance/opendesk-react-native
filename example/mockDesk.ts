import type { Fetcher } from '../src/api';
import type { RealtimeChannel, RealtimeSocket, SocketFactory } from '../src/realtime';
import type { Attachment, BotRef, Conversation, Message, Verification } from '../src/types';

/**
 * An in-memory openDesk for the preview: answers the widget REST calls and plays an agent
 * on the realtime channel (typing, AI streaming, a human reply) so the UI can be seen offline.
 * The config mirrors the shape a real `GET /v1/widget/config` returns.
 */
export function createMockDesk() {
  const channels = new Set<MockChannel>();
  let seq = 0;
  let ids = 0;
  const now = () => new Date().toISOString();
  const agent = { id: 'u1', name: 'Sam Lee', email: 'sam@example.com', avatar_url: null };
  const bot = { id: 'b1', name: 'Acme Bot', avatar_url: '' };
  /** A bot an API key speaks as: the workspace's own AI, with a face of its own. */
  const keyBot: BotRef = {
    id: 'b2',
    name: 'Orders Assistant',
    avatar_url: '',
    look: { kind: 'built', shape: 'squircle', fill: { type: 'gradient', color: '#a7f3d0', to: '#047857' }, eyes: 'dots', mouth: 'smile' },
  };
  // The visitor: the address the email form took, and whether they opened the link sent to it.
  let contactId = 'contact-1';
  let email: string | null = null;
  let verified = false;
  let linkSentAt: number | null = null;
  const verification = (): Verification => {
    if (verified) {
      return { status: 'verified', email: null, sent_at: null, resend_at: null };
    }
    if (!email) {
      return { status: 'none', email: null, sent_at: null, resend_at: null };
    }

    return {
      status: 'unverified',
      email,
      sent_at: linkSentAt ? new Date(linkSentAt).toISOString() : null,
      resend_at: linkSentAt ? new Date(linkSentAt + 30_000).toISOString() : null,
    };
  };
  const uploads = new Map<string, Attachment>();
  const attached = (list: string[] | undefined) => (list ?? []).flatMap((id) => uploads.get(id) ?? []);

  const conversations: Conversation[] = [
    {
      id: 'c1',
      subject: 'Order confirmation',
      status: 'solved',
      last_message_at: minutesAgo(42),
      last_message_preview: 'Got it now, thanks!',
      ai_handoff: true,
      unread: 0,
    },
    // Finished over 30 days ago: off the home screen, under "See older conversations".
    {
      id: 'c-old-1',
      subject: 'Billing address change',
      status: 'closed',
      last_message_at: minutesAgo(60 * 24 * 41),
      last_message_preview: 'Updated, thank you.',
      ai_handoff: false,
      unread: 0,
    },
    {
      id: 'c-old-2',
      subject: 'Password reset',
      status: 'solved',
      last_message_at: minutesAgo(60 * 24 * 75),
      last_message_preview: 'That worked.',
      ai_handoff: false,
      unread: 0,
    },
    ...(
      [
        ['h1', 'Refund for order #1031', 'Your refund is on its way', 60 * 26],
        ['h2', 'Delivery delay', 'The courier says it will arrive Friday', 60 * 50],
        ['h3', 'Change delivery address', 'Done, the new address is saved', 60 * 24 * 4],
        ['h4', 'Promo code not working', 'Here is a fresh code for you', 60 * 24 * 9],
        ['h5', 'Café voucher', 'Enjoy your coffee!', 60 * 24 * 20],
      ] as const
    ).map(([id, subject, preview, minutes]): Conversation => ({
      id,
      subject,
      status: 'closed',
      last_message_at: minutesAgo(minutes),
      last_message_preview: preview,
      ai_handoff: false,
    })),
  ];
  const messages: Record<string, Message[]> = {
    c1: [
      msg('c1', 'inbound', "I placed an order this morning but haven't received a confirmation email.", minutesAgo(50)),
      msg('c1', 'outbound', '', minutesAgo(45), {
        user: agent,
        html: '<p>Sorry about that, Jamie. I found your order and resent the confirmation. Can you check your inbox? It\'s also under <a href="https://example.com/account/orders">Your orders</a>.</p>',
      }),
      msg('c1', 'inbound', 'Got it now, thanks!', minutesAgo(42)),
    ],
  };

  function msg(
    ticket: string,
    direction: Message['direction'],
    body: string,
    at = now(),
    extra: Partial<Message['author']> & { ai?: boolean; ai_action?: Message['ai_action']; html?: string } = {},
  ): Message {
    const { ai, ai_action, html, ...author } = extra;

    return {
      id: `m${++ids}`,
      ticket_id: ticket,
      kind: 'reply',
      direction,
      author: { type: direction === 'inbound' ? 'contact' : author.bot ? 'system' : 'user', ...author },
      // Like openDesk: body_text is body_html with every tag stripped, so a link keeps only its words.
      body_text: html ? stripTags(html) : body,
      body_html: html ?? '',
      attachments: null,
      created_at: at,
      ai,
      ai_action,
    };
  }

  function push(event: string, payload: object) {
    channels.forEach((channel) => channel.emit(event, payload));
  }

  function deliver(message: Message, type = 'message.created') {
    const list = messages[message.ticket_id] ?? [];
    messages[message.ticket_id] = list.some((m) => m.id === message.id)
      ? list.map((m) => (m.id === message.id ? message : m))
      : [...list, message];
    const conversation = conversations.find((c) => c.id === message.ticket_id);
    if (conversation && type === 'message.created') {
      conversation.last_message_at = message.created_at;
      conversation.last_message_preview = message.body_text.slice(0, 140);
      if (message.direction === 'outbound') {
        conversation.unread = (conversation.unread ?? 0) + 1;
      }
    }
    push('event', { id: `e${++seq}`, seq, type, occurred_at: now(), data: { ticket_id: message.ticket_id, message } });
  }

  /**
   * The bot checks the help center, streams an answer word by word, then the stored message lands.
   * `text` streams as markdown; the stored message carries `html`, as openDesk's AI replies do.
   */
  async function aiAnswer(ticket: string, text: string, html: string) {
    const replyId = `r${++seq}`;
    push('live', { type: 'ai.reply.started', data: { reply_id: replyId, ticket_id: ticket, bot } });
    await sleep(500);
    push('live', { type: 'ai.reply.tool', data: { reply_id: replyId, ticket_id: ticket, tool: 'help_center' } });
    await sleep(1100);
    push('live', { type: 'ai.reply.tool', data: { reply_id: replyId, ticket_id: ticket, tool: 'help_center', status: 'done' } });
    for (const word of text.split(/(?<= )/)) {
      push('live', { type: 'ai.reply.delta', data: { reply_id: replyId, ticket_id: ticket, text: word } });
      await sleep(40);
    }
    const message = msg(ticket, 'outbound', '', now(), { bot, ai: true, html });
    push('live', { type: 'ai.reply.ended', data: { reply_id: replyId, ticket_id: ticket, message_id: message.id } });
    deliver(message);
  }

  async function agentReply(ticket: string, text: string) {
    push('typing', { ticket_id: ticket, user: { name: agent.name } });
    await sleep(1800);
    deliver(msg(ticket, 'outbound', text, now(), { user: agent }));
  }

  const latestConversation = () => conversations[0]?.id ?? 'c1';

  const fetcher: Fetcher = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    await sleep(120);

    if (path === '/v1/widget/attachments' && init?.body instanceof FormData) {
      const file = init.body.get('file');
      if (!(file instanceof Blob)) {
        return json({ status: 422, title: 'Unprocessable', detail: 'file is required' }, 422);
      }
      await sleep(600);
      const attachment: Attachment = {
        id: `att${++ids}`,
        filename: file instanceof File ? file.name : 'upload',
        content_type: file.type || 'application/octet-stream',
        size_bytes: file.size,
        inline: false,
        url: URL.createObjectURL(file),
      };
      uploads.set(attachment.id, attachment);

      return json(attachment, 201);
    }

    if (path === '/v1/widget/config') {
      return json({
        workspace_name: 'Acme',
        title: 'Acme',
        subtitle: '',
        greeting: 'Hi! How can we help?',
        intro: '',
        offline_message: '',
        brand_color: '#111111',
        brand: { name: 'Acme', color: '#111111' },
        theme: 'auto',
        radius: 'soft',
        open: true,
        chat_welcome: true,
        help_center_url: 'https://example.com/help',
        avatar_url: null,
        attachments: true,
        attachment_extensions: ['.png', '.jpg', '.jpeg', '.pdf'],
        ai_answers: true,
        require_email: true,
        sound: false,
        bot: { id: bot.id, name: bot.name, role: '', avatar_url: '', greeting: '' },
        team: [{ name: 'Sam Lee', avatar_url: null }],
        topics: [],
        suggestions: [],
      });
    }
    if (path === '/v1/widget/session') {
      if (method === 'DELETE') {
        return new Response(null, { status: 204 });
      }

      if (body.email && body.email !== email) {
        email = body.email;
        verified = Boolean(body.user_hash);
        linkSentAt = null;
      }
      const unread = conversations.filter((c) => c.unread).map((c) => messages[c.id]?.slice(-1)[0] ?? null);

      return json({
        visitor_token: `od_vis_${contactId}`,
        contact: { id: contactId, name: body.name ?? '', email, avatar_url: null },
        email_collected: email !== null,
        ws_token: `x.${btoa(JSON.stringify({ wid: 'ws-preview' }))}.y`,
        gateway_url: 'wss://preview.invalid/socket/widget',
        unread: conversations.reduce((total, c) => total + (c.unread ?? 0), 0),
        unread_latest: unread.find((m) => m?.direction === 'outbound') ?? null,
        verification: verification(),
      });
    }
    // One link while one still works; another 30 seconds after the last (a minute on openDesk).
    if (path === '/v1/widget/verification' && method === 'POST') {
      const current = verification();
      if (current.status !== 'unverified' || (current.sent_at && body.resend !== true)) {
        return json(current);
      }
      if (linkSentAt && Date.now() < linkSentAt + 30_000) {
        return json({ status: 429, title: 'Too Many Requests', code: 'verification_too_soon', detail: 'A verification email was sent a moment ago.' }, 429);
      }
      linkSentAt = Date.now();

      return json(verification());
    }
    if (path === '/v1/widget/conversations' && method === 'GET') {
      return json({ data: conversations });
    }
    if (path === '/v1/widget/conversations' && method === 'POST') {
      if (!email) {
        return json({ status: 422, title: 'Unprocessable', code: 'email_required', detail: 'Leave an email address first.' }, 422);
      }
      const id = `c${conversations.length + 1}`;
      const first = { ...msg(id, 'inbound', body.body ?? ''), attachments: attached(body.attachment_ids) };
      const conversation: Conversation = {
        id,
        subject: body.body?.slice(0, 40) || 'New conversation',
        status: 'open',
        last_message_at: first.created_at,
        last_message_preview: first.body_text,
        ai_handoff: false,
        unread: 0,
      };
      conversations.unshift(conversation);
      messages[id] = [first];
      void aiAnswer(id, answerMarkdown, answerHtml);

      return json({ conversation, message: first }, 201);
    }

    const thread = path.match(/^\/v1\/widget\/conversations\/([^/]+)\/(messages|seen|typing|handoff|actions\/[^/]+)$/);
    if (thread) {
      const [, id, action] = thread as unknown as [string, string, string];
      if (action === 'messages' && method === 'GET') {
        return json({ data: messages[id] ?? [] });
      }
      if (action === 'messages') {
        const sent = { ...msg(id, 'inbound', body.body ?? ''), attachments: attached(body.attachment_ids) };
        messages[id] = [...(messages[id] ?? []), sent];
        void agentReply(id, 'Thanks, give me a moment to check that for you.');

        return json(sent, 201);
      }
      if (action === 'seen') {
        const conversation = conversations.find((c) => c.id === id);
        if (conversation) {
          conversation.unread = 0;
        }
      }
      if (action === 'handoff') {
        const conversation = conversations.find((c) => c.id === id);
        if (conversation) {
          conversation.ai_handoff = true;
        }
        void agentReply(id, "Hi Jamie, I'm Sam from the support team. I'm picking this up now.");
      }
      if (action.startsWith('actions/')) {
        const actionId = action.slice('actions/'.length);
        const target = (messages[id] ?? []).find((m) => m.ai_action?.id === actionId);
        if (target?.ai_action) {
          deliver({ ...target, ai_action: { ...target.ai_action, status: body.decision === 'confirm' ? 'confirmed' : 'declined' } }, 'message.updated');
        }
      }

      return new Response(null, { status: 204 });
    }

    return json({ status: 404, title: 'Not found' }, 404);
  };

  const socketFactory: SocketFactory = () => new MockSocket(channels);

  return {
    fetcher,
    socketFactory,
    simulateAgentReply: () =>
      deliver(
        msg(
          latestConversation(),
          'outbound',
          '',
          now(),
          {
            user: agent,
            html: '<p>Quick follow-up: your order has shipped and should arrive on <strong>Friday</strong>. <a href="https://example.com/orders/1042/tracking?carrier=ups">Track your parcel</a>, or write to orders@example.com.</p>',
          },
        ),
      ),
    simulateKeyBotReply: () =>
      deliver(
        msg(latestConversation(), 'outbound', 'Order #1042 left our warehouse this morning. You can change the delivery day at www.example.com/delivery.', now(), {
          type: 'api',
          bot: keyBot,
        }),
      ),
    /** The visitor opens the link emailed to them; `merged`, the address was another contact's. */
    simulateVerify: (merged = false) => {
      if (!email || verified) {
        return false;
      }
      const event = {
        id: `e${++seq}`,
        seq,
        type: 'contact.verified',
        occurred_at: now(),
        data: { contact_id: contactId, verification: { status: 'verified', via: 'email', verified_at: now() }, merged },
      };
      if (merged) {
        // The chat moved to the contact that has the address; this device starts over as a new visitor.
        contactId = `contact-${Number(contactId.split('-')[1]) + 1}`;
        email = null;
        linkSentAt = null;
        conversations.splice(0, conversations.length);
      } else {
        verified = true;
      }
      push('event', event);

      return true;
    },
    simulateAction: () =>
      deliver(
        msg(latestConversation(), 'outbound', 'I can resend the confirmation email to jamie@example.com.', now(), {
          bot,
          ai: true,
          ai_action: {
            id: `act${++ids}`,
            status: 'pending',
            title: 'Resend order confirmation',
            summary: 'Sends the confirmation for order #1042 to jamie@example.com.',
            tool: 'resend_confirmation',
          },
        }),
      ),
  };
}

class MockChannel implements RealtimeChannel {
  private handlers: Record<string, (payload: any) => void> = {};

  constructor(private readonly registry: Set<MockChannel>) {}

  on(event: string, callback: (payload: any) => void) {
    this.handlers[event] = callback;
  }

  join() {
    this.registry.add(this);
  }

  leave() {
    this.registry.delete(this);
  }

  push() {}

  emit(event: string, payload: unknown) {
    this.handlers[event]?.(payload);
  }
}

class MockSocket implements RealtimeSocket {
  private opened: (() => void)[] = [];

  constructor(private readonly registry: Set<MockChannel>) {}

  onOpen(callback: () => void) {
    this.opened.push(callback);
  }

  onClose() {}

  onError() {}

  connect() {
    setTimeout(() => this.opened.forEach((callback) => callback()), 50);
  }

  disconnect() {}

  channel() {
    return new MockChannel(this.registry);
  }
}

/** The AI agent's answer as it streams (markdown with a citation marker) and as openDesk stores it. */
const answerMarkdown =
  "Thanks for reaching out. Order confirmations usually arrive within 10 minutes [1]. If yours hasn't, check your spam folder ([how to find it](https://example.com/help/email/spam)) or share your order number and I'll look it up.";
const answerHtml =
  '<p>Thanks for reaching out. Order confirmations usually arrive within 10 minutes. If yours hasn&#39;t, check your spam folder (<a href="https://example.com/help/email/spam">how to find it</a>) or share your order number and I&#39;ll look it up.</p><ul><li><a href="https://example.com/help/orders/confirmation-emails">Order confirmation emails</a></li></ul>';

/** What openDesk's HTMLToText leaves: the words, without tags or link addresses. */
function stripTags(html: string): string {
  return html
    .replace(/<\/(p|li|ul|div)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function minutesAgo(minutes: number) {
  return new Date(Date.now() - minutes * 60000).toISOString();
}
