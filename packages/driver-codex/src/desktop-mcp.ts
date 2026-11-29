// Stdio MCP server the agent harness launches. It exposes the desktop tools
// and forwards every call to the runner's bridge (AGENTSPLIT_BRIDGE_URL).
// It holds no state and no credentials beyond the per-trial bridge token.
//
// With AGENTSPLIT_MCP_MODE=website it instead exposes the WebMCP tools the
// current page registered, as a WebMCP-capable browser would.

import { createInterface } from 'node:readline';
import { TOOLS } from './tools.ts';

const url = process.env.AGENTSPLIT_BRIDGE_URL;
const token = process.env.AGENTSPLIT_BRIDGE_TOKEN;
if (!url || !token) {
  process.stderr.write('AGENTSPLIT_BRIDGE_URL and AGENTSPLIT_BRIDGE_TOKEN are required\n');
  process.exit(1);
}

const mode = process.env.AGENTSPLIT_MCP_MODE === 'website' ? 'website' : 'desktop';

const desktopTools = TOOLS.map((t) => ({
  name: t.name,
  description: t.description,
  inputSchema: { type: 'object', properties: t.properties, required: Object.keys(t.properties), additionalProperties: false },
}));

async function listTools() {
  if (mode === 'desktop') return desktopTools;
  const res = await fetch(url!.replace(/\/call$/, '/tools'), { headers: { authorization: `Bearer ${token}` } });
  return ((await res.json()) as { tools: unknown[] }).tools;
}

async function handle(method: string, params: any): Promise<unknown> {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        serverInfo: { name: mode === 'website' ? 'agentsplit-website' : 'agentsplit-desktop', version: '0.2.0' },
        capabilities: { tools: {} },
      };
    case 'tools/list':
      return { tools: await listTools() };
    case 'tools/call': {
      const res = await fetch(url!, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: params?.name, args: params?.arguments ?? {}, server: mode }),
      });
      if (!res.ok) throw new Error(`desktop bridge returned ${res.status}`);
      return res.json();
    }
    case 'ping':
      return {};
    default:
      throw Object.assign(new Error(`method not found: ${method}`), { code: -32601 });
  }
}

const send = (msg: unknown) => process.stdout.write(JSON.stringify(msg) + '\n');

createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  let msg: any;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id === undefined) return; // notification
  try {
    send({ jsonrpc: '2.0', id: msg.id, result: await handle(msg.method, msg.params) });
  } catch (err: any) {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: err.code ?? -32603, message: String(err.message ?? err).slice(0, 500) } });
  }
});
