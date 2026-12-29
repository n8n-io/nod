import { useEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage, partFailed } from '../lib/api';
import { Button } from '../ui/button';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '../ui/dialog';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { ReloadNod } from './reload-nod';

type Load<Module> = () => Promise<Module>;

const modules = new Map<Load<unknown>, unknown>();

export const isLoaded = (load: Load<unknown>) => modules.has(load);

export function OnDemand<Module>({
  load,
  open = true,
  children,
  onDismiss,
  onReady,
}: {
  load: Load<Module>;
  open?: boolean;
  children(module: Module): ReactNode;
  onDismiss?(): void;
  onReady?(): void;
}) {
  const [module, setModule] = useState(() => modules.get(load) as Module | undefined);
  const [wanted, setWanted] = useState(open);
  if (open && !wanted) setWanted(true);
  const [slow, setSlow] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown }>();
  const dismissed = useRef(false);
  const ready = useRef(!!module);
  useEffect(() => {
    if (!open || module || failure) return;
    let active = true;
    const timer = setTimeout(() => setSlow(true), 400);
    load().then(
      (loaded) => {
        modules.set(load, loaded);
        if (active) setModule(loaded);
      },
      (cause) => {
        partFailed(load, cause);
        if (active) setFailure({ cause });
      },
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [load, open, module, failure]);
  useEffect(() => {
    if (!module || ready.current) return;
    ready.current = true;
    onReady?.();
  }, [module]);
  if (module) return wanted && children(module);
  if (!open) return null;
  const reason = failure && `This part of Nod could not load. ${errorMessage(failure.cause)}`;
  const retry = failure && (
    <>
      <Button type="button" variant="secondary" onClick={() => setFailure(undefined)}>
        Try again
      </Button>
      <ReloadNod cause={failure.cause} />
    </>
  );
  if (!onDismiss)
    return failure ? (
      <Notice>
        {reason} {retry}
      </Notice>
    ) : (
      <Loading />
    );
  if (!slow && !failure) return null;
  return (
    <Dialog
      key="loading"
      open
      onOpenChange={() => {
        dismissed.current = true;
        onDismiss();
      }}
    >
      <DialogContent finalFocus={() => dismissed.current}>
        <DialogTitle className={failure ? undefined : 'sr-only'}>
          {failure ? 'Could not open this' : 'Loading…'}
        </DialogTitle>
        {failure ? (
          <>
            <Notice>{reason}</Notice>
            <DialogActions>{retry}</DialogActions>
          </>
        ) : (
          <Loading />
        )}
      </DialogContent>
    </Dialog>
  );
}
