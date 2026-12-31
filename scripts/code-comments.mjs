import ts from 'typescript';

const referenceDirective = /^\/\/\/\s*<reference(?:\s+[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'))+\s*\/>\s*$/;
const commentKinds = new Set([
  ts.SyntaxKind.SingleLineCommentTrivia,
  ts.SyntaxKind.MultiLineCommentTrivia,
]);
const scanner = ts.createScanner(ts.ScriptTarget.Latest, false);

function referenceDirectives(text) {
  return new Set(
    (ts.getLeadingCommentRanges(text, 0) ?? [])
      .filter((range) => referenceDirective.test(text.slice(range.pos, range.end)))
      .map((range) => range.pos),
  );
}

export function commentFailures(name, source) {
  const failures = [];
  const directives = referenceDirectives(source.text);
  scanner.setText(source.text);
  const scan = (start, end) => {
    if (start >= end) return;
    scanner.resetTokenState(start);
    while (scanner.getTokenEnd() < end) {
      const kind = scanner.scan();
      if (kind === ts.SyntaxKind.EndOfFileToken) return;
      const position = scanner.getTokenStart();
      if (!commentKinds.has(kind) || directives.has(position)) continue;
      const line = source.getLineAndCharacterOfPosition(position).line + 1;
      const shown = scanner.getTokenText().replace(/\s+/g, ' ');
      failures.push(
        `${name}:${line}: ${shown.length > 120 ? `${shown.slice(0, 119)}…` : shown}\n  Code comments are not allowed. Say it with a clearer name or a smaller function, prove it with a test, or explain it in a page in docs.`,
      );
    }
  };
  const visit = (node) => {
    if (node.kind <= ts.SyntaxKind.LastToken) {
      if (node.kind !== ts.SyntaxKind.JsxText) scan(node.pos, node.getStart(source));
      return;
    }
    let position = node.pos;
    ts.forEachChild(node, (child) => {
      scan(position, child.pos);
      visit(child);
      position = child.end;
    });
    scan(position, node.end);
  };
  visit(source);
  return failures;
}
