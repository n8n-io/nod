import type { Trim } from './index.ts';

export const mammoth: Trim = {
  name: 'mammoth',
  version: '1.13.0',
  replace: {
    jszip: 'mammoth/zip.js',
    'base64-js': 'mammoth/base64.js',
    underscore: 'mammoth/underscore.js',
    './xmldom': 'mammoth/xml.js',
  },
  edit: {
    'lib/index.js': {
      drop: [
        'var convertElementToRawText',
        'exports.convertToMarkdown',
        'exports.extractRawText',
        'exports.images',
        'exports.transforms',
        'exports.underline',
        'exports.embedStyleMap',
        'exports.readEmbeddedStyleMap',
        'exports.styleMapping',
        'function convertToMarkdown',
        'function extractRawText',
        'function embedStyleMap',
        'function readEmbeddedStyleMap',
      ],
    },
    'lib/docx/style-map.js': {
      drop: [
        'exports.writeStyleMap',
        'function writeStyleMap',
        'function updateRelationships',
        'function updateContentTypes',
        'function addOrUpdateElement',
      ],
    },
    'lib/writers/index.js': {
      drop: ['var markdownWriter'],
      swap: [
        [
          `if (options.outputFormat === "markdown") {
        return markdownWriter.writer();
    } else {
        return htmlWriter.writer(options);
    }`,
          'return htmlWriter.writer(options);',
        ],
      ],
    },
    'lib/xml/index.js': { drop: ['exports.writeString'] },
    'lib/xml/reader.js': {
      swap: [
        [
          'return promises.reject(error);',
          'return xmldom.retry(error, function() { return readString(xmlString, namespaceMap); });',
        ],
      ],
    },
  },
};

export const lop: Trim = {
  name: 'lop',
  version: '0.4.2',
  replace: { underscore: 'mammoth/underscore.js' },
};
