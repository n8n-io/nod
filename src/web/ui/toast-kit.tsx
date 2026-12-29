import { useEffect, type ReactNode } from 'react';
import { Toast } from '@base-ui/react/toast';

export const Root = Toast.Root;
export const Description = Toast.Description;
export const Close = Toast.Close;

export function Toaster<Data extends object>({
  manager,
  container,
  className,
  children,
  onReady,
}: {
  manager: ReturnType<typeof Toast.createToastManager<Data>>;
  container: Toast.Portal.Props['container'];
  className?: string;
  children(toasts: Toast.Root.ToastObject<Data>[]): ReactNode;
  onReady(): () => void;
}) {
  useEffect(onReady, [onReady]);
  return (
    <Toast.Provider toastManager={manager}>
      <Toast.Portal container={container}>
        <Toast.Viewport className={className}>
          <Toasts<Data>>{children}</Toasts>
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function Toasts<Data extends object>({
  children,
}: {
  children(toasts: Toast.Root.ToastObject<Data>[]): ReactNode;
}) {
  return children(Toast.useToastManager<Data>().toasts);
}
