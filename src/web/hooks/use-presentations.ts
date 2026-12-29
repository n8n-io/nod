import { moduleHook } from '../ui/on-demand';

export const usePresentations = moduleHook(() => import('../components/message-presentation'));
