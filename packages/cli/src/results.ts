import type { FlagsmithAdmin } from '@agentsplit/flagsmith';

/**
 * Ask Flagsmith to recompute (at most once every five minutes; a refusal is
 * fine) and return its native result. Flagsmith's numbers are the source of
 * truth for the decision; the local report only explains them.
 */
export async function experimentResults(admin: FlagsmithAdmin, host: string, envKey: string, experimentId: number) {
  const base = `/api/v1/environments/${envKey}/experiments/${experimentId}`;
  try {
    await admin.post(`${base}/results/refresh/`);
  } catch (err) {
    if (!/429|already|recent/i.test(String(err))) console.warn(String(err).slice(0, 200));
  }
  const [experiment, results, exposures] = await Promise.all([
    admin.get(`${base}/`),
    admin.get(`${base}/results/`),
    admin.get(`${base}/exposures/`).catch(() => null),
  ]);
  return JSON.stringify(
    {
      dashboard: `${host.replace(/\/$/, '')}/`,
      experiment: { id: experiment.id, name: experiment.name, status: experiment.status },
      exposures,
      results,
    },
    null,
    2,
  );
}
