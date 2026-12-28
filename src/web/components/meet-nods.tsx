import { useRef } from 'react';
import type { ClayAvatarConfig } from '../../shared/clay-avatar';
import { analyticsForCurrentSession } from '../lib/analytics';
import { useClayAvailable } from '../lib/clay-avatar';
import { ClayAvatar } from './clay-avatar';
import { BrainIcon, CalendarDotsIcon, ChatCircleIcon } from '../ui/icons';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import './meet-nods.css';
import { useTranslation } from 'react-i18next';
import i18n from '../lib/i18n';

const avatars: ClayAvatarConfig[] = [
  { character: 'nod', color: 'pink' },
  { character: 'owl', color: 'mint' },
  { character: 'fox', color: 'tangerine' },
  { character: 'duck', color: 'butter' },
  { character: 'cat', color: 'iris' },
  { character: 'frog', color: 'leaf' },
];

const features = [
  {
    icon: ChatCircleIcon,
    title: i18n.t('common:meetNods.feature1Title'),
    text: i18n.t('common:meetNods.feature1Body'),
  },
  {
    icon: CalendarDotsIcon,
    title: i18n.t('common:meetNods.feature2Title'),
    text: i18n.t('common:meetNods.feature2Body'),
  },
  {
    icon: BrainIcon,
    title: i18n.t('common:meetNods.feature3Title'),
    text: i18n.t('common:meetNods.feature3Body'),
  },
];

function Parade() {
  const available = useClayAvailable();
  if (!available) return null;
  const row = (copy: number) =>
    avatars.map((config, index) => (
      <span key={`${copy}-${config.character}`} className="meet-nods-walker">
        <span style={{ animationDelay: `${index * 0.18}s` }}>
          <ClayAvatar config={config} animated={false} size={76} />
        </span>
        <i />
      </span>
    ));
  return (
    <div className="meet-nods-parade" aria-hidden="true">
      <div>
        {row(0)}
        {row(1)}
      </div>
    </div>
  );
}

export default function MeetNods({ onDone, onCreate }: { onDone(): void; onCreate(): void }) {
  const { t } = useTranslation('common');

  const answered = useRef(false);
  const answer = (choice: 'create' | 'later' | 'close') => {
    if (answered.current) return;
    answered.current = true;
    analyticsForCurrentSession()('bots_intro_answered', { choice });
    onDone();
    if (choice === 'create') onCreate();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && answer('close')}>
      <DialogContent bare className="meet-nods">
        <Parade />
        <div className="meet-nods-body">
          <div className="meet-nods-head">
            <span className="meet-nods-new">{t('common:meetNods.newBadge')}</span>
            <DialogTitle>{t('common:meetNods.title')}</DialogTitle>
            <DialogDescription>{t('common:meetNods.description')}</DialogDescription>
          </div>
          <ul className="meet-nods-features">
            {features.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <span>
                  <Icon aria-hidden="true" />
                </span>
                <div>
                  <b>{title}</b>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="meet-nods-actions" data-size="lg">
            <Button variant="brand" onClick={() => answer('create')}>
              {t('common:meetNods.create')}
            </Button>
            <Button variant="ghost" onClick={() => answer('later')}>
              {t('common:meetNods.later')}
            </Button>
          </div>
          <p className="meet-nods-note">{t('common:meetNods.note')}</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
