import { timingSafeEqual } from 'node:crypto';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { Check, Difficulty, OpenedTrial, Verdict } from '@agentsplit/core';

/**
 * What an app author writes for each kind of task. Everything else (trial
 * storage, exposure timing, the runner contract, auth) comes from the kit.
 */
export interface TaskDefinition<World = any, Key = any> {
  id: string;
  /** Deterministic: the same seed and difficulty always build the same world. */
  generate(seed: number, difficulty: Difficulty): { world: World; key: Key; instruction: string };
  /** Grade the final world. Every check must pass for the trial to count as correct. */
  grade(world: World, key: Key): Check[];
  /** What the agent changed, shown in the trace viewer. */
  changes(world: World): unknown;
}

export interface Assignment {
  value: string;
  variant: string;
  /** Other flag values the app read for this identity, without an exposure. */
  flags?: Record<string, string | null>;
}

export interface KitOptions {
  /** Flag the experiment runs on. */
  flag: string;
  /** Evaluates the flag for the trial identity and records the exposure. */
  assign: (flag: string, identity: string) => Promise<Assignment>;
  tasks: TaskDefinition[];
  /** Shared secret for the runner endpoints (AGENTSPLIT_TOKEN). */
  token: string;
  /** Public base URL of this app, used to build start URLs. */
  publicUrl: string;
  /** Trials older than this are forgotten. */
  ttlMs?: number;
}

export interface LiveTrial {
  id: string;
  task: TaskDefinition;
  world: any;
  key: any;
  instruction: string;
  createdAt: number;
  assignment?: Assignment;
}

declare module 'express-serve-static-core' {
  interface Request {
    trial?: LiveTrial;
  }
}

/**
 * Mount AgentSplit on an Express app.
 *
 *   const kit = createTargetKit({...});
 *   app.use(kit.router);                         // runner endpoints
 *   app.get('/t/:trialId/orders', kit.page, (req, res) => render(req.trial));
 *
 * `kit.page` loads the trial and, on the first page the agent sees, evaluates
 * the flag. That first evaluation is the exposure: Flagsmith counts a trial
 * only once its screen has actually been rendered.
 */
export function createTargetKit(opts: KitOptions) {
  const trials = new Map<string, LiveTrial>();
  const tasks = new Map(opts.tasks.map((t) => [t.id, t]));
  const ttl = opts.ttlMs ?? 6 * 60 * 60 * 1000;
  const pending = new Map<string, Promise<Assignment>>();

  const auth = (req: Request, res: Response, next: NextFunction) => {
    const given = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer /, ''));
    const want = Buffer.from(opts.token);
    if (given.length === want.length && timingSafeEqual(given, want)) return next();
    res.status(401).json({ error: 'unauthorized' });
  };

  const router: Router = express.Router();
  router.use('/agentsplit', express.json(), auth);

  router.post('/agentsplit/trials', (req, res) => {
    const { trialId, taskId, difficulty, seed } = req.body ?? {};
    const task = tasks.get(taskId);
    if (!task || typeof trialId !== 'string' || !/^[\w.-]{1,80}$/.test(trialId)) {
      res.status(400).json({ error: `unknown task ${taskId} or bad trialId` });
      return;
    }
    if (trials.has(trialId)) {
      res.status(409).json({ error: 'trial already exists' });
      return;
    }
    sweep();
    const { world, key, instruction } = task.generate(Number(seed) || 0, difficulty === 'hard' ? 'hard' : 'easy');
    trials.set(trialId, { id: trialId, task, world, key, instruction, createdAt: Date.now() });
    const opened: OpenedTrial = { startUrl: `${opts.publicUrl.replace(/\/$/, '')}/t/${trialId}/`, instruction };
    res.json(opened);
  });

  router.get('/agentsplit/trials/:id/verdict', (req, res) => {
    const t = trials.get(req.params.id);
    if (!t) {
      res.status(404).json({ error: 'unknown trial' });
      return;
    }
    const checks = t.task.grade(t.world, t.key);
    const verdict: Verdict = {
      variant: t.assignment?.variant ?? null,
      correct: checks.length > 0 && checks.every((c) => c.pass),
      checks,
      changes: t.task.changes(t.world),
    };
    res.json(verdict);
  });

  /** Middleware for every page and action under /t/:trialId/. */
  const page = async (req: Request, res: Response, next: NextFunction) => {
    const t = trials.get(String(req.params.trialId));
    if (!t) {
      res.status(404).send('This session has ended.');
      return;
    }
    if (!t.assignment) {
      // Concurrent first requests share one evaluation, so one exposure.
      let p = pending.get(t.id);
      if (!p) {
        // A blip in the flag service should not cost a trial: retry with backoff.
        p = (async () => {
          for (let attempt = 0; ; attempt++) {
            try {
              return await opts.assign(opts.flag, t.id);
            } catch (err) {
              if (attempt >= 4) throw err;
              await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
            }
          }
        })();
        pending.set(t.id, p);
      }
      try {
        t.assignment = await p;
      } catch (err) {
        pending.delete(t.id);
        next(err);
        return;
      }
      pending.delete(t.id);
    }
    req.trial = t;
    next();
  };

  function sweep() {
    const cutoff = Date.now() - ttl;
    for (const [id, t] of trials) if (t.createdAt < cutoff) trials.delete(id);
  }

  return { router, page, trials };
}

/** Escape text for HTML. Small on purpose; target apps render plain strings. */
export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
