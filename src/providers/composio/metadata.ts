import { z } from 'zod';

export const composioToolkits = [
  'gmail',
  'googlecalendar',
  'googledrive',
  'googlesheets',
  'googledocs',
  'slack',
  'outlook',
];

export const composioEmailIdentity = (accountId: string, email: string | null) =>
  email && z.email().safeParse(email).success ? email.trim().toLowerCase() : accountId;
