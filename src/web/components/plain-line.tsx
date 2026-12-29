import { lazy, Suspense } from 'react';

const Stripped = lazy(() =>
  import('./stripped-markdown').catch(() => ({
    default: ({ text }: { text: string }) => <>{text}</>,
  })),
);

const plain = /^(?![#+-]|\d+[.)])[^\s\\`*_~[\]<>&|]([^\n\t\\`*_~[\]<>&|]*[^\s\\`*_~[\]<>&|])?$/;

export function PlainLine({ text }: { text: string }) {
  return plain.test(text) ? (
    text
  ) : (
    <Suspense fallback={text}>
      <Stripped text={text} />
    </Suspense>
  );
}
