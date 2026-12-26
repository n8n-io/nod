import { useUnmountOnClose } from './unmount-on-close';

export function useClosingRoot<Details>(
  open: boolean | undefined,
  onOpenChange: ((open: boolean, details: Details) => void) | undefined,
) {
  const actions = useUnmountOnClose(open);
  return {
    actionsRef: actions,
    onOpenChange(next: boolean, details: Details) {
      onOpenChange?.(next, details);
      if (!next && !(details as { isCanceled?: boolean }).isCanceled) actions.current?.unmount();
    },
  };
}
