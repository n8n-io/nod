export const botNameLimit = 24;
export const botOpenSources = ['intro', 'sidebar', 'commands'] as const;
export type BotOpenSource = (typeof botOpenSources)[number];

export const botJobLimit = 80;
export const botInstructionsLimit = 2000;
export const botGreetingLimit = 600;
export const uploadedAvatarPattern =
  /^\/api\/artifacts\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export const avatarUpload = (avatar: string) => uploadedAvatarPattern.exec(avatar)?.[1];

export function botName(value: string) {
  const name = value.replace(/\s+/gu, ' ').trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(name) && name.length <= botNameLimit ? name : null;
}
