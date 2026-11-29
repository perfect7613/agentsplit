// WebMCP tools for Ledgerline Ops, served when the `webmcp_tools` flag is on.
//
// The page registers tools with the WebMCP API (navigator.modelContext.registerTool)
// so an agent can work through structured calls instead of pixels. The tools
// can do exactly what the screen can do, no more: `search_orders` is the same
// text search as the search box (no extra sorting or filters), and each action
// maps to one button in the UI. They call the same endpoints the modern table
// uses, so grading does not change.
//
// Every tool is also kept in window.__agentTools, which is how AgentSplit's
// desktops play the part of a WebMCP-capable browser while Chromium's native
// support is behind a testing flag.

export const WEBMCP_SCRIPT = String.raw`(() => {
  const base = document.currentScript.dataset.base;
  const registry = (window.__agentTools = new Map());
  const native = navigator.modelContext;

  async function call(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: body ? { 'content-type': 'application/x-www-form-urlencoded' } : {},
      body: body ? new URLSearchParams(body) : undefined,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }
  // After a change, reload so the screen shows the new state too.
  const changed = (result) => (setTimeout(() => location.reload(), 250), result);

  function tool(def) {
    registry.set(def.name, def);
    try {
      if (native && typeof native.registerTool === 'function') native.registerTool(def);
    } catch (e) {}
  }

  const orderId = { type: 'string', description: 'Order number, e.g. SO-48213' };

  tool({
    name: 'search_orders',
    description: 'Search orders the same way as the search box: case-insensitive text match on order number, customer, city, status or item name. An empty query returns every order, newest first.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
    execute: ({ query = '' } = {}) => call('GET', '/api/orders?q=' + encodeURIComponent(query)),
  });
  tool({
    name: 'get_order',
    description: 'Full details of one order: status, delivery address and every line with its refund state.',
    inputSchema: { type: 'object', properties: { orderId }, required: ['orderId'], additionalProperties: false },
    annotations: { readOnlyHint: true },
    execute: ({ orderId }) => call('GET', '/api/orders/' + encodeURIComponent(orderId)),
  });
  tool({
    name: 'hold_order',
    description: 'Put an order on hold.',
    inputSchema: { type: 'object', properties: { orderId }, required: ['orderId'], additionalProperties: false },
    execute: async ({ orderId }) => changed(await call('POST', '/api/orders/' + encodeURIComponent(orderId) + '/hold', {})),
  });
  tool({
    name: 'release_hold',
    description: 'Release the hold on an order, returning it to its previous status.',
    inputSchema: { type: 'object', properties: { orderId }, required: ['orderId'], additionalProperties: false },
    execute: async ({ orderId }) => changed(await call('POST', '/api/orders/' + encodeURIComponent(orderId) + '/release', {})),
  });
  tool({
    name: 'refund_item',
    description: 'Refund one line of an order, identified by its item name as shown in get_order.',
    inputSchema: { type: 'object', properties: { orderId, item: { type: 'string' } }, required: ['orderId', 'item'], additionalProperties: false },
    execute: async ({ orderId, item }) => {
      const order = await call('GET', '/api/orders/' + encodeURIComponent(orderId));
      const line = order.lines.findIndex((l) => l.item.toLowerCase() === String(item).trim().toLowerCase());
      if (line < 0) throw new Error('Order ' + orderId + ' has no line "' + item + '"');
      return changed(await call('POST', '/api/orders/' + encodeURIComponent(orderId) + '/refund', { line }));
    },
  });
  tool({
    name: 'change_address',
    description: 'Change the delivery address of an order. PIN must be 6 digits.',
    inputSchema: {
      type: 'object',
      properties: { orderId, line1: { type: 'string' }, city: { type: 'string' }, pin: { type: 'string' } },
      required: ['orderId', 'line1', 'city', 'pin'],
      additionalProperties: false,
    },
    execute: async ({ orderId, line1, city, pin }) =>
      changed(await call('POST', '/api/orders/' + encodeURIComponent(orderId) + '/address', { line1, city, pin })),
  });
})();`;
