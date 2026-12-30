import { lazy, Suspense, useId, useState, useEffect, useRef, type ReactNode } from 'react';
import { Popover } from '@base-ui/react/popover';
import type { Task } from '../../shared/contracts';
import { botInstructionsLimit, botNameLimit, type BotOpenSource } from '../../shared/bot-profile';
import { defaultBotClayAvatar, parseClayAvatar } from '../../shared/clay-avatar';
import { api, errorMessage } from '../lib/api';
import { botsChanged, type Bot } from '../lib/bots';
import { useClayAvailable } from '../lib/clay-avatar';
import { useModels } from '../hooks/use-models';
import { modelOf } from './model-targets';
import { PencilSimpleIcon, CaretRightIcon } from '../ui/icons';
import { NodAvatar, BotAvatar } from './bot-avatar';
import { toast } from './bot-toast';
import { ClayAvatarDialog } from './clay-avatar-dialog';
import { Button } from '../ui/button';
import { Dialog, DialogActions, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Input, Textarea } from '../ui/input';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { Tabs, TabsList, TabsPanel } from '../ui/tabs';
import { PanelWork, type WorkView } from './bot-work';
import { RemoveBotDialog } from './remove-bot-dialog';
import './bot-settings.css';
import './emoji-picker.css';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

const EmojiCatalog = lazy(() => import('./emoji-catalog'));
const BotModel = lazy(() => import('./model-choices').then((m) => ({ default: m.BotModel })));
function NodModelName() {
  const models = useModels();
  const data = models.data;
  return (
    <>
      {data
        ? (modelOf(data, data.selection)?.name ?? i18n.t('settings:botPanel.modelUnavailable'))
        : '…'}
    </>
  );
}

async function changeBot(id: string, body: object) {
  const result = await api<Bot>(`/api/bots/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  botsChanged();
  return result;
}

export function EditBotDialog({ bot, onClose }: { bot: Bot; onClose(): void }) {
  const { t } = useTranslation('common');

  const available = useClayAvailable();
  const [open, setOpen] = useState(true);
  const [name, setName] = useState(bot.name);
  const [avatar, setAvatar] = useState(bot.avatar);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(nextName: string, nextAvatar: string) {
    const trimmed = nextName.trim();
    if (busy || !trimmed) return;
    const change = {
      ...(trimmed !== bot.name && { name: trimmed }),
      ...(nextAvatar !== bot.avatar && { avatar: nextAvatar }),
    };
    if (!Object.keys(change).length) {
      setOpen(false);
      onClose();
      return;
    }
    setBusy(true);
    setError('');
    try {
      await changeBot(bot.id, change);
      toast(t('settings:botPanel.saved', { name: trimmed }));
      setOpen(false);
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  if (available) {
    return (
      <ClayAvatarDialog
        open={open}
        mode="edit"
        initialName={name}
        avatar={avatar}
        fallbackAvatar={parseClayAvatar(avatar) ?? defaultBotClayAvatar}
        busy={busy}
        error={error}
        onClearError={() => setError('')}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) onClose();
        }}
        onSubmit={({ name: nextName, avatar: nextAvatar }) => save(nextName, nextAvatar)}
      />
    );
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (!next) onClose();
      }}
    >
      <DialogContent className="new-bot-dialog" aria-describedby={undefined}>
        <DialogTitle>{t('settings:botPanel.editName', { name: bot.name })}</DialogTitle>
        <form
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            void save(name, avatar);
          }}
        >
          <div className="new-bot-identity">
            <AvatarField name={name.trim() || bot.name} avatar={avatar} onPick={setAvatar} />
            <Input
              aria-label={t('settings:botPanel.name')}
              placeholder={t('settings:botPanel.name')}
              value={name}
              maxLength={botNameLimit}
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                setError('');
              }}
            />
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          <DialogActions>
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? t('common:saving') : t('common:save')}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}

async function uploadAvatar(dataUrl: string) {
  const blob = await (await fetch(dataUrl)).blob();
  const body = new FormData();
  body.append(
    'file',
    new File([blob], `avatar.${blob.type.split('/')[1] ?? 'webp'}`, { type: blob.type }),
  );
  return (await api<{ url: string }>('/api/uploads', { method: 'POST', body })).url;
}

function resizedImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type))
      return reject(new Error(i18n.t('settings:botPanel.imageChooseFormat')));
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d')!;
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      context.drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        size,
        size,
      );
      URL.revokeObjectURL(url);
      const webp = canvas.toDataURL('image/webp', 0.86);
      resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.86));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(i18n.t('settings:botPanel.imageUnreadable')));
    };
    image.src = url;
  });
}

const avatarTabs = [
  { value: 'emoji', label: 'settings:botPanel.emoji' },
  { value: 'upload', label: 'settings:botPanel.upload' },
] as const;

function AvatarMenu({
  onPick,
  onCustomize,
  onClose,
}: {
  onPick(next: string): Promise<unknown> | void;
  onCustomize?(): void;
  onClose(): void;
}) {
  const { t } = useTranslation('common');

  const file = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'emoji' | 'upload'>('emoji');
  const [busy, setBusy] = useState(false);
  const save = (next: string | Promise<string>, done?: string) => {
    setBusy(true);
    void Promise.resolve(next)
      .then(onPick)
      .then(() => {
        if (done) toast(done);
        onClose();
      })
      .catch((cause) => toast(errorMessage(cause)))
      .finally(() => setBusy(false));
  };
  const available = useClayAvailable();
  return (
    <>
      {onCustomize && available && (
        <Button type="button" variant="secondary" onClick={onCustomize}>
          {t('settings:botPanel.customize3d')}
        </Button>
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList
          label={t('settings:botPanel.avatarType')}
          className="avatar-tabs"
          size="sm"
          items={avatarTabs.map((tab) => ({ ...tab, label: t(tab.label) }))}
        />
        <TabsPanel value="emoji">
          <div className="avatar-catalog">
            <Suspense fallback={<Loading />}>
              <EmojiCatalog
                autoFocus={false}
                skinTones={false}
                onSelect={(emoji) => !busy && save(emoji)}
              />
            </Suspense>
          </div>
        </TabsPanel>
        <TabsPanel value="upload">
          <div className="avatar-upload">
            <input
              ref={file}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(event) => {
                const image = event.target.files?.[0];
                event.target.value = '';
                if (image)
                  save(
                    resizedImage(image).then(uploadAvatar),
                    i18n.t('settings:botPanel.avatarUpdated'),
                  );
              }}
            />
            <Button variant="secondary" disabled={busy} onClick={() => file.current?.click()}>
              {t('settings:botPanel.chooseImage')}
            </Button>
            <span className="avatar-hint">{t('settings:botPanel.chooseImageHint')}</span>
          </div>
        </TabsPanel>
      </Tabs>
      <Popover.Close className="sr-only">{t('common:close')}</Popover.Close>
    </>
  );
}

function AvatarField({
  name,
  avatar,
  status,
  size = 'lg',
  bot,
  onPick,
}: {
  name: string;
  avatar: string;
  status?: Bot['status'];
  bot?: Bot;
  size?: 'lg' | 'hero';
  onPick(next: string): Promise<unknown> | void;
}) {
  const { t } = useTranslation('common');

  const available = useClayAvailable();
  const [menuOpen, setMenuOpen] = useState(false);
  const [clayOpen, setClayOpen] = useState(false);
  const customizing = useRef(false);
  const openMenu = () => {
    customizing.current = false;
    setMenuOpen(true);
  };
  const customize = () => {
    customizing.current = true;
    setMenuOpen(false);
    setClayOpen(true);
  };
  return (
    <span className="avatar-wrap">
      <Popover.Root
        open={menuOpen}
        onOpenChange={(next, details) => {
          if (available && details.reason === 'trigger-press') customize();
          else if (next) openMenu();
          else setMenuOpen(false);
        }}
      >
        <Popover.Trigger
          className="avatar-button"
          aria-expanded={menuOpen || clayOpen}
          aria-label={t('settings:botPanel.changeAvatar')}
          onContextMenu={(event) => {
            if (!available) return;
            event.preventDefault();
            openMenu();
          }}
        >
          <BotAvatar
            name={name}
            avatar={avatar}
            status={status}
            size={size}
            paused={!status || status === 'idle'}
          />
          <span className="avatar-edit-badge" aria-hidden="true">
            <PencilSimpleIcon size="xs" />
          </span>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner align="start" sideOffset={6} collisionPadding={8}>
            <Popover.Popup
              className="avatar-menu"
              aria-label={t('settings:botPanel.changeAvatar')}
              finalFocus={() => !customizing.current}
            >
              <AvatarMenu
                onPick={onPick}
                onCustomize={customize}
                onClose={() => setMenuOpen(false)}
              />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {bot && clayOpen && <EditBotDialog bot={bot} onClose={() => setClayOpen(false)} />}
    </span>
  );
}

export function CreateBotDialog({
  initial,
  onCreated,
}: {
  initial: { name: string; avatar: string; clayAvatar: string; source: BotOpenSource };
  onCreated(bot: Bot): void;
}) {
  const { t } = useTranslation('common');

  const available = useClayAvailable();
  const [open, setOpen] = useState(true);
  const [name, setName] = useState(initial.name);
  const [avatar, setAvatar] = useState(initial.avatar);
  const clayAvatar = initial.clayAvatar;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const createdBot = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  async function create(nextName: string, nextAvatar: string) {
    if (busy || !nextName.trim()) return;
    setBusy(true);
    setError('');
    try {
      const created = await api<Bot>('/api/bots', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: nextName, avatar: nextAvatar, source: initial.source }),
      });
      botsChanged();
      createdBot.current = true;
      setOpen(false);
      onCreated(created);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  if (available) {
    const fallback = parseClayAvatar(clayAvatar) ?? defaultBotClayAvatar;
    return (
      <ClayAvatarDialog
        open={open}
        mode="create"
        initialName={name}
        avatar={clayAvatar}
        fallbackAvatar={fallback}
        busy={busy}
        error={error}
        onClearError={() => setError('')}
        onOpenChange={setOpen}
        finalFocus={() => !createdBot.current}
        onSubmit={({ name: nextName, avatar: nextAvatar }) => create(nextName, nextAvatar)}
      />
    );
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogContent
        className="new-bot-dialog"
        initialFocus={nameInput}
        aria-describedby={undefined}
        finalFocus={() => !createdBot.current}
      >
        <DialogTitle>{t('settings:botPanel.styleYourNod')}</DialogTitle>
        <form
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            void create(name, avatar);
          }}
        >
          <div className="new-bot-identity">
            <AvatarField name={name.trim() || 'A'} avatar={avatar} onPick={setAvatar} />
            <Input
              ref={nameInput}
              aria-label={t('settings:botPanel.name')}
              placeholder={t('settings:botPanel.name')}
              value={name}
              onFocus={(event) => event.currentTarget.select()}
              maxLength={botNameLimit}
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                setError('');
              }}
            />
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          <DialogActions>
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? t('settings:botPanel.creating') : t('settings:botPanel.create')}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NameField({ bot }: { bot: Bot }) {
  const { t } = useTranslation('common');

  const [value, setValue] = useState(bot.name);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setValue(bot.name);
  }, [bot.name]);
  function commit() {
    if (!editing.current) return setValue(bot.name);
    editing.current = false;
    const next = value.replace(/\s+/g, ' ').trim();
    if (!next || next === bot.name) return setValue(bot.name);
    void changeBot(bot.id, { name: next }).catch((cause) => {
      toast(errorMessage(cause));
      setValue(bot.name);
    });
  }
  return (
    <input
      className="panel-name"
      value={value}
      maxLength={botNameLimit}
      aria-label={t('settings:botPanel.name')}
      onFocus={() => (editing.current = true)}
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key !== 'Escape') return;
        event.preventDefault();
        editing.current = false;
        setValue(bot.name);
        event.currentTarget.blur();
      }}
    />
  );
}

function InstructionsRow({ bot }: { bot: Bot }) {
  const { t } = useTranslation('common');

  const [editing, setEditing] = useState(false);
  const text = bot.instructions.trim();
  const words = text ? text.split(/\s+/u).length : 0;
  const lines = text ? text.split(/\n+/u).length : 0;
  const summary = !words
    ? t('settings:botPanel.none')
    : lines > 1
      ? t('settings:botPanel.linesWords', { lines, words })
      : t('settings:botPanel.words', { count: words });
  return (
    <>
      <button
        type="button"
        className="panel-row-head"
        aria-label={t('settings:botPanel.editInstructions')}
        onClick={() => setEditing(true)}
      >
        <span>{t('settings:botPanel.instructions')}</span>
        <span className="panel-row-value">{summary}</span>
        <CaretRightIcon size="sm" aria-hidden="true" className="panel-row-icon" />
      </button>
      {editing && <InstructionsDialog bot={bot} onClose={() => setEditing(false)} />}
    </>
  );
}

function InstructionsDialog({ bot, onClose }: { bot: Bot; onClose(): void }) {
  const { t } = useTranslation('common');

  const [value, setValue] = useState(bot.instructions);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changed = value.trim() !== bot.instructions.trim();
  async function save() {
    if (!changed) return onClose();
    setBusy(true);
    setError('');
    try {
      await changeBot(bot.id, { instructions: value.trim() });
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="instructions-dialog">
        <DialogTitle>{t('settings:botPanel.instructions')}</DialogTitle>
        <DialogDescription>
          {t('settings:botPanel.instructionsDescription', { name: bot.name })}
        </DialogDescription>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Textarea
            value={value}
            rows={10}
            autoFocus
            aria-label={t('settings:botPanel.instructions')}
            placeholder={t('settings:botPanel.instructionsPlaceholder')}
            maxLength={botInstructionsLimit}
            disabled={busy}
            onChange={(event) => {
              setValue(event.target.value);
              setError('');
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
              event.preventDefault();
              void save();
            }}
          />
          {error && <Notice kind="error">{error}</Notice>}
          <DialogActions>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              {t('common:cancel')}
            </Button>
            <Button type="submit" disabled={busy || !changed}>
              {busy ? t('common:saving') : t('common:save')}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveBotLink({ bot }: { bot: Bot }) {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="ghost" className="panel-remove" onClick={() => setOpen(true)}>
        {t('settings:botPanel.remove', { name: bot.name })}
      </Button>
      {open && <RemoveBotDialog bot={bot} onClose={() => setOpen(false)} />}
    </>
  );
}

export function BotPanelContent({
  bot,
  tasks,
  onOpen,
  onAsk,
  close,
}: {
  close: ReactNode;
  bot?: Bot;
  tasks: Task[];
  onOpen(view: WorkView): void;
  onAsk(text: string): void;
}) {
  const { t } = useTranslation('common');

  const [tab, setTab] = useState<'work' | 'settings'>('work');
  return (
    <>
      <div className="panel-head">
        <div className="panel-head-top">{close}</div>
        <div className="panel-identity">
          {bot ? (
            <AvatarField
              key={bot.id}
              name={bot.name}
              avatar={bot.avatar}
              status={bot.status}
              bot={bot}
              size="hero"
              onPick={(avatar) => changeBot(bot.id, { avatar })}
            />
          ) : (
            <NodAvatar size="hero" pokeable paused />
          )}
          <div className="panel-identity-text">
            {bot ? (
              <NameField key={bot.id} bot={bot} />
            ) : (
              <>
                <h2>Nod</h2>
                <p>{t('nav:mainAssistant')}</p>
              </>
            )}
          </div>
        </div>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList
          label={t('settings:botPanel.panelAria', { name: bot?.name ?? 'Nod' })}
          className="panel-tabs"
          items={[
            { value: 'work', label: t('settings:tasks.heading') },
            { value: 'settings', label: t('common:settings') },
          ]}
        />
        <TabsPanel value={tab} className="panel-body">
          {tab === 'work' ? (
            <PanelWork
              botId={bot?.id}
              name={bot?.name ?? 'Nod'}
              tasks={tasks}
              onOpen={onOpen}
              onAsk={onAsk}
            />
          ) : bot ? (
            <>
              <div className="panel-rows">
                <div className="panel-row">
                  <div className="panel-row-head panel-row-still">
                    <span>{t('settings:botPanel.model')}</span>
                    <Suspense fallback={null}>
                      <BotModel bot={bot} />
                    </Suspense>
                  </div>
                </div>
                <div className="panel-row">
                  <InstructionsRow key={bot.id} bot={bot} />
                </div>
              </div>
              <RemoveBotLink key={bot.id} bot={bot} />
            </>
          ) : (
            <>
              <div className="panel-rows">
                <div className="panel-row">
                  <div className="panel-row-head panel-row-still">
                    <span>{t('settings:botPanel.model')}</span>
                    <span className="panel-row-value">
                      <NodModelName />
                    </span>
                  </div>
                </div>
                <div className="panel-row">
                  <div className="panel-row-head panel-row-still">
                    <span>{t('settings:botPanel.apps')}</span>
                    <span className="panel-row-value">
                      {t('settings:botPanel.allConnectedApps')}
                    </span>
                  </div>
                </div>
                <div className="panel-row">
                  <div className="panel-row-head panel-row-still">
                    <span>{t('settings:botPanel.memory')}</span>
                    <span className="panel-row-value">{t('settings:botPanel.memoryYours')}</span>
                  </div>
                </div>
              </div>
            </>
          )}
        </TabsPanel>
      </Tabs>
    </>
  );
}
