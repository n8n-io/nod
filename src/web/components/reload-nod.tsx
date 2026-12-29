import { isMissingFile } from '../lib/api';
import { Button } from '../ui/button';

export function ReloadNod({ cause }: { cause: unknown }) {
  return (
    isMissingFile(cause) && (
      <Button type="button" variant="secondary" onClick={() => location.reload()}>
        Reload Nod
      </Button>
    )
  );
}
