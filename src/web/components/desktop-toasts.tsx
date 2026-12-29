import { desktopRuntimeAvailable } from '../lib/desktop-bridge';
import { ChromeActivityBanner } from './chrome-activity-banner';
import { ComputerNotice } from './computer-notice';
import { DesktopUpdateToast } from './desktop-update-toast';
import { SleepNotice } from './sleep-notice';
import './desktop-update-toast.css';

export function DesktopToasts() {
  return (
    <div className="desktop-toasts">
      {desktopRuntimeAvailable() && <ComputerNotice />}
      {desktopRuntimeAvailable() && <ChromeActivityBanner />}
      {desktopRuntimeAvailable() && <SleepNotice />}
      <DesktopUpdateToast />
    </div>
  );
}
