import type { OutcomeEvent, OutcomeSink } from '@agentsplit/core';
import type { Flagsmith } from '@flagsmith/nodejs';

/**
 * Sends trial outcomes to Flagsmith Experimentation as custom events under
 * the trial's identity, the same identity the target used for the exposure.
 * Flushes after every trial so a crashed batch loses at most one trial.
 */
export class FlagsmithSink implements OutcomeSink {
  private readonly flagsmith: Flagsmith;
  constructor(flagsmith: Flagsmith) {
    this.flagsmith = flagsmith;
  }

  async record(identity: string, events: OutcomeEvent[]) {
    for (const e of events) {
      this.flagsmith.trackEvent(e.event, { identifier: identity, value: e.value });
    }
    await this.flagsmith.flushEvents();
  }

  async close() {
    await this.flagsmith.flushEvents();
    await this.flagsmith.close();
  }
}
