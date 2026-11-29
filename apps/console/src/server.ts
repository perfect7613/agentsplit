import express, { type Request, type Response } from 'express';
import { connectFlagsmith, connectionFromEnv, FixedAssigner, FlagsmithAssigner, type Assigner } from '@agentsplit/flagsmith';
import { createTargetKit, type LiveTrial } from '@agentsplit/target-kit';
import { TASKS } from './tasks.ts';
import { PAGE_SIZE, classic, layout, modern } from './views.ts';
import { formatDate, hold, orderTotal, search, setAddress, setRefund, unhold, type Order, type World } from './world.ts';
import { WEBMCP_SCRIPT } from './webmcp.ts';

// Two flags shape the screen. The experiment runs on one of them (AGENTSPLIT_FLAG);
// the other is read for the same identity without an exposure.
//   orders_table  classic | modern    layout of the orders screen
//   webmcp_tools  off | on            whether the page registers WebMCP tools for agents
export const FLAGS = { layout: 'orders_table', webmcp: 'webmcp_tools' } as const;
const FALLBACK: Record<string, string> = { orders_table: 'classic', webmcp_tools: 'off' };

export interface ConsoleOptions {
  token: string;
  publicUrl: string;
  assigner: Assigner;
  /** The flag under experiment. Defaults to AGENTSPLIT_FLAG or orders_table. */
  flag?: string;
}

/** Build the console app. `server.ts` run directly wires it to Flagsmith and listens. */
export function createConsoleApp({ token, publicUrl, assigner, flag = process.env.AGENTSPLIT_FLAG ?? FLAGS.layout }: ConsoleOptions) {
  const kit = createTargetKit({ flag, assign: (f, id) => assigner.assign(f, id), tasks: TASKS, token, publicUrl });
  const flagValue = (trial: LiveTrial, name: string) =>
    (name === flag ? trial.assignment!.value : trial.assignment!.flags?.[name]) ?? FALLBACK[name];

  const app = express();
  app.disable('x-powered-by');
  app.use(kit.router);
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });
  app.get('/', (_req, res) => {
    res
      .type('html')
      .send(layout('Ledgerline Ops', '<h1>Ledgerline Ops</h1><p>Demo console for AgentSplit. Trials open at /t/&lt;trial id&gt;/.</p>'));
  });

  const t = express.Router({ mergeParams: true });
  app.use('/t/:trialId', kit.page, t);
  t.use(express.urlencoded({ extended: false }));

  // WebMCP: when the flag is on, every page of the trial registers the agent tools.
  t.use((req, res, next) => {
    if (!ctx(req).webmcp) return next();
    const send = res.send.bind(res);
    res.send = (body?: any) => {
      if (typeof body === 'string' && body.includes('</head>'))
        body = body.replace('</head>', `<script src="${ctx(req).base}/webmcp.js" data-base="${ctx(req).base}"></script></head>`);
      return send(body);
    };
    next();
  });
  t.get('/webmcp.js', (req, res) => {
    if (!ctx(req).webmcp) return void res.status(404).end();
    res.type('application/javascript').send(WEBMCP_SCRIPT);
  });

  // Read endpoints for the WebMCP tools: the same search as the search box.
  const summary = (o: Order) => ({
    orderId: o.id,
    placed: formatDate(o.placedOn),
    customer: o.customer,
    city: o.city,
    status: o.status,
    total: orderTotal(o),
    items: o.lines.map((l) => l.item),
  });
  t.get('/api/orders', (req, res) => {
    const matches = search(ctx(req).world.orders, String(req.query.q ?? ''));
    res.json({ count: matches.length, orders: matches.map(summary) });
  });
  t.get('/api/orders/:orderId', (req, res) => {
    const o = ctx(req).world.orders.find((x) => x.id === req.params.orderId);
    if (!o) return void res.status(404).json({ error: 'No such order' });
    res.json({
      ...summary(o),
      address: o.address,
      lines: o.lines.map((l) => ({ item: l.item, qty: l.qty, amount: l.qty * l.unitPrice, refunded: l.refunded })),
    });
  });

  const ctx = (req: Request) => {
    const trial = req.trial as LiveTrial;
    return {
      trial,
      world: trial.world as World,
      base: `/t/${trial.id}`,
      layout: flagValue(trial, FLAGS.layout),
      webmcp: flagValue(trial, FLAGS.webmcp) === 'on',
    };
  };
  const find = (w: World, id: string) => w.orders.find((o) => o.id === id);
  const one = (v: unknown) => (Array.isArray(v) ? String(v[0] ?? '') : String(v ?? ''));

  t.get('/', (req, res) => {
    res.redirect(`${ctx(req).base}/orders`);
  });

  t.get('/orders', (req, res) => {
    const { world, base, layout: variant } = ctx(req);
    const q = one(req.query.q);
    const matches = search(world.orders, q);
    if (variant === 'modern') {
      const open = req.query.open ? find(world, one(req.query.open)) : undefined;
      const first = matches.slice(0, PAGE_SIZE);
      res.type('html').send(modern.page(base, first, q, matches.length, first.length >= matches.length, open));
      return;
    }
    const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
    const page = Math.min(pages, Math.max(1, Number(one(req.query.page)) || 1));
    res.type('html').send(classic.list(base, matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), q, page, matches.length));
  });

  // Modern: infinite scroll and filter fetch rows here.
  t.get('/rows', (req, res) => {
    const { world } = ctx(req);
    const matches = search(world.orders, one(req.query.q));
    const offset = Math.max(0, Number(one(req.query.offset)) || 0);
    const rows = matches.slice(offset, offset + PAGE_SIZE);
    res.set({
      'x-count': String(rows.length),
      'x-total': String(matches.length),
      'x-done': offset + rows.length >= matches.length ? '1' : '0',
    });
    res.type('html').send(modern.rows(rows));
  });

  // Classic: detail, confirm pages and form posts.
  t.get('/orders/:orderId', (req, res) => {
    const { world, base, layout: variant } = ctx(req);
    const o = find(world, req.params.orderId as string);
    if (!o) return void res.status(404).send('No such order');
    if (variant === 'modern') return void res.redirect(`${base}/orders?open=${o.id}`);
    res.type('html').send(classic.detail(base, o));
  });

  function confirmPage(question: (o: Order, line: number) => string, action: (line: number) => string, label: string) {
    return (req: Request, res: Response) => {
      const { world, base } = ctx(req);
      const o = find(world, req.params.orderId as string);
      if (!o) return void res.status(404).send('No such order');
      const line = Number(req.params.line ?? -1);
      res.type('html').send(classic.confirm(base, o, question(o, line), action(line), label));
    };
  }
  t.get(
    '/orders/:orderId/hold',
    confirmPage(
      (o) => `Put order ${o.id} (${o.customer}) on hold?`,
      () => 'hold',
      'Put on hold',
    ),
  );
  t.get(
    '/orders/:orderId/release',
    confirmPage(
      (o) => `Release the hold on order ${o.id}?`,
      () => 'release',
      'Release hold',
    ),
  );
  t.get(
    '/orders/:orderId/lines/:line/refund',
    confirmPage(
      (o, i) => `Refund ${o.lines[i]?.item} on order ${o.id}?`,
      (i) => `lines/${i}/refund`,
      'Confirm refund',
    ),
  );
  t.get('/orders/:orderId/address', (req, res) => {
    const { world, base } = ctx(req);
    const o = find(world, req.params.orderId as string);
    if (!o) return void res.status(404).send('No such order');
    res.type('html').send(classic.addressForm(base, o));
  });

  function classicAction(apply: (w: World, o: Order, req: Request) => void) {
    return (req: Request, res: Response) => {
      const { world, base } = ctx(req);
      const o = find(world, req.params.orderId as string);
      if (!o) return void res.status(404).send('No such order');
      try {
        apply(world, o, req);
      } catch (err) {
        return void res
          .status(400)
          .type('html')
          .send(classic.addressForm(base, o, (err as Error).message));
      }
      res.redirect(303, `${base}/orders/${o.id}`);
    };
  }
  t.post(
    '/orders/:orderId/hold',
    classicAction((w, o) => hold(w, o)),
  );
  t.post(
    '/orders/:orderId/release',
    classicAction((w, o) => unhold(w, o)),
  );
  t.post(
    '/orders/:orderId/lines/:line/refund',
    classicAction((w, o, req) => setRefund(w, o, Number(req.params.line), true)),
  );
  t.post(
    '/orders/:orderId/address',
    classicAction((w, o, req) => setAddress(w, o, { line1: one(req.body.line1), city: one(req.body.city), pin: one(req.body.pin) })),
  );

  // Modern: JSON actions that apply immediately and return an undo.
  t.post('/api/orders/:orderId/:act', (req, res) => {
    const { world } = ctx(req);
    const o = find(world, req.params.orderId as string);
    if (!o) return void res.status(404).json({ error: 'No such order' });
    const line = Number(one(req.body.line));
    try {
      switch (req.params.act) {
        case 'hold':
          hold(world, o);
          return void res.json({ message: `${o.id} put on hold`, undo: { act: 'release', order: o.id } });
        case 'release':
          unhold(world, o);
          return void res.json({ message: `Hold released on ${o.id}`, undo: { act: 'hold', order: o.id } });
        case 'refund':
          setRefund(world, o, line, true);
          return void res.json({ message: `Refunded ${o.lines[line]?.item}`, undo: { act: 'unrefund', order: o.id, line } });
        case 'unrefund':
          setRefund(world, o, line, false);
          return void res.json({ message: 'Refund undone' });
        case 'address':
          setAddress(world, o, { line1: one(req.body.line1), city: one(req.body.city), pin: one(req.body.pin) });
          return void res.json({ message: `Address updated on ${o.id}` });
        default:
          return void res.status(404).json({ error: 'Unknown action' });
      }
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  return app;
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000);
  const publicUrl = process.env.PUBLIC_URL ?? process.env.RENDER_EXTERNAL_URL ?? `http://localhost:${port}`;
  const token = process.env.AGENTSPLIT_TOKEN;
  if (!token) throw new Error('Set AGENTSPLIT_TOKEN (shared secret for the runner).');
  const flag = process.env.AGENTSPLIT_FLAG ?? FLAGS.layout;
  const others = Object.values(FLAGS).filter((f) => f !== flag);
  // Flagsmith decides both flags. Without credentials (local dev) the experiment flag alternates.
  const conn = connectionFromEnv();
  const assigner: Assigner = conn
    ? new FlagsmithAssigner(connectFlagsmith(conn), { fallback: FALLBACK[flag], read: others, traits: { client_type: 'agent' } })
    : new FixedAssigner((process.env.AGENTSPLIT_FIXED_VARIANTS ?? (flag === FLAGS.layout ? 'classic,modern' : 'off,on')).split(','));
  console.log(conn ? `Flagsmith: ${conn.apiUrl}` : 'Flagsmith not configured: alternating variants locally');
  createConsoleApp({ token, publicUrl, assigner, flag }).listen(port, () =>
    console.log(`Ledgerline Ops on ${publicUrl} (experiment flag ${flag})`),
  );
}
