import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { SetupProgress } from '../../src/web/components/setup-progress';

export function Progress({
  updating,
  onConnect,
  children,
  ...content
}: ComponentProps<typeof SetupProgress> & { updating?: boolean; onConnect?(): void }) {
  const { t } = useTranslation('desktop');
  return (
    <>
      <div className="titlebar" aria-hidden="true" />
      <SetupProgress
        {...content}
        footer={
          !updating && (
            <button className="server-entry" type="button" onClick={onConnect}>
              {t('setup.connectServer')}
            </button>
          )
        }
      >
        {!updating && <>{children}</>}
      </SetupProgress>
    </>
  );
}
