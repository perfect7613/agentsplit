// Second AgentSplit target, to show reuse: a tiny grocery shop with its own
// flag and its own task. The runner, desktops, Flagsmith wiring and reports
// are unchanged; this file is the whole adapter.

import express from 'express';
import { prng, type Check } from '@agentsplit/core';
import { connectFlagsmith, connectionFromEnv, FixedAssigner, FlagsmithAssigner, type Assigner } from '@agentsplit/flagsmith';
import { createTargetKit, esc, type LiveTrial, type TaskDefinition } from '@agentsplit/target-kit';

interface Product {
  id: string;
  name: string;
  sizes: { label: string; grams: number; price: number }[];
}
interface Line {
  productId: string;
  grams: number;
  qty: number;
}
interface Shop {
  products: Product[];
  cart: Line[];
  placed: Line[] | null;
}

const PRODUCTS: Product[] = [
  {
    id: 'assam',
    name: 'Assam tea',
    sizes: [
      { label: '250 g', grams: 250, price: 180 },
      { label: '500 g', grams: 500, price: 340 },
      { label: '1 kg', grams: 1000, price: 640 },
    ],
  },
  {
    id: 'darjeeling',
    name: 'Darjeeling tea',
    sizes: [
      { label: '250 g', grams: 250, price: 260 },
      { label: '500 g', grams: 500, price: 490 },
    ],
  },
  {
    id: 'nilgiri',
    name: 'Nilgiri tea',
    sizes: [
      { label: '500 g', grams: 500, price: 310 },
      { label: '1 kg', grams: 1000, price: 590 },
    ],
  },
  {
    id: 'coffee',
    name: 'Filter coffee',
    sizes: [
      { label: '250 g', grams: 250, price: 220 },
      { label: '500 g', grams: 500, price: 420 },
    ],
  },
  {
    id: 'jaggery',
    name: 'Jaggery powder',
    sizes: [
      { label: '500 g', grams: 500, price: 120 },
      { label: '1 kg', grams: 1000, price: 220 },
    ],
  },
];

interface Key {
  productId: string;
  grams: number;
  qty: number;
}

const buyTea: TaskDefinition<Shop, Key> = {
  id: 'buy-packs',
  generate(seed, difficulty) {
    const rand = prng(seed);
    const pool =
      difficulty === 'hard' ? PRODUCTS.filter((p) => p.sizes.length > 2) : PRODUCTS.filter((p) => p.sizes.some((s) => s.grams === 500));
    const product = pool[Math.floor(rand() * pool.length)];
    const qty = difficulty === 'hard' ? 3 : 2;
    const products = [...PRODUCTS].sort(() => rand() - 0.5);
    return {
      world: { products, cart: [], placed: null },
      key: { productId: product.id, grams: 500, qty },
      instruction: `Buy ${qty} separate 500 g packs of ${product.name} (not one larger pack). Nothing else should be in the order. Place the order when the cart is right.`,
    };
  },
  grade(shop, key): Check[] {
    const lines = shop.placed ?? [];
    const wanted = lines.filter((l) => l.productId === key.productId && l.grams === key.grams).reduce((s, l) => s + l.qty, 0);
    const other = lines.filter((l) => !(l.productId === key.productId && l.grams === key.grams));
    return [
      { name: 'order placed', pass: shop.placed !== null },
      { name: `${key.qty} × 500 g packs`, pass: wanted === key.qty, detail: `got ${wanted}` },
      {
        name: 'nothing else in the order',
        pass: other.length === 0,
        detail: other.map((l) => `${l.productId} ${l.grams} g × ${l.qty}`).join(', ') || undefined,
      },
    ];
  },
  changes: (shop) => ({ cart: shop.cart, placed: shop.placed }),
};

const port = Number(process.env.PORT ?? 3001);
const publicUrl = process.env.PUBLIC_URL ?? process.env.RENDER_EXTERNAL_URL ?? `http://localhost:${port}`;
const token = process.env.AGENTSPLIT_TOKEN;
if (!token) throw new Error('Set AGENTSPLIT_TOKEN');
const conn = connectionFromEnv();
const assigner: Assigner = conn ? new FlagsmithAssigner(connectFlagsmith(conn), 'dropdown') : new FixedAssigner(['dropdown', 'chips']);
const kit = createTargetKit({ flag: 'pack_picker', assign: (f, id) => assigner.assign(f, id), tasks: [buyTea], token, publicUrl });

const app = express();
app.use(kit.router);
app.get('/healthz', (_q, r) => {
  r.json({ ok: true });
});
const t = express.Router({ mergeParams: true });
app.use('/t/:trialId', kit.page, t);
t.use(express.urlencoded({ extended: false }));

const CSS = `body{font:15px/1.5 "DejaVu Sans",sans-serif;margin:0;background:#fbf8f2;color:#2a2418}header{background:#3d5a2a;color:#fff;padding:12px 24px;font-weight:700}
main{display:grid;grid-template-columns:1fr 320px;gap:24px;padding:20px 24px}.card{background:#fff;border:1px solid #e3dccb;border-radius:8px;padding:14px;margin-bottom:12px}
button,select{font:inherit;padding:6px 10px;border:1px solid #a99f86;border-radius:5px;background:#fff}button.go{background:#3d5a2a;color:#fff;border-color:#3d5a2a}
.chips{display:flex;gap:6px;margin:8px 0}.chips input{display:none}.chips label{padding:4px 10px;border:1px solid #a99f86;border-radius:14px;cursor:pointer}.chips input:checked+label{background:#3d5a2a;color:#fff}`;

const page = (trial: LiveTrial) => {
  const shop = trial.world as Shop;
  const base = `/t/${trial.id}`;
  const chips = trial.assignment!.value === 'chips';
  const name = (id: string) => PRODUCTS.find((p) => p.id === id)!.name;
  if (shop.placed)
    return `<!doctype html><title>Order placed</title><style>${CSS}</style><header>FreshBasket</header><main><div class="card"><h2>Thank you, your order is placed.</h2></div></main>`;
  return `<!doctype html><title>FreshBasket</title><style>${CSS}</style><header>FreshBasket</header><main><section>
${shop.products
  .map(
    (p) => `<form class="card" method="post" action="${base}/cart"><b>${esc(p.name)}</b><input type="hidden" name="product" value="${p.id}">
${
  chips
    ? `<div class="chips">${p.sizes.map((s, i) => `<input type="radio" id="${p.id}-${s.grams}" name="grams" value="${s.grams}" ${i === 0 ? 'checked' : ''}><label for="${p.id}-${s.grams}">${s.label} · ₹${s.price}</label>`).join('')}</div>`
    : `<p><select name="grams" aria-label="Pack size">${p.sizes.map((s) => `<option value="${s.grams}">${s.label} · ₹${s.price}</option>`).join('')}</select></p>`
}<button>Add to cart</button></form>`,
  )
  .join('')}
</section><aside class="card"><h3>Cart</h3>${
    shop.cart.length
      ? shop.cart
          .map(
            (l, i) =>
              `<p>${esc(name(l.productId))} ${l.grams >= 1000 ? l.grams / 1000 + ' kg' : l.grams + ' g'} × ${l.qty} <form method="post" action="${base}/cart/${i}/remove" style="display:inline"><button>Remove</button></form></p>`,
          )
          .join('')
      : '<p>Empty</p>'
  }<form method="post" action="${base}/place"><button class="go" ${shop.cart.length ? '' : 'disabled'}>Place order</button></form></aside></main>`;
};

t.get('/', (req, res) => {
  res.type('html').send(page(req.trial!));
});
t.post('/cart', (req, res) => {
  const shop = req.trial!.world as Shop;
  const product = PRODUCTS.find((p) => p.id === req.body.product);
  const grams = Number(req.body.grams);
  if (product && product.sizes.some((s) => s.grams === grams) && !shop.placed) {
    const line = shop.cart.find((l) => l.productId === product.id && l.grams === grams);
    if (line) line.qty += 1;
    else shop.cart.push({ productId: product.id, grams, qty: 1 });
  }
  res.redirect(303, `/t/${req.trial!.id}/`);
});
t.post('/cart/:i/remove', (req, res) => {
  const shop = req.trial!.world as Shop;
  if (!shop.placed) shop.cart.splice(Number(req.params.i), 1);
  res.redirect(303, `/t/${req.trial!.id}/`);
});
t.post('/place', (req, res) => {
  const shop = req.trial!.world as Shop;
  if (!shop.placed && shop.cart.length) shop.placed = shop.cart.map((l) => ({ ...l }));
  res.redirect(303, `/t/${req.trial!.id}/`);
});

app.listen(port, () => console.log(`FreshBasket on ${publicUrl} (flag pack_picker)`));
