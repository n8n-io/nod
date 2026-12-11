import { useEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { BrowserHandoffField } from '../../shared/browser-handoff';
import {
  controlFor,
  keyboardFor,
  picked,
  type KeyboardKind,
  type MovedFrom,
} from '../lib/browser-handoff';
import { ArrowDown, ArrowUp, Check } from './icons';
import { Button } from './ui';

export type BrowserHandoffControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const typed: Record<KeyboardKind, { type: string; inputMode?: 'decimal'; hint: string }> = {
  text: { type: 'text', hint: 'Type here' },
  password: { type: 'password', hint: 'Password' },
  code: { type: 'text', hint: 'Code' },
  email: { type: 'email', hint: 'Email' },
  tel: { type: 'tel', hint: 'Phone number' },
  numeric: { type: 'text', inputMode: 'decimal', hint: 'Number' },
  url: { type: 'url', hint: 'Web address' },
};

export function BrowserHandoffPicker({
  field,
  value,
  control,
  onChoose,
  onStep,
  open,
  className,
  style,
}: {
  field: BrowserHandoffField;
  value: string;
  control: RefObject<BrowserHandoffControl | null>;
  onChoose(value: string): void;
  onStep?(direction: 'previous' | 'next'): void;
  open?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  useEffect(() => {
    if (!open) return;
    try {
      (control.current as HTMLSelectElement | null)?.showPicker?.();
    } catch {}
  }, [field.id, open, control]);
  const shared = {
    className,
    style,
    value,
    'aria-label': field.label || field.host,
    onChange: (event: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) =>
      onChoose(event.currentTarget.value),
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key !== 'Tab' || !onStep) return;
      event.preventDefault();
      onStep(event.shiftKey ? 'previous' : 'next');
    },
  };
  return field.kind === 'select' ? (
    <select {...shared} ref={control as RefObject<HTMLSelectElement | null>}>
      {!field.options?.some((option) => option.value === value) && <option value={value} />}
      {(field.options ?? []).map((option, index) => (
        <option key={index} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  ) : (
    <input
      {...shared}
      ref={control as RefObject<HTMLInputElement | null>}
      type={field.inputType ?? 'date'}
      min={field.min || undefined}
      max={field.max || undefined}
    />
  );
}

export function BrowserHandoffFieldBar({
  field,
  value,
  bottom,
  control,
  movedFrom,
  onValue,
  onChoose,
  onKey,
  onBackEmpty,
  onStep,
}: {
  field: BrowserHandoffField;
  value: string;
  bottom: number;
  control: RefObject<BrowserHandoffControl | null>;
  movedFrom?: MovedFrom;
  onValue(value: string, composing: boolean): void;
  onChoose(value: string): void;
  onKey(key: string): void;
  onBackEmpty(): void;
  onStep(direction: 'previous' | 'next'): void;
}) {
  const kind = controlFor(field);
  const composing = useRef(false);
  const backEmpty = useRef(onBackEmpty);
  backEmpty.current = onBackEmpty;
  useEffect(() => {
    const element = control.current;
    if (!element || element.tagName === 'SELECT' || kind.startsWith('date')) return;
    const erase = (event: Event) => {
      if (!element.value && (event as InputEvent).inputType?.startsWith('delete'))
        backEmpty.current();
    };
    element.addEventListener('beforeinput', erase);
    return () => element.removeEventListener('beforeinput', erase);
  }, [control, kind]);
  const keyboard = typed[keyboardFor(field.kind)];
  const shared = {
    value,
    'aria-label': field.label || field.host,
    placeholder: keyboard.hint,
    autoCorrect: 'off',
    spellCheck: false,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onValue(
        event.currentTarget.value,
        composing.current || Boolean((event.nativeEvent as InputEvent).isComposing),
      ),
    onCompositionStart: () => {
      composing.current = true;
    },
    onCompositionEnd: (event: React.CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      composing.current = false;
      onValue(event.currentTarget.value, false);
    },
  } as const;
  return createPortal(
    <div className="browser-handoff-field" style={{ top: bottom }}>
      {movedFrom && (
        <p key={`moved:${field.id}`}>
          <Check size={14} aria-hidden="true" />
          {movedFrom.label} <strong>{movedFrom.value}</strong>
        </p>
      )}
      <span key={`label:${field.id}`} aria-live="polite">
        <strong>{field.host || 'Unknown website'}</strong>
        {movedFrom && !movedFrom.row && field.label ? `Next: ${field.label}` : field.label}
      </span>
      <input
        className="browser-handoff-step browser-handoff-step-previous"
        aria-label="Previous"
        onFocus={() => onStep('previous')}
      />
      <div>
        {picked(field) ? (
          <BrowserHandoffPicker
            key={kind}
            field={field}
            value={value}
            control={control}
            onChoose={onChoose}
            onStep={onStep}
          />
        ) : field.multiline ? (
          <textarea
            {...shared}
            key={kind}
            ref={control as RefObject<HTMLTextAreaElement | null>}
            rows={2}
            autoCapitalize="sentences"
          />
        ) : (
          <input
            {...shared}
            key={kind}
            ref={control as RefObject<HTMLInputElement | null>}
            type={field.masked ? 'password' : keyboard.type}
            inputMode={field.digits ? 'numeric' : keyboard.inputMode}
            autoComplete={field.kind === 'code' ? 'one-time-code' : 'off'}
            autoCapitalize={field.kind === 'text' ? 'sentences' : 'off'}
            enterKeyHint="go"
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Backspace' && !event.currentTarget.value) {
                event.preventDefault();
                return onBackEmpty();
              }
              if (event.key !== 'Enter' && event.key !== 'Tab') return;
              event.preventDefault();
              onKey(`${event.shiftKey ? 'Shift+' : ''}${event.key}`);
            }}
          />
        )}
        {!field.row &&
          (['previous', 'next'] as const).map((direction) => (
            <Button
              key={direction}
              variant="ghost"
              size="icon"
              tabIndex={-1}
              aria-label={direction === 'next' ? 'Next field' : 'Previous field'}
              onMouseDown={(event) => event.preventDefault()}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => onStep(direction)}
            >
              {direction === 'next' ? <ArrowDown size={16} /> : <ArrowUp size={16} />}
            </Button>
          ))}
      </div>
      <input className="browser-handoff-step" aria-label="Next" onFocus={() => onStep('next')} />
    </div>,
    document.body,
  );
}
