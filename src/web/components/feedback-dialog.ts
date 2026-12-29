import { lazy } from 'react';
import { loadDialog } from '../ui/dialog';

export const FeedbackDialog = lazy(() =>
  Promise.all([import('./feedback'), loadDialog()]).then(([m]) => ({ default: m.FeedbackDialog })),
);
