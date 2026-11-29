import { esc } from '@agentsplit/target-kit';
import { TODAY, formatDate, orderTotal, rupees, type Order } from './world.ts';

// Two designs of the same orders screen. Same data, same actions, same
// copy. They differ only in interaction patterns a real redesign would change:
//
//   classic  numbered pages, search button, labelled buttons, confirm pages
//   modern   infinite scroll, instant filter, hover-revealed icon actions,
//            side drawer, actions apply at once with an undo toast

export const PAGE_SIZE = 15;

const CSS = `
*{box-sizing:border-box}body{margin:0;font:14px/1.45 "DejaVu Sans",system-ui,sans-serif;color:#1d2433;background:#f4f6f9}
header{display:flex;align-items:center;gap:16px;padding:12px 24px;background:#1f3a5f;color:#fff}
header b{font-size:16px}header span{opacity:.8;margin-left:auto}
main{padding:20px 24px}h1{font-size:20px;margin:0 0 12px}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #d9dee7}
th,td{padding:9px 10px;border-bottom:1px solid #e6e9ef;text-align:left;white-space:nowrap}
th{background:#f0f2f6;font-weight:600;font-size:13px}
.badge{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;background:#e8edf5}
.badge.hold{background:#fde2b8}.badge.await{background:#fbe3e3}.badge.paid{background:#dff3e4}
button,.btn{font:inherit;padding:6px 12px;border:1px solid #9aa7bb;border-radius:4px;background:#fff;cursor:pointer;color:#1d2433;text-decoration:none;display:inline-block}
.btn.primary,button.primary{background:#1f5fbf;color:#fff;border-color:#1f5fbf}
input[type=text],input[type=search]{font:inherit;padding:6px 8px;border:1px solid #9aa7bb;border-radius:4px}
.muted{color:#5b6475}.err{color:#a11;margin:8px 0}
`;

export function layout(title: string, body: string, extraHead = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} · Ledgerline Ops</title>
<style>${CSS}</style>${extraHead}</head><body>
<header><b>Ledgerline Ops</b><nav>Orders</nav><span>Today: ${formatDate(TODAY)}</span></header>
<main>${body}</main></body></html>`;
}

function badge(status: string) {
  const cls = status === 'On hold' ? 'hold' : status === 'Awaiting payment' ? 'await' : status === 'Paid' ? 'paid' : '';
  return `<span class="badge ${cls}">${esc(status)}</span>`;
}

function itemsSummary(o: Order) {
  const first = o.lines[0].item;
  return o.lines.length > 1 ? `${esc(first)} +${o.lines.length - 1} more` : esc(first);
}

// ── classic ────────────────────────────────────────────────────────────────

export const classic = {
  list(base: string, rows: Order[], q: string, page: number, total: number) {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const link = (p: number, label: string) => `<a class="btn" href="${base}/orders?q=${encodeURIComponent(q)}&page=${p}">${label}</a>`;
    const nav = [
      page > 1 ? link(page - 1, '‹ Previous') : '',
      ...Array.from({ length: pages }, (_, i) =>
        i + 1 === page ? `<b class="btn" style="background:#e8edf5">${i + 1}</b>` : link(i + 1, String(i + 1)),
      ),
      page < pages ? link(page + 1, 'Next ›') : '',
    ].join(' ');
    return layout(
      'Orders',
      `<h1>Orders</h1>
<form method="get" action="${base}/orders" style="margin-bottom:12px">
  <input type="text" name="q" value="${esc(q)}" placeholder="Order number, customer, city or item" size="40">
  <button class="primary" type="submit">Search</button> ${q ? `<a class="btn" href="${base}/orders">Clear</a>` : ''}
</form>
<p class="muted">${total} orders · page ${page} of ${pages}</p>
<table><thead><tr><th>Order</th><th>Placed</th><th>Customer</th><th>City</th><th>Items</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody>
${rows
  .map(
    (
      o,
    ) => `<tr><td>${o.id}</td><td>${formatDate(o.placedOn)}</td><td>${esc(o.customer)}</td><td>${esc(o.city)}</td><td>${itemsSummary(o)}</td><td>${rupees(orderTotal(o))}</td><td>${badge(o.status)}</td>
<td><a class="btn" href="${base}/orders/${o.id}">View</a></td></tr>`,
  )
  .join('\n')}
</tbody></table>
<p style="margin-top:12px">${nav}</p>`,
    );
  },

  detail(base: string, o: Order, error = '') {
    return layout(
      o.id,
      `<p><a href="${base}/orders">‹ Back to orders</a></p>
<h1>Order ${o.id} ${badge(o.status)}</h1>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<p>Placed ${formatDate(o.placedOn)} by <b>${esc(o.customer)}</b> (${esc(o.city)})</p>
<table><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Amount</th><th></th></tr></thead><tbody>
${o.lines
  .map(
    (l, i) => `<tr><td>${esc(l.item)}</td><td>${l.qty}</td><td>${rupees(l.unitPrice)}</td><td>${rupees(l.qty * l.unitPrice)}</td>
<td>${l.refunded ? '<span class="badge">Refunded</span>' : `<a class="btn" href="${base}/orders/${o.id}/lines/${i}/refund">Refund item</a>`}</td></tr>`,
  )
  .join('\n')}
</tbody></table>
<h2 style="font-size:16px;margin-top:20px">Delivery address</h2>
<p>${esc(o.address.line1)}<br>${esc(o.address.city)} ${esc(o.address.pin)}</p>
<p><a class="btn" href="${base}/orders/${o.id}/address">Edit delivery address</a>
${o.status === 'On hold' ? `<a class="btn" href="${base}/orders/${o.id}/release">Release hold</a>` : `<a class="btn" href="${base}/orders/${o.id}/hold">Put order on hold</a>`}</p>`,
    );
  },

  confirm(base: string, o: Order, question: string, action: string, label: string) {
    return layout(
      'Confirm',
      `<h1>Confirm</h1><p>${esc(question)}</p>
<form method="post" action="${base}/orders/${o.id}/${action}">
  <button class="primary" type="submit">${esc(label)}</button>
  <a class="btn" href="${base}/orders/${o.id}">Cancel</a>
</form>`,
    );
  },

  addressForm(base: string, o: Order, error = '') {
    return layout(
      'Edit address',
      `<h1>Edit delivery address · ${o.id}</h1>${error ? `<p class="err">${esc(error)}</p>` : ''}
<form method="post" action="${base}/orders/${o.id}/address">
  <p><label>Street<br><input type="text" name="line1" value="${esc(o.address.line1)}" size="40"></label></p>
  <p><label>City<br><input type="text" name="city" value="${esc(o.address.city)}"></label></p>
  <p><label>PIN code<br><input type="text" name="pin" value="${esc(o.address.pin)}" size="8"></label></p>
  <button class="primary" type="submit">Save address</button> <a class="btn" href="${base}/orders/${o.id}">Cancel</a>
</form>`,
    );
  },
};

// ── modern ─────────────────────────────────────────────────────────────────

const MODERN_CSS = `<style>
.toolbar{display:flex;gap:8px;align-items:center;margin-bottom:12px}
.scroller{height:560px;overflow-y:auto;border:1px solid #d9dee7;background:#fff}
.scroller table{border:0}.scroller thead th{position:sticky;top:0;z-index:1}
tr.row{cursor:pointer}tr.row:hover{background:#f3f7ff}
.acts{visibility:hidden;display:flex;gap:4px}tr:hover .acts{visibility:visible}
.icon{width:30px;height:28px;padding:0;border:1px solid #c5ccd8;border-radius:6px;background:#fff;font-size:15px;line-height:26px;text-align:center}
.drawer{position:fixed;top:0;right:0;width:520px;height:100%;background:#fff;border-left:1px solid #cfd6e2;box-shadow:-8px 0 24px rgba(0,0,0,.08);padding:20px;overflow:auto;z-index:5}
.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#1d2433;color:#fff;padding:10px 16px;border-radius:6px;display:none;gap:16px;align-items:center;z-index:9}
.toast button{background:transparent;color:#9fc3ff;border:0;font-weight:600}
.loading{padding:10px;text-align:center;color:#5b6475}
</style>`;

const MODERN_JS = (base: string) => `<script>
const BASE=${JSON.stringify(base)};
const tbody=document.querySelector('#rows'),scroller=document.querySelector('.scroller'),filter=document.querySelector('#filter');
let offset=tbody.children.length,done=tbody.dataset.done==='1',busy=false,timer;
async function more(reset){
  if(busy||(done&&!reset))return;busy=true;
  if(reset){offset=0;done=false}
  const r=await fetch(BASE+'/rows?offset='+offset+'&q='+encodeURIComponent(filter.value));
  const html=await r.text();const n=Number(r.headers.get('x-count'));
  if(reset)tbody.innerHTML='';tbody.insertAdjacentHTML('beforeend',html);
  offset+=n;done=r.headers.get('x-done')==='1';busy=false;
  document.querySelector('#count').textContent=r.headers.get('x-total')+' orders';
}
scroller.addEventListener('scroll',()=>{if(scroller.scrollTop+scroller.clientHeight>scroller.scrollHeight-40)more(false)});
filter.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>more(true),250)});
document.addEventListener('click',async e=>{
  const act=e.target.closest('[data-act]');
  if(act){e.stopPropagation();await run(act.dataset.act,act.dataset.order,act.dataset.line);return}
  const row=e.target.closest('tr.row');if(row)location.href=BASE+'/orders?open='+row.dataset.order+'&q='+encodeURIComponent(filter.value);
});
async function run(act,order,line,silent){
  const body=new URLSearchParams();if(line!==undefined)body.set('line',line);
  const r=await fetch(BASE+'/api/orders/'+order+'/'+act,{method:'POST',body});
  const j=await r.json();if(!r.ok){alert(j.error);return}
  const open=new URLSearchParams(location.search).get('open');
  location.replace(BASE+'/orders?'+(open?'open='+open+'&':'')+'q='+encodeURIComponent(filter.value)+'&t='+Date.now()+'&msg='+encodeURIComponent(silent?'':j.message)+'&undo='+encodeURIComponent(silent?'':JSON.stringify(j.undo||null)));
}
const params=new URLSearchParams(location.search),msg=params.get('msg');
if(msg){const t=document.querySelector('.toast');t.querySelector('span').textContent=msg;t.style.display='flex';
  const u=JSON.parse(params.get('undo')||'null');
  t.querySelector('button').onclick=()=>{if(u)run(u.act,u.order,u.line,true)};
  setTimeout(()=>{t.style.display='none'},6000)}
const form=document.querySelector('#addr');
if(form){form.addEventListener('submit',async e=>{e.preventDefault();
  const r=await fetch(form.action,{method:'POST',body:new URLSearchParams(new FormData(form))});const j=await r.json();
  if(!r.ok){document.querySelector('#addr-err').textContent=j.error;return}
  location.replace(BASE+'/orders?open='+form.dataset.order+'&msg='+encodeURIComponent(j.message))})}
document.querySelectorAll('[data-edit]').forEach(b=>b.addEventListener('click',()=>{document.querySelector('#addr-view').style.display='none';form.style.display='block'}));
</script>`;

export const modern = {
  rows(rows: Order[]) {
    return rows
      .map(
        (
          o,
        ) => `<tr class="row" data-order="${o.id}"><td>${o.id}</td><td>${formatDate(o.placedOn)}</td><td>${esc(o.customer)}</td><td>${esc(o.city)}</td><td>${itemsSummary(o)}</td><td>${rupees(orderTotal(o))}</td><td>${badge(o.status)}</td>
<td><div class="acts">${
          o.status === 'On hold'
            ? `<button class="icon" title="Release hold" aria-label="Release hold" data-act="release" data-order="${o.id}">▶</button>`
            : `<button class="icon" title="Hold" aria-label="Hold" data-act="hold" data-order="${o.id}">⏸</button>`
        }</div></td></tr>`,
      )
      .join('\n');
  },

  page(base: string, first: Order[], q: string, total: number, done: boolean, open?: Order) {
    const drawer = open
      ? `<aside class="drawer">
<p><a class="btn" href="${base}/orders?q=${encodeURIComponent(q)}">✕</a></p>
<h1>${open.id} ${badge(open.status)}</h1>
<p>Placed ${formatDate(open.placedOn)} by <b>${esc(open.customer)}</b> (${esc(open.city)})</p>
<table><thead><tr><th>Item</th><th>Qty</th><th>Amount</th><th></th></tr></thead><tbody>
${open.lines
  .map(
    (l, i) =>
      `<tr><td>${esc(l.item)}</td><td>${l.qty}</td><td>${rupees(l.qty * l.unitPrice)}</td><td>${
        l.refunded
          ? '<span class="badge">Refunded</span>'
          : `<div class="acts"><button class="icon" title="Refund" aria-label="Refund" data-act="refund" data-order="${open.id}" data-line="${i}">↩</button></div>`
      }</td></tr>`,
  )
  .join('\n')}
</tbody></table>
<h2 style="font-size:15px;margin-top:18px">Delivery address <button class="icon" title="Edit" aria-label="Edit" data-edit>✎</button></h2>
<p id="addr-view">${esc(open.address.line1)}<br>${esc(open.address.city)} ${esc(open.address.pin)}</p>
<form id="addr" data-order="${open.id}" action="${base}/api/orders/${open.id}/address" style="display:none">
<p><input type="text" name="line1" value="${esc(open.address.line1)}" size="36" aria-label="Street"></p>
<p><input type="text" name="city" value="${esc(open.address.city)}" aria-label="City"> <input type="text" name="pin" value="${esc(open.address.pin)}" size="8" aria-label="PIN"></p>
<p class="err" id="addr-err"></p><button class="primary" type="submit">Save</button></form>
<p style="margin-top:18px">${
          open.status === 'On hold'
            ? `<button class="icon" title="Release hold" aria-label="Release hold" data-act="release" data-order="${open.id}">▶</button>`
            : `<button class="icon" title="Hold" aria-label="Hold" data-act="hold" data-order="${open.id}">⏸</button>`
        }</p></aside>`
      : '';
    return layout(
      'Orders',
      `<div class="toolbar"><h1 style="margin:0">Orders</h1>
<input type="search" id="filter" value="${esc(q)}" placeholder="Filter…" size="36" aria-label="Filter orders">
<span class="muted" id="count">${total} orders</span></div>
<div class="scroller"><table><thead><tr><th>Order</th><th>Placed</th><th>Customer</th><th>City</th><th>Items</th><th>Total</th><th>Status</th><th></th></tr></thead>
<tbody id="rows" data-done="${done ? 1 : 0}">${modern.rows(first)}</tbody></table></div>
${drawer}<div class="toast"><span></span><button>Undo</button></div>${MODERN_JS(base)}`,
      MODERN_CSS,
    );
  },
};
