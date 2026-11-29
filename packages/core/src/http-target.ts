import type { Target } from './seams.ts';
import type { OpenedTrial, TrialSpec, Verdict } from './types.ts';

/**
 * Target adapter for any app that mounts @agentsplit/target-kit. The contract
 * is two authenticated endpoints:
 *
 *   POST /agentsplit/trials           {trialId, taskId, difficulty, seed} -> OpenedTrial
 *   GET  /agentsplit/trials/:id/verdict                                   -> Verdict
 *
 * The answer key never leaves the target; the runner only sees the verdict.
 */
export class HttpTarget implements Target {
  private readonly base: string;
  private readonly token: string;
  constructor(baseUrl: string, token: string) {
    this.base = baseUrl.replace(/\/$/, '');
    this.token = token;
  }

  async open(spec: TrialSpec): Promise<OpenedTrial> {
    return this.call('POST', '/agentsplit/trials', {
      trialId: spec.trialId,
      taskId: spec.taskId,
      difficulty: spec.difficulty,
      seed: spec.seed,
    });
  }

  async verdict(trialId: string): Promise<Verdict> {
    return this.call('GET', `/agentsplit/trials/${encodeURIComponent(trialId)}/verdict`);
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(this.base + path, {
      method,
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }
}
