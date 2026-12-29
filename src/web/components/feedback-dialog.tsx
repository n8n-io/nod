import type { ComponentProps } from 'react';
import { loadDialog } from '../ui/dialog';
import { OnDemand } from './on-demand';

const load = () => Promise.all([import('./feedback'), loadDialog()]).then(([feedback]) => feedback);

export function FeedbackDialog(
  props: ComponentProps<Awaited<ReturnType<typeof load>>['FeedbackDialog']>,
) {
  return (
    <OnDemand load={load} open={props.open} onDismiss={() => props.onOpenChange(false)}>
      {({ FeedbackDialog }) => <FeedbackDialog {...props} />}
    </OnDemand>
  );
}
