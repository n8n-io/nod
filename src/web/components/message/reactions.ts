import { reactionEmoji } from '../../../shared/emoji';
import i18n from '../../lib/i18n';

const names: Record<string, string> = {
  '👍': i18n.t('common:reactions.thumbsUp'),
  '👎': i18n.t('common:reactions.thumbsDown'),
  '❤️': i18n.t('common:reactions.redHeart'),
  '😂': i18n.t('common:reactions.faceTearsJoy'),
  '🎉': i18n.t('common:reactions.partyPopper'),
  '😮': i18n.t('common:reactions.faceOpenMouth'),
  '🙏': i18n.t('common:reactions.foldedHands'),
};

export function reactionName(value: string) {
  const emoji = reactionEmoji(value);
  return names[emoji] ?? emoji;
}

export function nextReaction(current: string | null, selected: string) {
  return current && reactionEmoji(current) === reactionEmoji(selected) ? null : selected;
}
