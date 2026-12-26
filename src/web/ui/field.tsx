import type { ReactNode } from 'react';
import { Field as FieldPrimitive } from '@base-ui/react/field';

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <FieldPrimitive.Root className="field">
      <FieldPrimitive.Label className="field-label">{label}</FieldPrimitive.Label>
      {children}
      {hint && (
        <FieldPrimitive.Description className="field-hint">{hint}</FieldPrimitive.Description>
      )}
    </FieldPrimitive.Root>
  );
}
