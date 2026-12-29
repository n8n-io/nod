import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { errorMessage, partFailed } from '../lib/api';
import { Button } from '../ui/button';
import { Notice } from '../ui/notice';
import { ReloadNod } from './reload-nod';

const Retry = createContext(() => {});

export function lazyPart<Props extends object>(
  name: string,
  load: () => Promise<ComponentType<Props>>,
  fallback?: (props: Props, failed: boolean) => ReactNode,
) {
  const create = () =>
    lazy<ComponentType<object>>(() =>
      load().then(
        (part) => ({ default: part as ComponentType<object> }),
        (cause: unknown) => {
          latest = create();
          partFailed(load, cause);
          return {
            default: (props) => {
              const retry = useContext(Retry);
              return (
                <>
                  {fallback?.(props as Props, true)}
                  <Notice kind="error">
                    Could not load {name}. {errorMessage(cause)}{' '}
                    <Button type="button" variant="secondary" onClick={retry}>
                      Try again
                    </Button>{' '}
                    <ReloadNod cause={cause} />
                  </Notice>
                </>
              );
            },
          };
        },
      ),
    );
  let latest = create();
  return (props: Props) => {
    const [Part, setPart] = useState(() => latest);
    return (
      <Retry.Provider value={() => setPart(() => latest)}>
        <Suspense fallback={fallback?.(props, false)}>
          <Part {...props} />
        </Suspense>
      </Retry.Provider>
    );
  };
}
