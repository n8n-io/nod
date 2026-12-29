import { useRef, useState } from 'react';
import { CaretDownIcon, PlusIcon } from '../ui/icons';
import {
  modelProviderNames,
  type ModelRoute,
  type ModelSelection,
  type WorkUsage,
} from '../../shared/models';
import { appPages } from '../../shared/app-links';
import { useModels } from '../hooks/use-models';
import { Button } from '../ui/button';
import { connectionName } from './model-provider';
import { OnDemand } from './on-demand';
import './models.css';

const loadChoices = () => import('./model-picker-choices');
const loadSettings = () => import('./models');

export interface ModelTarget {
  title: string;
  value: ModelRoute | null;
  defaults: Array<{ value: 'light' | null; label: string; model: ModelSelection | null }>;
  usage?: WorkUsage;
  save(value: ModelRoute | null): Promise<true | string>;
}

const pickerWidth = 320;
const detailsRoom = 252;

export function ModelPicker({
  surface = 'settings',
  label,
  target,
  usage: chatUsage,
  appearance = 'button',
  value,
}: {
  surface?: 'settings' | 'onboarding';
  label?: string;
  target?: ModelTarget;
  usage?: WorkUsage;
  appearance?: 'button' | 'quiet';
  value?: string;
}) {
  const models = useModels();
  const [cramped, setCramped] = useState(false);
  const [saving, setSaving] = useState(false);
  const [opened, setOpened] = useState(0);
  const [open, setOpen] = useState(false);
  const [manage, setManage] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = target
    ? target.value && target.value !== 'light'
      ? target.value
      : (target.defaults.find((item) => item.value === target.value)?.model ?? undefined)
    : models.data?.selection;
  const connection = models.data?.connections.find((item) => item.id === selected?.connectionId);
  const model = connection?.models.find((item) => item.id === selected?.modelId);
  const sourceDescription = connection
    ? [...new Set([modelProviderNames[connection.provider], connectionName(connection)])].join(
        ' · ',
      )
    : '';
  const canChoose = (models.data?.connections ?? []).some(
    (source) =>
      source.status === 'connected' && source.models.some((item) => !target || !item.audio),
  );
  const changeOpen = (value: boolean) => {
    if (!models.busy && !saving) setOpen(value);
  };
  const openPicker = () => {
    if (open) return changeOpen(false);
    const anchor = trigger.current?.getBoundingClientRect();
    const right = Math.min(window.innerWidth - 12, Math.max(anchor?.right ?? 0, pickerWidth + 12));
    setCramped(right - pickerWidth < detailsRoom && window.innerWidth - right < detailsRoom);
    models.setError('');
    if (!canChoose) return setManage(true);
    setOpened(opened + 1);
    setOpen(true);
  };
  const shown = value ?? model?.name;
  const modelLabel = shown
    ? [shown, model && shown !== model.name ? model.name : undefined, sourceDescription]
        .filter(Boolean)
        .join(', ')
    : 'not available';
  const triggerLabel = [
    label && label !== model?.name ? label : undefined,
    target || shown
      ? `${target?.title ?? 'Choose model'}: ${modelLabel}`
      : canChoose
        ? 'Choose a model'
        : 'Connect a model',
  ]
    .filter(Boolean)
    .join(', ');
  const triggerTitle = model
    ? `${model.name} · ${sourceDescription}${model.audio ? ` · ${model.textModelName ? `Text support: ${model.textModelName}` : 'Text model unavailable'}` : ''}`
    : undefined;
  return (
    <div className="model-picker">
      <Button
        ref={trigger}
        type="button"
        variant={label && appearance !== 'quiet' ? 'secondary' : 'ghost'}
        className="model-picker-trigger"
        disabled={models.loading}
        onClick={openPicker}
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={triggerTitle}
      >
        {label ?? (
          <>
            <span className="model-picker-name">
              {value ?? model?.name ?? (canChoose ? 'Choose a model' : 'Connect a model')}
            </span>
            {model || value ? <CaretDownIcon size="xs" /> : <PlusIcon />}
          </>
        )}
      </Button>
      {surface === 'settings' &&
        model &&
        connection?.status === 'reconnect' &&
        window.location.pathname !== '/settings/models' && (
          <a className="model-needs-reconnect" href="/settings/models">
            Reconnect in {appPages['/settings/models']}
          </a>
        )}
      <OnDemand load={loadChoices} open={open} onDismiss={() => setOpen(false)}>
        {({ ModelPickerChoices }) => (
          <ModelPickerChoices
            key={opened}
            surface={surface}
            target={target}
            usage={target ? target.usage : chatUsage}
            selected={selected}
            trigger={trigger}
            cramped={cramped}
            saving={saving}
            onSaving={setSaving}
            open={open}
            onOpenChange={changeOpen}
            onChosen={() => setOpen(false)}
          />
        )}
      </OnDemand>
      <OnDemand load={loadSettings} open={manage} onDismiss={() => setManage(false)}>
        {({ ModelSettingsDialog }) => (
          <ModelSettingsDialog
            open={manage}
            onOpenChange={setManage}
            finalFocus={() => trigger.current ?? false}
            Picker={ModelPicker}
          />
        )}
      </OnDemand>
    </div>
  );
}
