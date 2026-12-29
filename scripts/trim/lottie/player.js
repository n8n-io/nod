import AnimationItem from 'lottie-web/player/js/animation/AnimationItem.js';
import CanvasRenderer from 'lottie-web/player/js/renderers/CanvasRenderer.js';
import { registerRenderer } from 'lottie-web/player/js/renderers/renderersManager.js';
import RoundCornersModifier from 'lottie-web/player/js/utils/shapes/RoundCornersModifier.js';
import { ShapeModifiers } from 'lottie-web/player/js/utils/shapes/ShapeModifiers.js';
import TrimModifier from 'lottie-web/player/js/utils/shapes/TrimModifier.js';

registerRenderer('canvas', CanvasRenderer);
ShapeModifiers.registerModifier('tm', TrimModifier);
ShapeModifiers.registerModifier('rd', RoundCornersModifier);

AnimationItem.prototype.loadNextSegment = function () {
  this.trigger('data_ready');
  this.timeCompleted = this.totalFrames;
};

AnimationItem.prototype.checkSegments = () => false;

window.lottie = {
  loadAnimation(options) {
    const animation = new AnimationItem();
    let playing = false;
    let scheduled = false;
    let last;
    const advance = (now) => {
      animation.advanceTime(now - last);
      last = now;
      scheduled = playing;
      if (playing) requestAnimationFrame(advance);
    };
    animation.addEventListener('_active', () => {
      playing = true;
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame((now) => {
        last = now;
        requestAnimationFrame(advance);
      });
    });
    animation.addEventListener('_idle', () => {
      playing = false;
    });
    animation.setParams(options);
    return animation;
  },
};
