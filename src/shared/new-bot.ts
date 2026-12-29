export const botEmojis = ['🧾', '🔭', '🍳', '🗓️', '✈️', '🏡', '🎓', '💪', '🧩'] as const;
const botNames = [
  'Scout',
  'Penny',
  'Atlas',
  'Milo',
  'Juno',
  'Pip',
  'Nova',
  'Theo',
  'Luna',
  'Kit',
  'Ziggy',
  'Bea',
  'Rocco',
  'Mabel',
  'Finn',
  'Olive',
  'Arlo',
  'Wren',
  'Tess',
  'Hugo',
  'Poppy',
  'Clem',
  'Remy',
  'Skye',
] as const;

export function pickBotName(usedNames: readonly string[]) {
  const used = new Set(usedNames.map((name) => name.trim().toLowerCase()));
  const free = botNames.filter((name) => !used.has(name.toLowerCase()));
  const choices = free.length ? free : botNames;
  return choices[Math.floor(Math.random() * choices.length)]!;
}

export const defaultBotClayPresets: readonly string[] = [
  'owl:mint',
  'fox:tangerine',
  'duck:butter',
  'dog:sky',
  'cat:iris',
  'frog:leaf',
  'ghost:ink',
  'penguin:sky',
  'flower:pink',
].map((preset) => `clay:${preset}`);

export function pickBotClayAvatar(usedAvatars: readonly string[]): string {
  const used = new Set(usedAvatars);
  const free = defaultBotClayPresets.filter((preset) => !used.has(preset));
  const choices = free.length ? free : defaultBotClayPresets;
  return choices[Math.floor(Math.random() * choices.length)]!;
}
