const pairs: [string, string][] = [
  ['👍', 'THUMBSUP'],
  ['👎', 'ThumbsDown'],
  ['👌', 'OK'],
  ['💪', 'MUSCLE'],
  ['👏', 'APPLAUSE'],
  ['🙏', 'THANKS'],
  ['🤝', 'SHAKE'],
  ['👋', 'WAVE'],
  ['🙂', 'SMILE'],
  ['😊', 'JOYFUL'],
  ['😂', 'LOL'],
  ['😆', 'LAUGH'],
  ['🥰', 'LOVE'],
  ['😜', 'WINK'],
  ['🤔', 'THINKING'],
  ['😭', 'SOB'],
  ['🤩', 'WOW'],
  ['🤗', 'HUG'],
  ['😡', 'ANGRY'],
  ['🤫', 'SHHH'],
  ['😱', 'TERROR'],
  ['💀', 'SKULL'],
  ['😴', 'SLEEP'],
  ['🤮', 'PUKE'],
  ['❤️', 'HEART'],
  ['💔', 'HEARTBROKEN'],
  ['🌹', 'ROSE'],
  ['🎉', 'PARTY'],
  ['🍺', 'BEER'],
  ['🎂', 'CAKE'],
  ['🎁', 'GIFT'],
  ['☕', 'Coffee'],
  ['💯', 'Hundred'],
  ['📌', 'Pin'],
  ['⏰', 'Alarm'],
  ['📢', 'Loudspeaker'],
  ['🏆', 'Trophy'],
  ['🔥', 'Fire'],
  ['💣', 'BOMB'],
  ['🎵', 'Music'],
  ['🎄', 'XmasTree'],
  ['☃️', 'Snowman'],
  ['🎆', 'FIREWORKS'],
  ['🧧', 'REDPACKET'],
  ['💩', 'POOP'],
  ['🍋', 'Lemon'],
  ['🧋', 'BubbleTea'],
  ['✅', 'CheckMark'],
  ['❌', 'CrossMark'],
];
const key = (emoji: string) => emoji.replaceAll('\uFE0F', '');
const outbound = new Map<string, string>([
  ...pairs.map(([emoji, type]): [string, string] => [key(emoji), type]),
  ['👀', 'Get'],
]);
const inbound = new Map(pairs.map(([emoji, type]) => [type, emoji]));

export function feishuEmojiType(reaction: string) {
  return outbound.get(key(reaction));
}

export function feishuReaction(emojiType: string) {
  return inbound.get(emojiType);
}
