import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EVENTS, MemorySink, ScriptedDriver, outcomeEvents, planTrials, runBatch, runTrial } from '@agentsplit/core';
import type { Desktop, Target, TrialSpec, Verdict } from '@agentsplit/core';

class FakeDesktop implements Desktop {
  readonly id = 'fake';
  readonly width = 1280;
  readonly height = 800;
  opened: string[] = [];
  closed = false;
  async reset(url: string) {
    this.opened.push(url);
  }
  async screenshot() {
    return Buffer.from('89504e47', 'hex');
  }
  async click() {}
  async move() {}
  async type() {}
  async key() {}
  async scroll() {}
  async close() {
    this.closed = true;
  }
}

/** Target whose verdict is decided by what the script did. */
class FakeTarget implements Target {
  done = new Set<string>();
  variants = new Map<string, string>();
  failOpen = false;
  async open(spec: TrialSpec) {
    if (this.failOpen) throw new Error('target down');
    this.variants.set(spec.trialId, spec.index % 2 ? 'modern' : 'control');
    return { startUrl: `https://app.test/t/${spec.trialId}/`, instruction: `do ${spec.taskId}` };
  }
  async verdict(id: string): Promise<Verdict> {
    const correct = this.done.has(id);
    return { variant: this.variants.get(id) ?? null, correct, checks: [{ name: 'did it', pass: correct }], changes: [] };
  }
}

const spec = (i = 0): TrialSpec => ({ trialId: `t-${i}`, taskId: 'refund-line', difficulty: 'easy', seed: i, index: i });
const budget = { tokens: 1000, seconds: 60 };

test('planTrials is deterministic and balanced in every block', () => {
  const p = { tasks: ['a', 'b', 'c'], difficulties: ['easy', 'hard'] as const, trials: 13, seed: 42 };
  const one = planTrials({ ...p, difficulties: [...p.difficulties] }, 'run');
  const two = planTrials({ ...p, difficulties: [...p.difficulties] }, 'run');
  assert.deepEqual(one, two);
  assert.equal(one.length, 13);
  const firstBlock = one.slice(0, 6).map((t) => `${t.taskId}/${t.difficulty}`);
  assert.equal(new Set(firstBlock).size, 6, 'each block covers every cell once');
  assert.deepEqual(
    one.map((t) => t.index),
    [...Array(13).keys()],
  );
  assert.match(one[0].trialId, /^run-0000$/);
});

test('a correct, cheap run is a success and sends every outcome event', async () => {
  const target = new FakeTarget();
  const sink = new MemorySink();
  const driver = new ScriptedDriver(
    async (req, log) => {
      await req.desktop.click(10, 10);
      log('click', { x: 10, y: 10 });
      target.done.add('t-1');
    },
    { inputTokens: 400, cachedInputTokens: 300, outputTokens: 50 },
  );
  const desktop = new FakeDesktop();
  const r = await runTrial(spec(1), {
    target,
    desktop,
    driver,
    sink,
    budget,
    limits: { seconds: 60 },
    traceRoot: await mkdtemp(join(tmpdir(), 'as-')),
  });

  assert.equal(r.status, 'graded');
  assert.equal(r.totalTokens, 450);
  assert.ok(r.withinBudget && r.success);
  assert.deepEqual(desktop.opened, ['https://app.test/t/t-1/']);
  assert.deepEqual(
    sink.sent.map((e) => e.event),
    [EVENTS.success, EVENTS.correct, EVENTS.tokens, EVENTS.seconds, EVENTS.actions],
  );
  assert.ok(
    sink.sent.every((e) => e.identity === 't-1'),
    'outcomes use the exposure identity',
  );
});

test('correct but over budget counts as correct, not as success', async () => {
  const target = new FakeTarget();
  const sink = new MemorySink();
  const driver = new ScriptedDriver(
    async () => {
      target.done.add('t-2');
    },
    { inputTokens: 5000, cachedInputTokens: 0, outputTokens: 1 },
  );
  const r = await runTrial(spec(2), {
    target,
    desktop: new FakeDesktop(),
    driver,
    sink,
    budget,
    limits: { seconds: 60 },
    traceRoot: await mkdtemp(join(tmpdir(), 'as-')),
  });
  assert.equal(r.verdict?.correct, true);
  assert.equal(r.success, false);
  const names = sink.sent.map((e) => e.event);
  assert.ok(names.includes(EVENTS.correct) && !names.includes(EVENTS.success));
});

test('missing usage is never treated as zero tokens', () => {
  const base = {
    spec: spec(),
    model: 'm',
    instruction: '',
    startedAt: '',
    seconds: 3,
    driver: { status: 'finished' as const, usage: null },
    steps: [],
    verdict: { variant: 'control', correct: true, checks: [], changes: [] },
    totalTokens: null,
    withinBudget: false,
    success: false,
    status: 'graded' as const,
  };
  const names = outcomeEvents(base).map((e) => e.event);
  assert.ok(!names.includes(EVENTS.tokens));
  assert.ok(!names.includes(EVENTS.success), 'unknown cost cannot be within budget');
});

test('a setup failure is recorded, sends nothing, and does not throw', async () => {
  const target = new FakeTarget();
  target.failOpen = true;
  const sink = new MemorySink();
  const dir = await mkdtemp(join(tmpdir(), 'as-'));
  const r = await runTrial(spec(3), {
    target,
    desktop: new FakeDesktop(),
    driver: new ScriptedDriver(async () => {}),
    sink,
    budget,
    limits: { seconds: 60 },
    traceRoot: dir,
  });
  assert.equal(r.status, 'setup-failed');
  assert.equal(sink.sent.length, 0);
  assert.equal(JSON.parse(await readFile(join(dir, 't-3', 'trace.json'), 'utf8')).status, 'setup-failed');
});

test('runBatch uses one desktop per worker, keeps plan order and closes everything', async () => {
  const target = new FakeTarget();
  const sink = new MemorySink();
  const desktops: FakeDesktop[] = [];
  const plan = planTrials({ tasks: ['x'], difficulties: ['easy'], trials: 7, seed: 1 }, 'b');
  const results = await runBatch(plan, {
    target,
    driver: new ScriptedDriver(async (req) => {
      await new Promise((r) => setTimeout(r, Math.random() * 5));
      target.done.add(req.instruction);
    }),
    sink,
    budget,
    limits: { seconds: 60 },
    openDesktop: async () => {
      const d = new FakeDesktop();
      desktops.push(d);
      return d;
    },
    concurrency: 3,
    runDir: await mkdtemp(join(tmpdir(), 'as-')),
  });
  assert.equal(results.length, 7);
  assert.deepEqual(
    results.map((r) => r.spec.index),
    [...Array(7).keys()],
  );
  assert.equal(desktops.length, 3);
  assert.ok(desktops.every((d) => d.closed));
  assert.ok(sink.closed);
});

test('a trial whose screen never got a variant is not-exposed and sends nothing', async () => {
  const target = new FakeTarget();
  target.verdict = async () => ({ variant: null, correct: false, checks: [], changes: [] });
  const sink = new MemorySink();
  const r = await runTrial(spec(9), {
    target,
    desktop: new FakeDesktop(),
    driver: new ScriptedDriver(async () => {}),
    sink,
    budget,
    limits: { seconds: 60 },
    traceRoot: await mkdtemp(join(tmpdir(), 'as-')),
  });
  assert.equal(r.status, 'not-exposed');
  assert.equal(sink.sent.length, 0);
});

