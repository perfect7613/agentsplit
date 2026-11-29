import type { FlagsmithAdmin } from './admin.ts';
import { AGENT_SEGMENT } from './provision.ts';

export interface EndSpec {
  environmentKey: string;
  experimentId: number;
  /** Variation key to ship, "control" to keep the control, or "off" to turn the flag off. */
  ship: string;
  /**
   * Ship only to this segment (e.g. "AI agents") with a segment override, and
   * keep control as the environment default for everyone else.
   */
  segment?: string;
}

/**
 * End an experiment the Flagsmith way: results are frozen as final and the
 * chosen value becomes what the flag serves. With `segment`, the winner is
 * served only to that segment and everyone else keeps control.
 */
export async function endExperiment(admin: FlagsmithAdmin, spec: EndSpec, log = console.log) {
  const base = `/api/v1/environments/${spec.environmentKey}/experiments/${spec.experimentId}`;
  const exp = await admin.get(`${base}/`);
  const env = await admin.get(`/api/v1/environments/${spec.environmentKey}/`);
  const options = await admin.list<any>(`/api/v1/projects/${env.project}/features/${exp.feature}/mv-options/`);
  const option = options.find((o) => o.key === spec.ship);
  if (spec.ship !== 'control' && spec.ship !== 'off' && !option) throw new Error(`no variation with key ${spec.ship}`);

  const toEveryone = !spec.segment && option;
  const decision =
    spec.ship === 'off'
      ? { rollout_decision: 'disable' }
      : toEveryone
        ? { rollout_decision: 'variant', rollout_variant: option.id }
        : { rollout_decision: 'control' };
  await admin.post(`${base}/complete/`, decision);
  log(`experiment #${spec.experimentId} ended: ${decision.rollout_decision}${toEveryone ? ` (${spec.ship})` : ''}`);

  if (spec.segment && option) {
    const segments = await admin.list<any>(`/api/v1/projects/${env.project}/segments/`);
    const segment = segments.find((s) => s.name === spec.segment);
    if (!segment) throw new Error(`no segment named ${spec.segment}${spec.segment === AGENT_SEGMENT.name ? ' (run provision first)' : ''}`);
    const existing = await admin.list<any>(`/api/v1/features/feature-segments/?environment=${env.id}&feature=${exp.feature}`);
    const fseg =
      existing.find((x) => x.segment === segment.id) ??
      (await admin.post('/api/v1/features/feature-segments/', { feature: exp.feature, segment: segment.id, environment: env.id }));
    await admin.post(`/api/v1/environments/${spec.environmentKey}/featurestates/`, {
      feature: exp.feature,
      feature_segment: fseg.id,
      environment: env.id,
      enabled: true,
      feature_state_value: option.string_value,
    });
    log(`segment override: "${segment.name}" now gets "${option.string_value}"; everyone else keeps control`);
  }
}
