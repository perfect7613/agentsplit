export { connectFlagsmith, connectionFromEnv, type FlagsmithConnection } from './client.ts';
export { FlagsmithSink } from './sink.ts';
export { FlagsmithAssigner, FixedAssigner, type Assigner, type Assignment } from './assigner.ts';
export { FlagsmithAdmin } from './admin.ts';
export { provision, AGENTSPLIT_METRICS, AGENT_SEGMENT, type ProvisionSpec, type ProvisionResult, type MetricSpec } from './provision.ts';
export { endExperiment, type EndSpec } from './rollout.ts';
