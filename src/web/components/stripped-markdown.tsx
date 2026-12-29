import Markdown from 'react-markdown';

export default function StrippedMarkdown({ text }: { text: string }) {
  return (
    <Markdown allowedElements={[]} unwrapDisallowed>
      {text}
    </Markdown>
  );
}
