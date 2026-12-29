import { useEffect, useRef, type ReactNode } from 'react';
import { desktopRuntimeAvailable } from '../lib/desktop-bridge';
import '../ui/glyph.css';
import './setup-progress.css';

const openingMark = (
  <svg
    className="ob-glyph ob-glyph-bounce setup-progress-mark"
    viewBox="0 0 32 32"
    width={112}
    height={112}
    fill="none"
    aria-hidden="true"
  >
    <circle cx="16" cy="16" r="10" stroke="currentColor" strokeWidth="4" />
    <g className="ob-glyph-orbit">
      <circle cx="25" cy="6" r="4" fill="var(--brand-pink)" />
    </g>
  </svg>
);

export function SetupScreen({
  title,
  description,
  error,
  mark = openingMark,
  line,
  children,
  footer,
  local = desktopRuntimeAvailable(),
}: {
  title: string;
  description?: string;
  error?: string;
  mark?: ReactNode;
  line?: string;
  children?: ReactNode;
  footer?: ReactNode;
  local?: boolean;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!panel.current?.closest('[inert]')) panel.current?.focus();
  }, []);
  return (
    <main className="setup-progress" ref={panel} tabIndex={-1} aria-label={title}>
      <div className="setup-progress-content">
        {mark}
        <div className="setup-progress-message">
          <div
            className="setup-progress-status"
            data-analytics-private
            role={error ? 'alert' : 'status'}
          >
            <h1>{title}</h1>
            {description && <p>{description}</p>}
            {error && <p data-analytics-private>{error}</p>}
          </div>
          {line && <p className="setup-progress-meta">{line}</p>}
        </div>
        {children}
      </div>
      <footer className="setup-progress-footer">
        <p className="setup-progress-note">
          Your workspace, browser and data stay on {local ? 'this computer' : 'your server'}. Your
          chosen AI providers process requests; browsing and connected apps contact external
          services.
        </p>
        {footer}
      </footer>
    </main>
  );
}
