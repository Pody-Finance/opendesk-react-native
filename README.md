# opendesk-react-native

React Native SDK for [openDesk](https://opendesk.sh) live chat. It uses the same visitor API and realtime gateway as openDesk's web widget (`/widget/v1.js`), with no WebView:

- `OpenDesk`: a headless client for the session, conversations, messages, attachments, AI streaming, handoff, unread counts and email verification
- `OpenDeskProvider` and hooks: `useConversations`, `useConversation`, `useUnreadCount` and `useOpenDeskState`
- `OpenDeskChat` and `OpenDeskLauncher`: drop-in UI that mirrors the web widget, including its email form and verification notice, the reply preview by the launcher, and short links in replies. It reads the brand colour, radius, theme, bot, team and copy from your widget's settings, and is built only from React Native core components.

## Install

```bash
npm install opendesk-react-native expo-secure-store
```

## Set up

```tsx
import * as SecureStore from 'expo-secure-store';
import { OpenDesk, OpenDeskProvider, secureStoreStorage } from 'opendesk-react-native';

export const support = new OpenDesk({
  baseUrl: 'https://desk.example.com', // your openDesk origin (https://app.opendesk.sh on cloud)
  widgetKey: 'wk_…', // Settings → Brands and widgets → Chat widgets
  storage: secureStoreStorage(SecureStore), // keeps the visitor's conversations across launches
});

export function App() {
  const identity = useSupportIdentity(); // see below
  return (
    <OpenDeskProvider client={support} identity={identity}>
      <Navigation />
    </OpenDeskProvider>
  );
}
```

## Where the visitor token is kept

The SDK stores one value: the visitor token (`od_vis_…`). It is a bearer credential, so anyone holding it can read that visitor's conversations and post as them. Keep it in the iOS Keychain or Android Keystore with one of the two adapters. Each adapter takes the native module as an argument, so the SDK itself depends on neither:

| Your app uses | Install | Pass as `storage` |
| --- | --- | --- |
| Expo | `npx expo install expo-secure-store` | `secureStoreStorage(SecureStore)` (`import * as SecureStore from 'expo-secure-store'`) |
| Bare React Native | `npm install react-native-keychain`, then `pod install` | `keychainStorage(Keychain)` (`import * as Keychain from 'react-native-keychain'`) |

Both adapters store the token as *after first unlock, this device only*. It's readable in the background after the first unlock, and it's left out of iCloud and device-transfer backups.

Leave `storage` out and the token lives in memory only, so every launch starts a new visitor. Any `{ getItem, setItem, removeItem }` object also works. AsyncStorage fits that shape, but it writes plain text, so don't use it for this.

## Reply sound

The SDK can play the web widget's reply chime when an agent or AI replies in a conversation the visitor doesn't have open. It follows the widget's **Sound** setting in openDesk, the same as on the web. Install `expo-audio` and pass it in:

```tsx
// npx expo install expo-audio
import * as ExpoAudio from 'expo-audio';
import { expoAudioSound } from 'opendesk-react-native';

export const support = new OpenDesk({
  // …
  sound: expoAudioSound(ExpoAudio), // or expoAudioSound(ExpoAudio, { volume: 0.5 })
});
```

The chime ships with the package (`assets/chime.wav`). The SDK leaves your app's audio mode alone; under expo-audio's default the chime mixes with other audio rather than pausing it. To play something else, pass any function as `sound`. Leave `sound` out for no sound.

## Identify the signed-in user

To attach chats to a known contact, pass `{ user_id, user_hash, email, name }` as `identity`. `user_hash` is `hex(HMAC-SHA256(widget_secret, user_id))`, as described in [Identity verification](https://docs.opendesk.sh/guides/live-chat/identity-verification/). Compute it on your server, never in the app, and serve it from an authenticated endpoint of your own:

```tsx
function useSupportIdentity() {
  const { user } = useAuth();
  const [identity, setIdentity] = useState<Identity | null>(null);

  useEffect(() => {
    if (!user) return setIdentity(null);
    // Your backend returns { user_id, user_hash, email, name } for the signed-in user.
    fetchMySupportIdentity().then(setIdentity).catch(() => {});
  }, [user?.id]);

  return identity;
}
```

When the user signs out, pass `null` (or call `support.shutdown()`) so the next person on the device never sees their conversations. If a different `user_id` signs in, the SDK drops the previous visitor by itself. Leave `identity` undefined for anonymous chat.

A verified identity can also carry the user's account and contact fields, the same as the web widget's `identify` and `update`:

```ts
{
  user_id, user_hash, email, name,
  company: { id: 'acct_123' }, // your own id for their account: links the contact to the company with that external id
  fields: { widget_plan: 'pro' }, // contact custom fields; only keys that start with widget_ are set
}
```

Both need a valid `user_hash`, and openDesk never creates or renames a company from them. Pass a new `identity` object when a value changes; the provider sends it again on the same session.

## Email and verification

If the widget has **Require email** on, an anonymous visitor starts a session as usual and `OpenDeskChat` asks for their email (and name) before the first message. openDesk then emails them a link to confirm the address. The chat goes on while they haven't opened it, with a notice that says where the link went and lets them resend it. When they open the link, on the phone or anywhere else, the notice says the address is confirmed. If the address belongs to another contact, the chat moves to that contact, this device starts over as a new visitor, and the home screen says where the conversation went.

The email is written in the language you pass as `locale` (`new OpenDesk({ …, locale: 'fr' })`). Without it, openDesk uses the brand's language, then the workspace's, then English.

A signed-in user with a valid `user_hash` is verified already, and is never asked.

In your own UI:

```tsx
import { needsEmail } from 'opendesk-react-native';

const mustAsk = useOpenDeskState(needsEmail);
await client.captureEmail(email, name); // saves it and sends the link
await client.requestVerification(true); // "Resend email"; a 429 sets state.verify.note to 'wait'
const verification = useOpenDeskState((state) => state.session?.verification); // { status, email, sent_at, resend_at }
const notice = useOpenDeskState((state) => state.verify); // { busy, note, verifiedNow, closed, merged }
```

## Show the chat

```tsx
import * as DocumentPicker from 'expo-document-picker';
import { OpenDeskChat, OpenDeskLauncher } from 'opendesk-react-native';

<OpenDeskChat
  onClose={() => navigation.goBack()}
  pickAttachment={async () => {
    const result = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf'] });
    const file = result.assets?.[0];
    return file ? { uri: file.uri, name: file.name, type: file.mimeType ?? 'application/octet-stream', size: file.size } : null;
  }}
/>

<OpenDeskLauncher onPress={() => navigation.navigate('Support')} style={{ position: 'absolute', right: 20, bottom: 20 }} />
```

The launcher shows the number of unread replies, and previews the team's latest one above itself, as the web widget does. A tap on the preview calls `onPress` and opens the chat on that conversation; its close button hides that reply's preview for good. Pass `teaser={false}` to turn the preview off, and `strings` to translate it.

Unread counts come from openDesk, so they're still there after a relaunch. A conversation is read only while it's open on screen with the app in the foreground: openDesk then neither counts its replies unread nor emails them. `OpenDeskProvider` follows `AppState` for this; without the provider, call `support.setAppActive(state === 'active')` yourself.

To open a conversation from a notification tap, call `support.showConversation(conversationId)` and show the chat: `OpenDeskChat` opens on it, or switches to it if it's already on screen.

`OpenDeskChat` also takes these props:

- `theme`: `'light' | 'dark' | 'auto'`, which overrides the widget setting
- `accentColor`
- `strings`: replaces any of the built-in English copy (`defaultStrings` lists every key)
- `initialConversationId`
- `keyboardVerticalOffset`: extra space between the composer and the keyboard (see below)

The chat keeps its composer above the keyboard by measuring where it sits on screen, so it needs no offset under a navigation header. Two cases it can't measure past:

- **React Native's `<Modal>` on Android** is a separate window that gets no keyboard events, so the composer stays under the keyboard. Show the chat as a screen, or as a full-screen view over your app, instead.
- **An iOS page sheet** (`presentationStyle="pageSheet"`, or a sheet-style navigation modal) starts below the top of the screen. Pass the sheet's distance from the top as `keyboardVerticalOffset`, or present it full screen.

The home screen lists the three latest conversations. **See older conversations** opens the full list, with a search box that matches a conversation's subject and last message. Replies keep their formatting (paragraphs, headings, lists, bold, italic, code, quotes), and their links can be tapped, as on the web. An AI answer's sources show as chips under it. Web addresses and emails written out as text become links too, with short labels in replies (`example.com/orders/1042/tracking`) and in full in the visitor's own messages. A reply an API key writes as one of your bots shows that bot's face and name, with the AI pill.

Tapping an attached image opens it inside the chat. On Android, the back button closes it.

For an in-app banner while the chat is closed, use `support.onMessage(({ conversationId, from, message }) => …)`.

## Build your own UI

```tsx
const { conversations } = useConversations();
const { messages, aiReplies, typing } = useConversation(conversationId); // marks it read while mounted
const client = useOpenDesk();

await client.startConversation({ body, topic_id });
await client.sendMessage(conversationId, { body, attachment_ids });
const attachment = await client.upload({ uri, name, type }); // or a File/Blob on the web
client.typing(conversationId); // throttled to one request every 3s
await client.captureEmail(email, name);
client.showConversation(conversationId);
await client.requestHuman(conversationId); // after an AI answer
await client.decideAction(conversationId, actionId, 'confirm');
await client.rateMessage(conversationId, messageId, 'up');
```

Render messages with `message.client_id ?? message.id` as the key. That keeps a bubble mounted when its optimistic copy or streamed AI answer is replaced by the stored message.

Draw a team or AI reply from `message.body_html`, not `body_text`. openDesk makes `body_text` by stripping the HTML's tags, so a link written with words ("see our returns policy") keeps its words and loses its address. `parseHtml(message.body_html, message.ai)` turns the HTML into paragraphs, headings, lists, quotes and code made of inlines, with a `link` inline (and its `href`) for each link. `parseMarkdown(reply.text, true)` does the same for an AI answer that is still streaming, and `parseText(message.body_text)` for the visitor's own message. `extractSources(blocks)` splits an AI answer's trailing list of links into sources. `<RichText blocks={blocks} textStyle={…} codeBackground={…} quoteColor={…} mono={…} />` draws the blocks with tappable links.

`searchConversations(conversations, query)` keeps the conversations whose subject or last message contain every word of the query, ignoring case and accents. `state.teaser` is the latest unread reply, and `client.dismissTeaser()` hides it.

## Preview

```bash
npm run example
```

This runs `OpenDeskChat` in the browser on port 8774, through react-native-web, against a mock openDesk (`example/mockDesk.ts`). The mock covers the email form and verification (including the move to another contact), AI streaming, tool checks, an AI action to confirm, agent typing, handoff, attachments, short links, a reply from an API key's bot, older conversations and search, and unread badges with the launcher's reply preview. It needs no server. The preview starts as an anonymous visitor; open it with `?signed-in` to chat as an identified user.

## Notes

- Realtime uses Phoenix Channels (the `phoenix` package, 1.8+) on `<gateway_url>` and the topic `contact:<wid>:<contact_id>`. The 5-minute `ws_token` goes in Phoenix's `authToken` (the `Sec-WebSocket-Protocol` header; the gateway refuses it in the URL), is refreshed before every reconnect, and missed messages are re-fetched over REST after a drop.
- The visitor's typing goes to `POST /v1/widget/conversations/{id}/typing`. The gateway ignores typing pushed on the socket.
- If **Allowed sites** is set on the widget, openDesk checks the `Origin` header. Native requests send none, so check that your app can still reach the API.
- The widget API has no push notifications for replies sent while the app is closed. Use openDesk webhooks (`message.created`) to your backend for those.

## License

MIT
