import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { mergeProps, mergeRefs, type Props } from './props';

const Context = createContext<{
  label: string;
  control: string;
  labelId: string;
  hintId?: string;
} | null>(null);

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  const control = useId();
  const labelId = `${control}label`;
  const [hintId, setHintId] = useState<string>();
  useLayoutEffect(() => setHintId(hint && `${control}hint`), [control, hint]);
  return (
    <div className="field">
      <label
        className="field-label"
        id={labelId}
        htmlFor={control}
        onMouseDown={(event) => {
          if (event.detail > 1) event.preventDefault();
        }}
      >
        {label}
      </label>
      <Context value={{ label, control, labelId, hintId }}>{children}</Context>
      {hint && (
        <p className="field-hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}

export const useFieldLabel = () => useContext(Context)?.label;

export function useField(props: {
  id?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
}) {
  const field = useContext(Context);
  return {
    id: field?.control ?? props.id,
    'aria-labelledby': props['aria-labelledby'] ?? field?.labelId,
    'aria-describedby':
      [props['aria-describedby'], field?.hintId].filter(Boolean).join(' ') || undefined,
  };
}

type TextProps = ComponentProps<'input'> & ComponentProps<'textarea'>;

export function useTextField(props: TextProps) {
  const field = useContext(Context);
  const names = useField(props);
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const ref = useMemo(() => mergeRefs(input, props.ref), [props.ref]);
  const [invalid, setInvalid] = useState(false);
  const initial = useRef(props.value ?? props.defaultValue ?? '');
  const changed = useRef(false);
  function change(value: unknown) {
    changed.current ||= String(value) !== String(initial.current);
    if (invalid && !(input.current!.validity.valueMissing && changed.current)) setInvalid(false);
  }
  useLayoutEffect(() => {
    if (props.value !== undefined) change(props.value);
  }, [props.value]);
  return {
    ...mergeProps(
      {
        onChange(event: { currentTarget: HTMLInputElement }) {
          if (props.value === undefined) change(event.currentTarget.value);
        },
        onKeyDown({ key, currentTarget }: KeyboardEvent<HTMLInputElement>) {
          if (!field || key !== 'Enter' || currentTarget.tagName !== 'INPUT') return;
          const { validity, willValidate } = currentTarget;
          const failures = Object.keys(ValidityState.prototype).filter(
            (name) => name !== 'valid' && validity[name as keyof ValidityState],
          );
          setInvalid(
            willValidate && failures.some((name) => name !== 'valueMissing' || changed.current),
          );
        },
      },
      props,
    ),
    ...names,
    ...(invalid && { 'aria-invalid': true }),
    ref,
  } as Props;
}
