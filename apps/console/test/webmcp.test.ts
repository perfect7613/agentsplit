import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { HttpTarget } from '@agentsplit/core';
import { PlaywrightDesktop } from '@agentsplit/desktop';
import { FixedAssigner } from '@agentsplit/flagsmith';
import { createConsoleApp } from '../src/server.ts';
import { refundLine, topUnpaid } from '../src/tasks.ts';

// The WebMCP experiment: the layout is fixed at modern (read from orders_table,
// no exposure) and the experiment flag webmcp_tools alternates off / on.

let server: Server;
let base: string;
const token = 'test-token';

before(async () => {
  const app = createConsoleApp({
    token,
    publicUrl: 'http://placeholder',
    flag: 'webmcp_tools',
    assigner: new FixedAssigner(['off', 'on'], { orders_table: 'modern' }),
  });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server?.close());

async function openOn(desktop: PlaywrightDesktop, trialId: string, taskId: string, seed: number) {
  const target = new HttpTarget(base, token);
  const opened = await target.open({ trialId, taskId, difficulty: 'hard', seed, index: 0 });
  await desktop.reset(opened.startUrl.replace('http://placeholder', base));
  return target;
}

test('off: the page registers no tools, so the agent only has the screen', async () => {
  const d = new PlaywrightDesktop('off');
  const target = await openOn(d, 'w-off', 'top-unpaid', 3);
  assert.equal((await target.verdict('w-off')).variant, 'off');
  assert.deepEqual(await d.pageTools(), []);
  await d.close();
});

test('on: WebMCP tools are registered and a task can be done through them alone', async () => {
  const d = new PlaywrightDesktop('on');
  const target = await openOn(d, 'w-on', 'top-unpaid', 3);
  assert.equal((await target.verdict('w-on')).variant, 'on');
  const tools = await d.pageTools();
  assert.deepEqual(
    tools.map((t) => t.name),
    ['search_orders', 'get_order', 'hold_order', 'release_hold', 'refund_item', 'change_address'],
  );

  // Same capability as the search box: text search, no sorting. The agent has to find the maximum itself.
  const found = JSON.parse(await d.callPageTool('search_orders', { query: 'Awaiting payment' }));
  const top = found.orders.sort((a: any, b: any) => b.total - a.total)[0];
  assert.equal(top.orderId, topUnpaid.generate(3, 'hard').key.orderId);
  await d.callPageTool('hold_order', { orderId: top.orderId });
  const v = await target.verdict('w-on');
  assert.ok(v.correct, JSON.stringify(v.checks));

  // The page reloads after a change; tools keep working on the new page.
  const again = JSON.parse(await d.callPageTool('get_order', { orderId: top.orderId }));
  assert.equal(again.status, 'On hold');
  await d.close();
});

test('on: refund_item resolves the line by name and rejects unknown items', async () => {
  const d = new PlaywrightDesktop('on-refund');
  // FixedAssigner alternates; burn one "off" assignment so this trial gets "on".
  await openOn(d, 'w-burn', 'refund-line', 1);
  const target = await openOn(d, 'w-refund', 'refund-line', 5);
  assert.equal((await target.verdict('w-refund')).variant, 'on');
  const { key, world } = refundLine.generate(5, 'hard');
  const item = world.orders.find((o) => o.id === key.orderId)!.lines.find((l) => l.sku === key.sku)!.item;
  await assert.rejects(d.callPageTool('refund_item', { orderId: key.orderId, item: 'Nonexistent thing' }), /has no line/);
  await d.callPageTool('refund_item', { orderId: key.orderId, item });
  assert.ok((await target.verdict('w-refund')).correct);
  await d.close();
});
