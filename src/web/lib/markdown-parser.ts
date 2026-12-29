import type { Root } from 'hast';
import Markdown, { type Options } from 'react-markdown';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified, type PluggableList } from 'unified';
import { remarkLinkDestinations } from './link-destinations';
import {
  rehypeDropBlankMessage,
  rehypeLocalLinks,
  rehypeMessageBreaks,
  rehypeTextDirection,
} from './markdown';
import { rehypeMessageHtml } from './message-html';

const schema = { ...defaultSchema, tagNames: [...(defaultSchema.tagNames ?? []), 'u'] };
const remarkPlugins: PluggableList = [remarkGfm, remarkLinkDestinations];
const html = (text: string) => (text.includes('<') ? [rehypeMessageHtml] : []);

export function formatMarkdown(
  children: string,
  options: Pick<Options, 'components' | 'allowedElements'>,
) {
  return Markdown({
    ...options,
    children,
    unwrapDisallowed: true,
    remarkPlugins,
    rehypePlugins: [
      ...html(children),
      rehypeMessageBreaks,
      rehypeLocalLinks,
      [rehypeSanitize, schema],
      rehypeTextDirection,
      rehypeDropBlankMessage,
    ],
  });
}

export function parseMarkdown(text: string) {
  const parser = unified()
    .use(remarkParse)
    .use(remarkPlugins)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(html(text))
    .use(rehypeLocalLinks)
    .use(rehypeSanitize);
  return parser.runSync(parser.parse(text)) as Root;
}
