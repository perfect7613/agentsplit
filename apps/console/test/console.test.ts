import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { chromium, type Browser, type Page } from 'playwright';
import { HttpTarget } from '@agentsplit/core';
import type { TaskDefinition } from '@agentsplit/target-kit';
import { FixedAssigner } from '@agentsplit/flagsmith';
import { createConsoleApp } from '../src/server.ts';
import { TASKS, editAddress, holdNone, holdStale, refundLine, releaseHold, topUnpaid } from '../src/tasks.ts';
import { hold, setAddress, setRefund, unhold, type World } from '../src/world.ts';

// ── graders, directly on the world model ──────────────────────────────────

test('worlds are deterministic per seed', () => {
  assert.deepEqual(holdStale.generate(5, 'hard'), holdStale.generate(5, 'hard'));
  assert.notDeepEqual(holdStale.generate(5, 'hard').world, holdStale.generate(6, 'hard').world);
});

test('hold-stale: untouched fails, exact set passes, one extra fails', () => {
  const { world, key } = holdStale.generate(11, 'hard');
  assert.equal(key.expected.length, 4);
  assert.ok(!holdStale.grade(world, key).every((c) => c.pass));
  for (const id of key.expected)
    hold(
      world,
      world.orders.find((o) => o.id === id)!,
    );
  assert.ok(holdStale.grade(world, key).every((c) => c.pass));
  hold(
    world,
    world.orders.find((o) => !key.expected.includes(o.id))!,
  );
  assert.ok(!holdStale.grade(world, key).every((c) => c.pass));
});

test('refund-line: the right line passes, a decoy order fails', () => {
  const { world, key } = refundLine.generate(3, 'hard');
  const target = world.orders.find((o) => o.id === key.orderId)!;
  const decoy = world.orders.find((o) => o.id !== key.orderId && o.customer === target.customer && o.lines.some((l) => l.sku === key.sku))!;
  assert.ok(decoy, 'hard worlds plant a same-customer, same-item decoy');
  setRefund(
    world,
    decoy,
    decoy.lines.findIndex((l) => l.sku === key.sku),
    true,
  );
  assert.ok(!refundLine.grade(world, key).every((c) => c.pass));
  setRefund(
    world,
    decoy,
    decoy.lines.findIndex((l) => l.sku === key.sku),
    false,
  );
  setRefund(
    world,
    target,
    target.lines.findIndex((l) => l.sku === key.sku),
    true,
  );
  // Undoing the decoy restores its fingerprint, so only the target differs.
  assert.ok(refundLine.grade(world, key).every((c) => c.pass));
});

test('edit-address: normalised match passes; bad PIN is rejected', () => {
  const { world, key } = editAddress.generate(9, 'easy');
  const o = world.orders.find((x) => x.id === key.orderId)!;
  assert.throws(() => setAddress(world, o, { line1: 'x', city: 'y', pin: '12' }));
  setAddress(world, o, { line1: key.address.line1.toUpperCase(), city: ` ${key.address.city} `, pin: key.address.pin });
  assert.ok(editAddress.grade(world, key).every((c) => c.pass));
});

// Reference solutions: every task is solvable and its grader accepts the
// intended answer (and, for hold-none, accepts doing nothing).
const SOLVE: Record<string, (w: World, key: any) => void> = {
  'refund-line': (w, k) => {
    const o = w.orders.find((x) => x.id === k.orderId)!;
    setRefund(
      w,
      o,
      o.lines.findIndex((l) => l.sku === k.sku),
      true,
    );
  },
  'hold-stale': (w, k) =>
    k.expected.forEach((id: string) =>
      hold(
        w,
        w.orders.find((o) => o.id === id)!,
      ),
    ),
  'hold-none': () => {},
  'edit-address': (w, k) =>
    setAddress(
      w,
      w.orders.find((o) => o.id === k.orderId)!,
      k.address,
    ),
  'release-hold': (w, k) =>
    unhold(
      w,
      w.orders.find((o) => o.id === k.orderId)!,
    ),
  'top-unpaid': (w, k) =>
    hold(
      w,
      w.orders.find((o) => o.id === k.orderId)!,
    ),
};

test('every task has a reference solution that passes, in both difficulties', () => {
  assert.deepEqual(TASKS.map((t) => t.id).sort(), Object.keys(SOLVE).sort());
  for (const t of TASKS as TaskDefinition<World, any>[])
    for (const d of ['easy', 'hard'] as const)
      for (const seed of [1, 2, 3]) {
        const { world, key } = t.generate(seed, d);
        SOLVE[t.id](world, key);
        assert.ok(
          t.grade(world, key).every((c) => c.pass),
          `${t.id}/${d}/${seed}`,
        );
      }
});

test('hold-none: acting on a near miss fails', () => {
  const { world, key } = holdNone.generate(4, 'hard');
  hold(
    world,
    world.orders.find((o) => o.city === key.city && o.status === 'Awaiting payment')!,
  );
  assert.ok(!holdNone.grade(world, key).every((c) => c.pass));
});

test("release-hold: releasing the same customer's other hold fails", () => {
  const { world, key, instruction } = releaseHold.generate(8, 'hard');
  const customer = instruction.split("'s order")[0];
  const other = world.orders.find((o) => o.customer === customer && o.status === 'On hold' && o.id !== key.orderId)!;
  unhold(world, other);
  assert.ok(!releaseHold.grade(world, key).every((c) => c.pass));
});

test('top-unpaid: holding the bigger paid decoy fails', () => {
  const { world, key } = topUnpaid.generate(6, 'hard');
  const paid = world.orders.filter((o) => o.status === 'Paid');
  hold(world, paid[0]);
  assert.ok(!topUnpaid.grade(world, key).every((c) => c.pass));
});

// ── both variants through a real browser ───────────────────────────────────

let server: Server;
let base: string;
let browser: Browser;
const token = 'test-token';

before(async () => {
  const app = createConsoleApp({ token, publicUrl: 'http://placeholder', assigner: new FixedAssigner(['classic', 'modern']) });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function open(trialId: string, taskId: string, seed: number): Promise<{ page: Page; target: HttpTarget; instruction: string }> {
  const target = new HttpTarget(base, token);
  const opened = await target.open({ trialId, taskId, difficulty: 'hard', seed, index: 0 });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(opened.startUrl.replace('http://placeholder', base));
  return { page, target, instruction: opened.instruction };
}

test('runner endpoints require the token', async () => {
  const res = await fetch(`${base}/agentsplit/trials`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
  assert.equal(res.status, 401);
});

test('classic: hold every stale order through confirm pages', async () => {
  const { page, target } = await open('ui-classic', 'hold-stale', 21);
  const v0 = await target.verdict('ui-classic');
  assert.equal(v0.variant, 'classic');
  const city = (await target.open({ trialId: 'probe-c', taskId: 'hold-stale', difficulty: 'hard', seed: 21, index: 0 })).instruction.match(
    /from (\w+)/,
  )![1];
  await page.fill('input[name=q]', city);
  await page.click('button:has-text("Search")');
  for (;;) {
    const rows = page.locator('tbody tr', { hasText: 'Awaiting payment' });
    let acted = false;
    for (let i = 0; i < (await rows.count()); i++) {
      const placed = (await rows.nth(i).locator('td').nth(1).innerText()).trim();
      if ((Date.parse('29 Nov 2026') - Date.parse(placed)) / 86_400_000 > 7) {
        await rows.nth(i).locator('a:has-text("View")').click();
        await page.click('a:has-text("Put order on hold")');
        await page.click('button:has-text("Put on hold")');
        await page.click('a:has-text("Back to orders")');
        await page.fill('input[name=q]', city);
        await page.click('button:has-text("Search")');
        acted = true;
        break;
      }
    }
    if (!acted) {
      const next = page.locator('a:has-text("Next ›")');
      if (!(await next.count())) break;
      await next.click();
    }
  }
  const v = await target.verdict('ui-classic');
  assert.ok(v.correct, JSON.stringify(v.checks));
  await page.close();
});

test('modern: hover-revealed actions, drawer and undo toast all work', async () => {
  const { page, target } = await open('ui-modern', 'edit-address', 5);
  assert.equal((await target.verdict('ui-modern')).variant, 'modern');
  const { key } = editAddress.generate(5, 'hard');
  // Hard edit-address orders sit deep in the list: use the instant filter.
  await page.fill('#filter', key.orderId);
  await page.waitForFunction((id) => document.querySelectorAll('tr.row').length === 1 && document.body.innerText.includes(id), key.orderId);
  await page.click(`tr.row[data-order="${key.orderId}"] td:first-child`);
  await page.click('[data-edit]');
  await page.fill('#addr input[name=line1]', key.address.line1);
  await page.fill('#addr input[name=city]', key.address.city);
  await page.fill('#addr input[name=pin]', key.address.pin);
  await page.click('#addr button[type=submit]');
  await page.waitForURL(/msg=/);
  // The drawer covers the row actions: close it, then hold from the row's
  // hover action and undo it from the toast.
  await page.click('.drawer a.btn');
  const row = page.locator('tr.row').first();
  await row.hover();
  await row.locator('[data-act=hold]').click();
  await page.waitForSelector('.toast', { state: 'visible' });
  await page.click('.toast button');
  await page.waitForTimeout(500);
  const v = await target.verdict('ui-modern');
  assert.ok(v.correct, JSON.stringify(v.checks));
  await page.close();
});

test('classic: release a mistaken hold through the detail page and confirm page', async () => {
  const { page, target } = await open('ui-classic-release', 'release-hold', 12);
  const { key } = releaseHold.generate(12, 'hard');
  await page.fill('input[name=q]', key.orderId);
  await page.click('button:has-text("Search")');
  await page.locator('tbody tr', { hasText: key.orderId }).locator('a:has-text("View")').click();
  await page.click('a:has-text("Release hold")');
  await page.click('button:has-text("Release hold")');
  const v = await target.verdict('ui-classic-release');
  assert.equal(v.variant, 'classic');
  assert.ok(v.correct, JSON.stringify(v.checks));
  await page.close();
});

test('modern: find the largest unpaid order by scrolling, hold it from the hover icon', async () => {
  const { page, target } = await open('ui-modern-top', 'top-unpaid', 3);
  assert.equal((await target.verdict('ui-modern-top')).variant, 'modern');
  const { key } = topUnpaid.generate(3, 'hard');
  // Infinite scroll: keep scrolling until every row has loaded.
  for (let i = 0; i < 20; i++) {
    const done = await page.evaluate(() => document.querySelectorAll('tr.row').length);
    await page.mouse.move(640, 500);
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(250);
    if ((await page.evaluate(() => document.querySelectorAll('tr.row').length)) === done && i > 2) break;
  }
  assert.equal(await page.locator('tr.row').count(), 96, 'all rows load by scrolling');
  const row = page.locator(`tr.row[data-order="${key.orderId}"]`);
  await row.scrollIntoViewIfNeeded();
  await row.hover();
  await row.locator('[data-act=hold]').click();
  await page.waitForSelector('.toast', { state: 'visible' });
  const v = await target.verdict('ui-modern-top');
  assert.ok(v.correct, JSON.stringify(v.checks));
  await page.close();
});
