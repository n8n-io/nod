import type { LanguageRegistration } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { EncodedTokenMetadata, INITIAL, Registry, type IGrammar } from 'shiki/textmate';
import dark from 'shiki/themes/github-dark-default.mjs';
import light from 'shiki/themes/github-light-default.mjs';

export type CodeToken = { content: string; style: Record<string, string> };

const engine = createJavaScriptRegexEngine({ forgiving: true });
const pairs: [string, string][] = [];

function pair(from?: string, to?: string) {
  if (!from || !to) return undefined;
  let index = pairs.findIndex((colors) => colors[0] === from && colors[1] === to);
  if (index < 0) index = pairs.push([from, to]) - 1;
  return `#${String(index).padStart(6, '0')}`;
}

const theme = {
  settings: [
    {
      settings: {
        foreground: pair(light.colors?.['editor.foreground'], dark.colors?.['editor.foreground']),
        background: pair(light.colors?.['editor.background'], dark.colors?.['editor.background']),
      },
    },
    ...light.tokenColors!.map(({ scope, settings }, index) => {
      const other = dark.tokenColors![index];
      if (String(scope) !== String(other.scope)) throw new Error('The code themes do not match.');
      return {
        scope,
        settings: {
          fontStyle: settings.fontStyle,
          foreground: pair(settings.foreground, other.settings.foreground),
          background: pair(settings.background, other.settings.background),
        },
      };
    }),
  ],
};

function tokenStyle(color: string, fontStyle: number) {
  const colors = pairs[Number(color.slice(1))];
  const lines = [fontStyle & 4 && 'underline', fontStyle & 8 && 'line-through'].filter(Boolean);
  return Object.fromEntries(
    ['light', 'dark'].flatMap((name, index) => [
      [`--shiki-${name}`, colors[index].toUpperCase()],
      ...(fontStyle & 1 ? [[`--shiki-${name}-font-style`, 'italic']] : []),
      ...(fontStyle & 2 ? [[`--shiki-${name}-font-weight`, 'bold']] : []),
      ...(lines.length ? [[`--shiki-${name}-text-decoration`, lines.join(' ')]] : []),
    ]),
  );
}

const loaded = new Map<string, { grammar: IGrammar; colors: string[] }>();

function loadGrammar(languages: LanguageRegistration[], language: LanguageRegistration) {
  const key = [language, ...languages].map(({ name }) => name).join(' ');
  const known = loaded.get(key);
  if (known) return known;
  const registry = new Registry({
    theme,
    onigLib: {
      createOnigScanner: (patterns) => engine.createScanner(patterns),
      createOnigString: (text) => engine.createString(text),
    },
    loadGrammar: (scope) => languages.find(({ scopeName }) => scopeName === scope),
  });
  const grammar = registry.loadGrammarWithConfiguration(language.scopeName, 1, {
    balancedBracketSelectors: language.balancedBracketSelectors ?? ['*'],
    unbalancedBracketSelectors: language.unbalancedBracketSelectors,
  });
  if (!grammar) throw new Error(`The ${language.name} grammar could not be loaded.`);
  const result = { grammar, colors: registry.getColorMap() };
  loaded.set(key, result);
  return result;
}

export function highlight(
  text: string,
  languages: LanguageRegistration[],
  language: LanguageRegistration,
): CodeToken[][] {
  const { grammar, colors } = loadGrammar(languages, language);
  const styles = new Map<number, CodeToken['style']>();
  let state = INITIAL;
  return text.split(/\r?\n/).map((line) => {
    if (!line) return [];
    const { tokens, ruleStack } = grammar.tokenizeLine2(line, state, 500);
    state = ruleStack;
    const row: CodeToken[] = [];
    for (let index = 0; index < tokens.length; index += 2) {
      const content = line.slice(tokens[index], tokens[index + 2]);
      if (!content) continue;
      const metadata = tokens[index + 1];
      const color = EncodedTokenMetadata.getForeground(metadata);
      const fontStyle = EncodedTokenMetadata.getFontStyle(metadata);
      const key = color * 16 + fontStyle;
      if (!styles.has(key)) styles.set(key, tokenStyle(colors[color], fontStyle));
      row.push({ content, style: styles.get(key)! });
    }
    return row;
  });
}
