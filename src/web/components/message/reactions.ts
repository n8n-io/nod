import { reactionEmoji } from '../../../shared/emoji';
import i18n from '../../lib/i18n';

const names: Record<string, string> = {
  '👍': 'common:reactions.thumbsUp',
  '👎': 'common:reactions.thumbsDown',
  '❤️': 'common:reactions.redHeart',
  '😂': 'common:reactions.faceTearsJoy',
  '🎉': 'common:reactions.partyPopper',
  '😮': 'common:reactions.faceOpenMouth',
  '🙏': 'common:reactions.foldedHands',
};

export function reactionName(value: string) {
  const emoji = reactionEmoji(value);
  const key = names[emoji];
  return key ? i18n.t(key) : emoji;
}

export function nextReaction(current: string | null, selected: string) {
  return current && reactionEmoji(current) === reactionEmoji(selected) ? null : selected;
}
