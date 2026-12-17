import type { BotMention } from './contracts.ts';

export function resolveMentions(
  text: string,
  bots: { id: string; name: string }[],
  selected: BotMention[] = [],
) {
  const names = [...bots].sort((a, b) => b.name.length - a.name.length);
  const pinned = new Map(selected.map((item) => [item.offset, item]));
  const result: BotMention[] = [];
  const tokens =
    /(?:^|\n)[ \t]{0,3}```[^\n]*\n[\s\S]*?(?:\n[ \t]{0,3}```[ \t]*(?=\n|$)|$)|(?:^|\n)[ \t]{0,3}~~~[^\n]*\n[\s\S]*?(?:\n[ \t]{0,3}~~~[ \t]*(?=\n|$)|$)|\\\\|\\[`[]|(`+)[^\n]*?\1|\[(?:\\.|[^\]\n])*\]\([^)\s\n]*\)|@/gu;
  for (let token = tokens.exec(text); token && result.length < 100; token = tokens.exec(text)) {
    if (token[0] !== '@') continue;
    const offset = token.index;
    const pin = pinned.get(offset);
    if (!pin && offset > 0 && /[\p{L}\p{N}_@/]$/u.test(text.slice(Math.max(0, offset - 2), offset)))
      continue;
    const match = pin
      ? names.find((b) => b.id === pin.botId)
      : names.find((b) => {
          const end = offset + 1 + b.name.length;
          return (
            text.slice(offset + 1, end).toLowerCase() === b.name.toLowerCase() &&
            !/^[\p{L}\p{N}_]/u.test(text.slice(end, end + 2))
          );
        });
    if (!match) continue;
    const name = pin?.name ?? text.slice(offset + 1, offset + 1 + match.name.length);
    if (!text.startsWith(name, offset + 1)) continue;
    result.push(pin ?? { botId: match.id, name, offset });
    tokens.lastIndex += name.length;
  }
  return result;
}
