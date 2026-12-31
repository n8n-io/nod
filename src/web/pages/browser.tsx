import { MonitorIcon } from '../ui/icons';
import { BrowserScreen } from '../components/browser-screen';
import { Loading } from '../ui/loading';
import { Notice } from '../ui/notice';
import { useBrowserState } from '../hooks/use-browser-state';
import './browser.css';
import { useTranslation } from 'react-i18next';

export function BrowserWindow() {
  const { t } = useTranslation('common');

  const { data, error, browserStopped } = useBrowserState();
  return (
    <main className="browser-window">
      <header className="browser-window-heading">
        <div>
          <MonitorIcon size="lg" />
          <h1>{t('common:browserScreen.heading')}</h1>
        </div>
      </header>
      {error && <Notice>{error}</Notice>}
      {!data && !error && <Loading label={t('common:browserScreen.openingView')} />}
      <BrowserScreen data={data} onStopped={browserStopped} />
    </main>
  );
}
