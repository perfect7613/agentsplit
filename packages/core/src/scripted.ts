import type { DriveRequest, Driver } from './seams.ts';
import type { DriverResult, Step } from './types.ts';

/**
 * Deterministic driver: runs a script against the desktop instead of a model.
 * Used by tests and by `agentsplit run --dry-run` style smoke checks, so the
 * whole pipeline can be verified without spending agent tokens.
 */
export class ScriptedDriver implements Driver {
  readonly model = 'scripted';
  private readonly script: (req: DriveRequest, log: (action: string, args?: Record<string, unknown>) => void) => Promise<void>;
  private readonly usage: DriverResult['usage'];

  constructor(
    script: (req: DriveRequest, log: (action: string, args?: Record<string, unknown>) => void) => Promise<void>,
    usage: DriverResult['usage'] = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
  ) {
    this.script = script;
    this.usage = usage;
  }

  async drive(req: DriveRequest): Promise<DriverResult> {
    const steps: Step[] = [];
    const log = (action: string, args: Record<string, unknown> = {}) => steps.push({ at: Date.now(), action, args });
    try {
      await this.script(req, log);
      return { status: 'finished', usage: this.usage, steps };
    } catch (err) {
      return { status: 'error', usage: this.usage, steps, error: String(err) };
    }
  }
}
