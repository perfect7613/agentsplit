import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import type { Desktop } from '@agentsplit/core';
import { startBridge, sumUsage } from '@agentsplit/driver-codex';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

class RecordingDesktop implements Desktop {
  readonly id = 'rec';
  readonly width = 1280;
  readonly height = 800;
  calls: string[] = [];
  async reset() {}
  async screenshot() {
    this.calls.push('shot');
    return PNG;
  }
  async click(x: number, y: number, n = 1) {
    this.calls.push(`click ${x},${y} x${n}`);
  }
  async move() {}
  async type(t: string) {
    this.calls.push(`type ${t}`);
  }
  async key(k: string) {
    this.calls.push(`key ${k}`);
  }
  async scroll() {}
  async close() {}
}

test('the MCP server exposes the desktop tools and forwards calls through the bridge', async () => {
  const desktop = new RecordingDesktop();
  const trace = await mkdtemp(join(tmpdir(), 'as-mcp-'));
  const bridge = await startBridge(desktop, trace);
  const server = spawn(process.execPath, [fileURLToPath(new URL('../src/desktop-mcp.ts', import.meta.url))], {
    env: { ...process.env, AGENTSPLIT_BRIDGE_URL: bridge.url, AGENTSPLIT_BRIDGE_TOKEN: bridge.token },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const replies = new Map<number, any>();
  const waiters = new Map<number, (v: any) => void>();
  createInterface({ input: server.stdout! }).on('line', (l) => {
    const m = JSON.parse(l);
    waiters.get(m.id)?.(m);
    replies.set(m.id, m);
  });
  let id = 0;
  const call = (method: string, params?: unknown) =>
    new Promise<any>((resolve) => {
      const n = ++id;
      waiters.set(n, resolve);
      server.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });

  const init = await call('initialize', { protocolVersion: '2025-06-18' });
  assert.equal(init.result.serverInfo.name, 'agentsplit-desktop');
  const list = await call('tools/list');
  assert.deepEqual(
    list.result.tools.map((t: any) => t.name),
    ['screenshot', 'click', 'double_click', 'hover', 'type_text', 'press_key', 'scroll'],
  );

  const shot = await call('tools/call', { name: 'screenshot', arguments: {} });
  assert.equal(shot.result.content[0].type, 'image');
  await call('tools/call', { name: 'click', arguments: { x: 5, y: 6 } });
  const bad = await call('tools/call', { name: 'click', arguments: { x: 5000, y: 6 } });
  assert.equal(bad.result.isError, true, 'off-screen clicks are refused, not executed');
  const key = await call('tools/call', { name: 'press_key', arguments: { key: 'rm -rf /' } });
  assert.equal(key.result.isError, true, 'keys are allow-listed');

  assert.deepEqual(desktop.calls, ['shot', 'click 5,6 x1']);
  assert.deepEqual(
    bridge.steps.map((s) => s.action),
    ['observe', 'click', 'click', 'press_key'],
  );
  assert.ok((await readdir(trace)).includes('frame-001.png'));
  server.kill();
  await bridge.close();
});

test('the bridge rejects callers without the per-trial token', async () => {
  const bridge = await startBridge(new RecordingDesktop(), await mkdtemp(join(tmpdir(), 'as-')));
  const res = await fetch(bridge.url, { method: 'POST', body: JSON.stringify({ name: 'screenshot' }) });
  assert.equal(res.status, 404);
  await bridge.close();
});

test('sumUsage adds turns and reports null when nothing was reported', () => {
  assert.equal(sumUsage([{ type: 'turn.started' }]), null);
  assert.deepEqual(
    sumUsage([
      { type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 7 } },
      { type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 0, output_tokens: 3, reasoning_output_tokens: 2 } },
    ]),
    { inputTokens: 150, cachedInputTokens: 60, outputTokens: 12 },
  );
});

test("website mode serves the page's WebMCP tools and runs them in the page", async () => {
  const calls: string[] = [];
  const desktop = Object.assign(new RecordingDesktop(), {
    async callPageTool(name: string, args: Record<string, unknown>) {
      calls.push(`${name} ${JSON.stringify(args)}`);
      return JSON.stringify({ ok: true });
    },
  });
  const pageTools = [
    { name: 'hold_order', description: 'Hold', inputSchema: { type: 'object', properties: { orderId: { type: 'string' } } } },
  ];
  const bridge = await startBridge(desktop, await mkdtemp(join(tmpdir(), 'as-web-')), pageTools);
  const server = spawn(process.execPath, [fileURLToPath(new URL('../src/desktop-mcp.ts', import.meta.url))], {
    env: { ...process.env, AGENTSPLIT_BRIDGE_URL: bridge.url, AGENTSPLIT_BRIDGE_TOKEN: bridge.token, AGENTSPLIT_MCP_MODE: 'website' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const waiters = new Map<number, (v: any) => void>();
  createInterface({ input: server.stdout! }).on('line', (l) => {
    const m = JSON.parse(l);
    waiters.get(m.id)?.(m);
  });
  let id = 0;
  const call = (method: string, params?: unknown) =>
    new Promise<any>((resolve) => {
      const n = ++id;
      waiters.set(n, resolve);
      server.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });
  assert.equal((await call('initialize', {})).result.serverInfo.name, 'agentsplit-website');
  assert.deepEqual((await call('tools/list')).result.tools, pageTools);
  const ok = await call('tools/call', { name: 'hold_order', arguments: { orderId: 'SO-1' } });
  assert.equal(ok.result.content[0].text, '{"ok":true}');
  const bad = await call('tools/call', { name: 'delete_everything', arguments: {} });
  assert.equal(bad.result.isError, true, 'only tools the page registered can be called');
  assert.deepEqual(calls, ['hold_order {"orderId":"SO-1"}']);
  assert.deepEqual(
    bridge.steps.map((s) => s.action),
    ['website.hold_order', 'website.delete_everything'],
  );
  server.kill();
  await bridge.close();
});
