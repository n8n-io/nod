import { reactionEmoji } from '../../shared/emoji';
import { webText } from './web-text';

const names: Record<string, [string, string]> = {
  '👍': ['thumbsUp', 'thumbs up'],
  '👎': ['thumbsDown', 'thumbs down'],
  '❤️': ['redHeart', 'red heart'],
  '😂': ['faceTearsJoy', 'face with tears of joy'],
  '🎉': ['partyPopper', 'party popper'],
  '😮': ['faceOpenMouth', 'face with open mouth'],
  '🙏': ['foldedHands', 'folded hands'],
};

export function reactionName(value: string, fallback?: string) {
  const emoji = reactionEmoji(value);
  const name = names[emoji];
  return name ? webText(`common:reactions.${name[0]}`, name[1]) : (fallback ?? emoji);
}

export function nextReaction(current: string | null, selected: string) {
  return current && reactionEmoji(current) === reactionEmoji(selected) ? null : selected;
}
