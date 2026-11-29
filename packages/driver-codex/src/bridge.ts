import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Desktop, PageTool, Step } from '@agentsplit/core';
import { perform } from './tools.ts';

/**
 * Loopback HTTP bridge between the agent's MCP server process and the
 * runner's Desktop. Keeping the desktop in the runner means one place owns
 * the screen, the action log and the frames, whatever adapter is in use.
 */
export async function startBridge(desktop: Desktop, traceDir: string, pageTools: PageTool[] = []) {
  const token = randomBytes(24).toString('hex');
  const steps: Step[] = [];
  let frames = 0;

  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(404).end();
      return;
    }
    if (req.method === 'GET' && req.url === '/tools') {
      reply(res, 200, { tools: pageTools });
      return;
    }
    if (req.method !== 'POST' || req.url !== '/call') {
      res.writeHead(404).end();
      return;
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let name = '';
    let args: Record<string, unknown> = {};
    let server = 'desktop';
    try {
      ({ name, args = {}, server = 'desktop' } = JSON.parse(raw));
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (server === 'website') {
      // A WebMCP tool the page registered: run it in the page, log it like any action.
      const step: Step = { at: Date.now(), action: `website.${name}`, args };
      try {
        if (!desktop.callPageTool || !pageTools.some((t) => t.name === name)) throw new Error(`the page does not offer ${name}`);
        const text = await desktop.callPageTool(name, args);
        reply(res, 200, { content: [{ type: 'text', text: text.slice(0, 60_000) }] });
      } catch (err) {
        step.error = (err as Error).message;
        reply(res, 200, { content: [{ type: 'text', text: `Error: ${step.error}` }], isError: true });
      }
      steps.push(step);
      return;
    }
    const step: Step = { at: Date.now(), action: name === 'screenshot' ? 'observe' : name, args };
    try {
      const out = await perform(desktop, name, args);
      if (out.kind === 'image') {
        step.frame = `frame-${String(++frames).padStart(3, '0')}.png`;
        await writeFile(join(traceDir, step.frame), out.png);
        reply(res, 200, { content: [{ type: 'image', mimeType: 'image/png', data: out.png.toString('base64') }] });
      } else {
        reply(res, 200, { content: [{ type: 'text', text: out.text }] });
      }
    } catch (err) {
      step.error = (err as Error).message;
      reply(res, 200, { content: [{ type: 'text', text: `Error: ${step.error}` }], isError: true });
    }
    steps.push(step);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/call`,
    toolsUrl: `http://127.0.0.1:${port}/tools`,
    token,
    steps,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function reply(res: import('node:http').ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}
