import type { OutcomeEvent, OutcomeSink } from './seams.ts';
import type { TrialRecord } from './types.ts';

/**
 * Event names AgentSplit sends to Flagsmith. They are the contract between a
 * run and the experiment's metrics, so they never change between environments.
 */
export const EVENTS = {
  /** Primary. Correct final state AND within the token and time budget. Occurrence, higher is better. */
  success: 'agent_task_success',
  /** Correct final state, ignoring cost. Occurrence, higher is better. */
  correct: 'agent_task_correct',
  /** Total tokens spent. Mean, lower is better. */
  tokens: 'agent_tokens',
  /** Seconds from first screen to the agent stopping. Mean, lower is better. */
  seconds: 'agent_seconds',
  /** Desktop actions taken. Mean, lower is better. */
  actions: 'agent_actions',
} as const;

/**
 * Map one finished trial to outcome events. Exposed-but-failed trials still
 * send their cost events and stay in every denominator; only a trial the
 * target never exposed sends nothing (Flagsmith could not attribute it anyway).
 */
export function outcomeEvents(r: TrialRecord): OutcomeEvent[] {
  if (r.status !== 'graded' || !r.verdict?.variant) return [];
  const events: OutcomeEvent[] = [];
  if (r.success) events.push({ event: EVENTS.success });
  if (r.verdict.correct) events.push({ event: EVENTS.correct });
  if (r.totalTokens !== null) events.push({ event: EVENTS.tokens, value: r.totalTokens });
  events.push({ event: EVENTS.seconds, value: Math.round(r.seconds * 10) / 10 });
  events.push({ event: EVENTS.actions, value: r.steps.length });
  return events;
}

/** Test and dry-run adapter. */
export class MemorySink implements OutcomeSink {
  readonly sent: { identity: string; event: string; value?: number }[] = [];
  closed = false;
  async record(identity: string, events: OutcomeEvent[]) {
    for (const e of events) this.sent.push({ identity, ...e });
  }
  async close() {
    this.closed = true;
  }
}
