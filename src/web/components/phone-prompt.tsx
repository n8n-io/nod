import { useState } from 'react';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
import { Button } from '../ui/button';
import { XIcon } from '../ui/common-icons';
import './phone-prompt.css';

const dismissedKey = 'nod.iphone-download-dismissed';

export function PairingPrompt() {
  const [dismissed, setDismissed] = useState(() => readUiPreference(dismissedKey) === 'true');
  if (dismissed) return null;
  return (
    <div className="bot-phone">
      <button
        type="button"
        className="bot-phone-action"
        aria-haspopup="dialog"
        onClick={() =>
          window.dispatchEvent(new CustomEvent('nod:open-settings', { detail: 'iphones' }))
        }
      >
        <span className="bot-phone-preview" aria-hidden="true" />
        Chat with Nod on iPhone
      </button>
      <Button
        variant="ghost"
        size="sm"
        square
        aria-label="Dismiss iPhone setup suggestion"
        onClick={() => {
          writeUiPreference(dismissedKey, 'true');
          setDismissed(true);
        }}
      >
        <XIcon size="sm" aria-hidden="true" />
      </Button>
    </div>
  );
}
