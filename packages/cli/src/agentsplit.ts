#!/usr/bin/env node
// agentsplit: provision a Flagsmith experiment, build agent desktops, run
// agent trials through both variants, and report the evidence.

import { parseArgs } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpTarget, MemorySink, loadProtocol, planTrials, runBatch, type Desktop, type OutcomeSink } from '@agentsplit/core';
import { PlaywrightDesktop, RenderSandboxDesktop, X11Desktop, buildDesktopSnapshot } from '@agentsplit/desktop';
import { CodexDriver } from '@agentsplit/driver-codex';
import { FlagsmithAdmin, FlagsmithSink, connectFlagsmith, connectionFromEnv, endExperiment, provision } from '@agentsplit/flagsmith';
import { writeReport } from './report.ts';
import { experimentResults } from './results.ts';

const HELP = `agentsplit <command> [options]

  provision <protocol.json> --env <name>[,<name>] [--project AgentSplit] [--experiment <name>] [--start-in <env>]
      Create (or find) the Flagsmith project, flag, variations, metrics, the
      "Flagsmith database" warehouse and the experiment. Idempotent.
      Needs FLAGSMITH_HOST, FLAGSMITH_ADMIN_EMAIL, FLAGSMITH_ADMIN_PASSWORD
      (or FLAGSMITH_ADMIN_TOKEN = an organisation API key).

  desktop:build [--name agentsplit-desktop]
      Build the Render Sandbox snapshot used for agent desktops.

  run <protocol.json> [--trials N] [--out runs/<id>] [--desktop render-sandbox|x11|local] [--dry-run]
      x11 = Xvfb displays on this machine (use inside the Render controller sandbox).
      Run the planned trials. Needs AGENTSPLIT_TOKEN for the target and, unless
      --dry-run, FLAGSMITH_API_URL + FLAGSMITH_ENVIRONMENT_KEY for outcome events.

  results --env-key <key> --experiment <id>
      Refresh and print the native Flagsmith result for an experiment.

  report <runDir>
      Write <runDir>/report/index.html: per-variant summary and trial replays.

  end --env-key <key> --experiment <id> --ship <variation key|control|off> [--segment "AI agents"]
      End the experiment in Flagsmith (results become final) and ship the
      decision: to everyone, or with --segment only to that segment.
`;

const env = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`Set ${name}`);
  return v;
};

async function admin(): Promise<FlagsmithAdmin> {
  const host = env('FLAGSMITH_HOST');
  if (process.env.FLAGSMITH_ADMIN_TOKEN) return new FlagsmithAdmin(host, `Api-Key ${process.env.FLAGSMITH_ADMIN_TOKEN}`);
  return FlagsmithAdmin.login(host, env('FLAGSMITH_ADMIN_EMAIL'), env('FLAGSMITH_ADMIN_PASSWORD'));
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      env: { type: 'string' },
      experiment: { type: 'string' },
      'start-in': { type: 'string' },
      'env-key': { type: 'string' },
      name: { type: 'string' },
      trials: { type: 'string' },
      out: { type: 'string' },
      desktop: { type: 'string' },
      organisation: { type: 'string' },
      project: { type: 'string' },
      'dry-run': { type: 'boolean' },
      ship: { type: 'string' },
      segment: { type: 'string' },
    },
  });

  switch (cmd) {
    case 'provision': {
      const p = await loadProtocol(positionals[0]);
      const envs = (values.env ?? 'eval').split(',');
      const result = await provision(await admin(), {
        organisation: values.organisation ?? 'AgentSplit',
        project: values.project ?? 'AgentSplit',
        environments: envs,
        flag: { name: p.flagsmith.flag, control: p.flagsmith.control, variations: p.flagsmith.variations },
        fixed: p.flagsmith.fixed,
        experiment: {
          name: values.experiment ?? p.name,
          hypothesis: p.hypothesis,
          environments: (values['start-in'] ?? envs.join(',')).split(','),
        },
      });
      console.log('\nSet these on the target app and the runner:');
      for (const [name, e] of Object.entries(result.environments)) {
        console.log(
          `  [${name}] FLAGSMITH_API_URL=${env('FLAGSMITH_HOST').replace(/\/$/, '')}/api/v1/  FLAGSMITH_ENVIRONMENT_KEY=${e.apiKey}${e.experimentId ? `  experiment=${e.experimentId}` : ''}`,
        );
      }
      return;
    }

    case 'desktop:build':
      await buildDesktopSnapshot(values.name ?? 'agentsplit-desktop');
      return;

    case 'run': {
      const p = await loadProtocol(positionals[0]);
      if (values.trials) p.trials = Number(values.trials);
      const batchId = `as${new Date().toISOString().replace(/\D/g, '').slice(2, 14)}`;
      const runDir = values.out ?? join('runs', batchId);
      await mkdir(runDir, { recursive: true });
      await writeFile(join(runDir, 'protocol.json'), JSON.stringify(p, null, 2));
      const plan = planTrials(p, batchId);

      const conn = connectionFromEnv();
      let sink: OutcomeSink;
      if (values['dry-run'] || !conn) {
        if (!values['dry-run']) throw new Error('Set FLAGSMITH_API_URL and FLAGSMITH_ENVIRONMENT_KEY, or pass --dry-run');
        sink = new MemorySink();
      } else {
        sink = new FlagsmithSink(connectFlagsmith(conn));
      }

      const kind = values.desktop ?? p.desktop.kind;
      const targetHost = new URL(p.target.url).host;
      const openDesktop = async (n: number): Promise<Desktop> =>
        kind === 'local' || kind === 'playwright'
          ? new PlaywrightDesktop(`local-${n}`)
          : kind === 'x11'
            ? new X11Desktop(41 + n)
            : RenderSandboxDesktop.create({
                snapshot: p.desktop.snapshot ?? 'agentsplit-desktop',
                plan: p.desktop.plan,
                lifetimeSeconds: p.desktop.lifetimeSeconds,
                allowHosts: [targetHost],
                name: `${batchId}-desktop-${n}`,
              });

      console.log(`${p.name}\n${plan.length} trials · ${p.concurrency} desktops (${kind}) · model ${p.agent.model} · out ${runDir}`);
      // Pre-flight: the target keeps trials in memory, so every request must reach
      // the same instance. Right after a deploy, the old and new instances both
      // serve for a short while. Probe trials are never rendered, so they are
      // never exposed and never reach Flagsmith.
      const target = new HttpTarget(p.target.url, env('AGENTSPLIT_TOKEN'));
      for (let i = 0; i < 8; i++) {
        const probe = { trialId: `${batchId}-probe-${i}`, taskId: p.tasks[0], difficulty: p.difficulties[0], seed: i, index: -1 };
        await target.open(probe);
        await target.verdict(probe.trialId).catch(() => {
          throw new Error('Target lost a trial between two requests (a deploy may still be switching instances). Wait a minute and retry.');
        });
      }
      const t0 = Date.now();
      const results = await runBatch(plan, {
        target,
        driver: new CodexDriver({ model: p.agent.model, reasoningEffort: p.agent.reasoningEffort }),
        sink,
        budget: p.budget,
        limits: p.limits,
        openDesktop,
        concurrency: p.concurrency,
        runDir,
        onTrial: (r, done, total) =>
          console.log(
            `[${String(done).padStart(3)}/${total}] ${r.spec.trialId} ${r.spec.taskId}/${r.spec.difficulty} ` +
              `variant=${r.verdict?.variant ?? '-'} ${r.status} correct=${r.verdict?.correct ?? '-'} ` +
              `budget=${r.withinBudget ? 'ok' : 'over'} ${r.totalTokens ?? '?'} tok ${r.seconds.toFixed(0)}s ${r.steps.length} actions`,
          ),
      });
      console.log(`done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
      const report = await writeReport(runDir);
      console.log(`report: ${report}`);
      void results;
      return;
    }

    case 'results': {
      const out = await experimentResults(await admin(), env('FLAGSMITH_HOST'), values['env-key']!, Number(values.experiment));
      console.log(out);
      return;
    }

    case 'end':
      await endExperiment(await admin(), {
        environmentKey: values['env-key']!,
        experimentId: Number(values.experiment),
        ship: values.ship!,
        segment: values.segment,
      });
      return;

    case 'report':
      console.log(await writeReport(positionals[0]));
      return;

    default:
      console.log(HELP);
  }
}

main().catch((err) => {
  console.error(String(err?.stack ?? err));
  process.exit(1);
});
