import * as React from 'react';
import { Field as FieldPrimitive } from '@base-ui/react/field';
import { Input as InputPrimitive } from '@base-ui/react/input';
import { clsx as cn } from 'clsx';

export const FieldContext = React.createContext<{ label?: string; hintId?: string }>({});

export function fieldAria(
  props: { 'aria-label'?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string },
  hintId: string | undefined,
) {
  return {
    ...(props['aria-label'] && !props['aria-labelledby'] && { 'aria-labelledby': undefined }),
    ...(hintId && {
      'aria-describedby': cn(props['aria-describedby'], hintId),
    }),
  };
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  const generatedHintId = React.useId();
  const hintId = hint ? generatedHintId : undefined;
  const context = React.useMemo(() => ({ label, hintId }), [label, hintId]);
  return (
    <FieldPrimitive.Root className="field">
      <FieldPrimitive.Label className="field-label">{label}</FieldPrimitive.Label>
      <FieldContext.Provider value={context}>
        {React.Children.map(children, (child) =>
          React.isValidElement<Record<string, string | undefined>>(child) &&
          (child.type === 'input' || child.type === 'textarea')
            ? React.createElement(InputPrimitive, {
                ...child.props,
                ...fieldAria(child.props, hintId),
                render: React.createElement(child.type),
              })
            : child,
        )}
      </FieldContext.Provider>
      {hint && (
        <FieldPrimitive.Description id={hintId} className="field-hint">
          {hint}
        </FieldPrimitive.Description>
      )}
    </FieldPrimitive.Root>
  );
}
