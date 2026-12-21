import type { ExceptionProperties } from '../shared/analytics-exception.ts';

export interface ProductAnalytics {
  capture(
    input: {
      distinctId: string;
      event: string;
      properties: Record<
        string,
        string | number | boolean | string[] | null | ExceptionProperties['$exception_list']
      >;
      uuid?: string;
      timestamp?: Date;
      consentRevision?: string;
    },
    signal: AbortSignal,
  ): void;
  setPersonProperties?(
    input: {
      distinctId: string;
      properties: Record<string, string | number | boolean | string[]>;
      unset?: readonly string[];
    },
    signal: AbortSignal,
  ): Promise<boolean>;
  shutdown(): Promise<void>;
}
