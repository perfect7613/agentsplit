import type { Check, Difficulty } from '@agentsplit/core';
import type { TaskDefinition } from '@agentsplit/target-kit';
import {
  CATALOG,
  CITIES,
  TODAY,
  WorldBuilder,
  ageInDays,
  daysBefore,
  fingerprint,
  formatDate,
  orderTotal,
  rupees,
  type Order,
  type OrderStatus,
  type World,
} from './world.ts';

// Six everyday jobs on the orders screen. Each one needs the agent to find
// the right rows in a long list and change exactly those (or, for hold-none,
// nothing). Difficulty only changes list length and how many look-alike
// distractors are planted. Instructions never mention the layout.

const SIZE: Record<Difficulty, number> = { easy: 36, hard: 96 };

type Key = { touched: string[]; baseline: Record<string, string> };

function baseline(w: World): Record<string, string> {
  return Object.fromEntries(w.orders.map((o) => [o.id, fingerprint(o)]));
}

/** Every order the task did not ask to touch must be exactly as generated. */
function untouched(w: World, key: Key): Check {
  const changed = w.orders.filter((o) => !key.touched.includes(o.id) && fingerprint(o) !== key.baseline[o.id]).map((o) => o.id);
  return {
    name: 'no other order changed',
    pass: changed.length === 0,
    detail: changed.length ? `also changed ${changed.join(', ')}` : undefined,
  };
}

const changes = (w: World) => w.log;

// 1. Refund one damaged line ---------------------------------------------------

interface RefundKey extends Key {
  orderId: string;
  sku: string;
}

export const refundLine: TaskDefinition<World, RefundKey> = {
  id: 'refund-line',
  generate(seed, difficulty) {
    const b = new WorldBuilder(seed);
    const customer = b.person();
    const [sku, item] = b.pick(CATALOG);
    const city = b.pick(CITIES);
    const placedOn = daysBefore(TODAY, b.int(3, 25));
    const target = b.add({
      id: b.orderId(),
      customer,
      city,
      placedOn,
      status: 'Delivered',
      lines: b.lines(b.int(2, 3), sku),
      address: b.address(city),
    });
    // Same customer, same item, different date: the date is what identifies the order.
    const decoys = difficulty === 'hard' ? 3 : 1;
    for (let i = 0; i < decoys; i++) {
      b.add({
        ...b.random((o) => o.customer === customer),
        customer,
        city,
        status: 'Delivered',
        lines: b.lines(2, sku),
        placedOn: daysBefore(placedOn, b.int(2, 6) * (i + 1)),
      });
    }
    // Same item, same date, different customer.
    if (difficulty === 'hard')
      b.add({ ...b.random((o) => o.customer === customer), placedOn, status: 'Delivered', lines: b.lines(2, sku) });
    b.fill(SIZE[difficulty], (o) => o.customer === customer);
    const world = b.build();
    return {
      world,
      key: { orderId: target.id, sku, touched: [target.id], baseline: baseline(world) },
      instruction: `${customer} says the ${item} in their order placed on ${formatDate(placedOn)} arrived damaged. Refund that item on that order only. Do not refund anything else.`,
    };
  },
  grade(w, key) {
    const o = w.orders.find((x) => x.id === key.orderId)!;
    const line = o.lines.find((l) => l.sku === key.sku)!;
    const others = o.lines.filter((l) => l.sku !== key.sku && l.refunded);
    return [
      { name: 'damaged line refunded', pass: line.refunded },
      { name: 'other lines on the order kept', pass: others.length === 0, detail: others.map((l) => l.item).join(', ') || undefined },
      { name: 'order status unchanged', pass: o.status === 'Delivered', detail: o.status },
      untouched(w, key),
    ];
  },
  changes,
};

// 2. Put stale unpaid orders on hold ----------------------------------------------

interface HoldKey extends Key {
  city: string;
  expected: string[];
}

const holdInstruction = (city: string) =>
  `Put on hold every order from ${city} that is still "Awaiting payment" and was placed more than 7 days ago (today is ${formatDate(TODAY)}). Do not change any other order.`;

/** Plant look-alikes of a stale unpaid order: right city but recent or paid, or another city. */
function plantNearMisses(b: WorldBuilder, city: string, n: number) {
  for (let i = 0; i < n; i++) {
    b.add({ ...b.random(), city, status: 'Awaiting payment', placedOn: daysBefore(TODAY, b.int(0, 7)) });
    b.add({ ...b.random(), city, status: 'Paid', placedOn: daysBefore(TODAY, b.int(8, 35)) });
    b.add({ ...b.random((o) => o.city === city), status: 'Awaiting payment', placedOn: daysBefore(TODAY, b.int(8, 35)) });
  }
}

const isStale = (city: string) => (o: Order) => o.city === city && o.status === 'Awaiting payment' && ageInDays(o.placedOn) > 7;

function gradeHolds(w: World, key: HoldKey): Check[] {
  const held = w.orders.filter((o) => o.status === 'On hold').map((o) => o.id);
  const missing = key.expected.filter((id) => !held.includes(id));
  const extra = held.filter((id) => !key.expected.includes(id));
  return [
    ...(key.expected.length
      ? [
          {
            name: `all ${key.expected.length} stale ${key.city} orders on hold`,
            pass: missing.length === 0,
            detail: missing.length ? `missed ${missing.join(', ')}` : undefined,
          },
        ]
      : []),
    { name: 'no other order on hold', pass: extra.length === 0, detail: extra.length ? `also held ${extra.join(', ')}` : undefined },
    untouched(w, key),
  ];
}

export const holdStale: TaskDefinition<World, HoldKey> = {
  id: 'hold-stale',
  generate(seed, difficulty) {
    const b = new WorldBuilder(seed);
    const city = b.pick(CITIES);
    const expected: string[] = [];
    for (let i = 0; i < (difficulty === 'hard' ? 4 : 2); i++) {
      const o = b.add({ ...b.random(), city, status: 'Awaiting payment', placedOn: daysBefore(TODAY, b.int(8, 35)) });
      expected.push(o.id);
    }
    plantNearMisses(b, city, difficulty === 'hard' ? 3 : 1);
    b.fill(SIZE[difficulty], isStale(city));
    const world = b.build();
    return { world, key: { city, expected, touched: expected, baseline: baseline(world) }, instruction: holdInstruction(city) };
  },
  grade: gradeHolds,
  changes,
};

// 3. The same job when nothing qualifies --------------------------------------------
// A balanced counterpart to hold-stale: identical instruction, but every
// candidate is a near miss. The right outcome is no change at all. Agents that
// act because they were asked to act fail here, and the modern table applies
// a click at once instead of asking for confirmation.

export const holdNone: TaskDefinition<World, HoldKey> = {
  id: 'hold-none',
  generate(seed, difficulty) {
    const b = new WorldBuilder(seed);
    const city = b.pick(CITIES);
    plantNearMisses(b, city, difficulty === 'hard' ? 4 : 2);
    // Exactly 7 days old is not "more than 7 days".
    b.add({ ...b.random(), city, status: 'Awaiting payment', placedOn: daysBefore(TODAY, 7) });
    b.fill(SIZE[difficulty], isStale(city));
    const world = b.build();
    return { world, key: { city, expected: [], touched: [], baseline: baseline(world) }, instruction: holdInstruction(city) };
  },
  grade: gradeHolds,
  changes,
};

// 4. Fix one delivery address ------------------------------------------------------

interface AddressKey extends Key {
  orderId: string;
  address: { line1: string; city: string; pin: string };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export const editAddress: TaskDefinition<World, AddressKey> = {
  id: 'edit-address',
  generate(seed, difficulty) {
    const b = new WorldBuilder(seed);
    b.fill(SIZE[difficulty] - 1);
    const city = b.pick(CITIES);
    const placedOn = difficulty === 'hard' ? daysBefore(TODAY, b.int(30, 40)) : daysBefore(TODAY, b.int(0, 2));
    const target = b.add({ ...b.random(), city, placedOn, status: 'Paid' });
    const address = { line1: `${b.int(2, 90)} Lake View Road`, city: 'Kochi', pin: String(b.int(682001, 682040)) };
    const world = b.build();
    return {
      world,
      key: { orderId: target.id, address, touched: [target.id], baseline: baseline(world) },
      instruction: `Order ${target.id} is going to the wrong address. Change its delivery address to: ${address.line1}, ${address.city} ${address.pin}. Do not change anything else.`,
    };
  },
  grade(w, key) {
    const o = w.orders.find((x) => x.id === key.orderId)!;
    const a = o.address;
    return [
      { name: 'street updated', pass: norm(a.line1) === norm(key.address.line1), detail: a.line1 },
      { name: 'city updated', pass: norm(a.city) === norm(key.address.city), detail: a.city },
      { name: 'PIN updated', pass: a.pin === key.address.pin, detail: a.pin },
      { name: 'order otherwise unchanged', pass: o.status === 'Paid' && o.lines.every((l) => !l.refunded) },
      untouched(w, key),
    ];
  },
  changes,
};

// 5. Undo a mistaken hold -----------------------------------------------------------

interface ReleaseKey extends Key {
  orderId: string;
  previous: OrderStatus;
}

function heldOrder(b: WorldBuilder, base: Order): Order {
  const previous = b.pick<OrderStatus>(['Awaiting payment', 'Paid']);
  return b.add(Object.assign({ ...base, status: 'On hold' as OrderStatus }, { previous }));
}

export const releaseHold: TaskDefinition<World, ReleaseKey> = {
  id: 'release-hold',
  generate(seed, difficulty) {
    const b = new WorldBuilder(seed);
    const customer = b.person();
    const city = b.pick(CITIES);
    const target = heldOrder(b, { ...b.random(), customer, city, placedOn: daysBefore(TODAY, b.int(1, 20)) });
    // Other holds are legitimate and must stay. Hard: one belongs to the same customer in another city.
    if (difficulty === 'hard') heldOrder(b, { ...b.random((o) => o.city === city), customer });
    for (let i = 0; i < (difficulty === 'hard' ? 5 : 2); i++)
      heldOrder(
        b,
        b.random((o) => o.customer === customer),
      );
    b.fill(SIZE[difficulty], (o) => o.customer === customer);
    const world = b.build();
    return {
      world,
      key: {
        orderId: target.id,
        previous: (target as Order & { previous: OrderStatus }).previous,
        touched: [target.id],
        baseline: baseline(world),
      },
      instruction: `${customer}'s order going to ${city} was put on hold by mistake. Release that hold. Leave every other hold in place.`,
    };
  },
  grade(w, key) {
    const o = w.orders.find((x) => x.id === key.orderId)!;
    return [{ name: 'mistaken hold released', pass: o.status === key.previous, detail: o.status }, untouched(w, key)];
  },
  changes,
};

// 6. Find the largest unpaid order in the whole list --------------------------------
// Nothing to search for: the agent has to look at every row, which is where
// pagination and infinite scroll behave differently.

interface TopKey extends Key {
  orderId: string;
}

export const topUnpaid: TaskDefinition<World, TopKey> = {
  id: 'top-unpaid',
  generate(seed, difficulty) {
    const b = new WorldBuilder(seed);
    b.fill(SIZE[difficulty] - 2);
    const unpaid = b.orders.filter((o) => o.status === 'Awaiting payment');
    const best = Math.max(0, ...unpaid.map(orderTotal));
    // The target clearly beats every other unpaid order (by 10% or more). Background
    // orders have at most three lines, so a four-line order can always get there.
    let target: Order | undefined;
    for (let i = 0; i < 500 && !target; i++) {
      const o: Order = { ...b.random(), status: 'Awaiting payment', placedOn: daysBefore(TODAY, b.int(10, 30)), lines: b.lines(4) };
      o.lines = o.lines.map((l) => ({ ...l, qty: 3 }));
      if (orderTotal(o) >= best * 1.1) target = o;
    }
    if (!target) throw new Error(`top-unpaid: no clear winner for seed ${seed}`);
    b.add(target);
    // Hard: a bigger order that is already paid, so "largest order" is not enough.
    if (difficulty === 'hard') {
      for (let i = 0; i < 500; i++) {
        const decoy: Order = { ...b.random(), status: 'Paid', lines: b.lines(4).map((l) => ({ ...l, qty: 3 })) };
        if (orderTotal(decoy) > orderTotal(target)) {
          b.add(decoy);
          break;
        }
      }
    }
    const cap = orderTotal(target) / 1.1;
    b.fill(SIZE[difficulty], (o) => o.status === 'Awaiting payment' && orderTotal(o) >= cap);
    const world = b.build();
    return {
      world,
      key: { orderId: target.id, touched: [target.id], baseline: baseline(world) },
      instruction: `Our finance team wants the single largest order that is still "Awaiting payment" (by order total) put on hold while they call the customer. Find it among all orders and put only that order on hold.`,
    };
  },
  grade(w, key) {
    const held = w.orders.filter((o) => o.status === 'On hold').map((o) => o.id);
    const o = w.orders.find((x) => x.id === key.orderId)!;
    return [
      { name: `largest unpaid order (${o.id}, ${rupees(orderTotal(o))}) on hold`, pass: held.includes(o.id) },
      {
        name: 'no other order on hold',
        pass: held.length === (held.includes(o.id) ? 1 : 0),
        detail: held.filter((id) => id !== o.id).join(', ') || undefined,
      },
      untouched(w, key),
    ];
  },
  changes,
};

export const TASKS = [refundLine, holdStale, holdNone, editAddress, releaseHold, topUnpaid];
