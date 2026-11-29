import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { outcomeEvents } from './outcomes.ts';
import type { Desktop, Driver, OutcomeSink, Target } from './seams.ts';
import type { Budget, TrialRecord, TrialSpec, Verdict } from './types.ts';

export interface TrialDeps {
  target: Target;
  desktop: Desktop;
  driver: Driver;
  sink: OutcomeSink;
  budget: Budget;
  limits: { seconds: number };
  /** Each trial writes trace.json and frames into <traceRoot>/<trialId>/. */
  traceRoot: string;
}

/**
 * Run one trial end to end and return its record. Never throws for a trial
 * failure: a broken trial is data (it stays in the denominator), not a crash.
 *
 * Order matters and is owned here:
 *   1. target.open      – fixture + instruction; no exposure yet
 *   2. desktop.reset    – first page load; the target records the exposure
 *   3. driver.drive     – the agent works until it stops or hits the limit
 *   4. target.verdict   – server-side grading of the final state
 *   5. sink.record      – outcome events under the same identity
 *   6. trace.json       – the evidence the viewer replays
 */
export async function runTrial(spec: TrialSpec, deps: TrialDeps): Promise<TrialRecord> {
  const dir = join(deps.traceRoot, spec.trialId);
  await mkdir(dir, { recursive: true });
  const startedAt = new Date().toISOString();
  const base = { spec, model: deps.driver.model, startedAt };

  let opened;
  try {
    opened = await deps.target.open(spec);
    await deps.desktop.reset(opened.startUrl);
  } catch (err) {
    const record: TrialRecord = {
      ...base,
      instruction: opened?.instruction ?? '',
      seconds: 0,
      driver: { status: 'error', usage: null, error: 'setup' },
      steps: [],
      verdict: null,
      totalTokens: null,
      withinBudget: false,
      success: false,
      status: 'setup-failed',
      error: String(err),
    };
    await save(dir, record);
    return record;
  }

  const t0 = performance.now();
  const result = await deps.driver.drive({
    instruction: opened.instruction,
    desktop: deps.desktop,
    limits: deps.limits,
    traceDir: dir,
  });
  const seconds = (performance.now() - t0) / 1000;

  const verdict = await retry(() => deps.target.verdict(spec.trialId), 4);
  const totalTokens = result.usage ? result.usage.inputTokens + result.usage.outputTokens : null;
  const withinBudget =
    result.status === 'finished' && seconds <= deps.budget.seconds && totalTokens !== null && totalTokens <= deps.budget.tokens;
  const { steps, ...driver } = result;

  const record: TrialRecord = {
    ...base,
    instruction: opened.instruction,
    seconds,
    driver,
    steps,
    verdict,
    totalTokens,
    withinBudget,
    success: Boolean(verdict?.correct) && withinBudget,
    status: !verdict ? 'grader-unavailable' : verdict.variant ? 'graded' : 'not-exposed',
  };

  await deps.sink.record(spec.trialId, outcomeEvents(record));
  await save(dir, record);
  return record;
}

async function save(dir: string, record: TrialRecord) {
  await writeFile(join(dir, 'trace.json'), JSON.stringify(record, null, 2));
}

/** Only reads are retried. Re-running an agent would change the outcome. */
async function retry(read: () => Promise<Verdict>, attempts: number): Promise<Verdict | null> {
  for (let i = 0; i < attempts; i++) {
    try {
      return await read();
    } catch {
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
  return null;
}
