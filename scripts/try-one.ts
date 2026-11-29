// Development helper: run one trial against a target with a local desktop.
import { HttpTarget, MemorySink, runTrial } from '@agentsplit/core';
import { PlaywrightDesktop } from '@agentsplit/desktop';
import { CodexDriver } from '@agentsplit/driver-codex';

const [targetUrl, task = 'edit-address', difficulty = 'easy', out = 'runs/dev'] = process.argv.slice(2);
const sink = new MemorySink();
const record = await runTrial(
  { trialId: `dev-${Date.now()}`, taskId: task, difficulty: difficulty as 'easy' | 'hard', seed: 7, index: 0 },
  {
    target: new HttpTarget(targetUrl, process.env.AGENTSPLIT_TOKEN ?? ''),
    desktop: new PlaywrightDesktop(),
    driver: new CodexDriver({ model: process.env.AGENTSPLIT_MODEL ?? 'gpt-6.2-astra', reasoningEffort: 'low' }),
    sink,
    budget: { tokens: 1_500_000, seconds: 420 },
    limits: { seconds: 480 },
    traceRoot: out,
  },
);
console.log(JSON.stringify({ status: record.status, driver: record.driver, seconds: record.seconds, steps: record.steps.length, verdict: record.verdict, events: sink.sent }, null, 2));
process.exit(0);
