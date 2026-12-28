import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Connection } from '../../shared/contracts';
import { integrationServices } from '../../shared/integrations';
import { usePageData } from '../hooks/use-page-data';
import { ServiceLogo } from './service-logo';
import './schedule-ideas.css';
import i18n from '../lib/i18n';

type Idea = {
  title: string;
  when: string;
  titleKey?: string;
  whenKey?: string;
  app?: string;
};

const ideas: Idea[] = [
  {
    title: i18n.t('settings:schedules.ideaPlanWeek'),
    when: 'Fridays',
    titleKey: 'schedules.ideaPlanWeek',
    whenKey: 'schedules.whenFridays',
  },
  {
    title: i18n.t('settings:schedules.ideaRecap'),
    when: 'Fridays',
    titleKey: 'schedules.ideaRecap',
    whenKey: 'schedules.whenFridays',
  },
  {
    title: i18n.t('settings:schedules.ideaNewsBrief'),
    when: 'Weekdays',
    titleKey: 'schedules.ideaNewsBrief',
    whenKey: 'schedules.freqWeekdays',
  },
  {
    title: 'Watch a product’s price and tell me when it drops',
    when: i18n.t('settings:schedules.everyDay'),
    titleKey: 'schedules.ideaPriceWatch',
    whenKey: 'schedules.everyDay',
  },
  {
    title: i18n.t('settings:schedules.ideaInvoices'),
    when: i18n.t('settings:schedules.freqMonthly'),
    titleKey: 'schedules.ideaInvoices',
    whenKey: 'schedules.freqMonthly',
  },
  {
    title: 'Check my competitors’ websites for news',
    when: i18n.t('settings:schedules.freqWeekly'),
    titleKey: 'schedules.ideaCompetitors',
    whenKey: 'schedules.freqWeekly',
  },
  {
    title: i18n.t('settings:schedules.ideaDayBrief'),
    when: i18n.t('settings:schedules.whenWeekdayMornings'),
    titleKey: 'schedules.ideaDayBrief',
    whenKey: 'schedules.whenWeekdayMornings',
    app: 'googlecalendar',
  },
  {
    title: 'Brief me on tomorrow’s meetings',
    when: i18n.t('settings:schedules.whenEveryEvening'),
    titleKey: 'schedules.ideaTomorrowMeetings',
    whenKey: 'schedules.whenEveryEvening',
    app: 'googlecalendar',
  },
  {
    title: i18n.t('settings:schedules.ideaWeekFreeTime'),
    when: 'Mondays',
    titleKey: 'schedules.ideaWeekFreeTime',
    whenKey: 'schedules.whenMondays',
    app: 'googlecalendar',
  },
  {
    title: i18n.t('settings:schedules.ideaMeetingPrepare'),
    when: i18n.t('settings:schedules.everyHour'),
    titleKey: 'schedules.ideaMeetingPrepare',
    whenKey: 'schedules.everyHour',
    app: 'googlecalendar',
  },
  {
    title: i18n.t('settings:schedules.ideaEmailReplies'),
    when: 'Weekdays',
    titleKey: 'schedules.ideaEmailReplies',
    whenKey: 'schedules.freqWeekdays',
    app: 'gmail',
  },
  {
    title: 'Summarize today’s important email',
    when: i18n.t('settings:schedules.whenEveryEvening'),
    titleKey: 'schedules.ideaTodayEmail',
    whenKey: 'schedules.whenEveryEvening',
    app: 'gmail',
  },
  {
    title: i18n.t('settings:schedules.ideaSlackThreads'),
    when: i18n.t('settings:schedules.whenEveryEvening'),
    titleKey: 'schedules.ideaSlackThreads',
    whenKey: 'schedules.whenEveryEvening',
    app: 'slack',
  },
  {
    title: 'Remind me what’s still open in Notion',
    when: 'Fridays',
    titleKey: 'schedules.ideaNotionOpen',
    whenKey: 'schedules.whenFridays',
    app: 'notion',
  },
  {
    title: i18n.t('settings:schedules.ideaLinearMoved'),
    when: 'Weekdays',
    titleKey: 'schedules.ideaLinearMoved',
    whenKey: 'schedules.freqWeekdays',
    app: 'linear',
  },
  {
    title: i18n.t('settings:schedules.ideaOutlookReplies'),
    when: 'Weekdays',
    titleKey: 'schedules.ideaOutlookReplies',
    whenKey: 'schedules.freqWeekdays',
    app: 'outlook',
  },
];
const invitations = ['googlecalendar', 'gmail', 'slack', 'notion', 'linear'];

function shuffled<T>(items: T[]) {
  const list = [...items];
  for (let index = list.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [list[index], list[other]] = [list[other]!, list[index]!];
  }
  return list;
}

export function ScheduleIdeas({ first, onAsk }: { first: boolean; onAsk(text: string): void }) {
  const { t } = useTranslation('settings');
  const { data: connections } = usePageData<Connection[]>('/api/apps');
  const { data: personal, loading } = usePageData<{ ideas: Idea[] }>('/api/schedules/ideas');
  const [order] = useState(() => shuffled(ideas));
  const connected = new Set(
    (connections ?? []).filter((item) => item.status === 'connected').map((item) => item.slug),
  );
  const missing = connections && invitations.find((app) => !connected.has(app));
  const invite = missing ? order.find((idea) => idea.app === missing) : undefined;
  const mined = (personal?.ideas ?? [])
    .filter(
      (idea) =>
        (!idea.app || connected.has(idea.app)) &&
        idea.title.toLowerCase() !== invite?.title.toLowerCase(),
    )
    .slice(0, 2);
  const titles = new Set(mined.map((idea) => idea.title.toLowerCase()));
  const fixed = order.filter((idea) => !titles.has(idea.title.toLowerCase()));
  const shown = [
    ...mined,
    ...fixed
      .filter((idea) => !idea.app || connected.has(idea.app))
      .sort((a, b) => Number(Boolean(b.app)) - Number(Boolean(a.app)))
      .slice(0, (invite ? 2 : 3) - mined.length),
    ...(invite ? [invite] : []),
  ];
  if (loading && !personal) return null;
  return (
    <section className="schedule-ideas" aria-labelledby="schedule-ideas-title">
      <h2 id="schedule-ideas-title">{t(first ? 'schedules.ideasFirst' : 'schedules.ideasMore')}</h2>
      <div className="task-cards">
        {shown.map((idea) => {
          const app = idea.app && !connected.has(idea.app) ? idea.app : undefined;
          const name = app ? (integrationServices[app]?.name ?? app) : '';
          return (
            <button
              key={idea.title}
              type="button"
              className="task-card"
              onClick={() =>
                onAsk(
                  t(app ? 'schedules.ideasAskApp' : 'schedules.ideasAsk', {
                    name,
                    title: idea.titleKey ? t(idea.titleKey) : idea.title,
                    when: (idea.whenKey ? t(idea.whenKey) : idea.when).toLowerCase(),
                  }),
                )
              }
            >
              <span className="task-title">{idea.titleKey ? t(idea.titleKey) : idea.title}</span>
              <span className="task-meta">
                {idea.app && <ServiceLogo slug={idea.app} size="md" />}
                <span>
                  {idea.whenKey ? t(idea.whenKey) : idea.when}
                  {app ? ` · ${t('apps.connectNamed', { name })}` : ''}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
