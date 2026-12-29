import Markdown from 'react-markdown';

export function PrivacyNotice({ content }: { content: string }) {
  return (
    <Markdown
      skipHtml
      allowedElements={[
        'h2',
        'h3',
        'h4',
        'p',
        'a',
        'strong',
        'em',
        'ul',
        'ol',
        'li',
        'blockquote',
        'br',
        'code',
      ]}
      unwrapDisallowed
      components={{
        a: ({ href, children }) => (
          <a href={href} rel="noopener noreferrer">
            {children}
          </a>
        ),
      }}
    >
      {content}
    </Markdown>
  );
}
