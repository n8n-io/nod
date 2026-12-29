import { useCallback, useRef, useState } from 'react';
import { errorMessage } from '../../lib/api';
import type { useVoiceRecorder } from './use-voice-recorder';

type Voice = typeof import('./voice-recorder');
export type Recorder = ReturnType<typeof useVoiceRecorder>;

const idle = {
  phase: 'idle',
  recording: null,
  elapsed: 0,
  level: 0,
  error: '',
  notice: '',
  microphones: [],
  microphoneAccess: false,
  microphoneId: '',
  discovering: false,
  microphoneFailure: '',
} satisfies Partial<Recorder>;

export function useVoice(
  onError: (message: string) => void,
  scope?: string,
  format?: 'wav',
  enabled = true,
) {
  const [Voice, setVoice] = useState<Voice>();
  const [state, setState] = useState<Recorder>();
  const [starting, setStarting] = useState(false);
  const live = useRef<Recorder>(undefined);
  const attempt = useRef(0);
  const launched = useRef(false);
  const loading = useRef<Promise<Recorder>>(undefined);
  const arrived = useRef<(recorder: Recorder) => void>(undefined);
  const change = useCallback((recorder: Recorder) => {
    live.current = recorder;
    setState(recorder);
    if (launched.current) setStarting(false);
  }, []);
  const ready = useCallback(() => arrived.current?.(live.current!), []);
  function load() {
    return (loading.current ??= new Promise<Recorder>((resolve, reject) => {
      arrived.current = resolve;
      import('./voice-recorder').then(setVoice).catch(reject);
    }).catch((cause) => {
      loading.current = undefined;
      throw cause;
    }));
  }
  const failed = (cause: unknown) => onError(`Could not load recording. ${errorMessage(cause)}`);
  const recorder: Recorder = {
    ...(state ?? idle),
    phase: starting ? 'requesting' : (state ?? idle).phase,
    supported:
      typeof MediaRecorder !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia),
    async start() {
      if (live.current) return live.current.start();
      const current = ++attempt.current;
      setStarting(true);
      try {
        const loaded = await load();
        if (current !== attempt.current) return;
        launched.current = true;
        await loaded.start();
      } catch (cause) {
        if (current !== attempt.current) return;
        setStarting(false);
        failed(cause);
      }
    },
    discard() {
      attempt.current++;
      setStarting(false);
      live.current?.discard();
    },
    stop: () => live.current?.stop(),
    finish: async (value) => live.current?.finish(value) ?? null,
    clearError: () => live.current?.clearError(),
    selectMicrophone: (value) => live.current?.selectMicrophone(value),
    refreshMicrophones: () => load().then((loaded) => loaded.refreshMicrophones(), failed),
    discoverMicrophones: () => load().then((loaded) => loaded.discoverMicrophones(), failed),
    cancelMicrophoneDiscovery: () => live.current?.cancelMicrophoneDiscovery(),
  };
  return {
    recorder,
    Voice,
    host: Voice && <Voice.VoiceHost {...{ scope, format, enabled, ready }} onChange={change} />,
  };
}
