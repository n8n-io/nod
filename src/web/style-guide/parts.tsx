import { useId, type ReactNode } from 'react';
import i18n from '../lib/i18n';

export const controlSizes = ['sm', 'md', 'lg'] as const;

type State = 'default' | 'hover' | 'focus' | 'active' | 'disabled';
export const stateClass: Record<State, string | undefined> = {
  default: undefined,
  hover: 'pseudo-hover',
  focus: 'pseudo-focus pseudo-focus-visible pseudo-focus-within',
  active: 'pseudo-hover pseudo-active',
  disabled: undefined,
};
const interactiveStates: State[] = ['default', 'hover', 'focus', 'active', 'disabled'];

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="gallery-section" aria-labelledby={title && id}>
      {title && <h2 id={id}>{title}</h2>}
      {children}
    </section>
  );
}

export function Grid({ children, columns }: { children: ReactNode; columns?: number }) {
  return (
    <div
      className="gallery-grid"
      style={columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}
    >
      {children}
    </div>
  );
}

export function Cell({
  label,
  children,
  wide,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <figure className="gallery-cell" data-wide={wide || undefined}>
      <div className="gallery-stage">{children}</div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

export function StateRow({
  label,
  render,
  states = interactiveStates,
}: {
  label: string;
  render(state: State): ReactNode;
  states?: State[];
}) {
  return (
    <div className="gallery-state-row">
      <span className="gallery-row-label">{label}</span>
      {states.map((state) => (
        <div key={state} className="gallery-state">
          <div className="gallery-stage">{render(state)}</div>
          <span>{state}</span>
        </div>
      ))}
    </div>
  );
}

export const selectOptions = [
  { value: 'daily', label: i18n.t('settings:schedules.everyDay') },
  { value: 'weekly', label: i18n.t('settings:schedules.freqWeekly') },
  { value: 'monthly', label: i18n.t('settings:schedules.freqMonthly') },
] as const;

export type Repeat = (typeof selectOptions)[number]['value'];
