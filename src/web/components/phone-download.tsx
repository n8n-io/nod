import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { errorMessage } from '../lib/api';
import { Button } from '../ui/button';
import { CheckIcon, CopyIcon, PhoneIcon } from '../ui/common-icons';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog';
import './phone-pairing.css';

function downloadLink(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 2048)
      return url.href;
  } catch {
    return;
  }
}

function DownloadLink({ url }: { url: string }) {
  const [status, setStatus] = useState<'ready' | 'copying' | 'copied'>('ready');
  const [error, setError] = useState('');

  useEffect(() => {
    if (status !== 'copied') return;
    const timer = setTimeout(() => setStatus('ready'), 1600);
    return () => clearTimeout(timer);
  }, [status]);

  async function copy() {
    setStatus('copying');
    setError('');
    try {
      if (!navigator.clipboard) throw new Error('Clipboard access is unavailable in this window.');
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch (cause) {
      setStatus('ready');
      setError(`Couldn’t copy the link. ${errorMessage(cause)} Select and copy the link above.`);
    }
  }

  return (
    <div className="phone-download-link">
      <a
        className="text-link phone-download-url"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        dir="ltr"
        data-analytics-private
      >
        {url}
      </a>
      <Button
        className="phone-download-copy"
        size="lg"
        onClick={copy}
        disabled={status === 'copying'}
        focusableWhenDisabled
        aria-busy={status === 'copying'}
      >
        <span className="phone-download-copy-icon" data-copied={status === 'copied'}>
          <CopyIcon size="nav" />
          <CheckIcon size="nav" />
        </span>
        <span role="status" aria-live="polite" aria-atomic="true">
          {status === 'copied'
            ? 'Link copied'
            : status === 'copying'
              ? 'Copying link…'
              : 'Copy download link'}
        </span>
      </Button>
      {error && (
        <p className="phone-download-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function PhoneDownload({ downloadUrl }: { downloadUrl?: string } = {}) {
  const url = downloadLink(downloadUrl);
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="secondary" />}>
        <PhoneIcon size="nav" aria-hidden="true" />
        Get the app for iPhone
      </DialogTrigger>
      <DialogContent className="phone-download" bare>
        {!url && <PhoneIcon size="2xl" className="phone-download-unavailable" />}
        <div className="dialog-heading phone-download-heading">
          <DialogTitle>Nod for iPhone</DialogTitle>
          <DialogDescription>
            {url
              ? 'Your chats and tasks, wherever you go.'
              : 'The iPhone download link isn’t available in this build.'}
          </DialogDescription>
        </div>
        {url ? (
          <>
            <figure className="phone-download-code">
              <QRCodeSVG
                value={url}
                title="Scan to download Nod for iPhone"
                role="img"
                size={168}
                marginSize={4}
                level="M"
                fgColor="var(--black)"
                bgColor="var(--gray-0)"
              />
              <figcaption>Scan with your iPhone camera.</figcaption>
            </figure>
            <DownloadLink key={url} url={url} />
          </>
        ) : (
          <DialogClose render={<Button variant="secondary" size="lg" />}>Done</DialogClose>
        )}
      </DialogContent>
    </Dialog>
  );
}
