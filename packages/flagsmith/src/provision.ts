import { EVENTS } from '@agentsplit/core';
import type { FlagsmithAdmin } from './admin.ts';

export interface MetricSpec {
  name: string;
  event: string;
  aggregation: 'occurrence' | 'count' | 'sum' | 'mean';
  direction: 'up' | 'down' | 'informational';
  expected: 'increase' | 'decrease' | 'not_increase' | 'not_decrease';
  description: string;
}

/** The metrics every AgentSplit experiment gets. The first one is primary. */
export const AGENTSPLIT_METRICS: MetricSpec[] = [
  {
    name: 'Agent task success (correct within budget)',
    event: EVENTS.success,
    aggregation: 'occurrence',
    direction: 'up',
    expected: 'increase',
    description: 'Server-graded final state is fully correct and the run stayed inside the token and time budget.',
  },
  {
    name: 'Agent task correct (any cost)',
    event: EVENTS.correct,
    aggregation: 'occurrence',
    direction: 'up',
    expected: 'not_decrease',
    description: 'Guardrail: server-graded final state is fully correct, regardless of tokens or time. Must not drop.',
  },
  {
    name: 'Agent tokens per trial',
    event: EVENTS.tokens,
    aggregation: 'mean',
    direction: 'down',
    expected: 'not_increase',
    description: 'Input + output tokens reported by the agent harness for the whole trial.',
  },
  {
    name: 'Agent seconds per trial',
    event: EVENTS.seconds,
    aggregation: 'mean',
    direction: 'down',
    expected: 'not_increase',
    description: 'Wall-clock seconds from first screen to the agent stopping.',
  },
  {
    name: 'Agent desktop actions per trial',
    event: EVENTS.actions,
    aggregation: 'mean',
    direction: 'down',
    expected: 'not_increase',
    description: 'Screenshots, clicks, keystrokes and scrolls the agent made.',
  },
];

export interface ProvisionSpec {
  organisation: string;
  project: string;
  /** Environments to set up identically, e.g. ["pilot", "eval"]. */
  environments: string[];
  flag: { name: string; description?: string; control: string; variations: { key: string; value: string }[] };
  experiment: { name: string; hypothesis: string; environments: string[] };
  metrics?: MetricSpec[];
  /** Other flags held constant in these environments while the experiment runs, e.g. { orders_table: "modern" }. */
  fixed?: Record<string, string>;
}

/** Segment for agent traffic. Target apps send the trait client_type=agent (see FlagsmithAssigner). */
export const AGENT_SEGMENT = {
  name: 'AI agents',
  description: 'Identities that are AI agents (trait client_type = agent). Used to roll out agent-facing changes.',
  rules: [
    {
      type: 'ALL',
      rules: [{ type: 'ANY', conditions: [{ property: 'client_type', operator: 'EQUAL', value: 'agent' }], rules: [] }],
      conditions: [],
    },
  ],
};

export interface ProvisionResult {
  organisationId: number;
  projectId: number;
  featureId: number;
  segmentId: number;
  environments: Record<string, { apiKey: string; experimentId?: number; experimentStatus?: string }>;
}

/**
 * Idempotently create everything an AgentSplit experiment needs, then start
 * the experiment. Safe to re-run: existing objects are found by name and reused.
 * An experiment that already ended is never restarted (Flagsmith forbids it);
 * give the protocol a new experiment name instead.
 */
export async function provision(admin: FlagsmithAdmin, spec: ProvisionSpec, log = console.log): Promise<ProvisionResult> {
  const metrics = spec.metrics ?? AGENTSPLIT_METRICS;

  const orgs = await admin.list<any>('/api/v1/organisations/');
  const org = orgs.find((o) => o.name === spec.organisation) ?? (await admin.post('/api/v1/organisations/', { name: spec.organisation }));
  log(`organisation  ${org.name} (#${org.id})`);

  const projects = await admin.list<any>(`/api/v1/organisations/${org.id}/projects/`);
  const project =
    projects.find((p) => p.name === spec.project) ?? (await admin.post('/api/v1/projects/', { name: spec.project, organisation: org.id }));
  log(`project       ${project.name} (#${project.id})`);

  const features = await admin.list<any>(`/api/v1/projects/${project.id}/features/?search=${encodeURIComponent(spec.flag.name)}`);
  let feature = features.find((f) => f.name === spec.flag.name);
  if (!feature) {
    feature = await admin.post(`/api/v1/projects/${project.id}/features/`, {
      name: spec.flag.name,
      type: 'MULTIVARIATE',
      default_enabled: true,
      initial_value: spec.flag.control,
      description: spec.flag.description ?? null,
    });
  }
  log(`flag          ${feature.name} (#${feature.id}) control="${spec.flag.control}"`);

  const options = await admin.list<any>(`/api/v1/projects/${project.id}/features/${feature.id}/mv-options/`);
  const optionIds: Record<string, number> = {};
  for (const v of spec.flag.variations) {
    let opt = options.find((o) => o.key === v.key || o.string_value === v.value);
    if (!opt) {
      opt = await admin.post(`/api/v1/projects/${project.id}/features/${feature.id}/mv-options/`, {
        feature: feature.id,
        type: 'unicode',
        string_value: v.value,
        key: v.key,
        default_percentage_allocation: 0,
      });
    }
    optionIds[v.key] = opt.id;
    log(`  variation   key="${v.key}" value="${v.value}" (#${opt.id})`);
  }

  const segments = await admin.list<any>(`/api/v1/projects/${project.id}/segments/`);
  const segment =
    segments.find((x) => x.name === AGENT_SEGMENT.name) ??
    (await admin.post(`/api/v1/projects/${project.id}/segments/`, { ...AGENT_SEGMENT, project: project.id }));
  log(`segment       ${segment.name} (#${segment.id}): client_type = agent`);

  const fixedFeatures: { feature: any; value: string }[] = [];
  for (const [name, value] of Object.entries(spec.fixed ?? {})) {
    const found = (await admin.list<any>(`/api/v1/projects/${project.id}/features/?search=${encodeURIComponent(name)}`)).find(
      (f) => f.name === name,
    );
    if (!found) throw new Error(`fixed flag ${name} does not exist in project ${project.name}`);
    fixedFeatures.push({ feature: found, value });
  }

  const result: ProvisionResult = {
    organisationId: org.id,
    projectId: project.id,
    featureId: feature.id,
    segmentId: segment.id,
    environments: {},
  };
  const envs = await admin.list<any>(`/api/v1/environments/?project=${project.id}`);

  for (const name of spec.environments) {
    const env = envs.find((e) => e.name === name) ?? (await admin.post('/api/v1/environments/', { name, project: project.id }));
    const key = env.api_key as string;
    result.environments[name] = { apiKey: key };
    log(`environment   ${name} key=${key}`);

    for (const { feature: f, value } of fixedFeatures) {
      const states = await admin.list<any>(`/api/v1/environments/${key}/featurestates/?feature=${f.id}`);
      const base = states.find((x) => x.identity === null && x.feature_segment === null);
      if (base && (base.feature_state_value !== value || !base.enabled))
        await admin.request('PATCH', `/api/v1/environments/${key}/featurestates/${base.id}/`, {
          feature_state_value: value,
          enabled: true,
        });
      log(`  fixed       ${f.name} = "${value}"`);
    }

    // "Flagsmith database" = events stored in Flagsmith's own Postgres. It is a
    // postgres connection whose config points at the built-in source.
    const isBuiltIn = (w: any) => w.config?.source === 'flagsmith_database';
    const warehouses = await admin.list<any>(`/api/v1/environments/${key}/warehouse-connections/`);
    for (const w of warehouses.filter((w) => !isBuiltIn(w))) {
      await admin.request('DELETE', `/api/v1/environments/${key}/warehouse-connections/${w.id}/`);
    }
    let warehouse = warehouses.find(isBuiltIn);
    if (!warehouse) {
      warehouse = await admin.post(`/api/v1/environments/${key}/warehouse-connections/`, {
        warehouse_type: 'postgres',
        config: { source: 'flagsmith_database' },
      });
    }
    log(`  warehouse   ${warehouse.name} (${warehouse.status})`);

    const existing = await admin.list<any>(`/api/v1/environments/${key}/experiment-metrics/`);
    const metricIds: string[] = [];
    for (const m of metrics) {
      let metric = existing.find((x) => x.name === m.name);
      if (!metric) {
        metric = await admin.post(`/api/v1/environments/${key}/experiment-metrics/`, {
          name: m.name,
          description: m.description,
          aggregation: m.aggregation,
          direction: m.direction,
          definition: { version: 1, event: m.event },
        });
      }
      metricIds.push(String(metric.id));
    }
    log(`  metrics     ${metrics.map((m) => m.event).join(', ')}`);

    if (!spec.experiment.environments.includes(name)) continue;
    const experiments = await admin.list<any>(`/api/v1/environments/${key}/experiments/`);
    let exp = experiments.find((e) => e.name === spec.experiment.name);
    if (!exp) {
      const share = Math.floor(100 / (spec.flag.variations.length + 1));
      exp = await admin.post(`/api/v1/environments/${key}/experiments/`, {
        feature: feature.id,
        name: spec.experiment.name,
        hypothesis: spec.experiment.hypothesis,
        metrics: metrics.map((m, i) => ({ metric: metricIds[i], expected_direction: m.expected })),
        experiment_rollout: {
          enabled: true,
          rollout_percentage: 100,
          feature_state_value: { type: 'string', value: spec.flag.control },
          multivariate_feature_state_values: spec.flag.variations.map((v) => ({
            multivariate_feature_option: optionIds[v.key],
            percentage_allocation: share,
          })),
        },
      });
      log(`  experiment  created "${exp.name}" (#${exp.id})`);
    }
    if (['created', 'draft', ''].includes(String(exp.status ?? '').toLowerCase())) {
      exp = await admin.post(`/api/v1/environments/${key}/experiments/${exp.id}/start/`);
      log(`  experiment  started (#${exp.id})`);
    }
    result.environments[name].experimentId = exp.id;
    result.environments[name].experimentStatus = exp.status;
    log(`  experiment  status=${exp.status}`);
  }
  return result;
}
