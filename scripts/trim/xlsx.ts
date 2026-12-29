import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cut, shake, split } from './code.ts';
import type { Trim } from './index.ts';

const functions = [
  'parse_chart',
  'parse_cs',
  'parse_drawing',
  'parse_ds',
  'parse_ms',
  'parse_numbers_iwa',
  'parse_ods',
  'parse_xlml',
  'parse_xlscfb',
  'read_cfb',
  'read_utf16',
  'rtf_to_workbook',
  ...['cc', 'comments', 'sst', 'sty', 'wb', 'ws', 'xlink', 'xlmeta'].map(
    (part) => `parse_${part}_bin`,
  ),
];
const formats = ['DBF', 'DIF', 'ETH', 'WK_'];
const zip = `import { CFB, zip } from ${JSON.stringify(join(import.meta.dirname, 'xlsx/zip.js'))};`;

const common = `${zip}
let missing;
function other() {
  missing = true;
  throw new Error('This spreadsheet needs the full reader.');
}
const ${functions.map((name) => `${name} = other`).join(', ')};
const ${formats.map((name) => `${name} = { to_sheet: other, to_workbook: other }`).join(', ')};
function read_wb_ID(data, options) {
  return [10, 13, 59, NaN, undefined].includes(firstbyte(data, options)[2])
    ? other()
    : PRN.to_workbook(data, options);
}
export function read(data, options) {
  missing = false;
  const workbook = readSync(data, options);
  if (missing) other();
  return workbook;
}
export const utils = { decode_range, encode_cell, encode_range, sheet_to_csv, sheet_to_json };
`;

const writer = `${zip}
export function write(workbook, options) {
  reset_cp();
  check_wb(workbook);
  return zip(write_zip_xlsx(workbook, { ...options }));
}
`;

const file = 'xlsx.mjs';
const path = join(import.meta.dirname, '../../node_modules/@e965/xlsx', file);

function build(): Record<string, string> {
  const library = cut(readFileSync(path, 'utf8'), {
    drop: [
      "if(typeof $cptable !== 'undefined') cpdoit",
      'exports.write = write',
      'exports.writeFile = write_file',
      ['export ', 3],
      'var utils',
    ],
    swap: [
      [
        "var has_buf = /*#__PURE__*/(function() { return typeof Buffer !== 'undefined' && typeof process !== 'undefined' && typeof process.versions !== 'undefined' && !!process.versions.node; })();",
        'var has_buf = false;',
      ],
      ...['dbf', 'dif', 'eth', 'prn', 'sylk'].map((format): [string, string] => [
        `from_sheet: sheet_to_${format}`,
        '',
      ]),
      ['book_to_wk3: book_to_wk3,', ''],
      ['sheet_to_wk1: sheet_to_wk1,', ''],
    ],
  });
  const reader = cut(library, {
    drop: [
      'var CFB',
      'function read_wb_ID',
      ...functions.map((name) => `function ${name}(`),
      ...formats.map((name) => `var ${name} `),
    ],
  });
  const { common: read, rest } = split(library, reader + common, `${path}?read`);
  return {
    '': `export { read, utils } from ${JSON.stringify(`${path}?read`)};
export { write } from ${JSON.stringify(`${path}?write`)};`,
    '?read': read,
    '?rest': shake(`${rest}\nexport { readSync as read };`, []),
    '?write': `${cut(rest, { drop: ['var CFB'] })}\n${writer}`,
  };
}

let parts: Record<string, string> | undefined;

export const xlsx: Trim = {
  name: '@e965/xlsx',
  version: '0.20.3',
  alias: { '@e965/xlsx/xlsx.mjs': `${path}?rest` },
  rewrite(_path, query) {
    parts ??= build();
    return parts[query];
  },
};
