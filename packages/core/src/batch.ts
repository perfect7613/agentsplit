import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Desktop, Driver, OutcomeSink, Target } from './seams.ts';
import { runTrial } from './trial.ts';
import type { Budget, TrialRecord, TrialSpec } from './types.ts';

export interface BatchDeps {
  target: Target;
  driver: Driver;
  sink: OutcomeSink;
  budget: Budget;
  limits: { seconds: number };
  /** One desktop per worker. Created lazily, closed at the end. */
  openDesktop: (worker: number) => Promise<Desktop>;
  concurrency: number;
  runDir: string;
  onTrial?: (r: TrialRecord, done: number, total: number) => void;
}

/**
 * Run a planned batch with a fixed pool of desktops. Trials are taken in plan
 * order, so the interleaving decided by planTrials survives concurrency.
 * Results append to <runDir>/results.jsonl as they land, so a crashed run
 * keeps everything it finished.
 */
export async function runBatch(plan: TrialSpec[], deps: BatchDeps): Promise<TrialRecord[]> {
  await mkdir(deps.runDir, { recursive: true });
  const results: TrialRecord[] = [];
  const queue = [...plan];
  const ledger = join(deps.runDir, 'results.jsonl');
  await writeFile(ledger, '');

  async function worker(n: number) {
    const desktop = await deps.openDesktop(n);
    try {
      for (let spec = queue.shift(); spec; spec = queue.shift()) {
        const record = await runTrial(spec, { ...deps, desktop, traceRoot: deps.runDir });
        results.push(record);
        await appendFile(ledger, JSON.stringify(summary(record)) + '\n');
        deps.onTrial?.(record, results.length, plan.length);
      }
    } finally {
      await desktop.close().catch(() => {});
    }
  }

  const workers = Math.max(1, Math.min(deps.concurrency, plan.length));
  await Promise.all(Array.from({ length: workers }, (_, n) => worker(n)));
  await deps.sink.close();
  return results.sort((a, b) => a.spec.index - b.spec.index);
}

/** The flat row written to results.jsonl and used by the report. */
export function summary(r: TrialRecord) {
  return {
    trialId: r.spec.trialId,
    index: r.spec.index,
    task: r.spec.taskId,
    difficulty: r.spec.difficulty,
    variant: r.verdict?.variant ?? null,
    status: r.status,
    driverStatus: r.driver.status,
    correct: r.verdict?.correct ?? null,
    success: r.success,
    withinBudget: r.withinBudget,
    tokens: r.totalTokens,
    seconds: Math.round(r.seconds * 10) / 10,
    actions: r.steps.length,
    observations: r.steps.filter((s) => s.action === 'observe').length,
    failedChecks: r.verdict?.checks.filter((c) => !c.pass).map((c) => c.name) ?? [],
  };
}
export type TrialSummary = ReturnType<typeof summary>;
