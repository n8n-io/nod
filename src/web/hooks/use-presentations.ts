import { moduleHook } from '../lib/module-hook';

export const usePresentations = moduleHook(() => import('../components/message-presentation'));
