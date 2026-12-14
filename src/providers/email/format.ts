const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const safe = (u: string) => /^(?:https?:|mailto:)/i.test(u) && !/[\u0000-\u001f\u007f]/.test(u);
const md = (p: string) =>
  p
    .replace(/!?\[([^\]]*)\]\(([^)\s]+)\)/g, (_, l: string, u: string) =>
      safe(u) ? `<a href="${u}">${l || u}</a>` : l,
    )
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
const inline = (s: string) =>
  s
    .split(/(`[^`]+`)/g)
    .map((p, i) => (i % 2 ? `<code>${p.slice(1, -1)}</code>` : md(p)))
    .join('');

const css =
  ":root{color-scheme:light dark}body{margin:0;padding:24px 16px;font:15px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;background:#fff}div{max-width:640px;margin:0 auto}p,ul,ol{margin:0 0 12px}ul,ol{padding-left:22px}li{margin:0 0 6px}a{color:#2563eb;text-decoration:underline}code,pre{font-family:ui-monospace,Menlo,Consolas,monospace;background:#f4f4f5;border-radius:4px}code{font-size:.9em;padding:2px 5px}pre{margin:0 0 14px;padding:12px 14px;overflow-x:auto;font-size:13px;line-height:1.5}pre code{padding:0;background:none}blockquote{margin:12px 0;padding:4px 0 4px 14px;border-left:3px solid #d4d4d8;color:#52525b}hr{border:0;border-top:1px solid #e4e4e7;margin:18px 0}@media (prefers-color-scheme:dark){body{color:#f4f4f5;background:#18181b}a{color:#60a5fa}code,pre{background:#27272a;color:#f4f4f5}blockquote{border-left-color:#52525b;color:#a1a1aa}hr{border-color:#3f3f46}}";

function block(para: string): string {
  const lines = para.split('\n').filter(Boolean);
  const first = lines[0];
  if (!first) return '';
  if (lines.every((l) => /^[-*+]\s+/.test(l)))
    return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^[-*+]\s+/, ''))}</li>`).join('')}</ul>`;
  if (lines.every((l) => /^\d+[.)]\s+/.test(l)))
    return `<ol>${lines.map((l) => `<li>${inline(l.replace(/^\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`;
  if (lines.every((l) => /^&#62;\s?/.test(l)))
    return `<blockquote>${lines.map((l) => inline(l.replace(/^&#62;\s?/, ''))).join('<br>')}</blockquote>`;
  const h = lines.length === 1 ? /^(#{1,6})\s+(.*)$/.exec(first) : null;
  if (h) return `<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`;
  if (lines.length === 1 && /^[-*_]{3,}$/.test(first.trim())) return '<hr>';
  return `<p>${lines.map(inline).join('<br>')}</p>`;
}

export function renderEmailBodies(markdown: string): { text: string; html: string } {
  const out = esc(markdown)
    .replace(/\r\n?/g, '\n')
    .split(/(```[^\n]*\n[\s\S]*?```)/g)
    .flatMap((c) => {
      const f = /^```[^\n]*\n([\s\S]*?)```$/.exec(c);
      return f ? [`<pre><code>${f[1]}</code></pre>`] : c.split(/\n{2,}/).map(block);
    })
    .filter(Boolean)
    .join('\n');
  return {
    text: markdown,
    html: `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>${css}</style></head><body><div>${out}</div></body></html>`,
  };
}
