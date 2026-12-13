import { plainText } from './lib/markdown';
import { lazy, Suspense, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft } from './components/icons';
import { Chat } from './pages/chat';
import { BotChat } from './pages/bot-chat';
import { ChatTop, BotNav, PanelProvider, NewBotDialog, Toasts, newBot } from './components/bots';
import { SettingsNav } from './components/settings-nav';
import {
  ChatBots,
  chatUnread,
  readChatCursors,
  botIdOf,
  botPath,
  writeChatCursor,
} from './lib/bots';
import { streamsForChat } from './lib/streams';
import type { useAppState } from './hooks/use-app-state';
import type { Artifact } from '../shared/contracts';
import { useChatUnread } from './hooks/use-chat-unread';
import { prefetchPageData, usePageData } from './hooks/use-page-data';
import { Button, Notice } from './components/ui';
import { ChatSkeleton } from './components/startup';
import { Sidebar } from './components/sidebar';
import { PageHeader } from './components/page-title';
import { useSleepNotice } from './components/sleep-notice';
import { navigate, sidebarItems } from './lib/navigation';
import { preparedWorkId } from '../shared/app-links';
import { parseClayAvatar } from '../shared/clay-avatar';
import { readUiPreference, writeUiPreference } from './lib/ui-preferences';
import type { AccountPreferences, SessionResponse } from '../shared/account';
import { isSettingsPage } from './lib/settings-sections';
import type { AccountControls } from './components/account-menu';
import { resolveBrowserRegion, setDateFormat } from './lib/date-format';
import { useBrowserTimeZone } from './hooks/use-browser-time-zone';
import { subscribeDesktopFocusMessage } from './lib/desktop';
import './components/message-presentation.css';
import './components/bots.css';
import './components/presentation-booking.css';
import './components/presentation-travel.css';
import './components/presentation-places.css';
import './components/presentation-chart.css';
import './components/presentation-cards.css';
import './components/workspace-command.css';
import './components/message-actions.css';
import './components/action-card.css';
import './components/schedule-run.css';
import './components/telegram-chat-link.css';
import './components/app-discovery-dialog.css';
import './components/composer.css';
import './pages/chat.css';
import './pages/apps.css';
import './components/integration-card.css';
import './components/app-connection-dialog.css';
import './pages/channels.css';
import './pages/tasks.css';
import './pages/usage.css';
import './pages/plan-controls.css';
import './components/emoji-picker.css';
import './components/attachment-images.css';
import './components/attachment-card.css';
import './components/artifact-drawer.css';
import './components/trace-drawer.css';
import './components/n8n-canvas.css';
import './components/vault-details.css';
import './components/app-account-manager.css';
import './components/whatsapp-setup.css';
import './components/time-picker.css';
import './components/telegram-setup.css';

const Usage = lazy(() => import('./pages/usage').then((m) => ({ default: m.Usage })));
const Vault = lazy(() => import('./pages/vault').then((m) => ({ default: m.Vault })));
const Apps = lazy(() => import('./pages/apps').then((m) => ({ default: m.Apps })));
const Channels = lazy(() => import('./pages/channels').then((m) => ({ default: m.Channels })));
const Artifacts = lazy(() => import('./pages/artifacts').then((m) => ({ default: m.Artifacts })));
const Scheduled = lazy(() => import('./pages/tasks').then((m) => ({ default: m.Scheduled })));
const PreparedWork = lazy(() =>
  import('./pages/prepared').then((m) => ({ default: m.PreparedWork })),
);
const MeetNods = lazy(() => import('./components/meet-nods'));

function useSavedDateFormat() {
  const { data } = usePageData<AccountPreferences>('/api/preferences');
  useEffect(() => {
    if (!data) return;
    let cancel = () => {};
    const update = () => {
      cancel();
      setDateFormat(data);
      const resolve = () => {
        resolveBrowserRegion();
        setDateFormat(data);
      };
      if (typeof window.requestIdleCallback === 'function') {
        const handle = window.requestIdleCallback(resolve, { timeout: 1000 });
        cancel = () => window.cancelIdleCallback(handle);
      } else {
        const handle = window.setTimeout(resolve, 0);
        cancel = () => window.clearTimeout(handle);
      }
    };
    update();
    window.addEventListener('focus', update);
    window.addEventListener('languagechange', update);
    return () => {
      cancel();
      window.removeEventListener('focus', update);
      window.removeEventListener('languagechange', update);
    };
  }, [data]);
}

export type WorkspaceProps = {
  path: string;
  session: SessionResponse;
  account: AccountControls;
  onFeedback(): void;
  onDismissFeedbackDiscovery?(): void;
  initialFocusMessageId?: string;
  onFocusMessageHandled(): void;
  settings: ReactNode;
  onReturnToMemory?(): void;
};

export default function WorkspaceView({
  appState,
  path,
  session,
  account,
  onFeedback,
  onDismissFeedbackDiscovery,
  initialFocusMessageId,
  onFocusMessageHandled,
  settings,
  onReturnToMemory,
}: WorkspaceProps & { appState: ReturnType<typeof useAppState> }) {
  const { state, streams, error, connected, refresh, resetConversation, persistBotStreams } =
    appState;
  const unread = useChatUnread(session.user!.id, state);
  useSleepNotice(Boolean(state?.sleepNotice));
  useSavedDateFormat();
  useBrowserTimeZone();
  const [panelHidden, setPanelHidden] = useState(
    () => readUiPreference('nod.side-panel') === 'hidden',
  );
  const [mainTools, setMainTools] = useState<HTMLDivElement | null>(null);
  const [pendingMessageFocus, setPendingMessageFocus] = useState(initialFocusMessageId);
  const [botFocus, setBotFocus] = useState<{ botId: string; messageId: string }>();
  useEffect(() => {
    if (botFocus && path !== botPath(botFocus.botId)) setBotFocus(undefined);
  }, [path]);
  useEffect(() => {
    if (initialFocusMessageId) onFocusMessageHandled();
  }, [initialFocusMessageId]);
  const [notificationTarget, setNotificationTarget] = useState<{
    threadId: string;
    messageId: string;
    botId?: string;
  } | null>();
  const [chatRequests, setChatRequests] = useState<
    Array<{ id: string; text: string; botId?: string }>
  >([]);
  const ownerId = session.user!.id;
  const openBotId = botIdOf(path);
  const [chatCursors, setChatCursors] = useState<Record<string, string>>(() =>
    readChatCursors(ownerId),
  );
  const bots = state?.bots ?? [];
  const openBot = bots.find((bot) => bot.id === openBotId);
  const inSettings = path.startsWith('/settings') || path === '/usage' || path === '/vault';
  const chatTone = openBot ? parseClayAvatar(openBot.avatar)?.color : undefined;
  useEffect(() => {
    const changed = () => void refresh();
    window.addEventListener('nod:bots-changed', changed);
    return () => window.removeEventListener('nod:bots-changed', changed);
  }, [refresh]);
  const lastSettings = useRef('/settings');
  if (inSettings) lastSettings.current = path;
  const mainStreams = useMemo(() => streamsForChat(streams, null), [streams]);
  const mainState = useMemo(
    () =>
      state && {
        ...state,
        turns: state.turns.filter((turn) => !turn.botId),
        tasks: state.tasks?.filter((task) => !task.botId),
        verificationRequests: state.verificationRequests?.filter((request) => !request.botId),
        activity: state.activity?.filter((item) => !item.botId),
      },
    [state],
  );
  const lastMain = state?.messages.findLast((message) => message.text.trim());
  const nodLine = lastMain
    ? `${lastMain.role === 'user' ? 'You: ' : ''}${plainText(lastMain.text)}`
    : '';
  const nodWorking = Boolean(
    connected && state?.activity?.some((item) => !item.background && !item.botId),
  );
  const [introClosed, setIntroClosed] = useState(false);
  const [attachmentRequests, setAttachmentRequests] = useState<
    Array<{ id: string; artifact: Artifact; botId?: string }>
  >([]);
  const attachInChat = (artifact: Artifact, botId?: string) => {
    setAttachmentRequests((current) => [...current, { id: crypto.randomUUID(), artifact, botId }]);
    navigate(botId ? botPath(botId) : '/');
  };
  const handleAttachmentRequest = (id: string) =>
    setAttachmentRequests((current) => current.filter((request) => request.id !== id));
  const askInChat = (text: string, botId?: string) => {
    setChatRequests((current) => [...current, { id: crypto.randomUUID(), text, botId }]);
    navigate(botId ? botPath(botId) : '/');
  };
  const handleRequest = (id: string) =>
    setChatRequests((current) => current.filter((request) => request.id !== id));
  useEffect(() => subscribeDesktopFocusMessage(setNotificationTarget), []);
  useEffect(() => {
    if (notificationTarget === undefined || (notificationTarget && !state)) return;
    setNotificationTarget(undefined);
    if (notificationTarget && notificationTarget.threadId !== state?.threadId) return;
    const botId = notificationTarget?.botId;
    if (botId) {
      setBotFocus({ botId, messageId: notificationTarget.messageId });
      return navigate(botPath(botId));
    }
    navigate('/');
    if (notificationTarget)
      window.setTimeout(() =>
        window.dispatchEvent(
          new CustomEvent('nod:focus-message', {
            detail: { messageId: notificationTarget.messageId },
          }),
        ),
      );
  }, [notificationTarget, state]);
  useEffect(() => {
    const focusMessage = (event: Event) => {
      const detail = (event as CustomEvent<{ messageId?: unknown; botId?: unknown }>).detail;
      if (typeof detail?.messageId !== 'string') return;
      if (typeof detail.botId === 'string') {
        setBotFocus({ botId: detail.botId, messageId: detail.messageId });
        return navigate(botPath(detail.botId));
      }
      if (!state) setPendingMessageFocus(detail.messageId);
      navigate('/');
    };
    window.addEventListener('nod:focus-message', focusMessage);
    return () => window.removeEventListener('nod:focus-message', focusMessage);
  }, [state]);
  const hasMessages = state ? state.messages.length > 0 : null;
  useEffect(() => {
    if (hasMessages !== null)
      writeUiPreference('nod.chat-layout', hasMessages ? 'conversation' : 'welcome');
  }, [hasMessages]);
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setEntering(false), 600);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    prefetchPageData([
      '/api/vault',
      '/api/vault/activity',
      '/api/trust',
      '/api/tasks',
      '/api/schedules',
      '/api/apps',
      '/api/apps/catalog',
      '/api/memory',
    ]);
  }, []);
  useEffect(() => {
    writeUiPreference('nod.side-panel', panelHidden ? 'hidden' : 'shown');
  }, [panelHidden]);
  const shell = useRef<HTMLDivElement>(null);
  function toggleSidebar() {
    setPanelHidden((value) => !value);
  }
  return (
    <div
      ref={shell}
      data-tone={chatTone}
      className={`app-shell${entering ? ' shell-entering' : ''}${inSettings ? ' settings-open' : ''}`}
    >
      <PanelProvider
        path={path}
        bot={path === '/' ? undefined : openBot}
        available={path === '/' || Boolean(openBot)}
        ready={Boolean(state)}
        threadId={state?.threadId}
        tasks={state?.tasks ?? []}
        activity={connected ? (state?.activity ?? []) : []}
        onAsk={(text) => askInChat(text, path === '/' ? undefined : openBot?.id)}
      >
        <a href="#workspace" className="skip-link">
          Skip to content
        </a>
        <Sidebar
          nav={
            <BotNav
              bots={bots}
              activity={state?.activity}
              activeId={openBotId}
              mainActive={path === '/'}
              nodLine={nodLine}
              nodWorking={nodWorking}
              nodUnread={path !== '/' && (unread.count > 0 || unread.pending)}
              path={path}
              settingsActive={inSettings}
              unread={(bot) => chatUnread(bot, chatCursors)}
              onNavigate={navigate}
              onSettings={() => navigate(lastSettings.current)}
              rail={panelHidden}
            />
          }
          panelHidden={panelHidden}
          onToggle={toggleSidebar}
          onNavigate={navigate}
        />
        <ChatBots.Provider value={bots}>
          <div className="workspace-frame">
            <div className="workspace-body">
              <main
                id="workspace"
                className={`main-workspace${inSettings ? ' main-settings' : ''}`}
                tabIndex={-1}
              >
                {inSettings && <SettingsNav path={path} account={account} onNavigate={navigate} />}
                {!inSettings && <PageHeader path={path} />}
                <div className="chat-route chat-surface" hidden={path !== '/'}>
                  {state && <ChatTop toolsRef={setMainTools} />}
                  {state ? (
                    <Chat
                      turnTraces={session.capabilities.turnTraces === true}
                      onReset={
                        session.capabilities.turnTraces === true
                          ? (threadId) => resetConversation(threadId, true)
                          : undefined
                      }
                      ownerId={ownerId}
                      state={mainState!}
                      streams={mainStreams}
                      connected={connected}
                      refresh={refresh}
                      initialFocusMessageId={pendingMessageFocus}
                      onReturnToMemory={onReturnToMemory}
                      toolbarActions={path === '/' ? mainTools : null}
                      visible={path === '/'}
                      readCursor={unread.cursor}
                      readUnavailable={unread.unavailable}
                      onReadLatest={unread.markRead}
                      onFeedback={onFeedback}
                      onDismissFeedbackDiscovery={onDismissFeedbackDiscovery}
                      requestedMessage={chatRequests.find((request) => !request.botId)}
                      onRequestHandled={handleRequest}
                      requestedAttachment={attachmentRequests.find((request) => !request.botId)}
                      onAttachmentHandled={handleAttachmentRequest}
                    />
                  ) : error ? (
                    <div className="initial-loading">
                      <Notice>{error}</Notice>
                      <Button variant="outline" onClick={() => void refresh()}>
                        Try again
                      </Button>
                    </div>
                  ) : (
                    <ChatSkeleton />
                  )}
                </div>
                {openBot && state && (
                  <BotChat
                    key={openBot.id}
                    bot={openBot}
                    focusMessageId={botFocus?.botId === openBot.id ? botFocus.messageId : undefined}
                    onReturnToMemory={onReturnToMemory}
                    ownerId={ownerId}
                    state={state}
                    streams={streams}
                    onMessagesLoaded={(messages, settledTurnIds) =>
                      persistBotStreams(openBot.id, messages, settledTurnIds)
                    }
                    connected={connected}
                    refresh={refresh}
                    visible
                    onNavigate={navigate}
                    onRead={(chatId, at) => setChatCursors(writeChatCursor(ownerId, chatId, at))}
                    onFeedback={onFeedback}
                    requestedMessage={chatRequests.find((request) => request.botId === openBot.id)}
                    onRequestHandled={handleRequest}
                    requestedAttachment={attachmentRequests.find(
                      (request) => request.botId === openBot.id,
                    )}
                    onAttachmentHandled={handleAttachmentRequest}
                  />
                )}
                <Suspense fallback={null}>
                  {(path === '/usage' || path === '/vault') && (
                    <>
                      <Usage hidden={path !== '/usage'} />
                      <Vault hidden={path !== '/vault'} />
                    </>
                  )}
                  {path === '/apps' && (
                    <Apps key={ownerId} configuration={state?.configuration} onAsk={askInChat} />
                  )}
                  {path === '/channels' && <Channels />}
                  {path === '/artifacts' && <Artifacts bots={bots} onAttach={attachInChat} />}
                  {path === '/tasks' && (
                    <Scheduled
                      onAsk={askInChat}
                      activity={connected ? state?.activity : undefined}
                    />
                  )}
                  {preparedWorkId(path) && <PreparedWork key={path} id={preparedWorkId(path)!} />}
                  {settings}
                </Suspense>
                {!isSettingsPage(path) &&
                  !preparedWorkId(path) &&
                  !(openBotId && (openBot || !state)) &&
                  !sidebarItems.some((item) => item.path === path) && (
                    <div className="empty-state">
                      <h1>This page isn’t here.</h1>
                      <Button variant="outline" onClick={() => navigate('/')}>
                        <ArrowLeft size={16} />
                        Back to chat
                      </Button>
                    </div>
                  )}
                {state && (error || !connected) && (
                  <div className="connection-notice">
                    <Notice kind={error ? 'error' : 'info'}>{error || 'Reconnecting…'}</Notice>
                  </div>
                )}
              </main>
            </div>
          </div>
        </ChatBots.Provider>
      </PanelProvider>
      <NewBotDialog bots={bots} onCreated={(bot) => navigate(botPath(bot.id))} />
      {state && !account.botsIntroSeen && !introClosed && (
        <Suspense fallback={null}>
          <MeetNods
            onDone={() => {
              setIntroClosed(true);
              void account.onBotsIntroSeen();
            }}
            onCreate={newBot}
          />
        </Suspense>
      )}
      <Toasts />
    </div>
  );
}
