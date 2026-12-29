import {
  Suspense,
  forwardRef,
  lazy,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type SetStateAction,
} from 'react';
import { flushSync } from 'react-dom';
import { openingEditor, takeOpening } from './opening';
import type { JSONContent } from '@tiptap/core';
import {
  ArrowUpIcon,
  PaperclipIcon,
  XIcon,
  ArrowBendUpLeftIcon,
  StopFillIcon,
  MicrophoneIcon,
  CircleNotchIcon,
  WarningCircleIcon,
} from '../../ui/common-icons';
import type { Artifact, Message } from '../../../shared/contracts';
import { fileBytes } from '../../../shared/files';
import { messageTextLimit, messageTooLongError } from '../../../shared/message-limits';
import { api, errorMessage, partFailed } from '../../lib/api';
import { isEditingTarget, shortcutLabel } from '../../lib/navigation';
import { subscribeTouchKeyboard, touchKeyboard } from '../../lib/touch-keyboard';
import type { DraftAttachment, DraftFiles } from './attachments';
import { ChatEditor } from './editor';
import { Button } from '../../ui/button';
import { Notice } from '../../ui/notice';
import type { ImagePreview } from '../attachment-images';
import { readChatDraft, writeChatDraft } from './draft';
import { reuseDroppedFile } from '../dropped-file';
import { artifactFromPreview } from '../message-files';
import { ownedArtifactUrl } from '../../lib/attachment-url';
import { usePageData } from '../../hooks/use-page-data';
import { MicrophonePicker } from './microphone-picker';
import { useVoice } from './use-voice';
import { MessageQuote } from '../message';
import { ReloadNod } from '../reload-nod';
import '../message/markdown.css';
import './editor.css';
import './composer-layout.css';
import './composer.css';

const MentionPicker = lazy(() =>
  import('./bot-mentions').then((module) => ({ default: module.MentionPicker })),
);

export interface ComposerHandle {
  focus(): void;
  hasDraft(): boolean;
  clearText(): void;
  prependText(value: string): void;
  upload(files: File[]): void;
}

export type ComposerSendResult =
  { sent: true } | { sent: false; restoreText: boolean; restoreRecording?: boolean };

interface ComposerProps {
  enableMentions?: boolean;
  active?: boolean;
  name?: string;
  placeholder?: string;
  draftKey?: string;
  privateReply?: boolean;
  restoreReply?(reply: Message['replyTo']): void;
  ready: boolean;
  busy?: boolean;
  text?: string;
  setText?(value: SetStateAction<string>): void;
  replyTo: (NonNullable<Message['replyTo']> & { from?: string }) | null | undefined;
  replyPreviewPending?: boolean;
  retryReplyPreview?(): void;
  clearReply(): void;
  onSend(
    text: string,
    attachments: Artifact[],
    recording?: File,
    displayText?: string,
    mentions?: Message['mentions'],
  ): Promise<ComposerSendResult>;
  onStop?(): void;
  stopping?: boolean;
  requestedAttachment?: { id: string; artifact: Artifact };
  onAttachmentHandled?(id: string): void;
}

const doubleClickGuardMs = 1000;

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  {
    active = true,
    name = 'Nod',
    placeholder: emptyPlaceholder,
    ready,
    busy = false,
    text: controlledText,
    setText: controlledSetText,
    enableMentions,
    replyTo,
    clearReply,
    onSend,
    onStop,
    stopping = false,
    draftKey,
    restoreReply,
    replyPreviewPending = false,
    retryReplyPreview,
    privateReply = false,
    requestedAttachment,
    onAttachmentHandled,
  },
  ref,
) {
  const [internalText, setInternalText] = useState(controlledText ?? '');
  const text = controlledText !== undefined ? controlledText : internalText;
  const setText = (value: SetStateAction<string>) => {
    if (controlledSetText) controlledSetText(value);
    else setInternalText(value);
  };
  const [restored] = useState(() => (draftKey ? readChatDraft(draftKey) : null));
  const restoredOnce = useRef(false);
  const [attachments, setAttachments] = useState<DraftAttachment[]>(
    () =>
      restored?.attachments.map((artifact) => ({
        ...artifact,
        artifact,
        state: 'checking',
      })) ?? [],
  );
  const {
    data: speech,
    refresh: refreshSpeech,
    refreshing: refreshingSpeech,
  } = usePageData<{
    transcription: boolean;
    transcriptionFormat?: 'wav';
    localInput?: {
      state: 'not_downloaded' | 'downloading' | 'ready' | 'failed';
      progress?: number;
    };
  }>('/api/speech');
  const [error, setError] = useState('');
  const {
    recorder,
    Voice,
    host: voiceHost,
  } = useVoice(setError, draftKey, speech?.transcriptionFormat, active);
  const [showAudioSetup, setShowAudioSetup] = useState(false);
  const [preparingAudio, setPreparingAudio] = useState(false);
  const [audioSetupError, setAudioSetupError] = useState('');
  const heldMicrophoneClick = useRef(false);
  const audioSetup = useRef<AbortController | null>(null);
  const audioPreparation = useRef<Promise<{ transcriptionFormat?: 'wav' }> | null>(null);
  const audioActive = useRef(active);
  audioActive.current = active;
  const [sendingAudio, setSendingAudio] = useState(false);
  const recordingPress = useRef<{
    phase: 'pending' | 'recording';
    source: 'pointer' | 'keyboard';
  } | null>(null);
  const audioSend = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const sendClickedAt = useRef(-Infinity);
  const form = useRef<HTMLFormElement>(null);
  const mounted = useRef(true);
  const attachmentValues = useRef<DraftAttachment[]>([]);
  const fileWork = useRef<((files: DraftFiles) => void)[]>([]);
  const files = useRef<DraftFiles>(undefined);
  const [AttachmentList, setAttachmentList] =
    useState<(typeof import('./attachments'))['AttachmentList']>();
  const [filesFailure, setFilesFailure] = useState<{ cause: unknown }>();
  const lastText = useRef(text);
  const restoringText = useRef(false);
  const pendingPrepend = useRef<string[]>([]);
  const pendingDraft = useRef<(() => void) | null>(null);
  function flushDraft() {
    pendingDraft.current?.();
    pendingDraft.current = null;
  }
  const sends = useRef(0);
  const pendingSends = useRef(0);
  const unsent = useRef<
    Array<{ sequence: number; content: JSONContent; attachments: DraftAttachment[] }>
  >([]);
  const actions = useRef({
    submit: () => {},
    upload: (_files: File[], _method: 'paste') => {},
    restoreFocus: () => {},
  });
  const placeholder = busy
    ? `Send another message to ${name}…`
    : (emptyPlaceholder ?? `Message ${name}…`);
  const touch = useSyncExternalStore(subscribeTouchKeyboard, touchKeyboard, () => false);
  const host = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<ChatEditor | null>(null);
  const [rich, setRich] = useState<ChatEditor['rich']>();
  const [editorFailure, setEditorFailure] = useState<{ cause: unknown }>();
  const starting = useRef<ReturnType<typeof takeOpening>>(undefined);
  const options = useRef({ placeholder, setText });
  options.current = { placeholder, setText };
  useLayoutEffect(() => {
    let instance: ChatEditor | undefined;
    let frame: number | undefined;
    const waiting = openingEditor(draftKey);
    const begin = () => {
      const opened = takeOpening(draftKey);
      starting.current = opened;
      const handlers = {
        submit: () => actions.current.submit(),
        upload: (files: File[]) => actions.current.upload(files, 'paste'),
        placeholder: () => options.current.placeholder,
      };
      if (opened) Object.assign(opened.actions, handlers);
      const current = opened?.editor ?? new ChatEditor(name, text, handlers);
      const changed = () => {
        lastText.current = current.markdown();
        options.current.setText(lastText.current);
      };
      current.on('update', changed);
      current.on('blur', flushDraft);
      current.on('rich', () =>
        flushSync(() => {
          setEditorFailure(undefined);
          setRich(current.rich);
        }),
      );
      const failed = () => {
        partFailed(current, current.failure);
        setEditorFailure({ cause: current.failure });
      };
      current.on('error', failed);
      if (current.failure) failed();
      current.formatting = true;
      host.current!.append(current.dom);
      if (opened) {
        restoredOnce.current = true;
        changed();
        restoringText.current = Boolean(lastText.current);
      }
      instance = current;
      setEditor(current);
      setRich(current.rich);
    };
    let closed = false;
    const ready = () => {
      if (!closed) begin();
    };
    const complete = () => {
      frame = requestAnimationFrame(ready);
    };
    if (waiting?.isComposing)
      waiting.dom.addEventListener('compositionend', complete, { once: true });
    else if (waiting?.rich)
      void waiting.prepare().then(ready, (cause) => {
        ready();
        setEditorFailure({ cause });
      });
    else begin();
    return () => {
      closed = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      waiting?.dom.removeEventListener('compositionend', complete);
      instance?.destroy();
    };
  }, []);
  useLayoutEffect(() => {
    const opened = starting.current;
    if (!editor || editor !== opened?.editor) return;
    starting.current = undefined;
    if (!active || privateReply) return;
    if (opened.focus || opened.queued) editor.focusNow();
    if (opened.files.length) actions.current.upload(opened.files, 'paste');
    else if (opened.queued) actions.current.submit();
  }, [editor]);
  useEffect(() => {
    if (!editor || editor.destroyed) return;
    editor.refresh();
    editor.dom.setAttribute('aria-label', `Message ${name}`);
  }, [editor, placeholder, name]);
  function focus() {
    if (editor && !editor.destroyed) editor.focus();
  }
  function restoreFocus() {
    if (document.activeElement === document.body || form.current?.contains(document.activeElement))
      focus();
  }
  useImperativeHandle(
    ref,
    () => ({
      focus,
      hasDraft: () =>
        Boolean(
          !editor ||
          editor.markdown().trim() ||
          attachmentValues.current.length ||
          recorder.phase !== 'idle' ||
          recorder.recording ||
          pendingSends.current ||
          unsent.current.length,
        ),
      clearText: () => {
        lastText.current = '';
        if (editor && !editor.destroyed) editor.setContent('', false);
        setText('');
      },
      prependText: (value) => {
        if (!editor) {
          pendingPrepend.current.push(value);
          return;
        }
        if (!editor.destroyed) return editor.prepend([value]);
        setText((current) => {
          const next = [value, current].filter(Boolean).join('\n\n');
          lastText.current = next;
          return next;
        });
      },
      upload: (files) => upload(files, 'drop'),
    }),
    [editor, recorder.phase, recorder.recording],
  );
  useEffect(() => {
    if (restoredOnce.current || !editor) return;
    restoredOnce.current = true;
    const saved = restored;
    attachmentValues.current = attachments;
    if (saved) {
      if (!text) {
        if (saved.text) {
          editor.setContent(saved.content ?? saved.text, false, saved.text);
          lastText.current = saved.text;
          restoringText.current = true;
        }
        setText(saved.text);
      }
      if (!replyTo) restoreReply?.(saved.reply);
      if (saved.missing.length) setError(`Attach these files again: ${saved.missing.join(', ')}`);
      renewAttachments(saved.attachments.map((item) => item.id));
    }
    if (pendingPrepend.current.length) {
      const prepended = pendingPrepend.current;
      pendingPrepend.current = [];
      const currentText = saved && !text ? saved.text : text;
      const next = [...prepended, currentText].filter(Boolean).join('\n\n');
      editor.prepend(prepended, false);
      lastText.current = next;
      restoringText.current = true;
      setText(next);
      editor.focus(true);
    }
  }, [editor]);
  useEffect(() => {
    if (restoringText.current && !text) return;
    if (draftKey && restoredOnce.current) {
      pendingDraft.current = () => {
        const content = !editor?.ready
          ? restored?.text === text
            ? restored.content
            : undefined
          : editor.markdown() === text &&
              ((enableMentions && text.includes('@')) || editor.display() !== text)
            ? editor.content()
            : undefined;
        writeChatDraft(
          draftKey,
          {
            text,
            reply: replyTo,
            attachments: attachments.flatMap((item) => (item.artifact ? [item.artifact] : [])),
            missing: attachments.filter((item) => !item.artifact).map((item) => item.name),
            content,
          },
          privateReply,
        );
      };
      if (!text) return flushDraft();
      const timer = window.setTimeout(flushDraft, 400);
      return () => window.clearTimeout(timer);
    }
  }, [draftKey, text, replyTo, attachments, privateReply, editor, rich, enableMentions]);
  useEffect(flushDraft, [draftKey, replyTo, attachments, privateReply, editor, rich]);
  const handledAttachment = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedAttachment || !active || !editor || !restoredOnce.current) return;
    if (handledAttachment.current === requestedAttachment.id) return;
    handledAttachment.current = requestedAttachment.id;
    onAttachmentHandled?.(requestedAttachment.id);
    const { artifact } = requestedAttachment;
    if (!ownedArtifactUrl(artifact.url)) return;
    if (
      !attachmentValues.current.some(
        (value) => value.id === artifact.id || value.artifact?.id === artifact.id,
      )
    ) {
      updateAttachments([
        ...attachmentValues.current,
        { ...artifact, artifact, state: 'checking' },
      ]);
      renewAttachments([artifact.id]);
    }
    focus();
  }, [requestedAttachment, active, editor]);
  useEffect(() => {
    const receive = (event: Event) => {
      if (!active && window.location.pathname !== '/artifacts') return;
      const item = (event as CustomEvent<ImagePreview>).detail;
      if (!item || !ownedArtifactUrl(item.url)) return;
      const artifact = artifactFromPreview(item);
      if (
        attachmentValues.current.some(
          (value) => value.id === artifact.id || value.artifact?.id === artifact.id,
        )
      )
        return;
      updateAttachments([
        ...attachmentValues.current,
        { ...artifact, artifact, state: 'checking' },
      ]);
      renewAttachments([artifact.id]);
      focus();
    };
    window.addEventListener('nod:attach-artifact', receive);
    return () => window.removeEventListener('nod:attach-artifact', receive);
  }, [editor, active]);
  useEffect(() => {
    mounted.current = true;
    const refresh = () => renewAttachments();
    const visible = () => {
      if (document.visibilityState === 'visible') refresh();
      else flushDraft();
    };
    const interval = window.setInterval(refresh, 5 * 60 * 1000);
    window.addEventListener('focus', refresh);
    window.addEventListener('pagehide', flushDraft);
    document.addEventListener('visibilitychange', visible);
    refresh();
    return () => {
      mounted.current = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pagehide', flushDraft);
      document.removeEventListener('visibilitychange', visible);
      flushDraft();
      audioSetup.current?.abort();
      files.current?.close();
      files.current = undefined;
    };
  }, []);
  useEffect(() => {
    if (active) return;
    audioSetup.current?.abort();
    audioSetup.current = null;
    setPreparingAudio(false);
    setShowAudioSetup(false);
  }, [active]);
  useEffect(() => {
    if (active && recorder.phase === 'recording') sendButton.current?.focus();
  }, [active, recorder.phase]);
  useEffect(() => {
    if (
      !active ||
      refreshingSpeech ||
      (!preparingAudio && speech?.localInput?.state !== 'downloading')
    )
      return;
    const timer = window.setTimeout(() => void refreshSpeech(), 1000);
    return () => window.clearTimeout(timer);
  }, [active, preparingAudio, speech?.localInput?.state, refreshSpeech, refreshingSpeech]);
  useEffect(() => {
    if (speech?.transcription) {
      setAudioSetupError('');
      if (!preparingAudio) setShowAudioSetup(false);
    }
  }, [speech?.transcription, preparingAudio]);
  useEffect(() => {
    if (restoringText.current && !text) return;
    restoringText.current = false;
    if (editor && text !== lastText.current) {
      lastText.current = text;
      editor.setContent(text, false);
    }
  }, [editor, text]);
  function updateAttachments(values: DraftAttachment[]) {
    attachmentValues.current = values;
    setAttachments(values);
  }
  async function withFiles(work?: (files: DraftFiles) => void) {
    if (work) fileWork.current.push(work);
    try {
      if (!files.current) {
        const module = await import('./attachments');
        if (!mounted.current) return;
        files.current ??= new module.DraftFiles(attachmentValues, updateAttachments, () =>
          actions.current.restoreFocus(),
        );
        setAttachmentList(() => module.AttachmentList);
        setFilesFailure(undefined);
      }
    } catch (cause) {
      partFailed(files, cause);
      if (mounted.current) setFilesFailure({ cause });
      return;
    }
    for (const run of fileWork.current.splice(0)) run(files.current);
  }
  function renewAttachments(ids?: string[]) {
    if (attachmentValues.current.length) void withFiles((files) => void files.renew(ids));
  }
  function upload(files: File[], method: 'picker' | 'drop' | 'paste') {
    if (!files.length) return;
    if (fileInput.current) fileInput.current.value = '';
    const rejected = files.filter((file) => file.size > fileBytes);
    setError('');
    if (rejected.length) {
      setError(
        `${rejected.map((file) => file.name).join(', ')} must be ${fileBytes / 1024 / 1024} MB or smaller. The other files were kept.`,
      );
      files = files.filter((file) => file.size <= fileBytes);
      if (!files.length) {
        restoreFocus();
        return;
      }
    }
    const items = files.map((file): DraftAttachment => ({
      id: crypto.randomUUID(),
      file,
      state: 'queued',
      name: file.name,
      mimeType: file.type,
      size: file.size,
    }));
    updateAttachments([...attachmentValues.current, ...items]);
    void withFiles((files) => files.add(items, method));
  }
  function restoreUnsent() {
    const items = unsent.current.splice(0).sort((a, b) => a.sequence - b.sequence);
    if (!items.length || !editor || editor.destroyed || !mounted.current) return;
    editor.prepend(items.map((item) => item.content));
    updateAttachments([...items.flatMap((item) => item.attachments), ...attachmentValues.current]);
    renewAttachments(items.flatMap((item) => item.attachments.map((attachment) => attachment.id)));
    restoreFocus();
  }
  function cancelAudioSetup() {
    audioSetup.current?.abort();
    audioSetup.current = null;
    setPreparingAudio(false);
    setShowAudioSetup(false);
    setAudioSetupError('');
    void refreshSpeech();
  }
  function prepareAudio(): Promise<{ transcriptionFormat?: 'wav' }> {
    if (speech?.transcription) return Promise.resolve(speech);
    if (audioSetup.current && audioPreparation.current) return audioPreparation.current;
    const controller = new AbortController();
    audioSetup.current = controller;
    setPreparingAudio(true);
    setAudioSetupError('');
    const pending = (async () => {
      try {
        const result = await api<{ transcriptionFormat?: 'wav' }>('/api/speech/prepare', {
          method: 'POST',
          body: JSON.stringify({ inputOnly: true }),
          signal: controller.signal,
        });
        controller.signal.throwIfAborted();
        if (!mounted.current || !audioActive.current)
          throw new DOMException('Cancelled', 'AbortError');
        void refreshSpeech();
        return result;
      } catch (cause) {
        if (mounted.current && !controller.signal.aborted) {
          setAudioSetupError(errorMessage(cause));
          void refreshSpeech();
        }
        throw cause;
      } finally {
        if (audioSetup.current === controller) {
          audioSetup.current = null;
          audioPreparation.current = null;
          if (mounted.current) setPreparingAudio(false);
        }
      }
    })();
    audioPreparation.current = pending;
    return pending;
  }
  useEffect(() => {
    if (active && recorder.phase === 'recording') void prepareAudio().catch(() => {});
    else if (recorder.phase === 'idle') {
      audioSetup.current?.abort();
      audioSetup.current = null;
      setPreparingAudio(false);
    }
  }, [active, recorder.phase, speech?.transcription]);
  async function submit() {
    if (
      !editor ||
      !ready ||
      audioSend.current ||
      recorder.phase === 'requesting' ||
      recorder.phase === 'finishing' ||
      attachmentValues.current.some((item) => item.state !== 'ready')
    )
      return;
    if (!editor.ready) return editor.send();
    const sentContent = editor.content();
    const mentions: Message['mentions'] = enableMentions ? [] : undefined;
    const serializedText = editor.markdown(mentions);
    const sentText = serializedText.trim() ? serializedText : '';
    const renderedText = sentText ? editor.display(mentions) : '';
    const displayText = renderedText === sentText ? undefined : renderedText;
    const sentAttachments = attachmentValues.current;
    const includesAudio = recorder.phase === 'recording' || Boolean(recorder.recording);
    if (!sentText && !sentAttachments.length && !includesAudio) return;
    if (sentText.length > messageTextLimit) return;
    if (includesAudio) audioSend.current = true;
    const sequence = ++sends.current;
    pendingSends.current++;
    setError('');
    setEditorFailure(undefined);
    pendingDraft.current = null;
    if (draftKey) writeChatDraft(draftKey, null);
    editor.setContent('');
    updateAttachments([]);
    focus();
    let result: ComposerSendResult = { sent: false, restoreText: true };
    try {
      let sentRecording: File | undefined;
      if (includesAudio) {
        const captured = await recorder.finish();
        if (!captured || !mounted.current || editor.destroyed) return;
        setSendingAudio(true);
        const prepared = await prepareAudio();
        if (!mounted.current || !audioActive.current || editor.destroyed) return;
        const file = await recorder.finish(prepared.transcriptionFormat);
        if (!file || !mounted.current || editor.destroyed) return;
        sentRecording = file;
      }
      result = await onSend(
        sentText,
        sentAttachments.map((item) => item.artifact!),
        sentRecording,
        displayText,
        mentions,
      );
    } catch (cause) {
      if (mounted.current && !(cause instanceof DOMException && cause.name === 'AbortError'))
        setError(errorMessage(cause));
    } finally {
      pendingSends.current--;
      if (includesAudio) {
        audioSend.current = false;
        if (mounted.current) {
          setSendingAudio(false);
          if (result.sent || result.restoreRecording === false) recorder.discard();
        }
      }
      if (result.sent || !result.restoreText)
        for (const item of sentAttachments) files.current?.release(item);
      else {
        unsent.current.push({ sequence, content: sentContent, attachments: sentAttachments });
        setTimeout(restoreUnsent);
      }
      if (mounted.current && !editor.destroyed) restoreFocus();
    }
  }
  actions.current = {
    submit: () => void submit(),
    upload,
    restoreFocus,
  };
  useEffect(() => {
    if (!active) return;
    const drop = (event: DragEvent) => {
      if (
        event.defaultPrevented ||
        !(event.target instanceof Element) ||
        !event.target.closest('.chat-page') ||
        event.target.closest('.artifact-drawer,.private-entry-panel,.browser-handoff')
      )
        return;
      if (event.dataTransfer?.files.length) {
        event.preventDefault();
        upload(Array.from(event.dataTransfer.files), 'drop');
      }
    };
    const over = (event: DragEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('.chat-page') &&
        event.dataTransfer?.types.includes('Files')
      )
        event.preventDefault();
    };
    window.addEventListener('drop', drop);
    window.addEventListener('dragover', over);
    return () => {
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragover', over);
    };
  }, [editor, active]);
  const pendingUploads = attachments.filter((item) => item.state !== 'ready').length;
  const hasRecording = recorder.phase !== 'idle';
  const lengthError = text.length > messageTextLimit ? messageTooLongError : '';
  const showStop = Boolean(onStop && !text.trim() && !attachments.length && !hasRecording);
  function releaseRecording() {
    const press = recordingPress.current;
    recordingPress.current = null;
    if (press?.phase === 'pending') recorder.discard();
    else if (press?.phase === 'recording') recorder.stop();
  }
  const preparingSpeech =
    !speech?.transcription && (preparingAudio || speech?.localInput?.state === 'downloading');
  const audioFailure = recorder.error;
  const canRecord = !recorder.error;
  async function startRecording(source?: 'pointer' | 'keyboard') {
    setError('');
    if (!canRecord) {
      setShowAudioSetup(true);
      return;
    }
    const press = source ? { phase: 'pending' as const, source } : null;
    recordingPress.current = press;
    await recorder.start();
    if (press && recordingPress.current === press)
      recordingPress.current = { ...press, phase: 'recording' };
  }
  function activateMicrophone(source?: 'pointer' | 'keyboard') {
    if (recorder.phase === 'recording') recorder.stop();
    else void startRecording(source);
  }
  useEffect(() => {
    const release = () => releaseRecording();
    const pointer = () => {
      if (recordingPress.current?.source === 'pointer') release();
    };
    const key = (event: KeyboardEvent) => {
      if (
        recordingPress.current?.source === 'keyboard' &&
        (event.key === ' ' || event.key === 'Enter')
      )
        release();
    };
    window.addEventListener('pointerup', pointer);
    window.addEventListener('pointercancel', pointer);
    window.addEventListener('keyup', key);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('pointerup', pointer);
      window.removeEventListener('pointercancel', pointer);
      window.removeEventListener('keyup', key);
      window.removeEventListener('blur', release);
    };
  }, []);
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        !active ||
        !ready ||
        !recorder.supported ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        event.shiftKey ||
        !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) ||
        event.key.toLowerCase() !== 'd' ||
        document.querySelector(
          '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],dialog[open]',
        )
      )
        return;
      const chat = form.current?.closest('.chat-page');
      const targets = [
        event.target,
        document.activeElement,
        ...event.composedPath().filter(isEditingTarget),
      ];
      if (
        !chat ||
        targets.some(
          (target) =>
            target instanceof Element &&
            target !== document.body &&
            target !== document.documentElement &&
            (!chat.contains(target) ||
              target.closest('.artifact-drawer,.private-entry-panel,.browser-handoff') ||
              (isEditingTarget(target) && !editor?.dom.contains(target))),
        )
      )
        return;
      event.preventDefault();
      if (event.repeat || audioSend.current || sendingAudio) return;
      if (recorder.phase === 'recording') recorder.stop();
      else if (recorder.phase === 'idle') void startRecording();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [active, ready, recorder.supported, recorder.phase, sendingAudio, canRecord, editor, mac]);
  const recordingPending = recorder.phase === 'requesting' || recorder.phase === 'finishing';
  const microphoneDisabled =
    !active || !ready || !recorder.supported || recordingPending || sendingAudio;
  const audioProgress =
    speech?.localInput?.progress === undefined
      ? undefined
      : Math.max(0, Math.min(100, Math.round(speech.localInput.progress)));
  const microphoneLabel = !recorder.supported
    ? 'This browser cannot record audio'
    : audioFailure
      ? 'Audio needs attention'
      : recorder.phase === 'recording'
        ? 'Stop and preview recording'
        : recorder.phase === 'preview'
          ? 'Record again'
          : recorder.phase === 'requesting'
            ? 'Waiting for microphone'
            : recorder.phase === 'finishing'
              ? 'Preparing recording'
              : 'Record an audio message';
  const microphoneTitle =
    audioFailure ||
    (hasRecording
      ? microphoneLabel
      : 'Press and hold to record\nRight-click for microphone settings');
  const sendLabel = sendingAudio
    ? 'Sending audio'
    : hasRecording
      ? 'Send audio message'
      : 'Send message';
  const sendDisabled =
    !ready ||
    Boolean(lengthError) ||
    pendingUploads > 0 ||
    recordingPending ||
    sendingAudio ||
    (!text.trim() && !attachments.length && !hasRecording);
  function retryAudio() {
    recorder.clearError();
    setShowAudioSetup(false);
    void recorder.start();
  }
  return (
    <div className="composer-wrap">
      {(lengthError || error || audioSetupError) && (
        <Notice>{lengthError || error || audioSetupError}</Notice>
      )}
      {editorFailure && (
        <Notice>
          Could not load the editor. {errorMessage(editorFailure.cause)}
          <div className="notice-actions">
            <ReloadNod cause={editorFailure.cause} />
          </div>
        </Notice>
      )}
      {filesFailure && (
        <Notice>
          Could not load attachments. {errorMessage(filesFailure.cause)}
          <div className="notice-actions">
            <Button type="button" variant="secondary" onClick={() => void withFiles()}>
              Try again
            </Button>
            <ReloadNod cause={filesFailure.cause} />
          </div>
        </Notice>
      )}
      {replyTo && (
        <div className="composer-reply">
          <ArrowBendUpLeftIcon />
          {replyPreviewPending ? (
            <span role="status">Checking reply availability…</span>
          ) : retryReplyPreview ? (
            <>
              <span role="status">Couldn’t check this reply.</span>
              <Button
                type="button"
                variant="ghost"
                onClick={retryReplyPreview}
                aria-label="Retry reply availability"
              >
                Try again
              </Button>
            </>
          ) : (
            <MessageQuote message={replyTo} composing />
          )}
          <Button
            type="button"
            variant="ghost"
            square
            onClick={clearReply}
            aria-label="Cancel reply"
            title="Cancel reply"
          >
            <XIcon />
          </Button>
        </div>
      )}
      <form
        ref={form}
        className={`composer${hasRecording ? ' has-recording' : ''}`}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        onMouseDown={(event) => {
          const target = event.target as Element;
          if (
            event.button !== 0 ||
            event.defaultPrevented ||
            hasRecording ||
            !event.currentTarget.contains(target) ||
            target.closest('.composer-editor, .composer-file, button, a, input, [role="dialog"]')
          )
            return;
          event.preventDefault();
          focus();
        }}
        onKeyDownCapture={(event) => {
          if (
            !active ||
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229 ||
            event.altKey ||
            event.shiftKey ||
            !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) ||
            event.key.toLowerCase() !== 'u'
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          if (!hasRecording && !event.repeat) fileInput.current?.click();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.defaultPrevented && hasRecording && !sendingAudio) {
            event.preventDefault();
            recorder.discard();
            focus();
          }
        }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDropCapture={(event) => {
          const internal = event.dataTransfer.getData('application/x-nod-artifact');
          if (internal) {
            event.preventDefault();
            event.stopPropagation();
            reuseDroppedFile(internal);
            return;
          }
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          event.stopPropagation();
          void upload(Array.from(event.dataTransfer.files), 'drop');
        }}
      >
        {AttachmentList && files.current && attachments.length > 0 && (
          <AttachmentList attachments={attachments} files={files.current} />
        )}
        <div ref={host} />
        {enableMentions && editor && (
          <Suspense fallback={null}>
            <MentionPicker editor={editor} />
          </Suspense>
        )}
        {editor?.tools && rich && (
          <editor.tools.EditorFormatting
            editor={rich}
            controls={editor.controls}
            underlineShortcut={false}
          />
        )}
        <span className="sr-only" id="composer-keyboard-hint">
          {touch
            ? `Return for a new line or list item. Use the send button${mac ? ', or Command plus Return,' : ''} to send.`
            : 'Enter to send. Shift or Alt plus Enter for a new line or list item.'}
        </span>
        <div className="composer-tools">
          <div className="composer-left">
            {voiceHost}
            {active && hasRecording && Voice && (
              <Voice.VoiceRecorder
                recorder={recorder}
                sending={sendingAudio}
                preparing={sendingAudio && preparingAudio}
                progress={audioProgress}
                onCancel={cancelAudioSetup}
                onDiscard={() => {
                  cancelAudioSetup();
                  recorder.discard();
                  focus();
                }}
              />
            )}
            <input
              ref={fileInput}
              type="file"
              tabIndex={-1}
              multiple
              className="sr-only"
              aria-label="Choose files"
              onChange={(event) => void upload(Array.from(event.target.files ?? []), 'picker')}
            />
          </div>
          <div className="composer-right">
            {!hasRecording && (
              <Button
                type="button"
                variant="ghost"
                square
                aria-label="Attach files"
                title="Attach files or paste an image"
                shortcut={shortcutLabel('u', mac)}
                aria-keyshortcuts={mac ? 'Meta+U' : 'Control+U'}
                onClick={() => fileInput.current?.click()}
              >
                <PaperclipIcon />
              </Button>
            )}
            <MicrophonePicker
              recorder={recorder}
              disabled={!active || !ready || !recorder.supported || hasRecording}
              setupOpen={showAudioSetup}
              onSetupOpenChange={setShowAudioSetup}
              setup={Voice && <Voice.VoiceSetup error={recorder.error} onRetry={retryAudio} />}
            >
              <Button
                type="button"
                variant="ghost"
                square
                className={`record-button${recorder.phase === 'recording' ? ' is-recording' : ''}${audioFailure ? ' has-error' : ''}`}
                aria-label={microphoneLabel}
                aria-description={microphoneTitle}
                title={showAudioSetup ? undefined : microphoneTitle}
                shortcut={shortcutLabel('d', mac)}
                aria-haspopup={canRecord ? 'menu' : 'dialog'}
                aria-expanded={showAudioSetup || undefined}
                aria-keyshortcuts={`${mac ? 'Meta+D' : 'Control+D'} Shift+F10 Alt+ArrowDown`}
                disabled={microphoneDisabled}
                onPointerDown={(event) => {
                  heldMicrophoneClick.current = false;
                  if (
                    event.button !== 0 ||
                    event.ctrlKey ||
                    !canRecord ||
                    recorder.phase === 'recording'
                  )
                    return;
                  heldMicrophoneClick.current = true;
                  void startRecording('pointer');
                }}
                onKeyDown={(event) => {
                  if (
                    !event.repeat &&
                    !event.altKey &&
                    !event.ctrlKey &&
                    !event.metaKey &&
                    (event.key === ' ' || event.key === 'Enter')
                  ) {
                    event.preventDefault();
                    activateMicrophone('keyboard');
                  }
                }}
                onKeyUp={(event) => {
                  if (event.key === ' ' || event.key === 'Enter') event.preventDefault();
                }}
                onClick={(event) => {
                  if (event.detail && heldMicrophoneClick.current) {
                    heldMicrophoneClick.current = false;
                    return;
                  }
                  activateMicrophone();
                }}
              >
                {audioFailure ? (
                  <WarningCircleIcon />
                ) : recorder.phase === 'recording' ? (
                  <StopFillIcon size="sm" />
                ) : recordingPending || (preparingSpeech && audioProgress === undefined) ? (
                  <CircleNotchIcon className="spin" />
                ) : (
                  <MicrophoneIcon />
                )}
                {preparingSpeech && audioProgress !== undefined && (
                  <svg className="record-button-progress" viewBox="0 0 32 32" aria-hidden="true">
                    <circle className="record-button-progress-track" cx="16" cy="16" r="14" />
                    <circle
                      cx="16"
                      cy="16"
                      r="14"
                      pathLength="100"
                      strokeDasharray={`${audioProgress} 100`}
                    />
                  </svg>
                )}
              </Button>
              <span className="sr-only" role="status">
                {preparingSpeech
                  ? `Preparing audio messages${audioProgress === undefined ? '' : ` · ${audioProgress}%`}`
                  : microphoneLabel}
              </span>
            </MicrophonePicker>
            {showStop ? (
              <Button
                key="stop"
                type="button"
                variant="secondary"
                square
                className="stop-button"
                aria-label="Stop all work"
                title="Stop all work"
                disabled={stopping}
                onClick={() => {
                  if (performance.now() - sendClickedAt.current >= doubleClickGuardMs) onStop?.();
                }}
              >
                <StopFillIcon />
              </Button>
            ) : (
              <Button
                key="send"
                ref={sendButton}
                type="submit"
                variant="brand"
                square
                className={`send-button${hasRecording ? ' send-audio-button' : ''}`}
                title={sendDisabled ? undefined : sendLabel}
                aria-label={sendLabel}
                disabled={sendDisabled}
                onClick={() => {
                  sendClickedAt.current = performance.now();
                }}
              >
                {sendingAudio ? <CircleNotchIcon className="spin" /> : <ArrowUpIcon />}
              </Button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
});
