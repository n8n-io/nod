import { useEffect, useState } from 'react';
import { ApiError, api, errorMessage } from '../lib/api';
import { BrandMark } from '../components/brand';
import { BrowserHandoff } from '../components/browser-handoff';
import { Button, Loading } from '../components/ui';

type State = {
  step: 'opening' | 'open' | 'moved' | 'ended' | 'declined' | 'failed';
  turnId?: string;
  error?: string;
};

export function HandoffLink({ secret }: { secret: string }) {
  const [state, setState] = useState<State>({ step: 'opening' });
  const [attempt, setAttempt] = useState(0);
  const [declining, setDeclining] = useState(false);
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Nod’s browser · Nod';
    return () => {
      document.title = previousTitle;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setState({ step: 'opening' });
    void api<{ turnId: string }>('/api/handoff-link/claim', {
      method: 'POST',
      body: JSON.stringify({ key: secret }),
      signal: controller.signal,
    }).then(
      ({ turnId }) => {
        if (!controller.signal.aborted) setState({ step: 'open', turnId });
      },
      (reason) => {
        if (controller.signal.aborted) return;
        setState(
          reason instanceof ApiError && reason.status === 404
            ? { step: 'ended' }
            : { step: 'failed', error: errorMessage(reason) },
        );
      },
    );
    return () => controller.abort();
  }, [secret, attempt]);
  async function decline() {
    setDeclining(true);
    try {
      await api('/api/browser-handoff/decline', {
        method: 'POST',
        body: JSON.stringify({ turnId: state.turnId }),
      });
      setState({ step: 'declined' });
    } catch (reason) {
      setState(
        !(reason instanceof ApiError)
          ? { step: 'failed', error: errorMessage(reason) }
          : reason.code === 'handoff_moved'
            ? { step: 'moved' }
            : reason.status === 404
              ? { step: 'ended' }
              : { step: 'failed', error: errorMessage(reason) },
      );
    } finally {
      setDeclining(false);
    }
  }
  return (
    <main className="handoff-link">
      <header className="handoff-link-header">
        <BrandMark small />
        <span>Nod handed you this page</span>
      </header>
      {state.turnId ? (
        <BrowserHandoff
          key={state.turnId}
          turnId={state.turnId}
          onMoved={() => setState({ step: 'moved' })}
        >
          <Button variant="ghost" size="sm" disabled={declining} onClick={() => void decline()}>
            I can’t do this here
          </Button>
        </BrowserHandoff>
      ) : state.step === 'opening' ? (
        <Loading label="Opening Nod’s browser…" />
      ) : (
        <div className="handoff-link-notice">
          <p role={state.step === 'failed' ? 'alert' : 'status'}>
            {state.step === 'moved'
              ? 'This page moved to your other device.'
              : state.step === 'declined'
                ? 'Nod knows you can’t take over here. Go back to your chat with Nod.'
                : state.step === 'ended'
                  ? 'This link no longer works. Go back to your chat with Nod, and ask for a new link if Nod still needs you.'
                  : state.error}
          </p>
          {(state.step === 'moved' || state.step === 'failed') && (
            <Button onClick={() => setAttempt((value) => value + 1)}>
              {state.step === 'moved' ? 'Use it here' : 'Try again'}
            </Button>
          )}
        </div>
      )}
    </main>
  );
}
