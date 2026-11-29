// WebMCP from the harness side. A page registers tools with
// `navigator.modelContext.registerTool(...)`; a WebMCP-capable browser lists
// them for the agent and runs them in the page. Chromium's native support is
// still behind a testing flag, so desktops do that job themselves: pages keep
// the tools they register in `window.__agentTools` (see the console's
// webmcp.js), and these expressions read and call them inside the page.

// The first screen can take a while: the page waits for its flag evaluation.
const wait = `for (let i = 0; i < 300 && document.readyState !== 'complete'; i++) await new Promise((r) => setTimeout(r, 100));`;

// Returns null until a real page (not about:blank or a browser screen) has loaded.
export const LIST_PAGE_TOOLS = `(async () => {
  if (!/^https?:/.test(location.href) || document.readyState !== 'complete') return null;
  const reg = window.__agentTools;
  return reg ? [...reg.values()].map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) : [];
})()`;

/**
 * List the tools the first screen registers. Right after a reset the browser may
 * still show about:blank, or be partway through a navigation; keep asking until
 * the start page has loaded.
 */
export async function listPageTools(evaluate: (expr: string) => Promise<unknown>, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const tools = await evaluate(LIST_PAGE_TOOLS).catch(() => null);
    if (Array.isArray(tools)) return tools as { name: string; description: string; inputSchema: unknown }[];
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('the start page did not finish loading');
}

export function callPageToolExpression(name: string, args: Record<string, unknown>): string {
  const n = JSON.stringify(name);
  return `(async () => {
  ${wait}
  for (let i = 0; i < 40 && !(window.__agentTools && window.__agentTools.has(${n})); i++) await new Promise((r) => setTimeout(r, 100));
  const tool = window.__agentTools && window.__agentTools.get(${n});
  if (!tool) throw new Error('This page does not offer the tool ' + ${n});
  return JSON.stringify(await tool.execute(${JSON.stringify(args)}));
})()`;
}

/** Evaluate an expression in the first page of a Chromium reached over the DevTools protocol. */
export async function cdpEvaluate(port: number, expression: string, timeoutMs = 45_000): Promise<unknown> {
  const targets: any[] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('no page open in the browser');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  try {
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('could not reach the page'));
    });
    const reply = await new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('page tool timed out')), timeoutMs);
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data));
        if (msg.id === 1) {
          clearTimeout(timer);
          resolve(msg);
        }
      };
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    if (reply.error) throw new Error(reply.error.message);
    const ex = reply.result?.exceptionDetails;
    if (ex)
      throw new Error(
        String(ex.exception?.description ?? ex.text)
          .split('\n')[0]
          .replace(/^Error: /, ''),
      );
    return reply.result?.result?.value;
  } finally {
    ws.close();
  }
}

/** Page navigations (e.g. a tool reloading the page) destroy the context; retry once. */
export async function withNavigationRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!/context|navigat|Target closed|could not reach|no page/i.test(String(err))) throw err;
    await new Promise((r) => setTimeout(r, 800));
    return fn();
  }
}
