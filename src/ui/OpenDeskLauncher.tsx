import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, useColorScheme, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { senderName } from '../client';
import { useOpenDesk, useOpenDeskState, useUnreadCount } from '../react';
import type { Message } from '../types';
import { ChatIcon, CloseIcon } from './icons';
import { defaultStrings, format, type ChatStrings } from './strings';
import { makeTheme, type ChatTheme } from './theme';

export interface OpenDeskLauncherProps {
  /** Opens the chat. A tap on the reply preview calls it too, after asking the chat to open that conversation. */
  onPress: () => void;
  /** Shows the close icon instead of the chat bubble. */
  open?: boolean;
  accentColor?: string;
  accessibilityLabel?: string;
  /**
   * Shows the team's latest unread reply above the launcher, as the web widget does, with a button
   * to dismiss it. On by default.
   */
  teaser?: boolean;
  /** Replaces any of the built-in English strings the launcher and its preview use. */
  strings?: Partial<ChatStrings>;
  /** Position it yourself, e.g. `{ position: 'absolute', right: 20, bottom: 20 }`. */
  style?: StyleProp<ViewStyle>;
}

/** The web widget's launcher button: brand colour, rounded square, unread badge and reply preview. */
export function OpenDeskLauncher({
  onPress,
  open = false,
  accentColor,
  accessibilityLabel,
  teaser: showTeaser = true,
  strings: stringOverrides,
  style,
}: OpenDeskLauncherProps) {
  const config = useOpenDeskState((state) => state.config);
  const teaser = useOpenDeskState((state) => state.teaser);
  const unread = useUnreadCount();
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const theme = useMemo(() => makeTheme(config, config?.theme === 'light' || config?.theme === 'dark' ? config.theme : scheme, accentColor), [accentColor, config, scheme]);
  const strings = useMemo(() => ({ ...defaultStrings, ...stringOverrides }), [stringOverrides]);
  const radius = { square: 10, soft: 16, round: 27 }[config?.radius ?? 'soft'] ?? 16;
  const label =
    accessibilityLabel ?? (open ? strings.closeChat : unread > 0 ? format(strings.openChatUnread, { count: unread }) : strings.openChat);
  const left = config?.position === 'left';

  return (
    <View pointerEvents="box-none" style={[styles.wrap, left && styles.wrapLeft, style]}>
      {showTeaser && !open && teaser ? <Teaser message={teaser} theme={theme} strings={strings} onOpen={onPress} /> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => onPress()}
        style={({ pressed }) => [styles.launcher, { backgroundColor: theme.accent, borderRadius: radius }, pressed && styles.pressed]}
      >
        {open ? <CloseIcon color={theme.accentFg} size={22} /> : <ChatIcon color={theme.accentFg} size={24} />}
        {!open && unread > 0 ? (
          <View style={[styles.badge, left && styles.badgeLeft, { backgroundColor: theme.danger, borderColor: theme.bg }]}>
            <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

/** The team's latest unread reply, above the closed launcher: a tap opens its conversation. */
function Teaser({ message, theme, strings, onOpen }: { message: Message; theme: ChatTheme; strings: ChatStrings; onOpen: () => void }) {
  const client = useOpenDesk();
  const config = useOpenDeskState((state) => state.config);
  const who = senderName(message, config);
  const text = (message.body_text || message.body_html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const radius = { square: 4, soft: 10, round: 16 }[config?.radius ?? 'soft'] ?? 10;
  const { width } = useWindowDimensions();

  return (
    <View style={[styles.teaser, { backgroundColor: theme.bg, borderRadius: radius, maxWidth: width - 40 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={format(strings.newMessage, { name: who, text: text.slice(0, 200) })}
        onPress={() => {
          client.showConversation(message.ticket_id);
          onOpen();
        }}
        style={({ pressed }) => [styles.teaserMain, { borderRadius: radius }, pressed && { backgroundColor: theme.bg3 }]}
      >
        <Text style={[styles.teaserWho, { color: theme.fg2 }]} numberOfLines={1}>
          {who}
        </Text>
        <Text style={[styles.teaserText, { color: theme.fg }]} numberOfLines={2}>
          {text || strings.conversation}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={strings.dismiss}
        onPress={() => client.dismissTeaser()}
        hitSlop={6}
        style={({ pressed }) => [styles.teaserX, { borderRadius: Math.min(radius, 8) }, pressed && { backgroundColor: theme.bg2 }]}
      >
        <CloseIcon color={theme.fg4} size={14} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'flex-end' },
  wrapLeft: { alignItems: 'flex-start' },
  launcher: {
    width: 54,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.3,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  pressed: { transform: [{ scale: 0.96 }] },
  badge: {
    position: 'absolute',
    top: -5,
    right: -5,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeLeft: { right: undefined, left: -5 },
  badgeText: { color: '#ffffff', fontSize: 11, fontWeight: '600' },
  teaser: {
    width: 280,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    shadowColor: '#000000',
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  teaserMain: { flex: 1, minWidth: 0, gap: 2, paddingTop: 12, paddingBottom: 12, paddingLeft: 14, paddingRight: 4 },
  teaserWho: { fontSize: 12, fontWeight: '600' },
  teaserText: { fontSize: 13, lineHeight: 18 },
  teaserX: { width: 28, height: 28, marginTop: 6, marginRight: 6, alignItems: 'center', justifyContent: 'center' },
});
