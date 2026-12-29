export interface TurnState {
  scheduledReadFailure: string | undefined;
  appReadFailure: string | undefined;
  appSearchFailure: string | undefined;
  fallbackSucceeded: boolean;
  actedOutside: boolean;
  scheduleCompleted: boolean;
  checkInBlocked: boolean;
  owed: string[];
  lastNote: string;
  reported: boolean;
  taskRecorded: boolean;
  languageChecked: boolean;
  finalDelivered: boolean;
  taskStartRevision: number | undefined;
}

export function turnState(): TurnState {
  return {
    scheduledReadFailure: undefined,
    appReadFailure: undefined,
    appSearchFailure: undefined,
    fallbackSucceeded: false,
    actedOutside: false,
    scheduleCompleted: false,
    checkInBlocked: false,
    owed: [],
    lastNote: '',
    reported: false,
    taskRecorded: false,
    languageChecked: false,
    finalDelivered: false,
    taskStartRevision: undefined,
  };
}
