export const defaultScheduleKeys = ['important-email-alert', 'morning-brief'] as const;
export type DefaultScheduleKey = (typeof defaultScheduleKeys)[number];
export type DefaultScheduleState = 'waiting' | 'ready' | 'created';

export const emailApps = ['gmail', 'outlook'];

export const defaultSchedules: Record<
  DefaultScheduleKey,
  {
    title: string;
    prompt: string;
    cron: string;
    email: boolean;
    waiting: string;
    needs: string;
    does: string;
  }
> = {
  'important-email-alert': {
    title: 'Important email alert',
    prompt:
      'Check my email, Gmail or Outlook, for new messages. Look at email only, not my other apps. For each email ask: does this need me, and does it need me soon? Re-check the actual email before you write, so dates and status are current. Give the answer, not just a heads-up. Make the few key words of each item, like the subject or a deadline, a link to the place where I can deal with it, so I never have to hunt for it. Never add a separate "open" link, and never link or bold a whole sentence. Tell me what is past due or due within a few days and would cost me if I missed it, not routine reminders. Skip newsletters, anything handled, and anything I\'ve already seen with nothing new. Bring an item back only when it changes, like a closer deadline or a decision against me. Bundle what is waiting into one short message, most urgent first. If nothing needs me, stay quiet. Message me at most once a day. After that, message me at most once more that day, and only for something new that is due today or a deadline that has moved to today. A reminder about something you already told me is not new. Leave the rest for my morning brief. Never reply, sign or log in for me. Offer to draft, and I decide.',
    cron: '0 9,13,17 * * *',
    email: true,
    waiting: 'Waiting for email',
    needs: 'You can turn this on once your email is connected.',
    does: 'Tells you when an email needs you soon, and stays quiet otherwise.',
  },
  'morning-brief': {
    title: 'Morning brief',
    prompt:
      'Give me a short brief of what is worth knowing from yesterday across my connected apps, the way a good chief of staff would. Things that need me, that changed or that are at risk are lenses to look through, not boxes to fill: use only what really applies. At most three short bullet points, most valuable first, and fewer is fine. Make the few key words of each point a link to the place where I can act on it. Never add a separate "open" link, and never link or bold a whole sentence. Re-check the source before you state a date or status. If nothing matters, say so in one line. Name any app you couldn\'t read. Never act for me.',
    cron: '0 8 * * *',
    email: false,
    waiting: 'Waiting for an app',
    needs: 'Off until at least one app is connected.',
    does: 'Up to three things worth knowing from yesterday, every day at 8:00.',
  },
};

export const firstBriefKey = 'first-brief';
export const scheduleDefaultKeys = [...defaultScheduleKeys, firstBriefKey] as const;
export type ScheduleDefaultKey = (typeof scheduleDefaultKeys)[number];

export const firstBrief = {
  title: 'Your first morning brief',
  prompt: `${defaultSchedules['morning-brief'].prompt} This is a one-time brief. End with one short line saying I can turn on a daily morning brief in [Scheduled](/tasks).`,
};
