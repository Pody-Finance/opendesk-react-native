import { Fragment } from 'react';
import { Linking, StyleSheet, Text, View, type TextStyle } from 'react-native';
import type { Block, Inline } from './rich';

interface RichTextProps {
  blocks: Block[];
  /** The bubble's text style; colour and size carry into every block. */
  textStyle: TextStyle;
  /** Fill behind inline code and code blocks. */
  codeBackground: string;
  /** Rule beside quotes. */
  quoteColor: string;
  mono: string;
}

/** Renders parsed message blocks like the widget's `.msg`: paragraphs, lists, quotes, code and underlined links. */
export function RichText({ blocks, textStyle, codeBackground, quoteColor, mono }: RichTextProps) {
  const color = textStyle.color;

  return (
    <View style={styles.blocks}>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case 'paragraph':
            return (
              <Text key={index} style={textStyle}>
                <Inlines inlines={block.inlines} codeStyle={{ fontFamily: mono, backgroundColor: codeBackground }} />
              </Text>
            );
          case 'heading':
            return (
              <Text key={index} style={[textStyle, styles.bold]}>
                <Inlines inlines={block.inlines} codeStyle={{ fontFamily: mono, backgroundColor: codeBackground }} />
              </Text>
            );
          case 'quote':
            return (
              <View key={index} style={[styles.quote, { borderLeftColor: quoteColor }]}>
                <Text style={[textStyle, styles.quoteText]}>
                  <Inlines inlines={block.inlines} codeStyle={{ fontFamily: mono, backgroundColor: codeBackground }} />
                </Text>
              </View>
            );
          case 'code':
            return (
              <View key={index} style={[styles.pre, { backgroundColor: codeBackground }]}>
                <Text style={[textStyle, styles.preText, { fontFamily: mono }]}>{block.text}</Text>
              </View>
            );
          case 'list':
            return (
              <View key={index} style={styles.list}>
                {block.items.map((item, itemIndex) => (
                  <View key={itemIndex} style={styles.item}>
                    <Text style={[textStyle, styles.marker, { color }]}>{block.ordered ? `${itemIndex + 1}.` : '•'}</Text>
                    <Text style={[textStyle, styles.itemText]}>
                      <Inlines inlines={item} codeStyle={{ fontFamily: mono, backgroundColor: codeBackground }} />
                    </Text>
                  </View>
                ))}
              </View>
            );
        }
      })}
    </View>
  );
}

function Inlines({ inlines, codeStyle }: { inlines: Inline[]; codeStyle: TextStyle }) {
  return (
    <>
      {inlines.map((inline, index) => {
        switch (inline.kind) {
          case 'text':
            return <Fragment key={index}>{inline.text}</Fragment>;
          case 'break':
            return <Fragment key={index}>{'\n'}</Fragment>;
          case 'bold':
            return (
              <Text key={index} style={styles.bold}>
                <Inlines inlines={inline.children} codeStyle={codeStyle} />
              </Text>
            );
          case 'italic':
            return (
              <Text key={index} style={styles.italic}>
                <Inlines inlines={inline.children} codeStyle={codeStyle} />
              </Text>
            );
          case 'code':
            return (
              <Text key={index} style={[styles.code, codeStyle]}>
                {inline.text}
              </Text>
            );
          case 'link':
            return (
              <Text
                key={index}
                accessibilityRole="link"
                onPress={() => {
                  Linking.openURL(inline.href).catch(() => undefined);
                }}
                style={styles.link}
              >
                <Inlines inlines={inline.children} codeStyle={codeStyle} />
              </Text>
            );
        }
      })}
    </>
  );
}

const styles = StyleSheet.create({
  blocks: { gap: 6 },
  bold: { fontWeight: '600' },
  italic: { fontStyle: 'italic' },
  link: { textDecorationLine: 'underline', fontWeight: '500' },
  code: { fontSize: 12 },
  pre: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 },
  preText: { fontSize: 12, lineHeight: 17 },
  quote: { borderLeftWidth: 2, paddingLeft: 8 },
  quoteText: { opacity: 0.8 },
  list: { gap: 2 },
  item: { flexDirection: 'row' },
  marker: { minWidth: 16, paddingRight: 4 },
  itemText: { flex: 1 },
});
