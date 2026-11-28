import { OpenDeskApi, type Fetcher } from './api';
import { OpenDeskError } from './errors';
import { OpenDeskRealtime, phoenixSocketFactory, type SocketFactory } from './realtime';
import { memoryStorage, type TokenStorage } from './storage';
import type {
  Attachment,
  BotRef,
  Conversation,
  Identity,
  LiveEvent,
  Message,
  RealtimeEvent,
  SendMessageInput,
  StartConversationInput,
  UploadFile,
  Verification,
  WidgetConfig,
  WidgetSession,
} from './types';

export interface OpenDeskOptions {
  /** The openDesk origin, e.g. `https://desk.example.com`. */
  baseUrl: string;
  /** The chat widget's public key (`wk_…`). */
  widgetKey: string;
  /** Persists the visitor token so conversations survive restarts. Defaults to memory. */
  storage?: TokenStorage;
  /** Replaces `fetch`. Native `{ uri }` uploads still go over XMLHttpRequest, which can read the file. */
  fetcher?: Fetcher;
  socketFactory?: SocketFactory;
  /**
   * Played when an agent or AI reply arrives in a conversation that isn't open, if the widget
   * has sound on. `expoAudioSound(ExpoAudio)` plays the web widget's chime.
   */
  sound?: () => void;
  /**
   * The language your chat is shown in (BCP 47, e.g. `fr`). The email that verifies a visitor's
   * address is written in it. Leave it out and openDesk uses the brand's language, else the
   * workspace's, else English.
   */
  locale?: string;
}

/** An AI answer being streamed before it lands as a message. */
export interface AIReply {
  id: string;
  conversationId: string;
  text: string;
  phase: 'typing' | 'streaming' | 'done';
  tools: { name: string; status: 'running' | 'done' | 'error' }[];
  bot: BotRef | null;
  messageId: string | null;
  handoff: boolean;
  actionId: string | null;
  updatedAt: number;
}

/** The verification notice after the email form, as the web widget shows it. */
export interface VerifyState {
  /** A request for a link is on its way. */
  busy: boolean;
  /** The last request's outcome: another link went out, too soon for another, or it could not be sent. */
  note: 'resent' | 'wait' | 'failed' | null;
  /** The visitor confirmed their address while the app was running. */
  verifiedNow: boolean;
  /** The visitor closed the notice; it stays closed until the next launch. */
  closed: boolean;
  /**
   * The address the visitor confirmed, when it was another contact's: their chat moved to that
   * contact, and this device started over as a new visitor.
   */
  merged: string | null;
}

export interface OpenDeskState {
  status: 'idle' | 'booting' | 'ready' | 'error';
  error: string | null;
  config: WidgetConfig | null;
  session: WidgetSession | null;
  connected: boolean;
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  /** Conversation id → name of the agent currently typing. */
  typing: Record<string, string>;
  aiReplies: Record<string, AIReply>;
  /** Conversation id → the team's replies the visitor hasn't read there. */
  unread: Record<string, number>;
  activeConversationId: string | null;
  /** The team's latest unread reply, previewed by the launcher until it's read or dismissed. */
  teaser: Message | null;
  verify: VerifyState;
  /** A conversation `showConversation` asked the chat screen to open. */
  requestedConversationId: string | null;
}

export interface IncomingMessage {
  conversationId: string;
  message: Message;
  from: string;
}

const TYPING_TTL_MS = 6000;
const AI_REPLY_TTL_MS = 60000;

const initialVerify: VerifyState = { busy: false, note: null, verifiedNow: false, closed: false, merged: null };

const initialState: OpenDeskState = {
  status: 'idle',
  error: null,
  config: null,
  session: null,
  connected: false,
  conversations: [],
  messages: {},
  typing: {},
  aiReplies: {},
  unread: {},
  activeConversationId: null,
  teaser: null,
  verify: initialVerify,
  requestedConversationId: null,
};

/**
 * The widget asks for an email before the first message, and the visitor hasn't given one. An
 * address another contact owns still counts as given.
 */
export function needsEmail(state: Pick<OpenDeskState, 'config' | 'session'>): boolean {
  const { config, session } = state;

  return config?.require_email === true && session !== null && !(session.email_collected ?? Boolean(session.contact.email));
}

let localIds = 0;

/**
 * Headless openDesk chat client: owns the visitor session, the realtime socket and the
 * conversation state. Subscribe with `subscribe` (or the React hooks) to render it.
 */
export class OpenDesk {
  readonly api: OpenDeskApi;
  private state: OpenDeskState = initialState;
  private identity: Identity = {};
  private realtime: OpenDeskRealtime | null = null;
  private bootPromise: Promise<void> | null = null;
  private readonly storage: TokenStorage;
  private readonly storageKey: string;
  private readonly teaserKey: string;
  private readonly locale: string | undefined;
  /** The id of the reply preview the visitor closed: it doesn't come back. */
  private dismissedTeaser: string | null = null;
  /** The app is in the foreground, so an open conversation is in front of the visitor. */
  private appActive = true;
  private readonly socketFactory: SocketFactory;
  private readonly sound: (() => void) | null;
  private readonly subscribers = new Set<() => void>();
  private readonly messageListeners = new Set<(incoming: IncomingMessage) => void>();
  private readonly typingTimers: Record<string, ReturnType<typeof setTimeout>> = {};
  /** Files uploaded this session, so a message can show its attachments before the server answers. */
  private readonly uploads = new Map<string, Attachment>();

  constructor(options: OpenDeskOptions) {
    this.api = new OpenDeskApi(options);
    this.storage = options.storage ?? memoryStorage();
    this.storageKey = `opendesk.visitor.${options.widgetKey}`;
    this.teaserKey = `opendesk.teaser.${options.widgetKey}`;
    this.locale = options.locale;
    this.socketFactory = options.socketFactory ?? phoenixSocketFactory;
    this.sound = options.sound ?? null;
  }

  getState = (): OpenDeskState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.subscribers.add(listener);

    return () => this.subscribers.delete(listener);
  };

  /** Called for every agent or AI reply, e.g. to show an in-app banner. */
  onMessage(listener: (incoming: IncomingMessage) => void): () => void {
    this.messageListeners.add(listener);

    return () => this.messageListeners.delete(listener);
  }

  get unreadCount(): number {
    return Object.values(this.state.unread).reduce((total, count) => total + count, 0);
  }

  /** Loads the widget config and starts (or resumes) the visitor session. Safe to call repeatedly. */
  boot(): Promise<void> {
    if (!this.bootPromise) {
      this.bootPromise = this.runBoot().catch((error: unknown) => {
        this.bootPromise = null;
        this.set({ status: 'error', error: errorMessage(error) });
        throw error;
      });
    }

    return this.bootPromise;
  }

  /**
   * Attaches the signed-in user. A different `user_id` from the one before drops the stored
   * visitor token, so one user never resumes another's conversations on a shared device.
   */
  async identify(identity: Identity): Promise<void> {
    const switchedUser = Boolean(this.identity.user_id) && this.identity.user_id !== identity.user_id;
    this.identity = { ...(switchedUser ? {} : this.identity), ...identity };

    if (switchedUser) {
      this.resetConversations();
      await this.forgetToken();
    }

    if (this.bootPromise) {
      await this.bootPromise.catch(() => undefined);
      if (this.state.status === 'ready') {
        await this.startSession();
      }
    }
  }

  /**
   * Saves the address (and name) the visitor typed in the email form, then emails them a link to
   * confirm it. The chat goes on without waiting for them to open it.
   */
  async captureEmail(email: string, name?: string): Promise<void> {
    await this.boot();
    const before = this.identity;
    this.identity = { ...this.identity, email, ...(name ? { name } : {}) };
    let session: WidgetSession;
    try {
      session = await this.authorized(() => this.api.session(this.identity));
    } catch (error) {
      this.identity = before;
      throw error;
    }
    await this.storage.setItem(this.storageKey, session.visitor_token).catch(() => undefined);
    if (session.contact.id !== this.state.session?.contact.id) {
      await this.startSession();
    } else {
      this.set({ session });
    }
    void this.requestVerification(false);
  }

  /**
   * Emails the visitor a link to confirm their address. openDesk sends one while none still
   * works, so asking twice never sends a duplicate; `resend` asks for another, within its limits.
   */
  async requestVerification(resend = false): Promise<void> {
    const { session, verify } = this.state;
    if (verify.busy || session?.verification?.status !== 'unverified') {
      return;
    }
    this.set((state) => ({ verify: { ...state.verify, busy: true, note: null } }));
    try {
      const verification = await this.authorized(() => this.api.verification(resend, this.locale));
      this.set((state) => ({
        session: state.session ? { ...state.session, verification } : state.session,
        verify: { ...state.verify, busy: false, note: resend && verification.status === 'unverified' ? 'resent' : null },
      }));
    } catch (error) {
      const wait = error instanceof OpenDeskError && error.status === 429;
      this.set((state) => ({ verify: { ...state.verify, busy: false, note: wait ? 'wait' : 'failed' } }));
    }
  }

  /** Hides the verification notice until the next launch. */
  closeVerifyNotice(): void {
    this.set((state) => ({ verify: { ...state.verify, closed: true } }));
  }

  /** Hides the reply preview by the launcher; that reply isn't previewed again. */
  dismissTeaser(): void {
    const teaser = this.state.teaser;
    if (!teaser) {
      return;
    }
    this.dismissedTeaser = teaser.id;
    this.storage.setItem(this.teaserKey, teaser.id).catch(() => undefined);
    this.set({ teaser: null });
  }

  /**
   * Asks the chat screen to open a conversation: the mounted `OpenDeskChat` switches to it, or the
   * next one to mount opens on it. For a notification tap or the launcher's reply preview.
   */
  showConversation(conversationId: string | null): void {
    this.set({ requestedConversationId: conversationId });
  }

  /**
   * Tells the client whether the app is in the foreground. `OpenDeskProvider` wires this to
   * `AppState`. A conversation counts as read only while it's open with the app in front, so the
   * team's replies aren't emailed or left unread while the visitor is looking at them.
   */
  setAppActive(active: boolean): void {
    if (active === this.appActive) {
      return;
    }
    this.appActive = active;
    const conversationId = this.state.activeConversationId;
    if (active && conversationId) {
      this.markSeen(conversationId);
    }
  }

  /** Ends the session and forgets the visitor. Call it when the user signs out. */
  async shutdown(): Promise<void> {
    this.realtime?.stop();
    this.realtime = null;
    Object.values(this.typingTimers).forEach(clearTimeout);
    await this.api.endSession().catch(() => undefined);
    await this.forgetToken();
    this.identity = {};
    this.bootPromise = null;
    this.state = { ...initialState, config: this.state.config };
    this.emitChange();
  }

  loadConversations(): Promise<Conversation[]> {
    return this.authorized(() => this.fetchConversations());
  }

  /** Marks a conversation as on screen: loads its messages and reads it. */
  async openConversation(conversationId: string): Promise<Message[]> {
    this.set((state) => ({
      activeConversationId: conversationId,
      unread: withoutKey(state.unread, conversationId),
      teaser: state.teaser?.ticket_id === conversationId ? null : state.teaser,
    }));
    const messages = await this.refreshMessages(conversationId);
    this.markSeen(conversationId);

    return messages;
  }

  closeConversation(): void {
    this.realtime?.typingDone();
    this.set({ activeConversationId: null });
  }

  async refreshMessages(conversationId: string): Promise<Message[]> {
    const messages = await this.authorized(() => this.api.messages(conversationId));
    this.applyMessages(conversationId, messages, true);

    return this.state.messages[conversationId] ?? [];
  }

  async startConversation(input: StartConversationInput): Promise<Conversation> {
    let started: { conversation: Conversation; message: Message };
    try {
      started = await this.authorized(() => this.api.startConversation(input));
    } catch (error) {
      // The widget now asks for an email: show the form instead of failing again.
      if (error instanceof OpenDeskError && error.code === 'email_required') {
        this.set((state) => ({ session: state.session ? { ...state.session, email_collected: false } : state.session }));
      }
      throw error;
    }
    const { conversation, message } = started;
    this.set((state) => ({
      conversations: [conversation, ...state.conversations.filter((c) => c.id !== conversation.id)],
      activeConversationId: conversation.id,
    }));
    if (message) {
      this.applyMessages(conversation.id, [message], false);
    }

    return conversation;
  }

  /** Sends a reply, showing it at once and swapping in the server copy when it returns. */
  async sendMessage(conversationId: string, input: SendMessageInput): Promise<Message> {
    const localId = `local-${++localIds}`;
    const local: Message = {
      id: localId,
      ticket_id: conversationId,
      kind: 'reply',
      direction: 'inbound',
      author: { type: 'contact', contact: this.state.session?.contact ?? null },
      body_text: input.body ?? '',
      body_html: '',
      attachments: (input.attachment_ids ?? []).flatMap((id) => this.uploads.get(id) ?? []),
      created_at: new Date().toISOString(),
    };
    this.applyMessages(conversationId, [local], false);
    this.realtime?.typingDone();

    try {
      const message = await this.authorized(() => this.api.sendMessage(conversationId, input));
      this.applyMessages(conversationId, [message], false, localId);
      this.touchConversation(conversationId, message);

      return message;
    } catch (error) {
      this.set((state) => ({
        messages: {
          ...state.messages,
          [conversationId]: (state.messages[conversationId] ?? []).filter((m) => m.id !== localId),
        },
      }));
      throw error;
    }
  }

  async upload(file: UploadFile): Promise<Attachment> {
    const attachment = await this.authorized(() => this.api.upload(file));
    this.uploads.set(attachment.id, attachment);

    return attachment;
  }

  typing(conversationId: string): void {
    this.realtime?.typing(conversationId);
  }

  async requestHuman(conversationId: string): Promise<void> {
    await this.authorized(() => this.api.handoff(conversationId));
    this.set((state) => ({
      conversations: state.conversations.map((c) => (c.id === conversationId ? { ...c, ai_handoff: true } : c)),
    }));
  }

  decideAction(conversationId: string, actionId: string, decision: 'confirm' | 'decline'): Promise<void> {
    return this.authorized(() => this.api.decideAction(conversationId, actionId, decision));
  }

  rateMessage(conversationId: string, messageId: string, rating: 'up' | 'down'): Promise<void> {
    return this.authorized(() => this.api.rateMessage(conversationId, messageId, rating));
  }

  private async runBoot(): Promise<void> {
    this.set({ status: 'booting', error: null });
    if (!this.api.visitorToken) {
      this.api.visitorToken = await this.storage.getItem(this.storageKey).catch(() => null);
    }
    this.dismissedTeaser = await this.storage.getItem(this.teaserKey).catch(() => null);
    const config = await this.api.config();
    this.set({ config });
    await this.startSession();
    this.set({ status: 'ready' });
  }

  private async startSession(): Promise<void> {
    const session = await this.openSession();
    // Replies that came while the visitor was away: counted on the launcher, the newest previewed.
    const latest = session.unread_latest ?? null;
    this.set((state) => ({
      session,
      error: null,
      teaser:
        latest && latest.id !== this.dismissedTeaser && latest.ticket_id !== state.activeConversationId ? latest : state.teaser,
    }));

    this.realtime?.stop();
    this.realtime = new OpenDeskRealtime(
      this.socketFactory,
      session.gateway_url,
      session.ws_token,
      session.contact.id,
      async () => (await this.openSession()).ws_token,
      {
        onEvent: (event) => this.onRealtimeEvent(event),
        onLive: (event) => this.onLiveEvent(event),
        onTyping: (event) => this.onAgentTyping(event.ticket_id, event.user?.name || 'Support'),
        onStatus: (connected) => this.set({ connected }),
        onReconnect: () => void this.catchUp(),
        sendTyping: (conversationId) => this.api.typing(conversationId),
      },
    );
    this.realtime.start();

    await this.fetchConversations();
  }

  /** Loads the list; openDesk's unread counts replace the ones kept here, except for the open conversation. */
  private async fetchConversations(): Promise<Conversation[]> {
    const conversations = await this.api.conversations();
    conversations.sort((a, b) => Date.parse(b.last_message_at) - Date.parse(a.last_message_at));
    this.set((state) => {
      const unread = { ...state.unread };
      for (const conversation of conversations) {
        if (conversation.id === state.activeConversationId || conversation.unread === 0) {
          delete unread[conversation.id];
        } else if (typeof conversation.unread === 'number') {
          unread[conversation.id] = conversation.unread;
        }
      }
      const teaser = state.teaser;
      const teaserRead = teaser !== null && conversations.some((c) => c.id === teaser.ticket_id && c.unread === 0);

      return { conversations, unread, teaser: teaserRead ? null : teaser };
    });

    return conversations;
  }

  /**
   * Reads a conversation the visitor has in front of them: open, with the app in the foreground.
   * openDesk then neither emails its replies nor counts them unread. Loading messages alone never
   * reads it.
   */
  private markSeen(conversationId: string): void {
    if (this.state.activeConversationId !== conversationId || !this.appActive) {
      return;
    }
    this.set((state) => ({
      unread: withoutKey(state.unread, conversationId),
      conversations: state.conversations.some((c) => c.id === conversationId && c.unread)
        ? state.conversations.map((c) => (c.id === conversationId ? { ...c, unread: 0 } : c))
        : state.conversations,
      teaser: state.teaser?.ticket_id === conversationId ? null : state.teaser,
    }));
    this.api.markSeen(conversationId).catch(() => undefined);
  }

  /** Resumes the stored session; a revoked or expired token falls back to a new one. */
  private async openSession(): Promise<WidgetSession> {
    let session: WidgetSession;
    try {
      session = await this.api.session(this.identity);
    } catch (error) {
      if (!(error instanceof OpenDeskError) || !this.api.visitorToken || error.status < 400 || error.status >= 500) {
        throw error;
      }
      this.api.visitorToken = null;
      session = await this.api.session(this.identity);
    }
    await this.storage.setItem(this.storageKey, session.visitor_token).catch(() => undefined);

    return session;
  }

  /** Runs a visitor request, re-opening the session once if the token was revoked. */
  private async authorized<T>(request: () => Promise<T>): Promise<T> {
    await this.boot();
    try {
      return await request();
    } catch (error) {
      if (!(error instanceof OpenDeskError) || !error.isUnauthorized) {
        throw error;
      }
      this.api.visitorToken = null;
      await this.startSession();

      return request();
    }
  }

  private async catchUp(): Promise<void> {
    await this.loadConversations().catch(() => undefined);
    const active = this.state.activeConversationId;
    if (active) {
      await this.refreshMessages(active).catch(() => undefined);
    }
  }

  private onRealtimeEvent(event: RealtimeEvent): void {
    const conversationId = event.data.ticket_id ?? event.data.message?.ticket_id;

    if (event.type === 'contact.verified') {
      void this.onVerified(event.data);

      return;
    }

    // A reply the team took back (deleted, or turned into a note) leaves the conversation.
    if (event.type === 'message.withdrawn') {
      const messageId = event.data.message_id;
      if (conversationId && messageId) {
        this.set((state) => ({
          messages: {
            ...state.messages,
            [conversationId]: (state.messages[conversationId] ?? []).filter((m) => m.id !== messageId),
          },
          teaser: state.teaser?.id === messageId ? null : state.teaser,
        }));
      }

      return;
    }

    if (event.type !== 'message.created' && event.type !== 'message.updated') {
      return;
    }

    const message = event.data.message;
    if (!message || !conversationId || message.kind === 'note') {
      return;
    }

    this.applyMessages(conversationId, [message], false);
    if (event.type === 'message.updated') {
      return;
    }

    if (this.state.conversations.some((c) => c.id === conversationId)) {
      this.touchConversation(conversationId, message);
    } else {
      void this.loadConversations().catch(() => undefined);
    }

    if (message.direction !== 'outbound') {
      return;
    }

    this.clearTyping(conversationId);
    if (this.state.activeConversationId === conversationId) {
      // Read on screen; with the app in the background it's read when the visitor comes back.
      this.markSeen(conversationId);
      if (!this.appActive) {
        this.playSound();
      }
    } else {
      this.set((state) => ({
        unread: { ...state.unread, [conversationId]: (state.unread[conversationId] ?? 0) + 1 },
        teaser: message.id === this.dismissedTeaser ? state.teaser : message,
      }));
      this.playSound();
    }

    const from = senderName(message, this.state.config);
    this.messageListeners.forEach((listener) => {
      try {
        listener({ conversationId, message, from });
      } catch {
        // A listener's failure must not break the stream.
      }
    });
  }

  /** The widget's sound setting decides, as on the web; the app decides what plays. */
  private playSound(): void {
    if (!this.sound || this.state.config?.sound !== true) {
      return;
    }
    try {
      this.sound();
    } catch {
      // A sound that fails must not break the stream.
    }
  }

  private onLiveEvent(event: LiveEvent): void {
    const { reply_id: replyId, ticket_id: conversationId } = event.data;
    if (typeof replyId !== 'string' || typeof conversationId !== 'string') {
      return;
    }

    const now = Date.now();
    this.set((state) => {
      const replies = pruneReplies(state.aiReplies, now);
      const current: AIReply = replies[replyId] ?? {
        id: replyId,
        conversationId,
        text: '',
        phase: 'typing',
        tools: [],
        bot: null,
        messageId: null,
        handoff: false,
        actionId: null,
        updatedAt: now,
      };

      switch (event.type) {
        case 'ai.reply.started':
          return { aiReplies: { ...replies, [replyId]: { ...current, bot: event.data.bot ?? current.bot, updatedAt: now } } };
        case 'ai.reply.delta':
          if (!event.data.text) {
            return {};
          }

          return {
            aiReplies: {
              ...replies,
              [replyId]: { ...current, text: current.text + event.data.text, phase: 'streaming', updatedAt: now },
            },
          };
        case 'ai.reply.tool': {
          const name = event.data.tool;
          if (!name) {
            return {};
          }
          const status = event.data.status === 'done' || event.data.status === 'error' ? event.data.status : 'running';
          const tools = [...current.tools];
          const running = tools.map((t) => t.name === name && t.status === 'running').lastIndexOf(true);
          if (running >= 0) {
            tools[running] = { name, status };
          } else {
            tools.push({ name, status });
          }

          return { aiReplies: { ...replies, [replyId]: { ...current, tools, updatedAt: now } } };
        }
        case 'ai.reply.ended': {
          const messageId = event.data.message_id || null;
          const landed =
            !messageId || (state.messages[conversationId] ?? []).some((m) => m.id === messageId);
          if (landed) {
            return { aiReplies: withoutKey(replies, replyId) };
          }

          return {
            aiReplies: {
              ...replies,
              [replyId]: {
                ...current,
                phase: 'done',
                tools: current.tools.map((t) => (t.status === 'running' ? { ...t, status: 'done' as const } : t)),
                messageId,
                handoff: event.data.handoff === true,
                actionId: event.data.action_id ?? null,
                updatedAt: now,
              },
            },
          };
        }
        default:
          return {};
      }
    });
  }

  /**
   * `contact.verified`: the visitor opened their link, on this device or another. With `merged`,
   * the address was another contact's, so the visitor's contact merged into that one and their
   * session ended: this device never reads that contact's conversations, since typing an address
   * proves nothing about who typed it. The chat starts over as a new visitor and says where the
   * conversation went.
   */
  private async onVerified(data: RealtimeEvent['data']): Promise<void> {
    const session = this.state.session;
    const status = (data.verification as { status?: unknown } | undefined)?.status;
    if (!session || data.contact_id !== session.contact.id || status !== 'verified') {
      return;
    }

    if (data.merged === true) {
      const email = session.verification?.email ?? session.contact.email ?? '';
      const { email: _email, name: _name, ...rest } = this.identity;
      this.identity = rest;
      this.resetConversations();
      await this.forgetToken();
      this.set({ verify: { ...initialVerify, merged: email } });
      try {
        await this.startSession();
      } catch (error) {
        this.set({ error: errorMessage(error) });
      }

      return;
    }

    const was = session.verification?.status;
    this.set((state) => ({
      session: state.session
        ? { ...state.session, verification: { status: 'verified', email: null, sent_at: null, resend_at: null } satisfies Verification }
        : state.session,
      verify: { ...state.verify, busy: false, note: null, verifiedNow: was === 'unverified' || state.verify.verifiedNow },
    }));
  }

  private onAgentTyping(conversationId: string, name: string): void {
    this.set((state) => ({ typing: { ...state.typing, [conversationId]: name } }));
    clearTimeout(this.typingTimers[conversationId]);
    this.typingTimers[conversationId] = setTimeout(() => this.clearTyping(conversationId), TYPING_TTL_MS);
  }

  private clearTyping(conversationId: string): void {
    clearTimeout(this.typingTimers[conversationId]);
    delete this.typingTimers[conversationId];
    if (conversationId in this.state.typing) {
      this.set((state) => ({ typing: withoutKey(state.typing, conversationId) }));
    }
  }

  /**
   * Merges messages by id in time order; `replace` makes the list exactly the server's copy.
   * A stored message takes over the render key of the optimistic copy (`replacesLocalId`, or
   * a pending copy with the same text) or of the AI stream it finishes, so its row never remounts.
   */
  private applyMessages(conversationId: string, incoming: Message[], replace: boolean, replacesLocalId?: string): void {
    this.set((state) => {
      const existing = state.messages[conversationId] ?? [];
      const existingById = new Map(existing.map((m) => [m.id, m]));
      const pending = existing.filter((m) => m.id.startsWith('local-'));
      const usedLocalIds = new Set<string>();
      const finishedReplyIds = new Set<string>();

      const keyed = incoming.map((message): Message => {
        if (message.client_id) {
          return message;
        }
        const previous = existingById.get(message.id);
        if (previous?.client_id) {
          return { ...message, client_id: previous.client_id };
        }
        if (message.direction === 'inbound' && !message.id.startsWith('local-')) {
          const local =
            pending.find((m) => m.id === replacesLocalId) ??
            pending.find((m) => !usedLocalIds.has(m.id) && (m.body_text ?? '') === (message.body_text ?? ''));
          if (local) {
            usedLocalIds.add(local.id);

            return { ...message, client_id: local.client_id ?? local.id };
          }
        }
        if (message.ai && message.direction === 'outbound') {
          const reply = Object.values(state.aiReplies).find(
            (r) =>
              !finishedReplyIds.has(r.id) &&
              (r.messageId === message.id || (r.conversationId === conversationId && r.phase !== 'done')),
          );
          if (reply) {
            finishedReplyIds.add(reply.id);

            return { ...message, client_id: `ai-${reply.id}` };
          }
        }

        return message;
      });

      const base = (replace ? pending : existing).filter((m) => !usedLocalIds.has(m.id));
      const byId = new Map(base.map((m) => [m.id, m]));
      keyed.forEach((m) => byId.set(m.id, m));
      const merged = [...byId.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));

      const landedIds = new Set(incoming.map((m) => m.id));
      const aiReplies = Object.fromEntries(
        Object.entries(state.aiReplies).filter(
          ([id, reply]) => !finishedReplyIds.has(id) && !(reply.messageId && landedIds.has(reply.messageId)),
        ),
      );

      return { messages: { ...state.messages, [conversationId]: merged }, aiReplies };
    });
  }

  private touchConversation(conversationId: string, message: Message): void {
    this.set((state) => {
      const conversation = state.conversations.find((c) => c.id === conversationId);
      if (!conversation) {
        return {};
      }

      return {
        conversations: [
          {
            ...conversation,
            last_message_at: message.created_at,
            last_message_preview: previewOf(message),
          },
          ...state.conversations.filter((c) => c.id !== conversationId),
        ],
      };
    });
  }

  private resetConversations(): void {
    this.realtime?.stop();
    this.realtime = null;
    this.set({
      session: null,
      connected: false,
      conversations: [],
      messages: {},
      typing: {},
      aiReplies: {},
      unread: {},
      activeConversationId: null,
      teaser: null,
      verify: initialVerify,
    });
  }

  private async forgetToken(): Promise<void> {
    this.api.visitorToken = null;
    await this.storage.removeItem(this.storageKey).catch(() => undefined);
  }

  private set(patch: Partial<OpenDeskState> | ((state: OpenDeskState) => Partial<OpenDeskState>)): void {
    const next = typeof patch === 'function' ? patch(this.state) : patch;
    if (Object.keys(next).length === 0) {
      return;
    }
    this.state = { ...this.state, ...next };
    this.emitChange();
  }

  private emitChange(): void {
    this.subscribers.forEach((listener) => listener());
  }
}

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) {
    return record;
  }
  const copy = { ...record };
  delete copy[key];

  return copy;
}

/** Who a reply is from, as the visitor sees it. */
export function senderName(message: Message, config: WidgetConfig | null): string {
  const { user, bot } = message.author;
  if (user?.name) {
    return user.name;
  }
  if (message.ai) {
    return bot?.name || config?.bot?.name || 'AI';
  }

  return bot?.name || config?.workspace_name || 'Support';
}

function pruneReplies(replies: Record<string, AIReply>, now: number): Record<string, AIReply> {
  return Object.fromEntries(Object.entries(replies).filter(([, reply]) => now - reply.updatedAt < AI_REPLY_TTL_MS));
}

/** A list preview for a message; an attachment-only message shows its file names. */
function previewOf(message: Message): string {
  const text = (message.body_text ?? '').trim();

  return (text || (message.attachments ?? []).map((a) => a.filename).join(', ')).slice(0, 140);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Support is unavailable right now';
}
