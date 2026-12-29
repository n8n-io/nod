import { moduleHook } from '../lib/module-hook';

export const useModelFailures = moduleHook(() => import('../components/model-failure'));
