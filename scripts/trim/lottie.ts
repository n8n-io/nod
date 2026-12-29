import type { Trim } from './index.ts';

const absent = 'lottie/absent.js';

export const lottie: Trim = {
  name: 'lottie-web',
  version: '5.13.0',
  bundle: {
    'build/player/lottie_light_canvas.min.js?raw': {
      entry: 'lottie/player.js',
      roots: ['addEventListener', 'goToAndStop', 'loadAnimation', 'pause', 'play'],
    },
  },
  replace: {
    '../EffectsManager': absent,
    '../utils/audio/AudioController': absent,
    '../utils/expressions/ProjectInterface': absent,
    '../utils/FontManager': absent,
    '../utils/imagePreloader': absent,
    './CVEffects': absent,
    './CVMaskElement': absent,
  },
  edit: {
    'player/js/animation/AnimationItem.js': {
      drop: [
        'AnimationItem.prototype.adjustSegment',
        'AnimationItem.prototype.checkSegments',
        'AnimationItem.prototype.destroy',
        'AnimationItem.prototype.includeLayers',
        'AnimationItem.prototype.loadNextSegment',
        'AnimationItem.prototype.onSegmentComplete',
        `if (params.path.lastIndexOf('\\\\')`,
        "this.fileName = params.path.substr(params.path.lastIndexOf('/')",
        "this.fileName = this.fileName.substr(0, this.fileName.lastIndexOf('.json'))",
        'dataManager.loadAnimation(',
        'if (params.audioFactory)',
        'this.onSegmentComplete = ',
      ],
    },
    'player/js/elements/BaseElement.js': {
      swap: [
        [
          'const expressionsInterfaces = getExpressionInterfaces();\n    if (!expressionsInterfaces) {\n      return;\n    }',
          'return;',
        ],
      ],
    },
    'player/js/elements/canvasElements/CVBaseElement.js': {
      drop: [
        'import assetManager',
        'var operationsMap',
        ['if (this.data.tt >= 1)', 3],
        'if (this.data.td === 1 ',
      ],
    },
    'player/js/renderers/BaseRenderer.js': {
      drop: [
        'import AudioElement',
        'import FootageElement',
        'BaseRenderer.prototype.createAudio',
        'BaseRenderer.prototype.createCamera',
        'BaseRenderer.prototype.createFootage',
        'BaseRenderer.prototype.includeLayers',
        'case 1:',
        'case 2:',
        'case 5:',
        'case 6:',
        'case 13:',
        'case 15:',
      ],
    },
    'player/js/renderers/CanvasRendererBase.js': {
      drop: [
        'import CVImageElement',
        'import CVSolidElement',
        'import CVTextElement',
        'CanvasRendererBase.prototype.createImage',
        'CanvasRendererBase.prototype.createSolid',
        'CanvasRendererBase.prototype.createText',
      ],
      swap: [
        [
          "import SVGRenderer from './SVGRenderer'",
          "import NullElement from '../elements/NullElement'",
        ],
        [
          'SVGRenderer.prototype.createNull',
          'function (data) { return new NullElement(data, this.globalData, this); }',
        ],
      ],
    },
    'player/js/utils/shapes/ShapeProperty.js': {
      drop: ['var StarShapeProperty', 'prop = new StarShapeProperty('],
    },
    'player/js/utils/DataManager.js': {
      drop: [
        'checkChars(',
        'checkPathProperties(',
        'checkText(',
        'completeChars(',
        'completeText(',
        'function completeChars',
        'function completeText',
        'function loadAnimation',
        'function loadData',
        'if (!_workerSelf.assetLoader)',
        ['if (layerData.hasMask)', 2],
        'moduleOb.checkChars',
        'moduleOb.checkPathProperties',
        'var checkChars',
        'var checkPathProperties',
        'var checkText',
        ['_workerSelf.assetLoader.load(', 2],
      ],
      swap: [['loadAnimation: loadAnimation,\n    loadData: loadData,', '']],
    },
  },
};
