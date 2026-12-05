export const goalKinds = ['one_time', 'ongoing', 'routine'] as const;
export const goalStates = ['proposed', 'active', 'paused', 'done', 'dropped'] as const;
export const goalCheckIns = ['none', 'hourly', 'daily', 'weekly'] as const;
export const goalPriorities = [1, 2, 3, 4] as const;

export type GoalKind = (typeof goalKinds)[number];
export type GoalState = (typeof goalStates)[number];
export type GoalCheckIn = (typeof goalCheckIns)[number];
export type GoalPriority = (typeof goalPriorities)[number];

export interface GoalMilestone {
  id: string;
  title: string;
  done: boolean;
}

export interface GoalLogEntry {
  at: string;
  by: 'owner' | 'nod';
  text: string;
}

export interface Goal {
  id: string;
  title: string;
  doneWhen: string;
  details: string;
  kind: GoalKind;
  priority: GoalPriority;
  state: GoalState;
  createdBy: 'owner' | 'nod';
  deadline: string | null;
  checkIn: GoalCheckIn;
  milestones: GoalMilestone[];
  log: GoalLogEntry[];
  evidence: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface GoalLedgerEntry {
  id: string;
  title: string;
  priority: GoalPriority;
  kind: GoalKind;
  doneWhen: string;
  deadline: string | null;
  checkIn: GoalCheckIn;
  openMilestones: string[];
}

export interface GoalLedger {
  active: GoalLedgerEntry[];
  moreActive: number;
  proposed: number;
}

export const goalKindLabels: Record<GoalKind, string> = {
  one_time: 'One-time',
  ongoing: 'Ongoing',
  routine: 'Routine',
};

export const goalPriorityLabels: Record<GoalPriority, string> = {
  1: 'P1 · Critical',
  2: 'P2 · High',
  3: 'P3 · Normal',
  4: 'P4 · Someday',
};

export const goalStateLabels: Record<GoalState, string> = {
  proposed: 'Proposed by Nod',
  active: 'Active',
  paused: 'Paused',
  done: 'Done',
  dropped: 'Dropped',
};

export const goalCheckInLabels: Record<GoalCheckIn, string> = {
  none: 'No check-in',
  hourly: 'Hourly check-in',
  daily: 'Daily check-in',
  weekly: 'Weekly check-in',
};

export function openMilestones(goal: Pick<Goal, 'milestones'>) {
  return goal.milestones.filter((milestone) => !milestone.done);
}
