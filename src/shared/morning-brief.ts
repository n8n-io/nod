export const scheduleDefaultKeys = ['first-brief', 'morning-brief'] as const;
export type ScheduleDefaultKey = (typeof scheduleDefaultKeys)[number];

export const morningBriefCron = '0 8 * * *';

export const firstBrief = {
  title: 'Your first morning brief',
  prompt:
    'Give me a short brief of what is worth knowing from yesterday across my connected apps, the way a good chief of staff would. Lead with anything that is past due, or due within a few days and would cost me if I missed it, such as a failed payment or a contract to sign by Friday. Give the answer, not just a heads-up, and leave out routine reminders, newsletters and anything already handled. Things that need me, that changed or that are at risk are lenses to look through, not boxes to fill: use only what really applies. At most three short bullet points, most valuable first, and fewer is fine. Make the few key words of each point a link to the place where I can act on it. Never add a separate "open" link, and never link or bold a whole sentence. Re-check the source before you state a date or status. If nothing matters, say so in one line. Name any app you couldn\'t read. Never act for me. This is a one-time brief. End with one short question offering to send me this brief every morning at 8:00.',
};
