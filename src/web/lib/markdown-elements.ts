import { createElement, Fragment, type Attributes, type ReactNode } from 'react';
import type { Element, ElementContent, Root } from 'hast';
import type { Components } from 'react-markdown';

export interface MarkdownElements {
  components?: Components;
  allowedElements?: readonly string[];
}

const spaceless = ['table', 'thead', 'tbody', 'tr'];

export function markdownElements(
  tree: Root,
  { components = {}, allowedElements }: MarkdownElements,
) {
  const flatten = (nodes: ElementContent[]): ElementContent[] =>
    allowedElements
      ? nodes.flatMap((node) =>
          node.type === 'element' && !allowedElements.includes(node.tagName)
            ? flatten(node.children)
            : [node],
        )
      : nodes;
  const childrenOf = (parent: Root | Element) => {
    const counts: Record<string, number> = {};
    const children: ReactNode[] = [];
    for (const node of flatten(parent.children as ElementContent[])) {
      if (node.type === 'text') {
        if (parent.type === 'root' || !spaceless.includes(parent.tagName))
          children.push(node.value);
      } else if (node.type === 'element') {
        const { tagName } = node;
        const component = components[tagName as keyof Components] ?? tagName;
        const inside = childrenOf(node);
        counts[tagName] = (counts[tagName] ?? -1) + 1;
        const props: Attributes & Record<string, unknown> = {
          key: `${tagName}-${counts[tagName]}`,
        };
        const { align, ...properties } = node.properties;
        for (const [name, value] of Object.entries(properties))
          props[name] = Array.isArray(value) ? value.join(' ') : value;
        if (align) props.style = { textAlign: align };
        if (component !== tagName) props.node = node;
        if (inside) props.children = inside;
        children.push(createElement(component as string, props));
      }
    }
    return children.length > 1 ? children : children[0];
  };
  return createElement(Fragment, null, childrenOf(tree));
}
