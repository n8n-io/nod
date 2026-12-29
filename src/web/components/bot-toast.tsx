import { Toast, Toaster, createToaster } from '../ui/toast';

const botToasts = createToaster();

export function toast(text: string) {
  botToasts.add({ id: 'bot', description: text, timeout: 2400 });
}

export function Toasts() {
  return (
    <Toaster toaster={botToasts}>
      {(item) => (
        <Toast.Root key={item.id} toast={item} className="bot-toast" role="group">
          <Toast.Description render={<span />} />
        </Toast.Root>
      )}
    </Toaster>
  );
}
