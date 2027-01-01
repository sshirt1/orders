'use strict';
const P = window.OrderParse, CFG = window.ORD_CONFIG;
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = n => n == null || n === '' ? '' : (n < 0 ? '-' : '') + '$' + Math.abs(Number(n)).toFixed(2);
const day = (s, o) => s ? new Date(s + 'T12:00:00').toLocaleDateString('en-US', o || { weekday: 'short', month: 'short', day: 'numeric' }) : '';
const full = s => day(s, { month: 'short', day: 'numeric', year: 'numeric' });
const sb = window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey) : null;
const S = { user: null, me: null, members: [], orders: [], packages: [], unread: [], mail: [], inbox: '', tab: 'board', q: '', store: '', status: 'active', price: '', sort: 'new', min: '', max: '', queue: [], more: 60, stale: false };
let toastT; const toast = m => { const t = $('#toast'); t.textContent = m; if (t.showPopover) { try { t.hidePopover(); } catch { } t.showPopover(); } t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), Math.max(3200, m.length * 65)); }; // a popover opens on top of any sheet
const friendly = e => !navigator.onLine ? 'You are offline. Try again when you have a connection.' : /duplicate key.*tracking/i.test(e.message) ? 'That tracking number is already saved.' : /duplicate key/i.test(e.message) ? 'That order number is already saved.' : e.message || 'Something went wrong.';
async function must(q) { if (!navigator.onLine) throw new Error('offline'); const { data, error } = await q; if (error) throw error; return data; }

/* ---------- data ---------- */
async function pull(table) {
  const out = [];
  for (let a = 0; ; a += 1000) { const d = await must(sb.from(table).select('*').order('created_at', { ascending: false }).order('id').range(a, a + 999)); out.push(...d); if (d.length < 1000) return out; }
}
const cacheKey = () => 'orders-copy-' + S.user.id;
const savedCopy = () => { try { return JSON.parse(localStorage.getItem(cacheKey())); } catch { return null; } };
const stamp = () => { $('#state').textContent = !S.stale ? '' : navigator.onLine ? 'Saved copy' : 'Offline copy'; badge(); };
async function load() {
  try {
    if (!navigator.onLine) throw new Error('offline');
    if (!(await sb.auth.getSession()).data.session) throw new Error("Couldn't connect. Try again in a moment.");
    const members = await must(sb.from('ord_members').select('*').order('joined_at'));
    S.members = members; S.me = members.find(m => m.user_id === S.user.id) || null;
    if (!S.me) return;
    [S.orders, S.packages, S.unread] = await Promise.all([pull('ord_orders'), pull('ord_packages'), pull('ord_unread')]);
    [S.mail, S.inbox] = await Promise.all([must(sb.from('ord_mail').select('*').order('created_at', { ascending: false }).range(0, 14)), must(sb.from('ord_households').select('inbox').range(0, 0)).then(h => h[0] && h[0].inbox || '')]);
    S.stale = false; S.at = Date.now();
    try { localStorage.setItem(cacheKey(), JSON.stringify({ me: S.me, members, orders: S.orders, packages: S.packages, unread: S.unread, mail: S.mail, inbox: S.inbox })); } catch { }
  } catch (e) {
    const c = savedCopy();
    if (!c) throw e;
    Object.assign(S, c, { stale: true });
  }
  stamp();
}
async function refresh() { await load(); render(); }
// The number on the app's icon: packages marked delivered plus received orders still to confirm
const toConfirm = () => boardGroups().filter(g => g.k === 2 || g.k === 3).reduce((n, g) => n + g.list.length, 0);
function badge() { if (!navigator.setAppBadge || !S.me) return; const n = toConfirm(); (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => { }); }
const orderOf = p => S.orders.find(o => o.id === p.order_id);
const packsOf = o => S.packages.filter(p => p.order_id === o.id).sort((a, b) => a.created_at < b.created_at ? -1 : 1);
const names = () => [...new Set([...S.members.map(m => m.name), ...S.orders.map(o => o.buyer)].filter(Boolean))];
const due = p => p.track_date || p.est_to || p.est_from;
// Only orders from this date on are flagged for missing details. Older ones are kept as they are.
const FLAG_FROM = '2026-12-01';
const flaggable = o => { const p = (o.packages || packsOf(o))[0], d = o.purchase_date || (p && (p.est_to || p.received_at)); return d ? d >= FLAG_FROM : o.source !== 'reminders'; };
// Key pieces: what it is, what it cost, when it was bought and the order number. "ok" means James said there is nothing to add.
const needs = o => {
  if (!o || !flaggable(o) || o.flag === 'canceled') return [];
  const t = new Set(o.todo || []); if (t.has('ok')) return [];
  if (o.total == null) t.add('total'); if (!o.purchase_date) t.add('date'); if (!o.order_number) t.add('number'); if (!(o.items || '').trim()) t.add('items');
  return [...t];
};
const gap = o => o && !o.mismatch_note && flaggable(o) ? P.mismatch(o) : null;
const NEED = { total: 'the price', number: 'the order number', payment: 'how it was paid', items: 'what you bought', date: 'the purchase date', check: 'a quick check, because some of it was unclear', qty: 'a look at the quantities, which were worked out from the subtotal' };

const O_COLS = ['store', 'order_number', 'purchase_date', 'total', 'payments', 'charges', 'mismatch_note', 'title', 'items', 'seller', 'buyer', 'ship_by', 'flag', 'refund_amount', 'return_by', 'notes', 'todo', 'source', 'completed_at'];
const P_COLS = ['order_id', 'label', 'carrier', 'tracking', 'est_from', 'est_to', 'track_date', 'track_deadline', 'status', 'last_event', 'last_event_at', 'received_at'];
const stores = not => [...new Set(S.orders.map(o => o.store))].filter(s => s !== not);
const pick = (o, cols) => Object.fromEntries(cols.filter(k => o[k] !== undefined).map(k => [k, o[k] === '' && k !== 'title' && k !== 'items' && k !== 'notes' && k !== 'label' ? null : o[k]]));
const findSame = o => o.order_number ? S.orders.find(x => x.order_number === o.order_number && P.storeKey(x.store) === P.storeKey(o.store)) : null;
// An order this old has almost certainly arrived, so it goes to history instead of the board
const settle = (o, p) => { const d = p.est_to || p.est_from || p.track_date || o.purchase_date; return !p.received_at && d && P.daysBetween(d, P.today()) > 45 ? { ...p, received_at: d } : p; };

async function saveNew(o, source) {
  const sp = (o.packages || []).map(p => settle(o, p)); if (!o.completed_at && !o.flag && sp.length && sp.every(p => p.received_at && P.daysBetween(p.received_at, P.today()) > 45)) o = { ...o, completed_at: sp.map(p => p.received_at).sort().pop() };
  const row = await must(sb.from('ord_orders').insert({ ...pick(o, O_COLS), store: P.cleanStore(o.store, stores()) || 'Other', source, household_id: S.me.household_id }).select().single());
  try { await must(sb.from('ord_packages').insert((o.packages && o.packages.length ? o.packages : [P.pack({})]).map(p => ({ ...pick(settle(o, p), P_COLS), order_id: row.id, household_id: S.me.household_id })))); }
  catch (e) { await sb.from('ord_orders').delete().eq('id', row.id); throw e; }
  return row;
}
async function saveMerge(old, add) {
  const ch = P.merge(old, add);
  if (Object.keys(ch).length) await must(sb.from('ord_orders').update(ch).eq('id', old.id));
  const { updates, inserts } = P.mergePacks(packsOf(old), add.packages || []);
  for (const [id, u] of updates) await must(sb.from('ord_packages').update(u).eq('id', id));
  for (const a of inserts) await must(sb.from('ord_packages').insert({ ...pick(a, P_COLS), order_id: old.id, household_id: S.me.household_id }));
}

// SpeedX packages look themselves up when the app opens. The server skips any checked in the last 3 hours.
async function autoTrack() {
  const old = Date.now() - 3 * 3600e3, due = S.packages.some(p => { const o = orderOf(p); return p.carrier === 'SpeedX' && p.tracking && !p.received_at && p.status !== 'delivered' && !(o && (o.completed_at || o.flag)) && !(p.checked_at && Date.parse(p.checked_at) > old); });
  if (!due || S.stale) return;
  try { const { data, error } = await sb.functions.invoke('orders-track', { body: {} }); if (error || !data || !data.checked) return; await load(); if (!sheet.open && S.tab === 'board') render(); } catch { /* try again next time */ }
}
async function reread(id) {
  const { data, error } = await sb.functions.invoke('orders-inbox', { body: { reread: id } }); if (error) return toast("Couldn't read it again. Try in a minute.");
  await refresh(); toast({ unread: "Still can't read this one.", held: 'Still held. Add the sender under More, People.', unmatched: 'Still no order that fits for sure.' }[data.result] || 'Done');
}
// One button for everything: new emails already filed, edits from the other phone, and every open SpeedX package
async function checkAll() {
  S.busy = true; render();
  let r = null, bad = false; try { const x = await sb.functions.invoke('orders-track', { body: { all: true } }); bad = !!x.error; r = x.data; } catch { bad = true; }
  S.busy = false; try { await refresh(); } catch (e) { render(); return toast(friendly(e)); }
  toast(bad || (r && r.failed && !r.checked) ? "Your list is up to date, but SpeedX couldn't be reached." : r && r.changed ? `${r.changed} package${r.changed === 1 ? ' has' : 's have'} news` : 'Everything is up to date');
}
async function trackNow(id) {
  const { data, error } = await sb.functions.invoke('orders-track', { body: { id } }); if (error) throw error;
  if (data.checked) await refresh(); return data;
}

/* ---------- board ---------- */
function boardGroups() {
  const T = P.today(), G = new Map(), put = (k, title, sub, p, cls) => { if (!G.has(k)) G.set(k, { k, title, sub, cls, list: [] }); G.get(k).list.push(p); };
  for (const p of S.packages) {
    const o = orderOf(p); if (o && o.flag === 'canceled') continue;
    if (p.received_at) continue;
    if (o && o.completed_at) continue;
    if (!o && !p.label) { put(1, 'Unmatched packages', 'Choose an order, or name it', p); continue; }
    if (o && o.flag) continue;
    const d = due(p), n = d ? P.daysBetween(T, d) : null;
    if (p.status === 'delivered') put(2, 'Delivered', 'Check these off when you have them', p, 'good');
    else if (n != null && n < 0) put(0, 'Needs attention', '', { ...p, why: `Expected ${day(d)}` }, 'alert');
    else if (n == null && o && o.ship_by && p.status === 'ordered' && P.daysBetween(T, o.ship_by) < 0) put(0, 'Needs attention', '', { ...p, why: `Should have shipped by ${day(o.ship_by)}` }, 'alert');
    else if (p.status === 'out' || n === 0) put(10, 'Today', day(T), p, 'today');
    else if (n != null && n <= 7) put(10 + n, n === 1 ? 'Tomorrow' : day(d, { weekday: 'long' }), n === 1 ? day(d) : `${day(d, { month: 'short', day: 'numeric' })}, in ${n} days`, p);
    else if (n != null) put(20, 'Later', 'More than a week away', p);
    else if (p.status === 'shipped') put(21, 'On the way', 'No date yet', p);
    else put(22, 'Waiting to ship', o && o.store === 'Vinted' ? 'Add tracking when you get it' : 'No date yet', p);
  }
  for (const o of S.orders) if (o.flag === 'issue' || o.flag === 'refund') {
    const p = packsOf(o)[0] || { id: '', order_id: o.id };
    put(0, 'Needs attention', '', { ...p, why: o.flag === 'refund' ? 'Awaiting refund' + (o.refund_amount ? ' of ' + usd(o.refund_amount) : '') : 'Problem with this order', noGot: true }, 'alert');
  }
  for (const o of S.orders) if (needs(o).length) put(4, 'Missing details', '', { ...(packsOf(o)[0] || { id: '', status: 'ordered' }), order_id: o.id, miss: true }, 'alert');
  for (const o of S.orders) if (orderState(o) === 'received') put(3, 'Received', 'Is everything OK with these?', { ...packsOf(o)[0], confirm: true });
  const out = [...G.values()].sort((a, b) => a.k - b.k);
  out.forEach(g => { g.key = 'board-' + (g.k > 9 && g.k < 20 ? P.addDays(T, g.k - 10) : g.k); });
  out.forEach(g => g.list.sort((a, b) => (due(a) || '9') < (due(b) || '9') ? -1 : 1));
  return out;
}
// Shipped, but the email had no tracking number. Amazon and Walmart deliver much of their own, so those don't ask.
const wantsNumber = p => { const o = orderOf(p); return !!(o && !p.tracking && !p.track_skip && !p.received_at && (p.status === 'shipped' || p.status === 'out') && !/^(Amazon|Walmart)$/.test(o.store)); };
// Every section folds. What is open is remembered on this device.
const folds = (() => { try { return JSON.parse(localStorage.getItem('orders-folds')) || {}; } catch { return {}; } })();
const fold = (key, title, sub, body, { shut = false, cls = '', count = '' } = {}) => `<details class="sec ${cls}" data-fold="${esc(key)}" ${(folds[key] ?? !shut) ? 'open' : ''}><summary><span class="st">${esc(title)}</span>${sub ? `<span class="ss">${esc(sub)}</span>` : ''}${count !== '' ? `<span class="sc">${count}</span>` : ''}</summary>${body}</details>`;
// A letter tile per store, always the same color for the same store
const HUES = { Vinted: 184, Amazon: 32, Walmart: 214, Target: 2, eBay: 262, Etsy: 18, Walgreens: 352, Costco: 222 };
// Where each store's own website icon comes from. Any store not listed, or with only a blurry icon, keeps its letter.
const SITES = { vinted: 'vinted.com', amazon: 'amazon.com', walmart: 'walmart.com', temu: 'temu.com', shutterfly: 'shutterfly.com', bestbuy: 'bestbuy.com', kohls: 'kohls.com', target: 'target.com', charlestyrwhitt: 'charlestyrwhitt.com', bedbathbeyond: 'bedbathandbeyond.com', walgreens: 'walgreens.com', dickssportinggoods: 'dickssportinggoods.com', macys: 'macys.com', officedepot: 'officedepot.com', meh: 'meh.com', woot: 'woot.com', homedepot: 'homedepot.com', fanatics: 'fanatics.com', staples: 'staples.com', etsy: 'etsy.com', thredup: 'thredup.com', google: 'google.com', verizon: 'verizon.com', bananarepublic: 'bananarepublic.com', crocs: 'crocs.com', brooks: 'brooksrunning.com', stickermule: 'stickermule.com', bh: 'bhphotovideo.com', lids: 'lids.com', quill: 'quill.com', gap: 'gap.com', oldnavy: 'oldnavy.com', carters: 'carters.com', newegg: 'newegg.com', puma: 'puma.com', underarmour: 'underarmour.com', josabank: 'josbank.com', menswearhouse: 'menswearhouse.com', nike: 'nike.com', adidas: 'adidas.com', apple: 'apple.com', lowes: 'lowes.com', samsclub: 'samsclub.com', shein: 'shein.com', ikea: 'ikea.com', wayfair: 'wayfair.com', chewy: 'chewy.com', cvs: 'cvs.com', poshmark: 'poshmark.com', mercari: 'mercari.com', aliexpress: 'aliexpress.com', landsend: 'landsend.com', zappos: 'zappos.com', nordstrom: 'nordstrom.com' };
const siteOf = n => SITES[String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '')] || '', sharp = {};
const tile = o => {
  const n = o ? o.store : '', h = HUES[n] ?? [...n].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7), d = siteOf(n);
  return `<span class="tile ${sharp[d] ? 'pic' : ''}" style="--h:${h}" aria-hidden="true">${o ? esc((n.match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase()) : '?'}${d && sharp[d] !== false ? `<img src="https://www.google.com/s2/favicons?domain=${d}&sz=64" data-site="${d}" alt="" referrerpolicy="no-referrer" decoding="async">` : ''}</span>`;
};
// The letter shows until a clear icon has arrived; offline it simply stays
document.addEventListener('load', e => { const t = e.target; if (!t.dataset || !t.dataset.site) return; const ok = sharp[t.dataset.site] = t.naturalWidth >= 32; if (ok) t.parentElement.classList.add('pic'); else t.remove(); }, true);
document.addEventListener('error', e => { const t = e.target; if (t.dataset && t.dataset.site) t.remove(); }, true);
const STEPS = ['Not shipped yet', 'On the way', 'Out for delivery', 'Delivered'], AT = { ordered: 0, shipped: 1, out: 2, delivered: 3 };
const track = (n, text, bad) => `<span class="trk ${bad ? 'bad' : ''}" aria-hidden="true">${[0, 1, 2, 3].map(i => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</span><span class="trt ${bad ? 'bad' : ''}">${esc(text)}</span>`;
const troubled = p => p.status !== 'delivered' && /fail|attempt|undeliver|unable|return to sender|exception|damaged|refused/i.test(p.last_event || '');
const check = (attrs, label) => `<button class="chk" ${attrs} aria-label="${esc(label)}" title="${esc(label)}"></button>`;
function packRow(p) {
  const o = orderOf(p), d = due(p), sib = o ? packsOf(o) : [], bad = troubled(p);
  const title = (!p.confirm && sib.length > 1 && p.label) || (o && o.title) || p.label || p.tracking || 'Package';
  const meta = [o ? o.store : p.carrier, S.members.length > 1 && o && o.buyer, sib.length > 1 && !p.confirm ? `package ${sib.findIndex(x => x.id === p.id) + 1} of ${sib.length}` : '', o && p.carrier && 'by ' + p.carrier].filter(Boolean).join(', ');
  const when = d && !p.confirm && p.status !== 'delivered' && (p.far || p.why || !o) ? (p.track_deadline && p.track_date ? 'by ' : '') + day(d) : '';
  const moved = !p.confirm && p.track_date && p.est_to && p.track_date !== p.est_to ? `The store first said ${day(p.est_to)}` : '', want = !p.confirm && wantsNumber(p), more = needs(o).map(k => NEED[k]).filter(Boolean);
  return `<div class="row ${p.why || bad ? 'hot' : ''}"><button class="open" data-open="${o ? o.id : ''}" data-pack="${p.id}">${tile(o)}<span class="tx">
    <span class="t">${esc(title)}</span><span class="m">${esc(meta)}</span>
    ${p.confirm ? `<span class="m">Received ${day(sib.map(x => x.received_at).sort().pop())}</span>` : `<span class="tr">${track(AT[p.status], STEPS[AT[p.status]] + (when ? ', ' + when : ''), bad)}</span>`}
    ${p.why ? `<span class="m say">${esc(p.why)}</span>` : ''}${p.last_event && !p.confirm && p.last_event !== 'USPS: on the way' ? `<span class="m ${bad ? 'say' : ''}">${esc(p.last_event)}${p.last_event_at ? ', ' + esc(p.last_event_at) : ''}</span>` : ''}${moved ? `<span class="m">${esc(moved)}</span>` : ''}
    ${p.miss ? `<span class="m say">Add ${esc(more.join(', '))}</span>` : ''}${gap(o) ? `<span class="m say">Amounts are off by ${usd(Math.abs(gap(o).off))}</span>` : ''}</span></button>
    ${p.confirm ? `<div class="pair"><button class="btn got main" data-act="done" data-id="${o.id}" aria-label="All good: ${esc(title)}">All good</button><button class="btn got" data-act="wrong" data-id="${o.id}" aria-label="Report a problem: ${esc(title)}">Problem</button></div>` : p.miss ? `<button class="btn got" data-act="edit" data-id="${o.id}">Add</button>` : p.id && !p.noGot && (o || p.label) ? check(`data-got="${p.id}"`, 'Mark received: ' + title) : ''}
    ${want ? `<div class="want"><span>No tracking number</span><button class="lnk" data-number="${o.id}">Add number</button><button class="lnk" data-skip="${p.id}">Ignore</button></div>` : ''}</div>`;
}
// The week as a shelf: one box for each package, stacked on the day it is due
function shelf(g) {
  const T = P.today(), cols = [...Array(8)].map((_, i) => ({ d: P.addDays(T, i), k: 10 + i, n: 0, hot: 0 })), later = { k: 20, n: 0, hot: 0 };
  for (const x of g) { const c = x.k === 20 ? later : cols.find(c => c.k === x.k); if (c) { c.n = x.list.length; c.hot = x.list.filter(troubled).length; c.key = x.key; } }
  const all = cols.reduce((a, c) => a + c.n, 0) + later.n; if (!all) return '';
  const box = (c, label, full) => `<button class="col ${c.k === 10 ? 'now' : ''}" ${c.n ? `data-jump="${esc(c.key)}"` : 'disabled'} aria-label="${esc(full)}: ${c.n} package${c.n === 1 ? '' : 's'}"><span class="stack">${c.n > 6 ? `<b>${c.n}</b>` : ''}${[...Array(Math.min(c.n, 6))].map((_, i) => `<i class="${i < c.hot ? 'hot' : ''}"></i>`).join('')}</span><span class="cd">${label}</span></button>`;
  const near = cols.find(c => c.n), says = near ? `${near.n} ${near.k === 10 ? 'due today' : near.k === 11 ? 'due tomorrow' : 'due ' + day(near.d, { weekday: 'long' })}` : `Next one ${day(due(g.find(x => x.k === 20).list[0]))}`;
  return `<section class="shelf" aria-label="Packages by day"><h1>${says}${all > (near ? near.n : 0) ? `<span>${near ? `${all - near.n} more after that` : `${all} on the way`}</span>` : ''}</h1><div class="cols">${cols.map(c => box(c, `${day(c.d, { weekday: 'short' })}<b>${+c.d.slice(8)}</b>`, day(c.d, { weekday: 'long', month: 'long', day: 'numeric' }))).join('')}${box(later, 'Later<b>+</b>', 'More than a week away')}</div><div class="fresh"><span>${S.at ? 'Updated ' + new Date(S.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : 'Offline copy'}</span><button data-act="checkall" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Checking…' : 'Check all now'}</button></div></section>`;
}
function vBoard() {
  const g = boardGroups(), shut = [20, 21, 22];
  return `${shelf(g)}${S.unread.length ? `<button class="bar-note" data-tab="add">${S.unread.length} email${S.unread.length > 1 ? 's' : ''} couldn't be read</button>` : ''}
  ${g.length ? g.map(x => fold(x.key, x.title, x.sub, `<div class="list">${x.list.map(p => packRow(x.k >= 20 ? { ...p, far: true } : p)).join('')}</div>`, { shut: shut.includes(x.k), cls: x.cls, count: x.list.length })).join('')
    : `<div class="empty"><p>Nothing on the way.</p><button class="btn main" data-tab="add">Add an order</button></div>`}`;
}

/* ---------- all orders ---------- */
function orderState(o) {
  const ps = packsOf(o);
  return o.flag || (o.completed_at ? 'done' : ps.length && ps.every(p => p.received_at) ? 'received' : 'open');
}
const STATE = { open: ['', 'Open'], received: ['warn', 'Received, to confirm'], done: ['good', 'Completed'], issue: ['bad', 'Problem'], refund: ['bad', 'Awaiting refund'], canceled: ['warn', 'Refunded or canceled'] };
const flagged = o => needs(o).length || gap(o);
// Price filter. Each range runs up to, but not including, the next one.
const BANDS = [['0.01-25', 'Under $25'], ['25-50', '$25 to $49.99'], ['50-100', '$50 to $99.99'], ['100-250', '$100 to $249.99'], ['250-', '$250 and up']];
const amount = s => { const n = parseFloat(String(s).replace(/[$,]/g, '')); return isFinite(n) ? n : null; };
function priceHit(o) {
  const k = S.price, t = o.total == null ? null : Number(o.total); if (!k) return true;
  if (k === 'none') return t == null; if (k === 'free') return t === 0; if (t == null) return k === 'custom' && amount(S.min) == null && amount(S.max) == null;
  if (k === 'custom') { let a = amount(S.min), b = amount(S.max); if (a != null && b != null && a > b) [a, b] = [b, a]; return (a == null || t >= a) && (b == null || t <= b); }
  const [a, b] = k.split('-'); return t >= Number(a) && (!b || t < Number(b));
}
// Sorting. Orders missing the thing being sorted by always go last; ties go newest first.
const SORTS = [['new', 'Newest first'], ['old', 'Oldest first'], ['high', 'Price: high to low'], ['low', 'Price: low to high'], ['store', 'Store: A to Z'], ['item', 'Item: A to Z']];
const text = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });
const last = (a, b, f) => a == null || a === '' ? (b == null || b === '' ? 0 : 1) : b == null || b === '' ? -1 : f(a, b);
const newest = (a, b) => last(a.purchase_date, b.purchase_date, (x, y) => x < y ? 1 : x > y ? -1 : 0);
const SORT = {
  new: newest, old: (a, b) => last(a.purchase_date, b.purchase_date, (x, y) => x < y ? -1 : x > y ? 1 : 0),
  high: (a, b) => last(a.total, b.total, (x, y) => y - x), low: (a, b) => last(a.total, b.total, (x, y) => x - y),
  store: (a, b) => text(a.store, b.store), item: (a, b) => last(a.items && a.title, b.items && b.title, text)
};
// Store box: type part of a name to narrow the list, or pick one
const storeHit = (o, q) => !q || o.store === q || (!S.orders.some(x => x.store === q) && P.storeKey(o.store).includes(P.storeKey(q)));
function storeList() {
  const n = new Map(); S.orders.forEach(o => n.set(o.store, (n.get(o.store) || 0) + 1));
  const exact = n.has(S.store), k = exact ? '' : P.storeKey(S.store), all = [...n].filter(([s]) => P.storeKey(s).includes(k)).sort((a, b) => a[0].localeCompare(b[0], 'en', { sensitivity: 'base' }));
  if (k) all.sort((a, b) => P.storeKey(b[0]).startsWith(k) - P.storeKey(a[0]).startsWith(k));
  return (S.store ? '<button type="button" role="option" data-store="">All stores</button>' : '') + (all.map(([s, c]) => `<button type="button" role="option" aria-selected="${s === S.store}" data-store="${esc(s)}"><span>${esc(s)}</span><small>${c}</small></button>`).join('') || '<p class="muted small">No store matches.</p>');
}
const storeOpen = on => { const l = $('#fsl'); if (!l) return; if (on) l.innerHTML = storeList(); l.hidden = !on; $('#fs').setAttribute('aria-expanded', on); };
const pickStore = s => { S.store = s; S.more = 60; $('#fs').value = s; $('#fs').blur(); storeOpen(false); $('#res').innerHTML = results(); };
function found() {
  const words = S.q.toLowerCase().replace(/[\u2018\u2019]/g, "'").split(/\s+/).filter(Boolean);
  return S.orders.filter(o => {
    if (!storeHit(o, S.store) || !priceHit(o)) return false;
    if (S.status === 'details') { if (!flagged(o)) return false; }
    else if (S.status === 'active') { if (orderState(o) === 'done') return false; }
    else if (S.status && orderState(o) !== S.status) return false;
    if (!words.length) return true;
    const hay = [o.store, o.order_number, o.title, o.items, o.seller, o.buyer, o.notes, o.total, full(o.purchase_date), o.purchase_date, ...(o.payments || []).map(p => p.method + ' ' + p.amount + ' ' + (p.last4 || '')), ...packsOf(o).map(p => p.tracking + ' ' + p.label)].join(' ').toLowerCase().replace(/[\u2018\u2019]/g, "'");
    return words.every(w => hay.includes(w));
  }).sort((a, b) => SORT[S.sort](a, b) || newest(a, b));
}
const orderRow = o => {
  const st = orderState(o), ps = packsOf(o), open = ps.filter(p => !p.received_at), p = open.sort((a, b) => AT[a.status] - AT[b.status])[0], d = p && due(p), bad = open.some(troubled);
  const state = st === 'open' && p ? track(AT[p.status], STEPS[AT[p.status]] + (d ? `, ${p.track_deadline && p.track_date ? 'by ' : ''}${day(d, { month: 'short', day: 'numeric' })}` : ''), bad) : `<span class="tag ${STATE[st][0]}">${STATE[st][1]}</span>`;
  const more = needs(o).map(k => NEED[k]).filter(Boolean), g = gap(o);
  return `<div class="row ${more.length || bad ? 'hot' : ''}"><button class="open" data-open="${o.id}">${tile(o)}<span class="tx"><span class="t">${esc(o.title || o.store + ' order')}</span><span class="m">${esc([o.store, full(o.purchase_date), S.members.length > 1 && o.buyer].filter(Boolean).join(', '))}</span>
    <span class="tr">${state}</span>${bad ? `<span class="m say">${esc(open.find(troubled).last_event)}</span>` : ''}${more.length ? `<span class="m say">Needs ${esc(more.join(', '))}</span>` : ''}${g ? `<span class="m say">Amounts are off by ${usd(Math.abs(g.off))}</span>` : ''}</span></button>${o.total == null ? '' : `<span class="amt">${Number(o.total) === 0 ? 'Free' : usd(o.total)}</span>`}</div>`;
};
function results() {
  const f = found(), n = f.length, show = f.slice(0, S.more);
  // A search looks at open orders first, and says so when the match is in a finished one
  let past = ''; if (S.status === 'active' && (S.q.trim() || S.store)) { S.status = 'done'; const c = found().length; S.status = 'active'; if (c) past = `<button class="bar-note" data-act="past">Show ${c} completed match${c === 1 ? '' : 'es'} too</button>`; }
  let body = '';
  if (S.sort === 'new' || S.sort === 'old') {
    const by = new Map(), total = new Map(), key = o => (o.purchase_date || '').slice(0, 7); f.forEach(o => total.set(key(o), (total.get(key(o)) || 0) + 1)); show.forEach(o => { const k = key(o); by.has(k) ? by.get(k).push(o) : by.set(k, [o]); });
    body = [...by].map(([k, l]) => fold('month-' + k, k ? day(k + '-01', { month: 'long', year: 'numeric' }) : 'No purchase date', '', `<div class="list">${l.map(orderRow).join('')}</div>`, { count: total.get(k) })).join('');
  } else body = `<div class="list">${show.map(orderRow).join('')}</div>`;
  return past + (n ? `${(body.match(/<details/g) || []).length === 1 ? '' : `<p class="muted small num">${n} order${n === 1 ? '' : 's'}</p>`}${body}${n > S.more ? '<div class="acts"><button class="btn" data-act="more">Show more</button></div>' : ''}` : past ? '' : `<p class="empty">${S.status === 'active' && !S.q.trim() && !S.price ? 'Everything is completed.' : 'No orders match.'}</p>`);
}
function vAll() {
  const n = {}; S.orders.forEach(o => { const k = orderState(o); n[k] = (n[k] || 0) + 1; }); const d = S.orders.filter(flagged).length, opt = (k, v, on) => `<option value="${k}" ${k === on ? 'selected' : ''}>${v}</option>`;
  return `<div class="filters"><input type="search" id="q" placeholder="Search items, numbers, notes" aria-label="Search orders" value="${esc(S.q)}">
    <select id="ft" aria-label="Status">${opt('active', `Not completed (${S.orders.length - (n.done || 0)})`, S.status)}${opt('', `All orders (${S.orders.length})`, S.status)}${Object.entries(STATE).map(([k, v]) => opt(k, `${v[1]} (${n[k] || 0})`, S.status)).join('')}${d || S.status === 'details' ? opt('details', `Missing details (${d})`, S.status) : ''}</select></div>
    <details class="sec plain" data-fold="filters" ${(folds.filters ?? false) || S.store || S.price || S.sort !== 'new' ? 'open' : ''}><summary><span class="st">Sort and filter</span></summary><div class="filters three">
    <div class="combo"><input type="search" id="fs" placeholder="All stores" aria-label="Store" role="combobox" aria-expanded="false" aria-controls="fsl" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(S.store)}"><div id="fsl" role="listbox" aria-label="Stores" hidden></div></div>
    <select id="fp" aria-label="Price">${opt('', 'Any price', S.price)}${[...BANDS, ['custom', 'Choose a range…'], ['free', 'Free'], ['none', 'No price']].map(([k, v]) => opt(k, v, S.price)).join('')}</select>
    <select id="fo" aria-label="Sort by">${SORTS.map(([k, v]) => opt(k, v, S.sort)).join('')}</select>
    <div id="range" class="range" ${S.price === 'custom' ? '' : 'hidden'}><input id="pmin" inputmode="decimal" placeholder="From $" aria-label="Lowest price" value="${esc(S.min)}"><span>to</span><input id="pmax" inputmode="decimal" placeholder="To $" aria-label="Highest price" value="${esc(S.max)}"></div></div></details><div id="res">${results()}</div>`;
}

/* ---------- add ---------- */
const MAIL = { saved: 'Added', updated: 'Updated', unmatched: 'Package with no order yet', unread: "Couldn't read", held: 'Held, sender not on your list', ignored: 'Nothing new', working: 'Reading' };
const gmailLink = t => (t.match(/https:\/\/mail(?:-settings)?\.google\.com\/mail\/[^\s<>"')]+/) || [''])[0];
function vMail() {
  if (!S.inbox) return '';
  return `<details class="card" data-fold="fwd" ${folds.fwd ?? true ? 'open' : ''}><summary>Forward it</summary><p class="muted small">Forward an order or shipping email to this address.</p>
    <div class="acts" style="align-items:center"><b>${esc(S.inbox)}</b><button class="btn" data-act="copyinbox">Copy</button></div>
    <p class="muted small" style="margin-bottom:0">You forward from: ${esc((S.me.emails || []).join(', ') || 'no address added yet')}. Change this under More, People.</p>
    ${S.mail.length ? `<details style="margin-top:8px"><summary>Emails received</summary>${S.mail.map(m => `<p class="small"><b>${MAIL[m.result] || esc(m.result)}</b>${m.detail ? ': ' + esc(m.detail) : ''}<br><span class="muted">${esc(m.subject || 'No subject')}, ${new Date(m.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>${m.order_id ? `<br><button class="btn" data-open="${m.order_id}" style="margin-top:6px">Open order</button>` : ['unread', 'held', 'unmatched'].includes(m.result) ? `<br><button class="btn" data-reread="${esc(m.id)}" style="margin-top:6px">Read again</button>` : ''}</p>`).join('')}</details>` : ''}</details>`;
}
function vAdd() {
  return `${vMail()}<details class="card" data-fold="paste" ${folds.paste ?? true ? 'open' : ''}><summary>Paste it in</summary><p class="muted small">An order or shipping email, a tracking number, a tracking page, or an Amazon order details page (select all, copy, paste). Several emails at once is fine.</p>
    <label for="paste">Text<textarea class="big" id="paste"></textarea></label>
    <div class="acts"><button class="btn main" data-act="read">Read it</button><label class="btn" style="margin:0">Screenshot or PDF<input type="file" id="shot" accept="image/*,application/pdf,.pdf" multiple hidden></label><button class="btn" data-act="blank">Type it in</button></div>
    <p class="muted small" id="shotmsg">Screenshots and PDFs are read on this device and never uploaded.</p></details>
  ${S.unread.length ? fold('unread', "Couldn't read", 'Copy the report to Claude to get these fixed', `<div class="list">${S.unread.map(u => `<div class="row"><div class="open"><div class="t">${esc(u.reason)}</div><div class="m">${esc(u.body.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 2).join(' ').slice(0, 130))}</div>
    <div class="acts" style="margin-bottom:0">${/^Gmail wants/.test(u.reason) && gmailLink(u.body) ? `<a class="btn main" href="${esc(gmailLink(u.body))}" target="_blank" rel="noopener noreferrer">Open the Gmail link</a>` : ''}${/^Picture:/.test(u.reason) && u.mail_id ? `<button class="btn main" data-pic="${u.id}">Read it</button>` : ''}<button class="btn" data-copy="${u.id}">Copy report</button><button class="btn" data-again="${u.id}">Try again</button><button class="btn bad" data-drop="${u.id}">Remove</button></div></div></div>`).join('')}</div>`, { count: S.unread.length, cls: 'alert' }) : ''}`;
}
async function readText(text) {
  if (!text.trim()) return toast('Paste something first.');
  S.queue = P.readMany(text, stores()); $('#paste') && ($('#paste').value = ''); next();
}
async function next() {
  const r = S.queue.shift(); if (!r) { if (S.from && S.kept) { await sb.from('ord_unread').delete().eq('id', S.from); } S.from = null; S.kept = false; closeSheet(); return refresh(); }
  if (r.type === 'orders') {
    const [o, ...rest] = r.orders; if (rest.length) S.queue.unshift({ ...r, orders: rest });
    const old = findSame(o); return old ? mergeSheet(old, o) : editSheet(o, null, 'email');
  }
  if (r.type === 'package') return packageSheet(r);
  const body = P.scrub(r.raw || '').slice(0, 30000);
  try { await must(sb.from('ord_unread').insert({ household_id: S.me.household_id, reason: r.reason, body })); await load(); } catch (e) { toast(friendly(e)); if ($('#paste')) $('#paste').value = r.raw || ''; return; }
  if (r.guess && (r.guess.order_number || r.guess.total != null)) return editSheet(r.guess, null, 'email', r.reason + ' It is saved under "Couldn\'t read" so it can be fixed. Fill in what you can here.');
  toast("Couldn't read that one. It's saved below."); S.tab = 'add'; render(); if (S.queue.length) next();
}
const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error("Couldn't load the screenshot reader.")); document.head.append(s); });
// Pictures and PDFs. A PDF with real text is read directly; a picture of a page is read with text recognition, on this device.
const CDN = 'https://cdn.jsdelivr.net/npm/';
async function pdfLib() { const l = await import(CDN + 'pdfjs-dist@4.10.38/legacy/build/pdf.min.mjs'); l.GlobalWorkerOptions.workerSrc = CDN + 'pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs'; return { getDocumentProxy: b => l.getDocument({ data: b }).promise }; }
// Long pages are cut into pieces, always between lines of text
function pieces(src, w, h, max = 2200) {
  const out = []; for (let y = 0; y < h;) {
    let n = Math.min(max, h - y); const c = document.createElement('canvas'); c.width = w; c.height = n; const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, w, n); src(g, y);
    if (y + n < h) { const d = g.getImageData(0, n - 500, w, 500).data; let run = 0, cut = 0; for (let r = 499; r >= 0; r--) { let lo = 255, hi = 0; for (let x = 0; x < w; x += 3) { const v = d[(r * w + x) * 4 + 1]; if (v < lo) lo = v; if (v > hi) hi = v; } run = hi - lo < 14 ? run + 1 : 0; if (run === 8) { cut = n - 500 + r + 4; break; } } if (cut) { const k = document.createElement('canvas'); k.width = w; k.height = cut; k.getContext('2d').drawImage(c, 0, 0); out.push(k); y += cut; continue; } }
    out.push(c); y += n;
  }
  return out;
}
async function pictures(f) {
  if (!/pdf/i.test(f.type) && !/\.pdf$/i.test(f.name || '')) {
    const b = await createImageBitmap(f).catch(() => null); if (!b || b.height <= 2400) return { pics: [f] };
    return { pics: pieces((g, y) => g.drawImage(b, 0, -y), b.width, b.height) };
  }
  const bytes = new Uint8Array(await f.arrayBuffer()), lib = await pdfLib(), text = await PdfText.read(lib, bytes.slice()); if (text.replace(/\s/g, '').length > 40) return { text };
  const doc = await lib.getDocumentProxy(bytes), pics = [];
  for (let n = 1; n <= Math.min(doc.numPages, 8); n++) {
    const page = await doc.getPage(n), v1 = page.getViewport({ scale: 1 }), scale = 1300 / v1.width, w = 1300, h = Math.round(v1.height * scale); let all = [];
    for (let y = 0; y < h; y += 4000) { const c = document.createElement('canvas'), n2 = Math.min(4000, h - y); c.width = w; c.height = n2; await page.render({ canvasContext: c.getContext('2d'), viewport: page.getViewport({ scale, offsetY: -y }), background: '#fff' }).promise; all.push([y, c]); }
    pics.push(...pieces((g, y) => { for (const [t, c] of all) if (t < y + g.canvas.height && t + c.height > y) g.drawImage(c, 0, t - y); }, w, h));
  }
  return { pics };
}
async function textOf(files, say) {
  const out = []; let w = null;
  try {
    for (const f of files) {
      say('Opening the file…'); const { text, pics } = await pictures(f); if (text) { out.push(text); continue; }
      if (!w) { say('Getting ready to read pictures. The first time takes a little longer…'); if (!window.Tesseract) await loadScript(CDN + 'tesseract.js@5.1.1/dist/tesseract.min.js'); w = await window.Tesseract.createWorker('eng'); await w.setParameters({ tessedit_pageseg_mode: '6' }); }
      const parts = []; for (const [i, p] of pics.entries()) { say(`Reading${pics.length > 1 ? ` part ${i + 1} of ${pics.length}` : ''}…`); parts.push((await w.recognize(p)).data.text); } out.push(parts.join('\n'));
    }
  } finally { if (w) await w.terminate(); }
  return out;
}
async function readShots(files) {
  const msg = $('#shotmsg'), say = t => { if (msg && msg.isConnected) msg.textContent = t; };
  try { const got = await textOf(files, say); S.queue = got.flatMap(t => P.readMany(t, stores())); say('Screenshots and PDFs are read on this device and never uploaded.'); next(); }
  catch { say("Couldn't read that file. Try again, or paste the text instead."); }
}
// A picture that came by email: fetch it from the mail service, read it here, and keep only the order
async function readMailed(u) {
  openSheet('Reading the picture', '<p id="mailmsg" role="status">Getting it from the email…</p>'); const say = t => { const e = $('#mailmsg'); if (e) e.textContent = t; };
  try {
    const { data, error } = await sb.functions.invoke('orders-inbox', { body: { files: u.mail_id } }); if (error || !data.files || !data.files.length) throw new Error('none');
    // It belongs to whoever sent the email, and "Arriving Wednesday" means the Wednesday after it was sent
    const m = S.mail.find(x => x.id === u.mail_id) || (await must(sb.from('ord_mail').select('*').eq('id', u.mail_id)))[0], who = m && S.members.find(x => (x.emails || []).some(e => e.toLowerCase() === (m.sender || '').toLowerCase())), sent = m ? new Date(m.created_at).toLocaleDateString('en-CA') : P.today();
    const got = (await textOf(data.files.map(f => new File([Uint8Array.from(atob(f.data), c => c.charCodeAt(0))], f.name, { type: f.type })), say)).flatMap(t => P.readMany(`Date: ${sent}\n${t}`, stores()));
    if (who) for (const r of got) for (const o of r.orders || []) o.buyer = who.name;
    if (!sheet.open) return;
    u.body = P.scrub('Read from a picture:\n' + got.map(r => r.raw).join('\n')).slice(0, 30000); await must(sb.from('ord_unread').update({ body: u.body }).eq('id', u.id)); // kept with the report until the order is saved
    if (!got.some(r => r.type !== 'unknown')) { say("I could read the picture, but couldn't tell what the order was. Its text is saved with the report, so you can copy that to Claude."); return load(); }
    S.from = u.id; S.queue = got.filter(r => r.type !== 'unknown'); next();
  } catch { say("The picture couldn't be read. The email may be too old to fetch, so try sending it again."); }
}

/* ---------- sheets ---------- */
const sheet = $('#sheet');
function openSheet(title, body, foot) {
  sheet.innerHTML = `<div class="sh"><h1>${esc(title)}</h1><button class="x" data-act="close" aria-label="Close">×</button></div><div class="sb">${body}</div>${foot ? `<div class="sf">${foot}</div>` : ''}`;
  if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0;
}
function closeSheet() { S.onSave = null; if (sheet.open) sheet.close(); }

// A tracking number belongs to one package. When it is typed on an order and we already know it, take it over instead of refusing:
// a package waiting for an order is simply joined; one that is named or on another order is moved after asking.
async function claim(tracking, packId) {
  const [dup] = (await must(sb.from('ord_packages').select('*').eq('tracking', tracking))).filter(x => x.id !== packId); if (!dup) return { undo: async () => { } };
  const o = orderOf(dup), name = o ? o.title || o.store + ' order' : dup.label;
  if (name && !confirm(`That number is already on "${name}". Move it to this order instead?`)) return null;
  if (o) await must(sb.from('ord_packages').update({ tracking: null, carrier: null, last_event: null, last_event_at: null }).eq('id', dup.id)); else await must(sb.from('ord_packages').delete().eq('id', dup.id));
  return { was: dup, undo: async () => { if (o) await sb.from('ord_packages').update(pick(dup, P_COLS)).eq('id', dup.id); else await sb.from('ord_packages').insert({ ...pick(dup, P_COLS), household_id: S.me.household_id }); } };
}

const payRow = p => `<div class="pay"><input name="pm" list="methods" placeholder="Card" aria-label="Paid with" value="${esc(p.method)}"><input name="pa" inputmode="decimal" placeholder="0.00" aria-label="Amount" value="${p.amount != null ? Number(p.amount).toFixed(2) : ''}"><input name="p4" inputmode="numeric" maxlength="4" placeholder="last 4" aria-label="Card last 4 digits" value="${esc(p.last4)}"><button type="button" class="x" data-act="delpay" aria-label="Remove payment">×</button></div>`;
const packBox = (p, i, n) => `<fieldset class="pk" data-id="${p.id || ''}"><legend>Package${n > 1 ? ' ' + (i + 1) : ''}</legend>
  ${n > 1 || p.label ? `<label>What's in it<input name="label" value="${esc(p.label)}"></label>` : ''}
  <div class="two"><label>Tracking number<input name="tracking" autocapitalize="characters" autocomplete="off" value="${esc(p.tracking)}"></label><label>Carrier<input name="carrier" list="carriers" value="${esc(p.carrier)}"></label>
  <label>Store's estimate<input type="date" name="est_to" value="${esc(p.est_to)}"></label><label>Tracking says<input type="date" name="track_date" value="${esc(p.track_date)}"></label>
  <label>Status<select name="status">${[['ordered', 'Not shipped yet'], ['shipped', 'On the way'], ['out', 'Out for delivery'], ['delivered', 'Delivered']].map(([k, v]) => `<option value="${k}" ${p.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label>Received on<input type="date" name="received_at" value="${esc(p.received_at)}"></label></div></fieldset>`;

function editSheet(o, id, source, why) {
  const isNew = !id, packs = (isNew ? (o.packages && o.packages.length ? o.packages : [P.pack({})]) : packsOf(o)), todo = needs(o).map(k => NEED[k]).filter(Boolean), g = gap(o);
  const buyer = o.buyer || (isNew ? S.me.name : '');
  openSheet(isNew ? 'Check and save' : 'Edit order', `${why ? `<div class="note info">${esc(why)}</div>` : ''}${todo.length ? `<div class="note">Still needs ${esc(todo.join(' and '))}.</div>` : ''}
  <form id="of"><div class="two"><label>Store<input name="store" list="stores" required value="${esc(o.store)}"></label><label>Order number<input name="order_number" autocomplete="off" value="${esc(o.order_number)}"></label>
  <label>Purchase date<input type="date" name="purchase_date" value="${esc(o.purchase_date)}"></label><label>Total<input name="total" inputmode="decimal" placeholder="0.00" value="${o.total != null ? Number(o.total).toFixed(2) : ''}"></label></div>
  <label>Short description<input name="title" value="${esc(o.title)}"></label><label>Everything in it <span class="hint">one per line</span><textarea name="items">${esc(o.items)}</textarea></label>
  <fieldset><legend>How it was paid</legend><div id="pays">${((o.payments || []).length ? o.payments : [{}]).map(payRow).join('')}</div><button type="button" class="btn" data-act="addpay" style="margin-bottom:12px">Add another</button></fieldset>
  ${g || o.mismatch_note ? `<div class="note">${g ? esc(gapText(g)) : 'You explained a difference in the amounts.'}<label>What explains it?<input name="mismatch_note" placeholder="Discount the email left out" value="${esc(o.mismatch_note)}"></label></div>` : ''}
  <div id="packs">${packs.map((p, i) => packBox(p, i, packs.length)).join('')}</div><button type="button" class="btn" data-act="addpack" style="margin-bottom:14px">Add a package</button>
  <div class="two"><label>Bought by<input name="buyer" list="buyers" value="${esc(buyer)}"></label><label>Seller<input name="seller" value="${esc(o.seller)}"></label>
  <label>Anything wrong?<select name="flag"><option value="">All good</option>${['issue', 'refund', 'canceled'].map(k => `<option value="${k}" ${o.flag === k ? 'selected' : ''}>${STATE[k][1]}</option>`).join('')}</select></label><label>Refund amount<input name="refund_amount" inputmode="decimal" value="${o.refund_amount ?? ''}"></label>
  <label>Ships by<input type="date" name="ship_by" value="${esc(o.ship_by)}"></label><label>Return by<input type="date" name="return_by" value="${esc(o.return_by)}"></label></div>
  <label>Notes<textarea name="notes">${esc(o.notes)}</textarea></label></form>
  <datalist id="stores">${[...new Set(['Amazon', 'Walmart', 'Vinted', 'Target', ...S.orders.map(x => x.store)])].map(s => `<option>${esc(s)}`).join('')}</datalist><datalist id="buyers">${names().map(s => `<option>${esc(s)}`).join('')}</datalist>
  <datalist id="methods"><option>Card<option>Gift card<option>Apple Pay<option>PayPal<option>Cash<option>Store credit</datalist><datalist id="carriers"><option>USPS<option>UPS<option>FedEx<option>SpeedX<option>Amazon</datalist>`,
    `<button class="btn" data-act="${isNew ? 'skip' : 'back'}">${isNew ? 'Skip' : 'Cancel'}</button><button class="btn main" data-act="save">Save</button>`);
  S.onSave = async () => {
    const f = $('#of'); if (!f.reportValidity()) return;
    const v = Object.fromEntries(['store', 'order_number', 'purchase_date', 'title', 'items', 'buyer', 'seller', 'flag', 'ship_by', 'return_by', 'notes'].map(k => [k, f.elements[k].value.trim()]));
    v.store = P.cleanStore(v.store, isNew ? stores() : stores(o.store));
    const num = s => { const n = parseFloat(String(s).replace(/[$,]/g, '')); return isFinite(n) ? n : null; };
    v.total = num(f.elements.total.value); v.refund_amount = num(f.elements.refund_amount.value);
    v.payments = $$('.pay', f).map(r => ({ method: $('[name=pm]', r).value.trim() || 'Card', amount: num($('[name=pa]', r).value), last4: $('[name=p4]', r).value.trim() || undefined })).filter(x => x.amount != null);
    v.charges = o.charges || []; v.mismatch_note = f.elements.mismatch_note ? f.elements.mismatch_note.value.trim() : o.mismatch_note || null;
    v.todo = (o.todo || []).filter(k => k === 'payment' ? !(v.payments.length && v.total != null) : k === 'items' ? v.items === (o.items || '') && v.title === (o.title || '') : k === 'date' ? !v.purchase_date : k !== 'check' && k !== 'qty');
    const ps = $$('.pk', f).map((r, i) => {
      const val = k => { const e = $(`[name=${k}]`, r); return e ? e.value.trim() : undefined; }, was = packs[i] || {};
      const tr = (val('tracking') || '').replace(/\s/g, '').toUpperCase(), td = val('track_date');
      const p = { ...pick(was, P_COLS), id: r.dataset.id, label: val('label') ?? was.label ?? '', tracking: tr || null, carrier: val('carrier') || P.carrierOf(tr) || null, est_to: val('est_to') || null, track_date: td || null, status: val('status'), received_at: val('received_at') || null };
      if (p.est_from && (!p.est_to || p.est_from > p.est_to || p.est_to !== was.est_to)) p.est_from = p.est_to;
      if ((td || null) !== (was.track_date || null)) p.track_deadline = false;
      if (tr && !was.tracking && p.status === 'ordered') p.status = 'shipped';
      return p;
    });
    const undo = [], same = isNew && findSame(v);
    for (const [i, p] of ps.entries()) {
      const was = packs[i] || {}; if (!p.tracking || (!isNew && p.tracking === was.tracking) || (same && packsOf(same).some(x => x.tracking === p.tracking))) continue;
      const c = await claim(p.tracking, p.id); if (!c) { for (const u of undo) await u(); return; }
      undo.push(c.undo); if (c.was) { const more = pkgUpdate(p, c.was); if (p.track_date && p.track_date !== was.track_date) { delete more.track_date; delete more.track_deadline; } Object.assign(p, more); }
    }
    try {
    if (isNew) { if (same) { await saveMerge(same, { ...v, packages: ps }); toast('Added to the order you already had'); } else { await saveNew({ ...v, packages: ps }, source || 'manual'); toast('Saved'); } await load(); return next(); }
    await must(sb.from('ord_orders').update(pick(v, O_COLS)).eq('id', id));
    for (const p of ps) { const row = { ...pick(p, P_COLS), order_id: id }; if (p.id) await must(sb.from('ord_packages').update(row).eq('id', p.id)); else await must(sb.from('ord_packages').insert({ ...row, household_id: S.me.household_id })); }
    } catch (e) { for (const u of undo) await u(); throw e; }
    toast(undo.length && ps.some(p => p.last_event && /^USPS/.test(p.last_event) && !(packs.find(x => x.id === p.id) || {}).last_event) ? 'Saved and linked with the USPS package' : 'Saved'); await load(); render(); viewSheet(id);
  };
}
const gapText = g => g.kind === 'charges' ? `The lines on the receipt add up to ${usd(Math.abs(g.off))} ${g.off < 0 ? 'less' : 'more'} than what was paid.` : `The payments add up to ${usd(Math.abs(g.off))} ${g.off < 0 ? 'less' : 'more'} than the total.`;

// What's in an order, one item to a row. A long store name is shortened; tapping it shows the whole thing.
function itemList(o) {
  const L = (o.items || '').split('\n').map(x => x.trim()).filter(Boolean); if (!L.length) return '';
  return `<h2 class="ih">Items</h2><ul class="its">${L.map(l => {
    const x = o.source === 'reminders' ? { n: 1, name: l, short: l, price: '' } : P.itemLine(l), name = x.short === x.name ? `<span class="in">${esc(x.name)}</span>` : `<details class="in"><summary>${esc(x.short)}</summary>${esc(x.name)}</details>`;
    return `<li><span class="iq">${x.n}</span>${name}<span class="ip">${esc(x.price)}</span></li>`;
  }).join('')}</ul>`;
}
function viewSheet(id) {
  const o = S.orders.find(x => x.id === id); if (!o) return;
  const g = gap(o), todo = needs(o).map(k => NEED[k]).filter(Boolean), dl = (k, v) => v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : '';
  const st = orderState(o), B = (act, label, main) => `<button class="btn ${main ? 'main' : ''}" data-act="${act}" data-id="${o.id}">${label}</button>`;
  const step = { open: B('wrong', "Something's wrong"), received: '<p>You have this. Is everything OK with it?</p>' + B('done', 'All good, complete it', 1) + B('wrong', "Something's wrong"), issue: B('done', 'Resolved, complete it', 1) + B('wrong', 'Update'), refund: B('refunded', 'Refund received', 1) + B('done', 'Resolved, complete it') + B('wrong', 'Update'), done: B('reopen', 'Reopen'), canceled: B('reopen', 'Reopen') }[st];
  openSheet(o.title || o.store + ' order', `<div class="step"><span class="tag ${STATE[st][0]}">${STATE[st][1]}${st === 'done' ? ' ' + full(o.completed_at) : ''}</span><div class="acts">${step}</div></div>${todo.length ? `<div class="note">Still needs ${esc(todo.join(' and '))}. <div class="acts" style="margin-bottom:0"><button class="btn" data-act="edit" data-id="${o.id}">Add it</button><button class="btn" data-act="nomore" data-id="${o.id}">That's all I have</button></div></div>` : ''}
    ${g ? `<div class="note">${esc(gapText(g))}<label>What explains it?<input id="gapnote" placeholder="Discount the email left out"></label><div class="acts" style="margin-bottom:0"><button class="btn" data-act="cleargap" data-id="${o.id}">Clear warning</button></div></div>` : ''}
    ${packsOf(o).map((p, i, a) => `<fieldset><legend>${esc(a.length > 1 ? p.label || 'Package ' + (i + 1) : 'Delivery')}</legend><dl>${dl('Status', p.received_at ? 'Received ' + full(p.received_at) : { ordered: 'Not shipped yet', shipped: 'On the way', out: 'Out for delivery', delivered: 'Delivered' }[p.status])}${dl("Store's estimate", p.est_to ? (p.est_from && p.est_from !== p.est_to ? day(p.est_from) + ' – ' : '') + day(p.est_to) : '')}${dl('Tracking says', p.track_date ? (p.track_deadline ? 'by ' : '') + day(p.track_date) : '')}${dl('Latest', [p.last_event, p.last_event_at].filter(Boolean).join(', '))}${dl('Tracking', p.tracking ? [p.carrier, p.tracking].filter(Boolean).join(' ') : '')}</dl>
      ${p.tracking || p.received_at ? '' : `<label>Tracking number<textarea class="one" rows="1" id="tn-${p.id}" autocapitalize="characters" autocomplete="off" spellcheck="false"></textarea></label><p class="small muted" style="margin:-6px 0 0">You can also paste everything from the tracking page.</p>`}
      <div class="acts">${p.received_at ? `<button class="btn" data-ungot="${p.id}">Not received</button>` : `${p.tracking ? '' : `<button class="btn main" data-track="${p.id}">Save tracking</button>`}<button class="btn ${p.tracking ? 'main' : ''}" data-got="${p.id}">Received</button>`}${p.tracking ? `<a class="btn" target="_blank" rel="noopener" href="${esc(P.trackLink(p.carrier, p.tracking))}">Track it</a>` : ''}${p.tracking && p.carrier === 'SpeedX' && !p.received_at ? `<button class="btn" data-check="${p.id}">Check now</button>` : ''}</div></fieldset>`).join('')}
    ${itemList(o)}
    <dl>${dl('Store', o.store)}${dl('Order number', o.order_number)}${dl('Bought', full(o.purchase_date))}${dl('Total', o.total == null ? 'No price recorded' : Number(o.total) === 0 ? 'Free' : usd(o.total))}${dl('Paid with', (o.payments || []).map(p => `${p.method}${p.last4 ? ' …' + p.last4 : ''} ${usd(p.amount)}`).join('\n'))}${(o.charges || []).length ? dl('Receipt', o.charges.map(c => `${c.label} ${usd(c.amount)}`).join('\n')) : ''}${dl('Difference', o.mismatch_note)}${dl('Seller', o.seller)}${dl('Bought by', o.buyer)}${dl('Refund', usd(o.refund_amount))}${dl('Return by', full(o.return_by))}${dl('Notes', o.notes)}</dl>`,
    `<button class="btn bad" data-act="delorder" data-id="${o.id}">Delete</button><button class="btn main" data-act="edit" data-id="${o.id}">Edit</button>`);
}
function wrongSheet(o) {
  openSheet("What's wrong?", `<p><b>${esc(o.title || o.store + ' order')}</b></p><form id="wf"><label>Status<select name="flag"><option value="issue">Problem to sort out</option><option value="refund" ${o.flag === 'refund' ? 'selected' : ''}>Awaiting refund</option><option value="canceled">Refunded or canceled</option></select></label>
    <label>Refund amount <span class="hint">if any</span><input name="amt" inputmode="decimal" value="${o.refund_amount ?? ''}"></label><label>Add a note<textarea name="note" placeholder="Missing one item, emailed the seller"></textarea></label></form><p class="small muted">It stays under Needs attention until you mark it resolved.</p>`,
    `<button class="btn" data-act="back">Cancel</button><button class="btn main" data-act="save">Save</button>`);
  S.onSave = async () => {
    const f = $('#wf').elements, flag = f.flag.value, t = f.note.value.trim();
    await must(sb.from('ord_orders').update({ flag, refund_amount: amount(f.amt.value), completed_at: flag === 'canceled' ? P.today() : null, notes: [o.notes, t && `${day(P.today(), { month: 'numeric', day: 'numeric', year: '2-digit' })}: ${t}`].filter(Boolean).join('\n') }).eq('id', o.id));
    closeSheet(); await refresh(); toast('Saved');
  };
}
async function setOrder(id, ch, msg) {
  await must(sb.from('ord_orders').update(ch).eq('id', id));
  const left = S.packages.filter(p => p.order_id === id && !p.received_at);
  if (ch.completed_at && left.length && ch.flag !== 'canceled') await must(sb.from('ord_packages').update({ received_at: P.today() }).in('id', left.map(p => p.id)));
  await refresh(); if (sheet.open) viewSheet(id); toast(msg);
}
function mergeSheet(old, add) {
  openSheet('You already have this order', `<p><b>${esc(old.title)}</b><br><span class="muted">${esc([old.store, old.order_number].join(' · '))}</span></p><p>This will only fill in details that are missing. Anything you've already entered stays as it is.</p>`,
    `<button class="btn" data-act="skip">Skip</button><button class="btn main" data-act="save">Fill in the gaps</button>`);
  S.onSave = async () => { await saveMerge(old, add); toast('Updated'); await load(); next(); };
}
// A tracking number, tracking page or shipping email: update what we have, or choose the order it belongs to
function suggest(pkg) {
  const c = pkg.created_on || P.today();
  return S.packages.filter(p => !p.received_at && !p.tracking && orderOf(p) && !orderOf(p).flag && !(pkg.created_on && orderOf(p).purchase_date && orderOf(p).purchase_date > c))
    .map(p => ({ p, o: orderOf(p) })).sort((a, b) => Math.abs(P.daysBetween(a.o.purchase_date || '2000-01-01', c)) - Math.abs(P.daysBetween(b.o.purchase_date || '2000-01-01', c)));
}
const PRANK = { ordered: 0, shipped: 1, out: 2, delivered: 3 };
const pkgUpdate = (was, a) => { const u = {}; for (const k of ['carrier', 'tracking', 'track_date', 'last_event', 'last_event_at']) if (a[k]) u[k] = a[k]; if (/^\w+ item: /.test(u.last_event || '')) { delete u.last_event; delete u.last_event_at; } if (a.track_date) u.track_deadline = !!a.track_deadline; if (a.est_to && !a.track_date && was.tracking) { u.track_date = a.est_to; u.track_deadline = false; } else if (a.est_to && !was.est_to) { u.est_from = a.est_from; u.est_to = a.est_to; } if (PRANK[a.status] > PRANK[was.status]) u.status = a.status; return u; };
function packageSheet(r) {
  const a = r.pkg, known = a.tracking && S.packages.find(p => p.tracking === a.tracking), ord = r.order_number && S.orders.find(o => o.order_number === r.order_number);
  const mine = ord ? packsOf(ord) : [], open = mine.filter(p => !p.received_at), fits = r.item ? P.itemMatch(S.orders, r.store, r.item, r.on, r.count).flatMap(o => packsOf(o)).filter(p => !p.received_at) : [], sole = known || (open.length === 1 ? open[0] : fits.length === 1 ? fits[0] : null);
  if (r.item) a.item = `${r.store} item: ${r.item}`;
  const desc = `<dl>${r.item ? `<dt>Item</dt><dd>${esc(r.item)}</dd>` : ''}${a.tracking ? `<dt>Tracking</dt><dd>${esc([a.carrier, a.tracking].filter(Boolean).join(' '))}</dd>` : ''}${r.order_number ? `<dt>Order number</dt><dd>${esc(r.order_number)}</dd>` : ''}${a.track_date || a.est_to ? `<dt>Arrives</dt><dd>${a.track_deadline ? 'by ' : ''}${day(a.track_date || a.est_to)}</dd>` : ''}${a.last_event ? `<dt>Latest</dt><dd>${esc(a.last_event)}, ${esc(a.last_event_at)}</dd>` : ''}</dl>`;
  if (sole) {
    const o = orderOf(sole);
    openSheet('Update this package', `${desc}<p>This matches <b>${esc((o && o.title) || sole.label || 'a saved package')}</b>.</p>`, `<button class="btn" data-act="skip">Skip</button><button class="btn main" data-act="save">Update</button>`);
    S.onSave = async () => { await must(sb.from('ord_packages').update(pkgUpdate(sole, a)).eq('id', sole.id)); toast('Updated'); await load(); next(); };
    return;
  }
  const opts = ord && open.length ? open.map(p => ({ p, o: ord })) : fits.length ? fits.map(p => ({ p, o: orderOf(p) })) : suggest(a);
  openSheet('Which order is this for?', `${desc}<label>Order<select id="pto">${opts.map(({ p, o }) => `<option value="${p.id}">${esc(((packsOf(o).length > 1 && p.label) || o.title || o.store).slice(0, 60))} (${esc(o.store)}${o.purchase_date ? ', ' + day(o.purchase_date, { month: 'short', day: 'numeric' }) : ''})</option>`).join('')}<option value="alone">Not one of my orders (name it)</option><option value="later" ${opts.length ? '' : 'selected'}>Decide later</option></select></label>
    <label id="pname" hidden>Name <span class="hint">such as Work laptop</span><input name="plabel"></label>`, `<button class="btn" data-act="skip">Skip</button><button class="btn main" data-act="save">Save</button>`);
  S.onSave = async () => {
    const to = $('#pto').value, nm = $('[name=plabel]').value.trim();
    if (to === 'alone' && !nm) { $('[name=plabel]').focus(); return toast('Give it a name first.'); }
    const t = opts.find(x => x.p.id === to);
    if (t) await must(sb.from('ord_packages').update(pkgUpdate(t.p, a)).eq('id', t.p.id));
    else await must(sb.from('ord_packages').insert({ ...pick(a, P_COLS), last_event: a.last_event || a.item || null, label: to === 'alone' ? nm : '', household_id: S.me.household_id }));
    toast('Saved'); await load(); next();
  };
}
function looseSheet(p) {
  const gapTo = x => due(x.p) && due(p) ? Math.abs(P.daysBetween(due(p), due(x.p))) : due(p) || (due(x.p) && p.status === 'ordered') ? 500 : 400;
  const opts = suggest({}).sort((a, b) => gapTo(a) - gapTo(b)); // closest arrival date first; the person still decides
  openSheet(p.label || 'Unmatched package', `<dl><dt>Tracking</dt><dd>${esc([p.carrier, p.tracking].filter(Boolean).join(' ') || 'None')}</dd>${due(p) ? `<dt>Arrives</dt><dd>${p.track_deadline ? 'by ' : ''}${day(due(p))}</dd>` : ''}${p.last_event ? `<dt>Latest</dt><dd>${esc(p.last_event)}</dd>` : ''}</dl>
    ${p.tracking ? `<div class="acts"><a class="btn" target="_blank" rel="noopener" href="${esc(P.trackLink(p.carrier, p.tracking))}">Track it</a></div>` : ''}
    <label>Order<select id="pto"><option value="alone">Not one of my orders</option>${opts.map(({ p: x, o }) => `<option value="${x.id}">${esc((o.title || o.store).slice(0, 60))} (${esc(o.store)}${due(x) ? ', due ' + day(due(x), { month: 'short', day: 'numeric' }) : ''})</option>`).join('')}</select></label><label id="pname">Name <span class="hint">such as Work laptop</span><input name="plabel" value="${esc(p.label)}"></label>`,
    `${p.tracking ? `<button class="btn" data-act="hidepack" data-id="${p.id}">Not mine, hide it</button>` : `<button class="btn bad" data-act="delpack" data-id="${p.id}">Delete</button>`}<button class="btn main" data-act="save">Save</button>`);
  S.onSave = async () => {
    const t = opts.find(x => x.p.id === $('#pto').value), nm = $('[name=plabel]').value.trim();
    if (t) { await must(sb.from('ord_packages').delete().eq('id', p.id)); try { await must(sb.from('ord_packages').update(pkgUpdate(t.p, p)).eq('id', t.p.id)); } catch (e) { await sb.from('ord_packages').insert({ ...pick(p, P_COLS), household_id: S.me.household_id }); throw e; } }
    else { if (!nm) return toast('Give it a name first.'); await must(sb.from('ord_packages').update({ label: nm }).eq('id', p.id)); }
    toast('Saved'); closeSheet(); await refresh();
  };
}

/* ---------- notifications ---------- */
const WANTS = [['delivered', 'Delivered'], ['out', 'Out for delivery'], ['problem', 'A delivery problem']];
const installed = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches, apple = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function myDevice() { if (!canPush()) return null; const r = await navigator.serviceWorker.getRegistration(), s = r && await r.pushManager.getSubscription(); return s ? (await must(sb.from('ord_push').select('*').eq('endpoint', s.endpoint)))[0] || null : null; }
async function showPush() {
  const el = $('#push'); if (!el) return; let d = null; try { d = await myDevice(); } catch { /* shown as off */ }
  if (!el.isConnected) return;
  if (d && Notification.permission === 'granted') el.innerHTML = `<p class="muted small">On for this device. Tell me about:</p>${WANTS.map(([k, v]) => `<label class="tick"><input type="checkbox" data-want="${k}" ${d.wants.includes(k) ? 'checked' : ''}>${v}</label>`).join('')}<div class="acts"><button class="btn" data-act="pushtest">Send a test</button><button class="btn" data-act="pushoff">Turn off</button></div>`;
  else if (apple && !installed()) el.innerHTML = '<p>On an iPhone or iPad, add Orders to your Home Screen first:</p><ol class="small"><li>Open this page in Safari and tap Share.</li><li>Tap Add to Home Screen, then Add.</li><li>Open Orders from the new icon and sign in.</li><li>Come back here to turn on notifications.</li></ol>';
  else if (!canPush()) el.innerHTML = "<p>This browser can't show notifications from Orders. On a phone, add it to your Home Screen and open it from there.</p>";
  else if (Notification.permission === 'denied') el.innerHTML = "<p>Notifications are blocked for Orders on this device. Allow them in your device's notification settings, then come back here.</p>";
  else el.innerHTML = `<p>Get told when a package is delivered or has a problem, even when Orders is closed.${navigator.setAppBadge ? ' The icon also shows how many things you need to check off.' : ''}</p><div class="acts"><button class="btn main" data-act="pushon">Turn on notifications</button></div>`;
}
async function pushOn() {
  if (await Notification.requestPermission() !== 'granted') { await showPush(); return toast('Notifications were not allowed.'); }
  const { data, error } = await sb.functions.invoke('orders-push', { body: {} }); if (error || !data.key) throw new Error("Couldn't reach the server. Try again in a minute.");
  const reg = await navigator.serviceWorker.ready, key = Uint8Array.from(atob(data.key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), old = await reg.pushManager.getSubscription(); if (old) await old.unsubscribe();
  const s = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON();
  await must(sb.from('ord_push').insert({ user_id: S.user.id, household_id: S.me.household_id, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth }));
  await showPush(); badge(); toast('Notifications are on');
}
async function pushOff() {
  const r = await navigator.serviceWorker.getRegistration(), s = r && await r.pushManager.getSubscription();
  if (s) { await must(sb.from('ord_push').delete().eq('endpoint', s.endpoint)); await s.unsubscribe(); }
}

/* ---------- more: import, people, backup ---------- */
function vMore() {
  const owner = S.me.role === 'owner';
  setTimeout(showPush);
  return `<details class="card" data-fold="push" ${folds.push ?? true ? 'open' : ''}><summary>Notifications</summary><div id="push"><p class="muted small">Checking this device…</p></div></details>${vTidy()}<details class="card"><summary>Import from Reminders</summary><p class="muted small">Paste the text from your Reminders export, or choose the file. You'll see a count before anything is saved, and orders you already have are only filled in, never doubled.</p>
    <label for="rem">Reminders text<textarea id="rem"></textarea></label><div class="acts"><button class="btn main" data-act="remcheck">Check it</button><label class="btn" style="margin:0">Choose a file<input type="file" id="remfile" accept=".txt,text/plain" hidden></label></div><div id="remout"></div></details>
  <details class="card" data-fold="people" ${folds.people ?? true ? 'open' : ''}><summary>People</summary>${S.members.map(m => `<p><b>${esc(m.name || 'No name')}</b>${m.user_id === S.user.id ? ' (you)' : ''}<br><span class="muted small">${esc((m.emails || []).join(', '))}</span>${owner && m.role !== 'owner' ? `<br><button class="btn bad" data-remove="${m.user_id}" style="margin-top:6px">Remove</button>` : ''}</p>`).join('')}
    <label>Your name<input id="myname" value="${esc(S.me.name)}"></label><label>Email addresses you forward from <span class="hint">separated by commas. Mail from any other address is held for you to check.</span><input id="myemails" autocapitalize="off" value="${esc((S.me.emails || []).join(', '))}"></label>
    <div class="acts"><button class="btn" data-act="saveme">Save</button>${owner ? '<button class="btn" data-act="invite">Invite someone</button>' : ''}</div><div id="inv"></div></details>
  <details class="card" data-fold="data" ${folds.data ?? true ? 'open' : ''}><summary>Your data</summary><div class="acts"><button class="btn" data-act="backup">Download everything</button><button class="btn" data-act="signout">Sign out</button></div></details>`;
}
// Re-sort orders that came from Reminders: numbers into the number field, updates into notes, bundled orders into their own
function tidyPlan() {
  const plan = [];
  for (const o of S.orders) {
    if (o.source !== 'reminders') continue;
    const [f, ...extra] = P.sortEntry(o), ch = {};
    for (const k of ['order_number', 'purchase_date', 'total', 'payments', 'items', 'title', 'notes', 'todo']) if (JSON.stringify(f[k] ?? null) !== JSON.stringify(o[k] ?? null)) ch[k] = f[k];
    if (ch.total != null) ch.total = Number(ch.total);
    if (!('items' in ch) && !('notes' in ch) && !('order_number' in ch) && !extra.length) continue;
    plan.push({ o, ch, extra });
  }
  return plan;
}
async function tidyRun(btn) {
  const plan = tidyPlan(), H = S.me.household_id; let n = 0, bad = 0, split = 0;
  const one = async ({ o, ch, extra }) => {
    try {
      const p0 = packsOf(o)[0] || {};
      for (const e of extra) {
        const same = findSame(e);
        if (same && same.id !== o.id) { if (same.items !== e.items) ch.notes = [ch.notes ?? o.notes, `Also covers order ${e.order_number}: ${[e.title, usd(e.total)].filter(Boolean).join(', ')}`].filter(Boolean).join('\n'); continue; }
        const row = await saveNew({ ...e, buyer: o.buyer, packages: [P.pack({ est_from: p0.est_from || null, est_to: p0.est_to || null, received_at: p0.received_at || null })] }, 'reminders');
        S.orders.push(row); split++;
      }
      await must(sb.from('ord_orders').update(ch).eq('id', o.id)); n++;
    } catch (err) { bad++; console.error(err); }
    btn.textContent = `Tidied ${n} of ${plan.length}`;
  };
  const q = plan.slice(); await Promise.all(Array.from({ length: 6 }, async () => { while (q.length) await one(q.shift()); }));
  await refresh(); const m = `${n} orders tidied, ${split} split out into their own order${bad ? `. ${bad} could not be saved, so try again` : ''}.`; toast(m); const t = $('#tidyout'); if (t) t.textContent = m;
}
function vTidy() {
  const plan = tidyPlan(); if (!plan.length) return '<p class="small muted" id="tidyout"></p>';
  const c = k => plan.filter(x => x.ch[k] != null && x.ch[k] !== '').length, ex = plan.reduce((a, x) => a + x.extra.length, 0);
  return `<div class="card"><h2>Tidy up imported orders</h2><p>${plan.length} orders from Reminders can be sorted better: ${c('order_number')} order numbers moved to the right place, updates such as refunds moved to Notes, and ${ex} orders that were bundled together given their own entry.</p>
    <div class="list">${plan.filter(x => x.ch.order_number).slice(0, 3).map(({ o, ch }) => `<div class="row"><div class="open"><div class="m">${esc(o.title)}</div><div class="t">${esc(ch.title ?? o.title)}</div><div class="m">${esc(o.store)} · Order ${esc(ch.order_number)}</div></div></div>`).join('')}</div>
    <div class="acts"><button class="btn main" data-act="tidy">Tidy up ${plan.length} orders</button></div><p class="small muted" id="tidyout">Keep this page open while it runs.</p></div>`;
}
let remGood = [];
function remCheck() {
  const { good, bad } = P.readReminders($('#rem').value), had = stores(); good.forEach(o => { o.store = P.cleanStore(o.store, had); });
  const seen = new Map(), key = o => o.order_number ? o.store.toLowerCase() + '|' + o.order_number : [o.store.toLowerCase(), o.purchase_date, o.total, o.title].join('|');
  const loose = new Set(S.orders.filter(o => !o.order_number).map(key)); let dup = 0;
  for (const o of good) { const k = key(o); if (seen.has(k) || (!o.order_number && loose.has(k))) dup++; else seen.set(k, o); }
  remGood = [...seen.values()]; const have = remGood.filter(findSame).length;
  $('#remout').innerHTML = good.length || bad.length ? `<div class="note info">${remGood.length - have} new, ${have} you already have, ${dup} repeats skipped, ${bad.length} not recognized.</div>
    ${remGood.filter(o => needs(o).length).length ? `<p class="small">${remGood.filter(o => needs(o).length).length} from December 2026 or later will be marked "Needs details". Older ones are imported as they are.</p>` : ''}
    ${remGood.length ? `<div class="list">${remGood.slice(0, 8).map(o => `<div class="row"><div class="open"><div class="t">${esc(o.title)}</div><div class="m">${esc([o.store, o.order_number || 'no order number', full(o.purchase_date) || 'no purchase date', usd(o.total) || 'no price'].join(' · '))}</div></div></div>`).join('')}</div>${remGood.length > 8 ? `<p class="small muted">and ${remGood.length - 8} more</p>` : ''}` : ''}
    ${bad.length ? `<details><summary>Show the ones not recognized</summary><p class="small" style="white-space:pre-line">${esc(bad.slice(0, 100).join('\n\n'))}</p></details>` : ''}
    ${remGood.length ? `<div class="acts"><button class="btn main" data-act="remgo">Import ${remGood.length}</button></div>` : ''}` : '<p class="muted">Paste your reminders first.</p>';
}
async function remImport(btn) {
  let n = 0, bad = 0; const fresh = remGood.filter(o => !findSame(o)), old = remGood.filter(findSame), H = S.me.household_id;
  for (let i = 0; i < fresh.length; i += 100) {
    const part = fresh.slice(i, i + 100).map(o => ({ ...o, id: crypto.randomUUID() }));
    try {
      await must(sb.from('ord_orders').insert(part.map(o => ({ ...pick(o, O_COLS), completed_at: !o.flag && o.packages.every(p => settle(o, p).received_at) ? settle(o, o.packages[0]).received_at : null, id: o.id, source: 'reminders', household_id: H }))));
      try { await must(sb.from('ord_packages').insert(part.flatMap(o => o.packages.map(p => ({ ...pick(settle(o, p), P_COLS), order_id: o.id, household_id: H }))))); }
      catch (e) { await must(sb.from('ord_orders').delete().in('id', part.map(o => o.id))); throw e; }
      n += part.length;
    } catch { for (const o of part) { try { await saveNew(o, 'reminders'); n++; } catch { bad++; } } }
    btn.textContent = `Saved ${n} of ${remGood.length}`;
  }
  for (const o of old) { try { await saveMerge(findSame(o), o); n++; } catch { bad++; } }
  await refresh(); $('#remout').innerHTML = `<div class="note info">${n} imported${bad ? `, ${bad} could not be saved` : ''}.</div>`; remGood = [];
}

/* ---------- sign in ---------- */
function vAuth(mode = 'in', msg = '') {
  document.body.classList.add('auth-on'); $('#state').textContent = '';
  const T = { in: 'Sign in', up: 'Create your account', join: 'Join a household', pw: 'Choose a new password' }[mode];
  $('#main').innerHTML = `<div class="card auth"><h1>${T}</h1>${msg ? `<div class="note">${esc(msg)}</div>` : ''}<form id="af" data-mode="${mode}">
    ${mode === 'join' ? '<p>Enter the invite code from the person who runs this list.</p><label>Your name<input name="name" required maxlength="40"></label><label>Invite code<input name="code" required autocapitalize="characters" autocomplete="off"></label>' : ''}
    ${mode === 'in' || mode === 'up' ? '<label>Email<input type="email" name="email" autocomplete="email" required></label>' : ''}
    ${mode !== 'join' ? `<label>Password<input type="password" name="pw" minlength="6" required autocomplete="${mode === 'in' ? 'current-password' : 'new-password'}"></label>` : ''}
    <button class="btn main" style="width:100%">${mode === 'join' ? 'Join' : mode === 'pw' ? 'Save' : T}</button></form>
    <p class="small" style="margin-top:14px">${mode === 'in' ? '<a href="#" data-auth="up">Create an account</a> · <a href="#" data-auth="forgot">Forgot password?</a>' : mode === 'up' ? '<a href="#" data-auth="in">I already have an account</a>' : mode === 'join' ? '<a href="#" data-act="signout">Sign out</a>' : ''}</p></div>`;
}
document.addEventListener('submit', async e => {
  e.preventDefault(); if (e.target.id !== 'af') return;
  const f = e.target, mode = f.dataset.mode, b = $('button', f); b.disabled = true;
  try {
    const back = location.origin + location.pathname;
    if (mode === 'in') { const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.pw.value }); if (error) throw error; }
    if (mode === 'up') { const { data, error } = await sb.auth.signUp({ email: f.email.value.trim(), password: f.pw.value, options: { emailRedirectTo: back } }); if (error) throw error; if (!data.session) return vAuth('in', 'Check your email for a confirmation link, then come back here and sign in.'); }
    if (mode === 'pw') { const { error } = await sb.auth.updateUser({ password: f.pw.value }); if (error) throw error; await start(); }
    if (mode === 'join') { await must(sb.rpc('ord_join', { p_code: f.elements.code.value, p_name: f.elements.name.value })); await start(); }
  } catch (err) { b.disabled = false; vAuth(mode, /Invalid login/i.test(err.message) ? 'Wrong email or password.' : /not confirmed/i.test(err.message) ? 'Tap the confirmation link in your email first.' : friendly(err)); }
});
async function start() {
  try { await load(); } catch (e) { document.body.classList.remove('auth-on'); $('#main').innerHTML = `<p class="empty">${esc(friendly(e))}</p><button class="btn" data-act="reload">Try again</button>`; return; }
  if (!S.me) return vAuth('join');
  document.body.classList.remove('auth-on'); render(); autoTrack();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.me) autoTrack(); });

/* ---------- wiring ---------- */
function render() {
  if (!S.me) return;
  $$('#nav button').forEach(b => { const on = b.dataset.tab === S.tab; b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  $('#main').innerHTML = { board: vBoard, all: vAll, add: vAdd, more: vMore }[S.tab]();
}
async function copy(t) { try { await navigator.clipboard.writeText(t); toast('Copied'); } catch { openSheet('Copy this', `<textarea class="big" readonly>${esc(t)}</textarea>`); $('textarea', sheet).select(); } }
const ACT = {
  pushon: () => pushOn(), pushoff: async () => { await pushOff(); await showPush(); toast('Notifications are off on this device'); },
  pushtest: async () => { const { data, error } = await sb.functions.invoke('orders-push', { body: { test: true } }); toast(!error && (data.results || []).includes('sent') ? 'Sent. It should show up in a few seconds.' : "The test couldn't be sent. Turn notifications off and on, then try again."); },
  checkall: () => checkAll(),
  past: () => { S.status = ''; $('#ft').value = ''; $('#res').innerHTML = results(); },
  nomore: async b => { const o = S.orders.find(x => x.id === b.dataset.id); await setOrder(o.id, { todo: ['ok'] }, "OK, it won't ask again"); },
  close: () => { S.queue = []; S.from = null; S.kept = false; closeSheet(); render(); }, back: b => { closeSheet(); }, skip: () => next(),
  read: () => readText($('#paste').value), blank: () => { S.queue = []; editSheet(P.base('', null, P.today()), null, 'manual'); },
  more: () => { S.more += 100; $('#res').innerHTML = results(); }, edit: b => editSheet(S.orders.find(o => o.id === b.dataset.id), b.dataset.id), save: async () => { const f = S.onSave; if (!f) return; if (S.from) S.kept = true; await f(); },
  addpay: () => $('#pays').insertAdjacentHTML('beforeend', payRow({})), delpay: b => b.closest('.pay').remove(),
  addpack: () => { const n = $$('.pk').length; $('#packs').insertAdjacentHTML('beforeend', packBox(P.pack({}), n, n + 1)); },
  cleargap: async b => { const v = $('#gapnote').value.trim(); if (!v) { $('#gapnote').focus(); return toast('Add a short reason first.'); } await must(sb.from('ord_orders').update({ mismatch_note: v }).eq('id', b.dataset.id)); await refresh(); viewSheet(b.dataset.id); },
  delorder: async b => { if (!confirm('Delete this order and its packages? This cannot be undone.')) return; await must(sb.from('ord_orders').delete().eq('id', b.dataset.id)); closeSheet(); await refresh(); toast('Deleted'); },
  hidepack: async b => { await must(sb.from('ord_packages').update({ received_at: P.today() }).eq('id', b.dataset.id)); closeSheet(); await refresh(); toast('Hidden'); },
  delpack: async b => { if (!confirm('Delete this package? This cannot be undone.')) return; await must(sb.from('ord_packages').delete().eq('id', b.dataset.id)); closeSheet(); await refresh(); toast('Deleted'); },
  done: b => setOrder(b.dataset.id, { completed_at: P.today(), flag: null }, 'Completed'), refunded: b => setOrder(b.dataset.id, { completed_at: P.today(), flag: 'canceled' }, 'Marked refunded'),
  reopen: b => setOrder(b.dataset.id, { completed_at: null, flag: null }, 'Reopened'), wrong: b => wrongSheet(S.orders.find(o => o.id === b.dataset.id)),
  tidy: b => tidyRun(b), remcheck: remCheck, remgo: b => remImport(b),
  copyinbox: () => copy(S.inbox),
  saveme: async () => { await must(sb.from('ord_members').update({ name: $('#myname').value.trim(), emails: $('#myemails').value.toLowerCase().split(/[,\s]+/).filter(x => x.includes('@')) }).eq('user_id', S.user.id)); await refresh(); toast('Saved'); },
  invite: async () => { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', c = [...crypto.getRandomValues(new Uint32Array(10))].map(n => a[n % a.length]).join(''); await must(sb.from('ord_invites').insert({ code: c, household_id: S.me.household_id })); $('#inv').innerHTML = `<div class="note info">Invite code: <b>${c}</b><br>Works once, for 7 days. They open this site, create an account, then enter it.</div>`; },
  backup: () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ orders: S.orders, packages: S.packages }, null, 1)], { type: 'application/json' })); a.download = `orders-${P.today()}.json`; a.click(); },
  signout: async () => { try { await pushOff(); } catch { /* the device may be offline */ } navigator.clearAppBadge && navigator.clearAppBadge().catch(() => { }); try { localStorage.removeItem(cacheKey()); } catch { } await sb.auth.signOut(); location.reload(); }, reload: () => location.reload()
};
document.addEventListener('click', e => {
  const s = e.target.closest('summary'), t = s && s.parentElement; if (!t || !t.dataset.fold) return;
  folds[t.dataset.fold] = !t.open; try { const keep = Object.entries(folds).filter(([k]) => !/^board-\d{4}-/.test(k) || k.slice(6) >= P.today()); localStorage.setItem('orders-folds', JSON.stringify(Object.fromEntries(keep))); } catch { /* remembered until the page closes */ }
});
document.addEventListener('click', async e => {
  const b = e.target.closest('button,[data-auth],[data-act]'); if (!b) return; const d = b.dataset;
  if (d.auth) {
    e.preventDefault(); if (d.auth !== 'forgot') return vAuth(d.auth);
    const em = $('#af [name=email]').value.trim(); if (!em) return vAuth('in', 'Type your email above first, then tap Forgot password.');
    await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + location.pathname }); return vAuth('in', 'If that email has an account, a reset link is on its way.');
  }
  if (d.store != null) return pickStore(d.store);
  if (d.tab) { S.tab = d.tab; S.more = 60; render(); return scrollTo(0, 0); }
  if (d.open) return viewSheet(d.open);
  if (d.pack) return looseSheet(S.packages.find(p => p.id === d.pack));
  const run = async fn => { b.disabled = true; try { await fn(); } catch (err) { toast(friendly(err)); } finally { b.disabled = false; } };
  if (d.act && ACT[d.act]) { if (b.tagName === 'A') e.preventDefault(); return run(() => ACT[d.act](b)); }
  if (d.jump) { const t = $(`details[data-fold="${d.jump}"]`); if (t) { t.open = true; folds[d.jump] = true; t.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start' }); $('summary', t).focus({ preventScroll: true }); } return; }
  if (d.number) { viewSheet(d.number); const t = $('textarea.one', sheet); if (t) { t.scrollIntoView({ block: 'center' }); t.focus(); } return; }
  if (d.skip) return run(async () => { await must(sb.from('ord_packages').update({ track_skip: true }).eq('id', d.skip)); await refresh(); toast("OK, it won't ask again for this one."); });
  if (d.check) return run(async () => {
    const p = S.packages.find(x => x.id === d.check); let r; try { r = await trackNow(d.check); } catch { return toast("Couldn't reach SpeedX. Try again in a bit."); }
    if (r.checked && p.order_id) viewSheet(p.order_id);
    toast(r.failed ? "Couldn't reach SpeedX. Try again in a bit." : r.changed ? 'Updated' : r.checked ? 'Nothing new yet' : 'Checked a few minutes ago. Nothing new.');
  });
  if (d.track) return run(async () => {
    const p = S.packages.find(x => x.id === d.track), box = $('#tn-' + d.track), t = box.value.trim(), r = t && P.read(t, stores()), num = t.replace(/[\s-]/g, '').toUpperCase();
    const a = r && r.type === 'package' && r.pkg.tracking ? r.pkg : /^(?=.*\d{5})[A-Z0-9]{8,40}$/.test(num) ? P.pack({ tracking: num, carrier: P.carrierOf(num), status: 'shipped' }) : null;
    if (!a) { box.focus(); return toast(t ? "That doesn't look like a tracking number." : 'Type or paste the tracking number first.'); }
    const c = await claim(a.tracking, p.id); if (!c) return;
    const ch = pkgUpdate(p, a), more = c.was ? pkgUpdate({ ...p, ...ch }, c.was) : {};
    try { await must(sb.from('ord_packages').update({ ...more, ...ch, status: more.status || ch.status || p.status }).eq('id', p.id)); } catch (e) { await c.undo(); throw e; }
    await refresh(); viewSheet(p.order_id); toast(c.was ? `Linked with the package ${c.was.carrier || 'we'} already had` : 'Tracking saved');
    if (a.carrier === 'SpeedX') try { if ((await trackNow(p.id)).checked && sheet.open && $('[data-check="' + p.id + '"]')) viewSheet(p.order_id); } catch { /* it will look again later */ }
  });
  if (d.got || d.ungot) return run(async () => {
    const id = d.got || d.ungot, p = S.packages.find(x => x.id === id);
    await must(sb.from('ord_packages').update({ received_at: d.got ? P.today() : null }).eq('id', id)); if (d.ungot && p.order_id) await must(sb.from('ord_orders').update({ completed_at: null }).eq('id', p.order_id)); await refresh();
    if (sheet.open && p.order_id) viewSheet(p.order_id); const o2 = orderOf(p); toast(d.ungot ? 'Moved back to open' : o2 && orderState(o2) === 'received' ? 'Received. Confirm it under Received.' : 'Marked received');
  });
  if (d.copy) { const u = S.unread.find(x => x.id === d.copy); return copy(`ORDERS APP: couldn't read this\nReason: ${u.reason}\nSaved: ${u.created_at}\n---\n${u.body}`); }
  if (d.pic) return run(() => readMailed(S.unread.find(x => x.id === d.pic)));
  if (d.reread) return run(() => reread(d.reread));
  if (d.again) return run(async () => { const u = S.unread.find(x => x.id === d.again); if (u.mail_id) return reread(u.mail_id); const r = P.read(u.body, stores()); if (r.type === 'unknown') return toast("Still can't read this one."); await must(sb.from('ord_unread').delete().eq('id', u.id)); await load(); S.queue = [{ ...r, raw: u.body }]; next(); });
  if (d.drop) return run(async () => { await must(sb.from('ord_unread').delete().eq('id', d.drop)); await refresh(); });
  if (d.remove) return run(async () => { if (!confirm('Remove this person? They will no longer see the list.')) return; await must(sb.from('ord_members').delete().eq('user_id', d.remove)); await refresh(); });
});
document.addEventListener('input', e => { if (e.target.id === 'fs') { S.store = e.target.value.trim(); S.more = 60; storeOpen(true); $('#res').innerHTML = results(); }
  if (e.target.id === 'pmin' || e.target.id === 'pmax') { S[e.target.id === 'pmin' ? 'min' : 'max'] = e.target.value; S.more = 60; $('#res').innerHTML = results(); }
  if (e.target.id === 'q') { S.q = e.target.value; S.more = 60; $('#res').innerHTML = results(); } });
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'fp') { S.price = t.value; S.more = 60; $('#range').hidden = t.value !== 'custom'; $('#res').innerHTML = results(); if (t.value === 'custom') $('#pmin').focus(); }
  if (t.id === 'fo') { S.sort = t.value; S.more = 60; $('#res').innerHTML = results(); }
  if (t.dataset.want) { const on = $$('[data-want]').filter(x => x.checked).map(x => x.dataset.want); navigator.serviceWorker.getRegistration().then(r => r.pushManager.getSubscription()).then(s => must(sb.from('ord_push').update({ wants: on }).eq('endpoint', s.endpoint))).then(() => toast('Saved')).catch(e => { toast(friendly(e)); showPush(); }); return; }
  if (t.id === 'ft') { S.status = t.value; $('#res').innerHTML = results(); }
  if (t.id === 'shot' && t.files.length) { await readShots([...t.files]); t.value = ''; }
  if (t.id === 'remfile' && t.files[0]) { $('#rem').value = await t.files[0].text(); remCheck(); }
  if (t.id === 'pto') $('#pname').hidden = t.value !== 'alone';
});
document.addEventListener('focusin', e => { if (e.target.id === 'fs') { e.target.select(); storeOpen(true); } else if (!e.target.closest('.combo')) storeOpen(false); });
document.addEventListener('pointerdown', e => { if (!e.target.closest('.combo')) storeOpen(false); });
document.addEventListener('keydown', e => {
  if (!e.target.closest || !e.target.closest('.combo')) return;
  const o = $$('#fsl button'), i = o.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = i + (e.key === 'ArrowDown' ? 1 : -1); n < 0 ? $('#fs').focus() : o[Math.min(n, o.length - 1)] && o[Math.min(n, o.length - 1)].focus(); }
  else if (e.key === 'Escape') { storeOpen(false); $('#fs').blur(); }
  else if (e.key === 'Enter' && e.target.id === 'fs') { e.preventDefault(); const f = o.filter(b => b.dataset.store); if (S.store && f.length) pickStore(f[0].dataset.store); }
});
sheet.addEventListener('cancel', () => { S.queue = []; setTimeout(render); });
const idle = () => !sheet.open && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) && !($('#paste') && $('#paste').value) && !($('#rem') && $('#rem').value);
addEventListener('focus', () => { if (S.me && Date.now() - (S.at || 0) > 30000 && idle()) refresh().catch(() => { }); });
// While the page stays open, keep it current without anyone touching it
setInterval(() => { if (S.me && !document.hidden && !S.busy && idle() && S.tab === 'board') refresh().then(autoTrack).catch(() => { }); }, 5 * 60000);
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'board' && S.me) { S.tab = 'board'; refresh().catch(() => { }); } });
// Back online: if the sign-in went stale meanwhile, reloading renews it at once instead of after the library's one-minute wait
addEventListener('online', async () => { if (!S.me || !idle()) return; await refresh().catch(() => { }); if (S.stale && navigator.onLine && idle()) location.reload(); });
// Pick up new versions by itself: reload when nothing is being typed, otherwise offer a button
if ('serviceWorker' in navigator && isSecureContext) {
  const had = !!navigator.serviceWorker.controller; let done = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!had || done) return; done = true;
    if (idle() && !(remGood.length)) return location.reload();
    const b = document.createElement('button'); b.id = 'newver'; b.dataset.act = 'reload'; b.textContent = 'New version ready. Tap to reload'; $('header').append(b);
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => {
    let at = Date.now(); const look = () => { if (document.visibilityState === 'visible' && Date.now() - at > 60000) { at = Date.now(); r.update().catch(() => { }); } };
    document.addEventListener('visibilitychange', look); setInterval(look, 300000);
  }).catch(() => { });
}
(async () => {
  if (!sb) { $('#main').innerHTML = '<p class="empty">Couldn\'t load the app. Check your connection and reload.</p>'; return; }
  let going = null;
  // Show the saved copy straight away, so the app opens at once and works with no connection, even if the sign-in needs renewing
  const signedIn = () => { try { return Object.keys(localStorage).some(k => /^sb-.*-auth-token$/.test(k)); } catch { return false; } };
  try {
    const k = signedIn() && !/type=|code=|error/.test(location.hash + location.search) && Object.keys(localStorage).find(x => x.startsWith('orders-copy-'));
    if (k) { S.user = { id: k.slice(12) }; const c = savedCopy(); if (c && c.me) { Object.assign(S, c, { stale: true }); render(); stamp(); } }
  } catch { /* wait for the live copy */ }
  sb.auth.onAuthStateChange((ev, s) => {
    if (ev === 'PASSWORD_RECOVERY') { S.user = s.user; going = 'pw'; return vAuth('pw'); }
    if (ev === 'SIGNED_OUT') { going = null; S.me = null; return vAuth('in'); }
    if (s && s.user && going !== s.user.id && going !== 'pw') { going = s.user.id; S.user = s.user; setTimeout(start); }
  });
  const { data } = await sb.auth.getSession(); if (!data.session && !going && !(S.me && signedIn())) { S.me = null; vAuth('in'); }
})();
