import type { Flagsmith } from '@flagsmith/nodejs';

/**
 * Decides which variant a trial sees. Lives in the target app, because in real
 * life the app is what evaluates the flag. Adapters: FlagsmithAssigner (records
 * the exposure through Experimentation) and FixedAssigner (local development).
 */
export interface Assigner {
  /** Called once, at the trial's first page render. */
  assign(flag: string, identity: string): Promise<Assignment>;
}

export interface Assignment {
  /** What the app renders, e.g. "modern". */
  value: string;
  /** Variation key Flagsmith attributed the exposure to ("control" for the flag's own value). */
  variant: string;
  /** Other flags the app reads for this identity (no exposure), e.g. the layout while WebMCP is under test. */
  flags?: Record<string, string | null>;
}

export interface FlagsmithAssignerOptions {
  /** Value to use when the flag is off or empty. */
  fallback: string;
  /** Other flags to read for the same identity, without recording an exposure. */
  read?: string[];
  /** Identity traits. AgentSplit sends client_type=agent so segments can target agent traffic. */
  traits?: Record<string, string | number | boolean>;
}

export class FlagsmithAssigner implements Assigner {
  private readonly flagsmith: Flagsmith;
  private readonly opts: FlagsmithAssignerOptions;
  constructor(flagsmith: Flagsmith, opts: FlagsmithAssignerOptions | string) {
    this.flagsmith = flagsmith;
    this.opts = typeof opts === 'string' ? { fallback: opts } : opts;
  }

  async assign(flag: string, identity: string): Promise<Assignment> {
    const traits = this.opts.traits ?? { client_type: 'agent' };
    // One identity evaluation serves every flag the page needs. The exposure is
    // recorded only for the experiment flag, with the same rules
    // getExperimentFlag applies: enabled, enrolled in an experiment, has a variant.
    const all = await this.flagsmith.getIdentityFlags(identity, traits);
    const result: any = all.getFlag(flag);
    if (result?.enabled && result.experiment?.inExperiment && result.variant !== undefined) {
      this.flagsmith.trackExposureEvent(flag, {
        identifier: identity,
        value: result.variant,
        traits,
        metadata: { experiment_id: result.experiment.id },
      });
    }
    await this.flagsmith.flushEvents();
    const raw = result?.enabled ? result.value : undefined;
    const value = typeof raw === 'string' && raw ? raw : this.opts.fallback;
    const variant = result?.variant ? String(result.variant) : 'control';
    const flags: Record<string, string | null> = {};
    for (const name of this.opts.read ?? []) {
      const v = all.isFeatureEnabled(name) ? all.getFeatureValue(name) : null;
      flags[name] = v === null || v === undefined || v === '' ? null : String(v);
    }
    return { value, variant, flags };
  }
}

export class FixedAssigner implements Assigner {
  private readonly values: string[];
  private readonly flags: Record<string, string | null>;
  private n = 0;
  /** Cycles through `values`, e.g. ['classic','modern'] to see both locally. `flags` are fixed. */
  constructor(values: string[], flags: Record<string, string | null> = {}) {
    this.values = values;
    this.flags = flags;
  }
  async assign(): Promise<Assignment> {
    const value = this.values[this.n++ % this.values.length];
    return { value, variant: value, flags: this.flags };
  }
}
