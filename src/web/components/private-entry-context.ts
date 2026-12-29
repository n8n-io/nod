import { createContext } from 'react';

export const PrivateEntryContext = createContext<{
  open(href: string, trigger?: HTMLElement): boolean;
} | null>(null);
