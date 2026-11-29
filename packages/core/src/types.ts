// Domain vocabulary. Definitions live in CONTEXT.md; keep the two in step.

/** How hard a generated fixture is. Tasks decide what each level means. */
export type Difficulty = 'easy' | 'hard';

/** One unit of work an agent is asked to do. Built by the target app from a seed. */
export interface TrialSpec {
  trialId: string;
  taskId: string;
  difficulty: Difficulty;
  seed: number;
  /** Position in the batch, for interleaving and reporting. */
  index: number;
}

/** What the target hands back when a trial is opened. */
export interface OpenedTrial {
  /** URL the desktop opens. Loading it records the Flagsmith exposure. */
  startUrl: string;
  /** Plain-language instruction. Identical in every variant. */
  instruction: string;
}

export interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}

/** The target's server-side judgement of the trial's final state. */
export interface Verdict {
  /** Variant key Flagsmith assigned, read back from the target. Null if never exposed. */
  variant: string | null;
  correct: boolean;
  checks: Check[];
  /** What the agent actually changed, for the trace viewer. */
  changes: unknown;
}

export interface Usage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export type DriverStatus = 'finished' | 'timeout' | 'error';

export interface DriverResult {
  status: DriverStatus;
  /** Null when the harness did not report usage. Counted separately as missing coverage. */
  usage: Usage | null;
  steps: Step[];
  error?: string;
}

/** One agent action against the desktop. */
export interface Step {
  at: number;
  action: string;
  args: Record<string, unknown>;
  /** File name of the screenshot returned to the agent, when the action was an observation. */
  frame?: string;
  error?: string;
}

export interface Budget {
  /** Total tokens (input + output) a run may spend and still count as within budget. */
  tokens: number;
  seconds: number;
}

/** Everything AgentSplit knows about one finished trial. */
export interface TrialRecord {
  spec: TrialSpec;
  model: string;
  instruction: string;
  startedAt: string;
  seconds: number;
  driver: Omit<DriverResult, 'steps'>;
  steps: Step[];
  verdict: Verdict | null;
  totalTokens: number | null;
  withinBudget: boolean;
  /** correct AND within budget: the primary metric. */
  success: boolean;
  /** not-exposed: the screen never got a variant (e.g. the flag service failed), so Flagsmith never counted it. */
  status: 'graded' | 'not-exposed' | 'grader-unavailable' | 'setup-failed';
  error?: string;
}
