import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Connection } from '../../shared/contracts';
import { integrationServices } from '../../shared/integrations';
import { usePageData } from '../hooks/use-page-data';
import { ServiceLogo } from './service-logo';
import './schedule-ideas.css';

type Idea = {
  title: string;
  when: string;
  titleKey?: string;
  whenKey?: string;
  app?: string;
};

const ideas: Idea[] = [
  {
    title: 'schedules.ideaPlanWeek',
    when: 'schedules.whenFridays',
    titleKey: 'schedules.ideaPlanWeek',
    whenKey: 'schedules.whenFridays',
  },
  {
    title: 'schedules.ideaRecap',
    when: 'schedules.whenFridays',
    titleKey: 'schedules.ideaRecap',
    whenKey: 'schedules.whenFridays',
  },
  {
    title: 'schedules.ideaNewsBrief',
    when: 'schedules.freqWeekdays',
    titleKey: 'schedules.ideaNewsBrief',
    whenKey: 'schedules.freqWeekdays',
  },
  {
    title: 'schedules.ideaPriceWatch',
    when: 'schedules.everyDay',
    titleKey: 'schedules.ideaPriceWatch',
    whenKey: 'schedules.everyDay',
  },
  {
    title: 'schedules.ideaInvoices',
    when: 'schedules.freqMonthly',
    titleKey: 'schedules.ideaInvoices',
    whenKey: 'schedules.freqMonthly',
  },
  {
    title: 'schedules.ideaCompetitors',
    when: 'schedules.freqWeekly',
    titleKey: 'schedules.ideaCompetitors',
    whenKey: 'schedules.freqWeekly',
  },
  {
    title: 'schedules.ideaDayBrief',
    when: 'schedules.whenWeekdayMornings',
    titleKey: 'schedules.ideaDayBrief',
    whenKey: 'schedules.whenWeekdayMornings',
    app: 'googlecalendar',
  },
  {
    title: 'schedules.ideaTomorrowMeetings',
    when: 'schedules.whenEveryEvening',
    titleKey: 'schedules.ideaTomorrowMeetings',
    whenKey: 'schedules.whenEveryEvening',
    app: 'googlecalendar',
  },
  {
    title: 'schedules.ideaWeekFreeTime',
    when: 'schedules.whenMondays',
    titleKey: 'schedules.ideaWeekFreeTime',
    whenKey: 'schedules.whenMondays',
    app: 'googlecalendar',
  },
  {
    title: 'schedules.ideaMeetingPrepare',
    when: 'schedules.everyHour',
    titleKey: 'schedules.ideaMeetingPrepare',
    whenKey: 'schedules.everyHour',
    app: 'googlecalendar',
  },
  {
    title: 'schedules.ideaEmailReplies',
    when: 'schedules.freqWeekdays',
    titleKey: 'schedules.ideaEmailReplies',
    whenKey: 'schedules.freqWeekdays',
    app: 'gmail',
  },
  {
    title: 'schedules.ideaTodayEmail',
    when: 'schedules.whenEveryEvening',
    titleKey: 'schedules.ideaTodayEmail',
    whenKey: 'schedules.whenEveryEvening',
    app: 'gmail',
  },
  {
    title: 'schedules.ideaSlackThreads',
    when: 'schedules.whenEveryEvening',
    titleKey: 'schedules.ideaSlackThreads',
    whenKey: 'schedules.whenEveryEvening',
    app: 'slack',
  },
  {
    title: 'schedules.ideaNotionOpen',
    when: 'schedules.whenFridays',
    titleKey: 'schedules.ideaNotionOpen',
    whenKey: 'schedules.whenFridays',
    app: 'notion',
  },
  {
    title: 'schedules.ideaLinearMoved',
    when: 'schedules.freqWeekdays',
    titleKey: 'schedules.ideaLinearMoved',
    whenKey: 'schedules.freqWeekdays',
    app: 'linear',
  },
  {
    title: 'schedules.ideaOutlookReplies',
    when: 'schedules.freqWeekdays',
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
  const ideaTitle = (idea: Idea) => (idea.titleKey ? t(idea.titleKey) : idea.title);
  const ideaWhen = (idea: Idea) => (idea.whenKey ? t(idea.whenKey) : idea.when);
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
        ideaTitle(idea).toLowerCase() !== (invite ? ideaTitle(invite).toLowerCase() : undefined),
    )
    .slice(0, 2);
  const titles = new Set(mined.map((idea) => ideaTitle(idea).toLowerCase()));
  const fixed = order.filter((idea) => !titles.has(ideaTitle(idea).toLowerCase()));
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
              key={ideaTitle(idea)}
              type="button"
              className="task-card"
              onClick={() =>
                onAsk(
                  t(app ? 'schedules.ideasAskApp' : 'schedules.ideasAsk', {
                    name,
                    title: ideaTitle(idea),
                    when: ideaWhen(idea).toLowerCase(),
                  }),
                )
              }
            >
              <span className="task-title">{ideaTitle(idea)}</span>
              <span className="task-meta">
                {idea.app && <ServiceLogo slug={idea.app} size="md" />}
                <span>
                  {ideaWhen(idea)}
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
