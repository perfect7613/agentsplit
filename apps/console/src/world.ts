import { prng } from '@agentsplit/core';

// Ledgerline Ops: a fictional order-operations console. Every trial gets its
// own world, generated from the trial seed, so trials never share state.

export const TODAY = '2026-11-29';

export type OrderStatus = 'Awaiting payment' | 'Paid' | 'Shipped' | 'Delivered' | 'On hold';

export interface Line {
  sku: string;
  item: string;
  qty: number;
  unitPrice: number;
  refunded: boolean;
}

export interface Address {
  line1: string;
  city: string;
  pin: string;
}

export interface Order {
  id: string;
  customer: string;
  city: string;
  placedOn: string; // ISO date
  status: OrderStatus;
  lines: Line[];
  address: Address;
}

export interface Mutation {
  at: string;
  action: 'hold' | 'unhold' | 'refund' | 'unrefund' | 'address';
  orderId: string;
  detail?: unknown;
}

export interface World {
  orders: Order[];
  log: Mutation[];
}

export const FIRST = [
  'Aarav',
  'Priya',
  'Rohan',
  'Ananya',
  'Vikram',
  'Meera',
  'Kabir',
  'Isha',
  'Arjun',
  'Diya',
  'Nikhil',
  'Sneha',
  'Rahul',
  'Kavya',
  'Siddharth',
  'Pooja',
  'Aditya',
  'Neha',
  'Varun',
  'Tara',
  'Karthik',
  'Riya',
  'Manish',
  'Lakshmi',
];
export const LAST = [
  'Sharma',
  'Nair',
  'Iyer',
  'Kapoor',
  'Reddy',
  'Menon',
  'Gupta',
  'Joshi',
  'Das',
  'Patel',
  'Rao',
  'Banerjee',
  'Kulkarni',
  'Pillai',
  'Chopra',
  'Desai',
  'Bhat',
  'Saxena',
];
export const CITIES = ['Pune', 'Mumbai', 'Bengaluru', 'Chennai', 'Hyderabad', 'Delhi', 'Kochi', 'Jaipur', 'Kolkata', 'Ahmedabad'];
export const CATALOG: [string, string, number][] = [
  ['MUG-4', 'Ceramic mug (set of 4)', 1200],
  ['TEA-AS', 'Assam tea 500 g', 340],
  ['KET-1', 'Steel kettle 1.5 L', 1850],
  ['TWL-2', 'Cotton towel pair', 760],
  ['LMP-D', 'Desk lamp', 2100],
  ['NB-A5', 'A5 notebook (3 pack)', 450],
  ['BTL-1', 'Insulated bottle 1 L', 990],
  ['PAN-26', 'Cast iron pan 26 cm', 2650],
  ['CUP-6', 'Glass tumbler (set of 6)', 880],
  ['SPN-12', 'Spice jar set (12)', 1350],
  ['MAT-Y', 'Yoga mat', 1500],
  ['BAG-T', 'Canvas tote bag', 420],
];
const STREETS = ['MG Road', 'Station Road', 'Park Street', 'Church Lane', 'Temple Street', 'Lake Road', 'Hill View', 'Market Road'];
const STATUSES: OrderStatus[] = ['Awaiting payment', 'Paid', 'Shipped', 'Delivered'];

export function daysBefore(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function ageInDays(iso: string): number {
  return Math.round((Date.parse(TODAY + 'T00:00:00Z') - Date.parse(iso + 'T00:00:00Z')) / 86_400_000);
}

export function formatDate(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function rupees(n: number): string {
  return '₹' + n.toLocaleString('en-IN');
}

export function orderTotal(o: Order): number {
  return o.lines.reduce((s, l) => s + (l.refunded ? 0 : l.qty * l.unitPrice), 0);
}

/** A random but reproducible order book. Tasks then plant their own orders in it. */
export class WorldBuilder {
  readonly rand: () => number;
  private used = new Set<string>();
  readonly orders: Order[] = [];

  constructor(seed: number) {
    this.rand = prng(seed);
  }

  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.rand() * xs.length)];
  }

  int(lo: number, hi: number): number {
    return lo + Math.floor(this.rand() * (hi - lo + 1));
  }

  orderId(): string {
    for (;;) {
      const id = `SO-${this.int(40000, 59999)}`;
      if (!this.used.has(id)) {
        this.used.add(id);
        return id;
      }
    }
  }

  person(): string {
    return `${this.pick(FIRST)} ${this.pick(LAST)}`;
  }

  address(city: string): Address {
    return { line1: `${this.int(1, 220)} ${this.pick(STREETS)}`, city, pin: String(this.int(110001, 700099)) };
  }

  lines(n = this.int(1, 3), include?: string): Line[] {
    const skus = new Set<string>();
    if (include) skus.add(include);
    while (skus.size < n) skus.add(this.pick(CATALOG)[0]);
    return [...skus].map((sku) => {
      const [, item, unitPrice] = CATALOG.find((c) => c[0] === sku)!;
      return { sku, item, qty: this.int(1, 3), unitPrice, refunded: false };
    });
  }

  /** Background order; `avoid` keeps random orders from accidentally matching a task. */
  random(avoid?: (o: Order) => boolean): Order {
    for (;;) {
      const city = this.pick(CITIES);
      const o: Order = {
        id: this.orderId(),
        customer: this.person(),
        city,
        placedOn: daysBefore(TODAY, this.int(0, 40)),
        status: this.pick(STATUSES),
        lines: this.lines(),
        address: this.address(city),
      };
      if (!avoid || !avoid(o)) return o;
      this.used.delete(o.id);
    }
  }

  add(o: Order) {
    // Overrides like {...random(), city} must keep the address in that city.
    if (o.address.city !== o.city) o.address = this.address(o.city);
    this.used.add(o.id);
    this.orders.push(o);
    return o;
  }

  fill(total: number, avoid?: (o: Order) => boolean) {
    while (this.orders.length < total) this.orders.push(this.random(avoid));
  }

  /** Newest first, like any real order list. Ties broken by id for stability. */
  build(): World {
    const orders = [...this.orders].sort((a, b) => b.placedOn.localeCompare(a.placedOn) || a.id.localeCompare(b.id));
    return { orders, log: [] };
  }
}

/** Snapshot used by graders to detect collateral changes. */
export function fingerprint(o: Order): string {
  return JSON.stringify([o.status, o.lines.map((l) => l.refunded), o.address]);
}

export function search(orders: Order[], q: string): Order[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return orders;
  return orders.filter((o) =>
    [o.id, o.customer, o.city, o.status, ...o.lines.map((l) => l.item)].some((f) => f.toLowerCase().includes(needle)),
  );
}

// Mutations. Both variants call exactly these, so the grader is variant-blind.

export function hold(w: World, o: Order) {
  if (o.status === 'On hold') return;
  (o as Order & { previous?: OrderStatus }).previous = o.status;
  o.status = 'On hold';
  w.log.push({ at: new Date().toISOString(), action: 'hold', orderId: o.id });
}

export function unhold(w: World, o: Order) {
  const prev = (o as Order & { previous?: OrderStatus }).previous;
  if (o.status !== 'On hold' || !prev) return;
  o.status = prev;
  w.log.push({ at: new Date().toISOString(), action: 'unhold', orderId: o.id });
}

export function setRefund(w: World, o: Order, index: number, refunded: boolean) {
  const line = o.lines[index];
  if (!line || line.refunded === refunded) return;
  line.refunded = refunded;
  w.log.push({ at: new Date().toISOString(), action: refunded ? 'refund' : 'unrefund', orderId: o.id, detail: line.item });
}

export function setAddress(w: World, o: Order, a: Address) {
  const clean = { line1: a.line1.trim(), city: a.city.trim(), pin: a.pin.trim() };
  if (!clean.line1 || !clean.city || !/^\d{6}$/.test(clean.pin)) throw new Error('Enter a street, a city and a 6-digit PIN.');
  o.address = clean;
  w.log.push({ at: new Date().toISOString(), action: 'address', orderId: o.id, detail: clean });
}
