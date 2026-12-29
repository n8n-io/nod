import type { Root } from 'mdast';
import remarkInlineLinks from 'remark-inline-links';
import { visit } from 'unist-util-visit';

export function remarkLinkDestinations() {
  return (tree: Root) => {
    remarkInlineLinks()(tree);
    visit(tree, 'link', (node) => {
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, href: node.url } };
    });
  };
}
