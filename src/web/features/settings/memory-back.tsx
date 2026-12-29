import { createContext, useContext } from 'react';
import { CaretLeftIcon } from '../../ui/icons';
import { Button } from '../../ui/button';

export const BackLabel = createContext('Memory');

export function Back({ onBack, disabled }: { onBack?: () => void; disabled?: boolean }) {
  const label = useContext(BackLabel);
  return onBack ? (
    <Button variant="ghost" className="memory-back" disabled={disabled} onClick={onBack}>
      <CaretLeftIcon aria-hidden="true" />
      {label}
    </Button>
  ) : null;
}
