import { readFile } from 'node:fs/promises';
import type { Budget, Difficulty, TrialSpec } from './types.ts';

/**
 * A frozen experiment plan. Commit it before the scored run: everything that
 * could change the outcome is in here, so the run can be reproduced and audited.
 */
export interface Protocol {
  /** How and when the budget was fixed (provenance only; not read by the runner). */
  frozen?: { on: string; from: string };
  name: string;
  hypothesis: string;
  flagsmith: {
    flag: string;
    /** Value served to control. */
    control: string;
    /** Treatment variations; `key` is what Flagsmith attributes exposures to. */
    variations: { key: string; value: string }[];
    /** Other flags held constant while this experiment runs (set by provision). */
    fixed?: Record<string, string>;
  };
  target: { url: string };
  tasks: string[];
  difficulties: Difficulty[];
  trials: number;
  seed: number;
  agent: { harness: 'codex' | 'scripted'; model: string; reasoningEffort?: string };
  /** Hard stop per trial. */
  limits: { seconds: number };
  /** Scoring budget for the primary metric. */
  budget: Budget;
  concurrency: number;
  desktop: {
    kind: 'render-sandbox' | 'x11' | 'playwright' | 'local';
    snapshot?: string;
    plan?: string;
    lifetimeSeconds?: number;
    note?: string;
  };
}

export async function loadProtocol(path: string): Promise<Protocol> {
  const p = JSON.parse(await readFile(path, 'utf8')) as Protocol;
  const missing = (['name', 'flagsmith', 'target', 'tasks', 'trials', 'agent', 'limits', 'budget'] as const).filter(
    (k) => p[k] === undefined,
  );
  if (missing.length) throw new Error(`protocol ${path} is missing: ${missing.join(', ')}`);
  p.difficulties ??= ['easy', 'hard'];
  p.concurrency ??= 1;
  p.seed ??= 1;
  return p;
}

/** Small, fast, seedable PRNG so a protocol always yields the same plan. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Interleaved trial plan. Trials are drawn in blocks that contain every
 * task × difficulty cell once, shuffled within the block, so the case mix is
 * balanced at every point of the run (a run stopped early is still balanced).
 * Variant assignment is NOT decided here: Flagsmith does that at exposure.
 */
export function planTrials(p: Pick<Protocol, 'tasks' | 'difficulties' | 'trials' | 'seed'>, batchId: string): TrialSpec[] {
  const rand = prng(p.seed);
  const cells = p.tasks.flatMap((taskId) => p.difficulties.map((difficulty) => ({ taskId, difficulty })));
  const out: TrialSpec[] = [];
  while (out.length < p.trials) {
    const block = [...cells];
    for (let i = block.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [block[i], block[j]] = [block[j], block[i]];
    }
    for (const cell of block) {
      if (out.length >= p.trials) break;
      const index = out.length;
      out.push({
        ...cell,
        index,
        seed: Math.floor(rand() * 2 ** 31),
        trialId: `${batchId}-${String(index).padStart(4, '0')}`,
      });
    }
  }
  return out;
}
