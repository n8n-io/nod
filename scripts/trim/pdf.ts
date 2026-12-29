import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { minify, parseSync } from 'vite';
import { cut, missing, shake, type Cuts } from './code.ts';
import type { Trim } from './index.ts';

type Emit = (name: string, source: string) => string;

const mainRoots = [
  'cancel',
  'cleanup',
  'destroy',
  'getPage',
  'getViewport',
  'height',
  'numPages',
  'promise',
  'render',
  'width',
];

const main: Cuts = {
  drop: [
    ['TextLayer.cleanup()', 2],
    ['if (dependencyTracker) {', 3],
    ['if (this.dependencyTracker !== null) {', 2],
    ['if (this.dependencyTracker) {', 5],
    ['if (shouldRecordOperations) {', 2],
    ['this.dependencyTracker?.', 69],
    'assert(/https?:/',
    'const rule = font.createFontFaceRule()',
    'globalThis.pdfjsLib = ',
    'if (shouldRecordOperations || shouldRecordImages) {',
    'if (rule) {',
    'if (typeof Iterator.prototype.join !== ',
    'if (this.pageColors) {',
    'loadMeshShader()',
    'this.gfx.dependencyTracker?.',
  ],
  swap: [
    ['  globalThis._pdfjsTestingUtils = {\n    HighlightOutliner: HighlightOutliner\n  };', ''],
    [
      ' else if (rangeTransport) {\n      networkStream = new PDFDataTransportStream({\n        pdfDataRangeTransport: rangeTransport,\n        disableRange,\n        disableStream\n      });\n    }',
      '',
    ],
    ['(isNodeJS ? NodeBinaryDataFactory : DOMBinaryDataFactory)', 'DOMBinaryDataFactory'],
    ['(isNodeJS ? NodeCanvasFactory : DOMCanvasFactory)', 'DOMCanvasFactory'],
    ['(isNodeJS ? NodeFilterFactory : DOMFilterFactory)', 'DOMFilterFactory'],
    [
      'this.dependencyTracker ? new CanvasNestedDependencyTracker(this.dependencyTracker, renderingOpIdx, true) : null',
      'null',
    ],
    [
      ' dependencyTracker ? new CanvasNestedDependencyTracker(dependencyTracker, opIdx) : null',
      ' null',
    ],
    ['enableWebGPU ? initGPU() : Promise.resolve(false)', 'false'],
    ['this._filename = extractFilenameFromHeader(responseHeaders);', '', 2],
    [
      `if (isGPUReady() && this._vertexCount > 48) {
      tmpCanvas.context.drawImage(drawMeshWithGPU(this._posData, this._colData, this._vertexCount, context, backgroundColor, paddedWidth, paddedHeight, BORDER_SIZE), 0, 0);
    } else {`,
      '{',
    ],
    [
      'isValidFetchUrl(url) ? PDFFetchStream : isNodeJS ? PDFNodeStream : PDFNetworkStream',
      'PDFFetchStream',
    ],
    [
      'shadow(this, "annotationStorage", new AnnotationStorage())',
      'shadow(this, "annotationStorage", { modifiedIds: { ids: new Set(), hash: "" }, resetModified() {} })',
    ],
    ['pdfBug ? new StatTimer() : null', 'null'],
    [
      'renderingIntent & RenderingIntentFlag.PRINT && printAnnotationStorage instanceof PrintAnnotationStorage ? printAnnotationStorage : this.annotationStorage',
      'this.annotationStorage',
    ],
    ['shouldRecordImages ? new CanvasImagesTracker(canvas) : null', 'null'],
    ['src.range instanceof PDFDataRangeTransport ? src.range : null', 'null'],
  ],
};

function trimMain(code: string) {
  const exported = 'export { getDocument, GlobalWorkerOptions };';
  const kept = without(code, ['src/display/webgpu']).replace(/^export \{[^}]*\};$/m, exported);
  const result = shake(cut(kept, main), mainRoots);
  verify(result, code);
  return result;
}

const requests = [
  'ExtractPages',
  'GetAnnotations',
  'GetAnnotationsByType',
  'GetAttachmentContent',
  'GetAttachments',
  'GetCalculationOrderIds',
  'GetData',
  'GetDestination',
  'GetDestinations',
  'GetDocJSActions',
  'GetFieldObjects',
  'GetMarkInfo',
  'GetMetadata',
  'GetOpenAction',
  'GetOutline',
  'GetPageIndex',
  'GetPageJSActions',
  'GetPageLabels',
  'GetPageLayout',
  'GetPageMode',
  'GetPermissions',
  'GetSignatureData',
  'GetSignatures',
  'GetStructTree',
  'GetTextContent',
  'GetViewerPreferences',
  'HasJSActions',
  'SaveDocument',
];

const worker: Cuts = {
  drop: [
    ...requests.map((name) => `handler.on("${name}",`),
    ['async save(evaluator, task, annotationStorage, changes) {', 3],
    'async save(handler, task, annotationStorage, changes) {',
    ['Catalog.parseDestDictionary(', 4],
    'CmykICCBasedCS.setOptions(',
    'IccColorSpace.setOptions(',
    'if (CmykICCBasedCS.isUsable) {',
    'if (IccColorSpace.isUsable) {',
    '#readStructTreeRoot() {',
    'get structTreeRoot() {',
    'if (annotationGlobals.structTreeRoot) {',
    'if (data.actions === undefined) {',
    'if (data.fieldName === undefined) {',
    'if (factory.useWasm) {',
    'if (isPureXfa) {',
    'if (typeof Iterator.prototype.join !== ',
    'if (newAnnotations) {',
    'if (newAnnots) {',
    'if (params.collectFields) {',
    'if (this.xfaData) {',
    'if (properties.scaleFactors?.length ',
    'if (this.pdfManager.enableXfa && ',
    'promises.getOrInsertComputed(name, makeArr).push(AnnotationFactory.create(',
  ],
  swap: [
    ['!this.xfaFactory ? getNewAnnotationsMap(annotationStorage) : null', 'null'],
    ['= BrotliDecode(new', '= (BrotliDecode ??= makeBrotliDecode())(new'],
    ['BrotliDecode = makeBrotliDecode()', 'BrotliDecode'],
    ['XFAFactory.getRichTextAsHtml(dict.get("RC"))', 'null'],
    ['XFAFactory.getRichTextAsHtml(parentItem.get("RC"))', 'null'],
    [
      `if (!WasmImage.#useWasm) {
        this.#getJsModule(resolve);
      } else {
        promises.push(ImageDecoder({
          warn: warn,
          instantiateWasm: this.#instantiateWasm.bind(this, resolve)
        }));
      }`,
      'this.#getJsModule(resolve);',
    ],
    ['_getModule(jbig2)', '_getModule()'],
    ['_getModule(openjpeg)', '_getModule()'],
    [
      'collectFields ? await this._getPageIndex(xref, ref, annotationGlobals.pdfManager) : null',
      'null',
    ],
    ['data ? new XFAFactory(data) : null', 'null'],
    ['getXfaFontDict(fontName.name)', 'null'],
    ['getXfaFontName(fontName.name)', 'null'],
    ['hasSignatures && this.#hasOnlyDocumentSignatures(fields)', 'false'],
    [
      'orphanFields.put(fieldRef, parentRef);',
      'orphanFields.put(fieldRef, parentRef); field.set("Parent", parentRef);',
    ],
    ['new FileAttachmentAnnotation(', 'new MarkupAnnotation('],
    ['new RichMediaAnnotation(', 'new MediaAnnotation('],
    ['new ScreenAnnotation(', 'new MediaAnnotation('],
    ['new SoundAnnotation(', 'new MediaAnnotation('],
    ['pdfManager.ensureCatalog("attachments")', 'null', 2],
    ['pdfManager.ensureCatalog("baseUrl")', 'null'],
    ['pdfManager.ensureCatalog("structTreeRoot")', 'null', 3],
    ['this.constructor.name !== "Annotation"', 'this.constructor !== Annotation'],
    ['isPureXfa ? await pdfManager.ensureDoc("htmlForXfa") : null', 'null'],
  ],
};

const unused = [
  'external/jbig2/jbig2',
  'external/openjpeg/openjpeg',
  'external/qcms/qcms',
  'external/qcms/qcms_utils',
  'src/core/calibri_factors',
  'src/core/editor/pdf_editor',
  'src/core/editor/pdf_images',
  'src/core/editor/print_appearances',
  'src/core/helvetica_factors',
  'src/core/icc_colorspace',
  'src/core/liberationsans_widths',
  'src/core/myriadpro_factors',
  'src/core/postscript/wasm_compiler',
  'src/core/segoeui_factors',
  'src/core/struct_tree',
  'src/core/writer',
  'src/core/xfa_fonts',
  ...[
    'bind',
    'builder',
    'config',
    'connection_set',
    'data',
    'datasets',
    'factory',
    'fonts',
    'html_utils',
    'layout',
    'locale_set',
    'namespaces',
    'parser',
    'setup',
    'signature',
    'som',
    'stylesheet',
    'symbol_utils',
    'template',
    'text',
    'unknown',
    'utils',
    'xdp',
    'xfa_object',
    'xhtml',
  ].map((name) => `src/core/xfa/${name}`),
];

function without(code: string, modules: string[]) {
  const parts = code.split(/^(?=;\/\/ \.\/)/m);
  const names = parts.map((part) => /^;\/\/ \.\/(.*)\.js$/m.exec(part)?.[1] ?? '');
  const absent = modules.filter((name) => !names.includes(name));
  if (absent.length) throw new Error(`no module ${absent.join(', ')}`);
  return parts.filter((_, index) => !modules.includes(names[index])).join('');
}

function verify(result: string, code: string) {
  const lost = missing(result, code);
  if (lost.length) throw new Error(`still uses ${lost.join(', ')}`);
}

function glyphNames(code: string) {
  const [start, end] = [
    'const getGlyphsUnicode = getLookupTableFactory(function (t) {\n',
    '\n});\nconst getDingbatsGlyphsUnicode',
  ];
  const from = code.indexOf(start) + start.length;
  const lines = code.slice(from, code.indexOf(end, from)).split('\n');
  const glyphs = lines.map((line) => {
    const [, name, value] = /^ {2}t(?:\.|\[")([.\w]+)(?:"\])? = (0x\w+);$/.exec(line) ?? [];
    if (!name || !/^\D/.test(name)) throw new Error(`unknown glyph: ${line.slice(0, 80)}`);
    return { name, value: Number(value) };
  });
  let last = -1;
  const list = glyphs
    .sort((a, b) => a.value - b.value)
    .map(({ name, value }) => {
      const step = value - last;
      last = value;
      return step === 1 ? name : `${step} ${name}`;
    });
  const table = `  let code = -1;
  let step = 1;
  for (const item of ${JSON.stringify(list.join(' '))}.split(' '))
    if (/^\\d/.test(item)) step = Number(item);
    else {
      t[item] = code += step;
      step = 1;
    }`;
  return code.replace(lines.join('\n'), () => table);
}

function dictionary(code: string) {
  const text = '"(?:[^"\\\\]|\\\\.)*"';
  const call = new RegExp(
    `(?<=unpackDictionaryData\\(dictionaryData, )${[text, text, text].join(', ')}`,
  );
  const [found] = call.exec(code) ?? [];
  if (!found) throw new Error('found no Brotli dictionary');
  const { program } = parseSync('words.js', `[${found}]`);
  const words = (program.body[0] as any).expression.elements.map((item: any) => item.value);
  return {
    words: JSON.stringify(words),
    code: code.replace(call, '...JSON.parse(readWords())'),
  };
}

function trimWorker(code: string, emit: Emit) {
  const result = shake(cut(glyphNames(without(code, unused)), worker), []);
  verify(result, code);
  const brotli = dictionary(result);
  return `${brotli.code}
function readWords() {
  const request = new XMLHttpRequest();
  request.open('GET', ${JSON.stringify(emit('pdf-words.json', brotli.words))}, false);
  request.send();
  if (request.status !== 200) throw new Error(\`The Brotli dictionary did not load (\${request.status}).\`);
  return request.responseText;
}`;
}

const read = (path: string) =>
  readFileSync(join(import.meta.dirname, '../../node_modules/pdfjs-dist', path), 'utf8');
const older = JSON.stringify(join(import.meta.dirname, 'pdf/missing.js'));

export const pdf: Trim = {
  name: 'pdfjs-dist',
  version: '6.4.299',
  async rewrite(path, query, emit) {
    if (path === 'legacy/build/pdf.mjs')
      return `import ${older};\n${trimMain(read('build/pdf.mjs'))}`;
    if (path !== 'legacy/build/pdf.worker.min.mjs' || query !== '?url') return null;
    const code = read('build/pdf.worker.mjs');
    const fill = readFileSync(join(import.meta.dirname, 'pdf/missing.js'), 'utf8');
    const { code: small, errors } = await minify('pdf.worker.mjs', fill + trimWorker(code, emit), {
      module: true,
    });
    if (errors.length) throw new Error(errors[0].message);
    const notice = code.slice(0, code.indexOf('*/') + 2);
    return `export default ${JSON.stringify(emit('pdf.worker.mjs', `${notice}\n${small}`))};`;
  },
};
