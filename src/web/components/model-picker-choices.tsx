import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { Autocomplete } from '@base-ui/react/autocomplete';
import { Popover } from '../ui/popover';
import { BrainIcon, CheckIcon, EyeIcon, MicrophoneIcon } from '../ui/icons';
import {
  canReuseWorkCost,
  modelProviderNames,
  modelSource,
  repriceUsd,
  type ModelChoice,
  type ModelConnection,
  type ModelSelection,
  type WorkUsage,
} from '../../shared/models';
import { modelSelection, recommendedModel, useModels } from '../hooks/use-models';
import { analyticsForCurrentSession } from '../lib/analytics';
import { money } from '../lib/money';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { Notice } from '../ui/notice';
import { SearchField } from '../ui/search-field';
import { Tooltip } from '../ui/tooltip';
import type { ModelTarget } from './model-picker';
import { ModelProviderLogo, connectionName, listsPrices, tokenPrice } from './model-provider';

export function workPrice(usage: WorkUsage | undefined, model: ModelChoice | undefined) {
  const spent = usage ? usage.agentUsd + usage.otherUsd : 0;
  if (!usage || spent <= 0 || !model) return null;
  if (canReuseWorkCost(usage, model.id, model.pricing)) return money(spent);
  const value = repriceUsd(usage, model.pricing, model.audio);
  return value === null ? 'No price' : `≈ ${money(value)}`;
}

type ModelInfo = {
  price?: string | null;
  priceNote?: string;
  capabilities: string[];
  notes: string[];
};

const narrowPicker = '(max-width: 720px), (hover: none)';

function useNarrowPicker() {
  const [narrow, setNarrow] = useState(() => window.matchMedia(narrowPicker).matches);
  useEffect(() => {
    const query = window.matchMedia(narrowPicker);
    const update = () => setNarrow(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}

function modelNotes(source: ModelConnection, item: ModelChoice) {
  return [
    source.provider === 'google' &&
      (item.id === 'gemini-4-carbon' || item.id === 'gemini-4-neon') &&
      'Requires paid API access',
    source.provider === 'google' &&
      item.id === 'gemini-4-hydrogen' &&
      'Limited free access available',
    source.provider === 'google' &&
      item.id === 'gemini-3.8-flash' &&
      'Lower cost · Limited free access',
    item.audio &&
      (item.textModelName ? `Text support: ${item.textModelName}` : 'Text model unavailable'),
  ].filter((note): note is string => Boolean(note));
}

function modelCapabilities(item: ModelChoice) {
  return [
    item.images && { label: 'Reads images', icon: <EyeIcon size="sm" /> },
    item.audio && { label: 'Audio input', icon: <MicrophoneIcon size="sm" /> },
    item.efforts.some((effort) => effort !== 'off') && {
      label: 'Extra thinking',
      icon: <BrainIcon size="sm" />,
    },
  ].filter((capability) => !!capability);
}

export function ModelPickerChoices({
  surface,
  target,
  usage,
  selected,
  trigger,
  cramped,
  saving,
  onSaving,
  open,
  onOpenChange,
  onChosen,
}: {
  surface: 'settings' | 'onboarding';
  target?: ModelTarget;
  usage?: WorkUsage;
  selected?: ModelSelection | null;
  trigger: RefObject<HTMLButtonElement | null>;
  cramped: boolean;
  saving: boolean;
  onSaving(value: boolean): void;
  open: boolean;
  onOpenChange(value: boolean): void;
  onChosen(): void;
}) {
  const models = useModels();
  const narrowScreen = useNarrowPicker();
  const narrow = narrowScreen || cramped;
  const [targetError, setTargetError] = useState('');
  const busy = models.busy || saving;
  const pricedUsage = Boolean(usage && usage.agentUsd + usage.otherUsd > 0);
  const [search, setSearch] = useState('');
  const [highlighted, setHighlighted] = useState<string>();
  const [panel, setPanel] = useState<{ top: number; side: 'left' | 'right' } | null>(null);
  const [scrolled, setScrolled] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const connections = (models.data?.connections ?? []).filter(
    (source) => source.status === 'connected',
  );
  const available = connections.flatMap((source) =>
    source.models
      .filter((item) => !target || !item.audio)
      .map((item) => ({
        source,
        item,
        recommended: item.id === recommendedModel(source)?.id,
        key: `${source.id}:${item.id}`,
      })),
  );
  const current = useRef(available);
  current.current = available;
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const choices = available
    .filter(({ source, item }) =>
      words.every((word) =>
        `${item.name} ${item.id} ${source.label} ${source.keyEnding ?? ''} ${modelProviderNames[source.provider]} ${modelSource(source)}`
          .toLowerCase()
          .includes(word),
      ),
    )
    .sort(
      (a, b) =>
        Number(b.recommended) - Number(a.recommended) || a.item.name.localeCompare(b.item.name),
    );
  const groups = connections
    .map((source) => ({
      source,
      choices: choices.filter((choice) => choice.source.id === source.id),
    }))
    .filter((group) => group.choices.length);
  const enabled = groups
    .flatMap((group) => group.choices)
    .filter(({ item }) => !item.audio || item.textModelName);
  const leading =
    target && !words.length
      ? target.defaults.map((item) => ({ ...item, key: item.value ?? 'same' }))
      : [];
  const enabledKeys = [...leading.map(({ key }) => key), ...enabled.map(({ key }) => key)];
  const selectedKey = target
    ? target.value === 'light'
      ? 'light'
      : target.value
        ? `${target.value.connectionId}:${target.value.modelId}`
        : 'same'
    : selected
      ? `${selected.connectionId}:${selected.modelId}`
      : '';
  const describe = (choice: ModelSelection | null) => {
    const source = models.data?.connections.find((item) => item.id === choice?.connectionId);
    return {
      source,
      model: source?.models.find((item) => item.id === choice?.modelId),
    };
  };
  const info = new Map<string, ModelInfo>();
  for (const item of leading) {
    const { model: chosen } = describe(item.model);
    info.set(item.key, {
      price: workPrice(usage, chosen),
      priceNote: 'Last 30 days of this work',
      capabilities: chosen ? modelCapabilities(chosen).map((capability) => capability.label) : [],
      notes: [],
    });
  }
  for (const { source, item, key } of choices)
    info.set(key, {
      price: pricedUsage
        ? workPrice(usage, item)
        : target || item.ownerPricing || listsPrices(source.provider)
          ? tokenPrice(item.pricing)
          : null,
      priceNote: pricedUsage
        ? 'Last 30 days of this work'
        : item.ownerPricing
          ? 'Prices you set, in USD'
          : listsPrices(source.provider)
            ? 'Router price in USD; rates can vary'
            : 'USD per million tokens',
      capabilities: modelCapabilities(item).map((capability) => capability.label),
      notes: modelNotes(source, item),
    });
  const shownKey = highlighted ?? '';
  const found = !narrow && open ? info.get(shownKey) : undefined;
  const shownInfo =
    found && (found.price || found.capabilities.length || found.notes.length) ? found : undefined;
  useEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [search, open]);
  const hasInfo = Boolean(shownInfo);
  useLayoutEffect(() => {
    const place = () => {
      if (!hasInfo || !popup.current || !results.current) return null;
      const row = popup.current.querySelector(`[data-model-key="${CSS.escape(shownKey)}"]`);
      if (!row) return null;
      const box = popup.current.getBoundingClientRect();
      const rowBox = row.getBoundingClientRect();
      const list = results.current.getBoundingClientRect();
      if (rowBox.bottom <= list.top || rowBox.top >= list.bottom) return null;
      const panelHeight = panelRef.current?.offsetHeight ?? 0;
      const width = (panelRef.current?.offsetWidth ?? 248) + 20;
      return {
        top: Math.round(
          Math.max(
            0,
            Math.min(rowBox.top - box.top - 8, window.innerHeight - box.top - panelHeight - 12),
          ),
        ),
        side:
          box.left >= width || window.innerWidth - box.right < width
            ? ('left' as const)
            : ('right' as const),
      };
    };
    const next = place();
    setPanel((last) => (last?.top === next?.top && last?.side === next?.side ? last : next));
  }, [hasInfo, shownKey, scrolled, search, open]);
  async function choose(key: string) {
    if (busy) return;
    if (target) {
      const fixed = target.defaults.find((item) => (item.value ?? 'same') === key);
      const choice = current.current.find((value) => value.key === key);
      if (!fixed && !choice) return;
      onSaving(true);
      setTargetError('');
      const saved = await target
        .save(fixed ? fixed.value : modelSelection(choice!.source, choice!.item.id))
        .finally(() => onSaving(false));
      if (saved === true) onChosen();
      else setTargetError(saved);
      return;
    }
    const choice = current.current.find((value) => value.key === key);
    if (!choice || (choice.item.audio && !choice.item.textModelName)) return;
    const capture = analyticsForCurrentSession();
    if (
      await models.change(
        '/api/models/selection',
        'PUT',
        modelSelection(choice.source, choice.item.id),
      )
    ) {
      capture('model_selected', {
        provider: choice.source.provider in modelProviderNames ? choice.source.provider : 'other',
        entry: surface,
        recommended: choice.recommended,
        source: 'picker',
      });
      onChosen();
    } else capture('ui_error', { area: 'models', action: 'save' });
  }
  const [height] = useState(() =>
    Math.min(
      420,
      Math.max(
        156,
        (available.length + (target?.defaults.length ?? 0)) * 38 + connections.length * 38 + 12,
      ),
    ),
  );
  let optionIndex = 0;
  const title = target?.title ?? 'Choose a model';
  const hint = target ? 'Applies from the next run.' : 'Applies to your next message.';
  const picker = (
    <Autocomplete.Root
      inline
      open={open}
      filter={null}
      value={search}
      onValueChange={setSearch}
      onItemHighlighted={(key) => setHighlighted(typeof key === 'string' ? key : undefined)}
    >
      <Autocomplete.Input
        ref={searchInput}
        render={
          <SearchField variant={narrow ? undefined : 'ghost'} onClear={() => setSearch('')} />
        }
        placeholder="Search models or accounts"
        aria-label="Search models or accounts"
        onKeyDown={(event) => {
          if (
            event.key !== 'Enter' ||
            event.nativeEvent.isComposing ||
            event.currentTarget.hasAttribute('aria-activedescendant')
          )
            return;
          event.preventDefault();
          event.preventBaseUIHandler();
          const key = enabledKeys.includes(selectedKey) ? selectedKey : enabledKeys[0];
          if (key) void choose(key);
        }}
      />
      <div
        ref={results}
        className="model-options"
        aria-busy={busy}
        style={{ '--model-results-height': `${height}px` } as CSSProperties}
        onScroll={() => {
          if (hasInfo) setScrolled((count) => count + 1);
        }}
      >
        {(!!leading.length || !!groups.length) && (
          <Autocomplete.List aria-label="Available models">
            {!!leading.length && (
              <Autocomplete.Group className="model-option-group" aria-label="Defaults">
                {leading.map((item) => {
                  const { source, model: chosen } = describe(item.model);
                  const price = workPrice(usage, chosen);
                  return (
                    <Autocomplete.Item
                      key={item.key}
                      value={item.key}
                      index={optionIndex++}
                      nativeButton
                      render={<button type="button" />}
                      aria-selected={selectedKey === item.key}
                      data-model-key={item.key}
                      className="model-option model-option-default"
                      disabled={busy}
                      onClick={() => void choose(item.key)}
                    >
                      <span className="model-option-copy">
                        <span className="model-option-heading">
                          <strong>{item.label}</strong>
                        </span>
                        <span className="model-option-detail model-option-default-detail">
                          {chosen && source
                            ? `${chosen.name} · ${modelProviderNames[source.provider]}`
                            : 'No model available'}
                        </span>
                      </span>
                      <span className="model-option-capabilities" />
                      {price && (
                        <span className="model-option-price" aria-label={`${price} over 30 days`}>
                          {price}
                        </span>
                      )}
                      <span className="model-option-status" aria-hidden="true">
                        {selectedKey === item.key && <CheckIcon />}
                      </span>
                    </Autocomplete.Item>
                  );
                })}
              </Autocomplete.Group>
            )}
            {groups.map(({ source, choices: group }) => (
              <Autocomplete.Group key={source.id} className="model-option-group">
                <Autocomplete.GroupLabel className="model-option-group-heading">
                  <ModelProviderLogo provider={source.provider} />
                  <strong>{modelProviderNames[source.provider]}</strong>
                  <span>{connectionName(source, true)}</span>
                </Autocomplete.GroupLabel>
                {group.map(({ item, key, recommended }) => {
                  const price = info.get(key)?.price;
                  return (
                    <Autocomplete.Item
                      key={key}
                      value={key}
                      index={optionIndex++}
                      nativeButton
                      render={<button type="button" />}
                      aria-selected={selectedKey === key}
                      data-model-key={key}
                      className="model-option"
                      disabled={busy || (item.audio && !item.textModelName)}
                      onClick={() => void choose(key)}
                    >
                      <span className="model-option-copy">
                        <span className="model-option-heading">
                          <strong>{item.name}</strong>
                          {recommended && (
                            <span className="model-option-recommended">Recommended</span>
                          )}
                        </span>
                        {modelNotes(source, item).map((note) => (
                          <span key={note} className="model-option-detail">
                            {note}
                          </span>
                        ))}
                      </span>
                      <span className="model-option-capabilities">
                        {modelCapabilities(item).map((capability) => (
                          <Tooltip key={capability.label} content={capability.label}>
                            <span role="img" aria-label={capability.label}>
                              {capability.icon}
                            </span>
                          </Tooltip>
                        ))}
                      </span>
                      {price && (
                        <span
                          className="model-option-price"
                          aria-label={
                            pricedUsage ? `${price} over 30 days` : `${price} tokens in US dollars`
                          }
                        >
                          {price}
                        </span>
                      )}
                      <span className="model-option-status" aria-hidden="true">
                        {selectedKey === key && <CheckIcon />}
                      </span>
                    </Autocomplete.Item>
                  );
                })}
              </Autocomplete.Group>
            ))}
          </Autocomplete.List>
        )}
        {!choices.length && (
          <div className="model-picker-empty" role="status">
            <span>No matching models.</span>
          </div>
        )}
      </div>
    </Autocomplete.Root>
  );
  const footer = (
    <>
      {narrow ? (
        <div className="model-picker-footer">
          <span role="status">
            {choices.length} {choices.length === 1 ? 'model' : 'models'}
            {pricedUsage
              ? ' · Prices show the last 30 days of this work on each model.'
              : target
                ? ' · Prices in USD per million tokens.'
                : connections.some((source) => listsPrices(source.provider))
                  ? ' · Router prices in USD; rates can vary.'
                  : ''}
          </span>
        </div>
      ) : (
        <span role="status" className="sr-only">
          {choices.length} {choices.length === 1 ? 'model' : 'models'}. {hint}
        </span>
      )}
      {(targetError || models.error) && <Notice>{targetError || models.error}</Notice>}
    </>
  );
  return narrow ? (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        bare
        className="model-picker-dialog"
        initialFocus={searchInput}
        finalFocus={() => trigger.current ?? false}
      >
        <DialogTitle>{title}</DialogTitle>
        <p className="field-hint">{hint}</p>
        {picker}
        {footer}
      </DialogContent>
    </Dialog>
  ) : (
    <Popover.Root
      open={open}
      onOpenChangeComplete={(value) => {
        if (value) setScrolled((count) => count + 1);
      }}
      onOpenChange={(value, details) => {
        if (
          !value &&
          details.reason === 'outside-press' &&
          trigger.current?.contains(details.event.target as Node)
        )
          return;
        onOpenChange(value);
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={trigger}
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={12}
          collisionAvoidance={{ side: 'flip', align: 'shift', fallbackAxisSide: 'none' }}
        >
          <Popover.Popup
            ref={popup}
            className="menu model-picker-popup"
            aria-label={title}
            initialFocus={searchInput}
            finalFocus={() => trigger.current ?? false}
          >
            {picker}
            {footer}
            {shownInfo && (
              <aside
                ref={panelRef}
                className="menu model-info"
                data-side={panel?.side ?? 'left'}
                style={{ top: panel?.top ?? 0, visibility: panel ? undefined : 'hidden' }}
                aria-hidden="true"
              >
                {shownInfo.price && (
                  <div className="model-info-price">
                    <span>{shownInfo.price}</span>
                    <small>{shownInfo.priceNote}</small>
                  </div>
                )}
                {!!shownInfo.capabilities.length && (
                  <ul>
                    {shownInfo.capabilities.map((capability) => (
                      <li key={capability}>{capability}</li>
                    ))}
                  </ul>
                )}
                {shownInfo.notes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
              </aside>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
