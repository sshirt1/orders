// Receives forwarded emails from Resend, reads them with the same parse.js the site uses, and files them.
// Deployed as a one-line file that imports this one from GitHub at a fixed commit, so the two readers never drift.
// Needs two secrets: RESEND_API_KEY and RESEND_WEBHOOK_SECRET.
// deno-lint-ignore-file no-explicit-any
import '../../../parse.js';
import '../../../pdftext.js';
import { news, tell } from '../_shared/push.ts';
(globalThis as any).ORD_TZ = 'America/Chicago';
const P = (globalThis as any).OrderParse;
const env = (k: string) => Deno.env.get(k) || '';

async function signed(req: Request, body: string) {
  const id = req.headers.get('svix-id') || '', ts = req.headers.get('svix-timestamp') || '', sig = req.headers.get('svix-signature') || '';
  const secret = env('RESEND_WEBHOOK_SECRET').trim().replace(/^whsec_/, '');
  if (!id || !ts || !secret || !(Math.abs(Date.now() / 1000 - Number(ts)) < 300)) return false;
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(atob(secret), c => c.charCodeAt(0)), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const msg = new TextEncoder().encode(`${id}.${ts}.${body}`);
  for (const part of sig.split(' ')) {
    const [v, b64] = part.split(',');
    try { if (v === 'v1' && await crypto.subtle.verify('HMAC', key, Uint8Array.from(atob(b64), c => c.charCodeAt(0)), msg)) return true; } catch { /* not a valid signature */ }
  }
  return false;
}

// Database calls. This function runs on the server with full rights, so every query names the household.
async function db(path: string, method = 'GET', body?: unknown) {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/${path}`, { method, headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer: 'return=representation' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); if (!r.ok) throw Object.assign(new Error(`${method} ${path.split('?')[0]}: ${r.status} ${t.slice(0, 300)}`), { status: r.status });
  return t ? JSON.parse(t) : [];
}

const ENT: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", copy: '©', reg: '®', trade: '™', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', zwnj: '', zwj: '', shy: '', middot: '·', bull: '•' };
function fromHtml(h: string) {
  return h.replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/\s+/g, ' ')
    .replace(/<img\b[^>]*\balt\s*=\s*"([^"]*(?:visa|mastercard|amex|american express|discover|paypal|gift card)[^"]*)"[^>]*>/gi, ' $1 ')
    .replace(/<[a-z]+\b[^>]*\b(?:alt|aria-label|title)\s*=\s*(?:"\s*(quantity\s+\d+\s+items?\s[^"]*)"|'\s*(quantity\s+\d+\s+items?\s[^']*)')[^>]*>/gi, (_, a, b) => `\n${a || b}\n`) // Walmart names items only in picture descriptions
    .replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/gi, '\t').replace(/<br\b[^>]*>|<\/?(?:p|div|tr|table|li|ul|ol|h\d|blockquote|section|center|hr)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
    .replace(/[ \u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
// Plain-text versions carry quote marks, *bold* and links in angle brackets
const fromText = (t: string) => t.replace(/\r/g, '').replace(/^(?:> ?)+/gm, '').replace(/<https?:[^>]*>|\[https?:[^\]]*\]/g, '').replace(/\[(?:image|cid): ?([^\]]*)\]/gi, '$1').replace(/\*([^*\n]+)\*/g, '$1');

const score = (r: any) => r.type === 'orders' ? 10 * r.orders.length - r.orders.reduce((n: number, o: any) => n + o.todo.length, 0) + 5 : r.type === 'package' ? 8 : r.guess?.order_number ? 2 : 0;
function understand(mail: any, from: string, have: string[]) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(mail.created_at || Date.now()));
  const opts = [mail.html && fromHtml(mail.html), mail.text && fromText(mail.text)].filter(Boolean).map((t: string) => {
    const text = P.sentOn(t) ? t : `From: ${from}\nDate: ${day}\nSubject: ${mail.subject || ''}\n\n${t}`;
    const all = P.readMany(text, have), good = all.some((r: any) => r.type !== 'unknown');
    return { text, reads: good ? all.filter((r: any) => r.type !== 'unknown' || (r.raw || '').length > 250) : all }; // drop scraps of an email chain
  });
  if (!opts.length) return { text: '', reads: [{ type: 'unknown', reason: 'The email was empty.' }] };
  const sum = (o: any) => o.reads.reduce((n: number, r: any) => n + score(r), 0);
  return opts.sort((a, b) => sum(b) - sum(a))[0];
}

const O = ['store', 'order_number', 'purchase_date', 'total', 'payments', 'charges', 'title', 'items', 'seller', 'ship_by', 'return_by', 'notes', 'todo'];
const K = ['label', 'carrier', 'tracking', 'est_from', 'est_to', 'track_date', 'track_deadline', 'status', 'last_event', 'last_event_at', 'received_at'];
const pick = (o: any, ks: string[]) => Object.fromEntries(ks.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
const RANK: Record<string, number> = { ordered: 0, shipped: 1, out: 2, delivered: 3 };
const OLD = 45; // an order this many days past due has arrived; it goes to history, not the board
const settle = (o: any, p: any) => { const d = p.est_to || p.est_from || p.track_date || o.purchase_date; return !p.received_at && d && P.daysBetween(d, P.today()) > OLD ? { ...p, received_at: d } : p; };

async function findOrder(H: string, store: string | null, number: string) {
  const list = await db(`ord_orders?household_id=eq.${H}&order_number=eq.${encodeURIComponent(number)}&select=*`);
  return list.find((o: any) => !store || P.storeKey(o.store) === P.storeKey(store)) || null;
}
const packs = (H: string, id: string) => db(`ord_packages?household_id=eq.${H}&order_id=eq.${id}&order=created_at&select=*`);

async function addOrder(H: string, buyer: string, o: any) {
  const ps = (o.packages?.length ? o.packages : [P.pack({})]).map((p: any) => settle(o, p)), done = ps.every((p: any) => p.received_at);
  const [row] = await db('ord_orders', 'POST', { ...pick(o, O), buyer: buyer || null, source: 'email', household_id: H, completed_at: done ? ps.map((p: any) => p.received_at).sort().pop() : null });
  try { await db('ord_packages', 'POST', ps.map((p: any) => ({ ...P.pack({}), received_at: null, ...pick(p, K), order_id: row.id, household_id: H }))); }
  catch (e) { await db(`ord_orders?id=eq.${row.id}`, 'DELETE'); throw e; }
  return row;
}
async function saveOrder(H: string, buyer: string, o: any, told: any[]) {
  const old = o.order_number && await findOrder(H, o.store, o.order_number);
  if (!old) { const row = await addOrder(H, buyer, o); return { result: 'saved', detail: row.title, order_id: row.id }; }
  const ch = P.merge(old, { ...o, buyer }); if (Object.keys(ch).length) await db(`ord_orders?id=eq.${old.id}`, 'PATCH', ch);
  const mine = await packs(H, old.id), { updates, inserts } = old.completed_at ? { updates: [], inserts: [] } : P.mergePacks(mine, o.packages || []);
  for (const [id, u] of updates) { await db(`ord_packages?id=eq.${id}`, 'PATCH', u); told.push(news(mine.find((p: any) => p.id === id), u, old.title)); }
  for (const a of inserts) await db('ord_packages', 'POST', { ...P.pack({}), ...pick(a, K), order_id: old.id, household_id: H });
  return { result: 'updated', detail: ch.title || old.title, order_id: old.id };
}
function change(was: any, a: any) {
  const u: any = {};
  for (const k of ['carrier', 'tracking', 'track_date', 'last_event', 'last_event_at']) if (a[k]) u[k] = a[k];
  if (a.track_date) u.track_deadline = !!a.track_deadline;
  else if (a.est_to) { if (was.est_to && was.est_to !== a.est_to) { u.track_date = a.est_to; u.track_deadline = false; } else { u.est_from = a.est_from; u.est_to = a.est_to; } }
  if (RANK[a.status] > RANK[was.status]) u.status = a.status;
  return u;
}
async function savePackage(H: string, buyer: string, r: any, mail: string, told: any[]) {
  const a = r.pkg, known = a.tracking && (await db(`ord_packages?household_id=eq.${H}&tracking=eq.${encodeURIComponent(a.tracking)}&select=*`))[0];
  if (known?.received_at) return { result: 'ignored', detail: known.label || known.tracking, order_id: known.order_id || null };
  let to = known || null, order = r.order_number ? await findOrder(H, r.store, r.order_number) : null;
  if (!to && order) {
    const open = (await packs(H, order.id)).filter((p: any) => !p.received_at), free = open.filter((p: any) => !p.tracking || !a.tracking);
    // Several packages in one order: the same arrival day first, then the one that is one step behind this news
    const behind = free.filter((p: any) => RANK[p.status] < RANK[a.status]).sort((x: any, y: any) => RANK[y.status] - RANK[x.status]);
    to = (a.est_to && behind.find((p: any) => [p.est_to, p.track_date].includes(a.est_to))) || behind[0] || free[0] || null;
    if (!to && !open.length) return { result: 'ignored', detail: `${order.title} is already received`, order_id: order.id };
    if (!to) { await db('ord_packages', 'POST', { ...P.pack({}), ...pick(a, K), order_id: order.id, household_id: H }); return { result: 'updated', detail: order.title, order_id: order.id }; }
  }
  let item = '';
  if (!to && !order && r.item) { // only an item name, as with Vinted: it must fit exactly one order, otherwise a person decides
    const fits = P.itemMatch(await db(`ord_orders?household_id=eq.${H}&store=eq.${encodeURIComponent(r.store)}&select=*,ord_packages(*)&order=created_at.desc&limit=500`), r.store, r.item, r.on, r.count);
    const live = fits.filter((o: any) => !o.completed_at && o.ord_packages.some((p: any) => !p.received_at));
    if (fits.length === 1 && !live.length) return { result: 'ignored', detail: `${fits[0].title} is already received`, order_id: fits[0].id };
    if (live.length === 1 && live[0].ord_packages.length === 1) { order = live[0]; to = order.ord_packages[0]; }
    else { item = `${r.store} item: ${r.item}${r.count > 1 ? ` (bundle of ${r.count})` : ''}`; to = (await db(`ord_packages?household_id=eq.${H}&order_id=is.null&received_at=is.null&last_event=eq.${encodeURIComponent(item)}&select=*`))[0] || null; }
  }
  if (to) {
    const u = change(to, a); if (Object.keys(u).length) await db(`ord_packages?id=eq.${to.id}`, 'PATCH', u);
    const o = order || (to.order_id && (await db(`ord_orders?id=eq.${to.order_id}&select=id,title`))[0]);
    told.push(news(to, u, o?.title || to.label || `${a.carrier || 'A'} package${a.tracking ? ' ending ' + a.tracking.slice(-4) : ''}`));
    return { result: o || to.label || !item ? 'updated' : 'unmatched', detail: o?.title || to.label || r.item || a.tracking || '', order_id: o?.id || null };
  }
  if (r.order_number && r.store) { const row = await addOrder(H, buyer, { ...P.base(r.store, r.order_number, null), title: `${r.store} order`, todo: ['items', 'payment', 'date'], packages: [a] }); return { result: 'saved', detail: row.title, order_id: row.id }; }
  await db('ord_packages', 'POST', { ...P.pack({}), ...pick(a, K), ...(item ? { last_event: item } : {}), mail_id: mail, household_id: H });
  return { result: 'unmatched', detail: r.item || a.tracking || '', order_id: null };
}
// Attachments are opened in memory and never stored here. Small pictures are logos and signatures, so they don't count.
const isPdf = (a: any) => /pdf/i.test(a.content_type || '') || /\.pdf$/i.test(a.filename || ''), isPic = (a: any) => /^image\/(?!gif|svg)/i.test(a.content_type || '') && (a.size || 0) > 60000;
async function attached(id: string) {
  const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(id)}/attachments?limit=50`, { headers: { authorization: `Bearer ${env('RESEND_API_KEY').trim()}` } });
  if (!r.ok) throw new Error(`Resend said ${r.status} when asked for the attachments`); return ((await r.json()).data || []) as any[];
}
async function grab(a: any) { const f = await fetch(a.download_url); if (!f.ok) throw new Error(`The attachment could not be downloaded (${f.status})`); return await f.arrayBuffer(); }
const PICTURE = 'Picture: this has to be read on your phone or computer. Tap Read it.';
async function pdfs(id: string, mail: any) {
  const out: { name: string; text: string }[] = []; if (!(mail.attachments || []).some(isPdf)) return out;
  for (const a of (await attached(id)).filter(isPdf).slice(0, 5)) {
    const name = String(a.filename || 'PDF').slice(0, 100); if (a.size > 8e6) { out.push({ name, text: '' }); continue; }
    const bytes = await grab(a);
    try { const text = await (globalThis as any).PdfText.read(await import('npm:unpdf@3.1.1'), bytes); out.push({ name, text: text.replace(/\s/g, '').length > 40 ? text : '' }); } catch (e) { console.error('PDF not readable:', String((e as Error).message)); out.push({ name, text: '' }); }
  }
  return out;
}
const keep = (H: string, reason: string, text: string, asIs = false, mail: string | null = null) => db('ord_unread', 'POST', { household_id: H, reason, mail_id: mail, body: (asIs ? text : P.scrub(text)).slice(0, 30000) });

async function handle(id: string) {
  const res = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${env('RESEND_API_KEY').trim()}` } });
  if (!res.ok) throw new Error(`Resend said ${res.status} when asked for the email`);
  const mail = await res.json(), from = String(mail.from || mail.headers?.from || ''), addr = (from.match(/[\w.+-]+@[\w.-]+/) || [''])[0].toLowerCase();
  // Who forwarded it: the From address, or for automatic forwarding the mailbox named in the headers
  const seen = new Set<string>([addr]);
  for (const [k, v] of Object.entries(mail.headers || {})) if (/^(return-path|sender|x-forwarded-for|x-forwarded-to|delivered-to|x-original-to|resent-from|reply-to)$/i.test(k)) for (const m of String(v).matchAll(/[\w.+=-]+@[\w.-]+/g)) { const e = m[0].toLowerCase(); seen.add(e); seen.add(e.replace(/\+caf_=.*@/, '@')); }
  const members = await db('ord_members?select=*&order=joined_at'), me = members.find((m: any) => (m.emails || []).some((e: string) => seen.has(String(e).toLowerCase())));
  const owner = members.find((m: any) => m.role === 'owner'); if (!owner) throw new Error('No household yet');
  const H = (me || owner).household_id, subject = String(mail.subject || '').slice(0, 200);
  try { await db('ord_mail', 'POST', { id, household_id: H, sender: addr, subject }); }
  catch (e: any) { if (e.status === 409) return 'already handled'; throw e; }
  const finish = (x: any) => db(`ord_mail?id=eq.${encodeURIComponent(id)}`, 'PATCH', x);
  try {
    const have = [...new Set((await db(`ord_orders?household_id=eq.${H}&select=store&order=created_at.desc&limit=1000`)).map((o: any) => o.store))] as string[];
    const files = await pdfs(id, mail), body = understand(mail, from, have); let { text, reads } = body;
    if (files.length) { // the PDF is the point of the email; the message around it only counts if it holds an order itself
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(mail.created_at || Date.now()));
      const got = files.flatMap(f => f.text ? P.readMany(`Date: ${day}\n\n${f.text}`, have).map((r: any) => ({ ...r, raw: `PDF: ${f.name}\n${f.text}` })) : [{ type: 'unknown', reason: PICTURE, raw: `PDF: ${f.name}` }]);
      reads = [...got, ...reads.filter((r: any) => r.type !== 'unknown')]; text = files.map(f => f.text).join('\n\n');
    } else if (reads.every((r: any) => r.type === 'unknown') && (mail.attachments || []).length && (await attached(id)).some(isPic)) reads = [{ type: 'unknown', reason: PICTURE, raw: text }];
    if (!me) {
      const n = (await db(`ord_unread?household_id=eq.${H}&select=id&limit=200`)).length;
      const gmail = /@google\.com$/.test(addr) && /forward/i.test(subject); // its link must survive intact
      if (n < 200) await keep(H, gmail ? 'Gmail wants you to confirm forwarding. Open the link in this email.' : `Held: ${addr || 'the sender'} isn't on your list. If it's yours, add it under More, People, then tap Try again.`, `Subject: ${subject}\n${text}`, gmail, id);
      await finish({ result: 'held', detail: addr }); return 'held';
    }
    const told: any[] = []; let last: any = null; const usps: string[] = [];
    for (const r of reads) {
      if (r.type === 'orders') for (const o of r.orders) last = await saveOrder(H, me.name, o, told);
      else if (r.type === 'package') { last = await savePackage(H, me.name, r, id, told); if (r.digest) usps.push(last.result); }
      else { await keep(H, r.reason, `Subject: ${subject}\n${r.raw || text}`, false, id); last = { result: 'unread', detail: r.reason }; }
    }
    if (usps.length) { const n = usps.filter(x => x === 'unmatched').length; last = { result: 'updated', detail: `${usps.length} USPS package${usps.length > 1 ? 's' : ''}${n ? `, ${n} not matched to an order yet` : ''}`, order_id: null }; }
    if (!last) last = { result: 'ignored', detail: 'No packages listed', order_id: null };
    await finish(last);
    const sent = P.sentOn(text); if (!sent || P.daysBetween(sent, P.today()) <= 1) await tell(db, H, told.filter(Boolean)); // old emails update quietly
    return last.result;
  } catch (e) { await db(`ord_mail?id=eq.${encodeURIComponent(id)}`, 'DELETE').catch(() => {}); throw e; }
}

// Read an email again, after the reader has learned something new or an address was added. What it left behind last time is replaced.
async function reread(id: string) {
  const q = encodeURIComponent(id), [was] = await db(`ord_mail?id=eq.${q}&select=*`); if (!was || !['unread', 'held', 'unmatched'].includes(was.result)) return 'nothing to do';
  const old = await db(`ord_unread?mail_id=eq.${q}&select=id`), loose = await db(`ord_packages?mail_id=eq.${q}&order_id=is.null&received_at=is.null&label=eq.`, 'DELETE');
  await db(`ord_mail?id=eq.${q}`, 'DELETE');
  let result; try { result = await handle(id); }
  catch (e) { await db('ord_mail', 'POST', was); if (loose.length) await db('ord_packages', 'POST', loose); throw e; } // put everything back
  for (const u of old) await db(`ord_unread?id=eq.${u.id}`, 'DELETE');
  return result;
}
const cors = { 'access-control-allow-origin': 'https://orders.jamesgames.online', 'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type', 'access-control-allow-methods': 'POST, OPTIONS' };
// From the app: the signed-in person may only re-read emails the database lets them see
async function asked(req: Request, body: string) {
  const say = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { ...cors, 'content-type': 'application/json' } });
  try {
    const want = JSON.parse(body), id = want.files || want.reread, r = await fetch(`${env('SUPABASE_URL')}/rest/v1/ord_mail?id=eq.${encodeURIComponent(String(id))}&select=id`, { headers: { authorization: req.headers.get('authorization')!, apikey: req.headers.get('apikey') || '' } });
    if (!r.ok || !(await r.json()).length) return say({ error: 'Not found' }, 404);
    if (want.files) {
      const files = []; let room = 12e6; for (const a of (await attached(String(id))).filter((a: any) => isPdf(a) || isPic(a)).slice(0, 5)) { if ((room -= a.size || 0) < 0) break; const b = new Uint8Array(await grab(a)); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); files.push({ name: a.filename || 'picture', type: a.content_type || '', data: btoa(s) }); }
      return say({ files });
    }
    return say({ result: await reread(String(id)) });
  } catch (e) { console.error(String((e as Error).message || e)); return say({ error: 'Try again' }, 500); }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return new Response('ok');
  const body = await req.text();
  if (!req.headers.get('svix-id') && req.headers.get('authorization')) return asked(req, body);
  if (!await signed(req, body)) return new Response('bad signature', { status: 401 });
  const ev = JSON.parse(body);
  if (ev.type === 'orders.reread') { const out: any = {}; for (const id of ev.ids) out[id] = await reread(id).catch(e => 'failed: ' + e.message); return new Response(JSON.stringify(out)); }
  if (ev.type !== 'email.received' || !ev.data?.email_id) return new Response('ignored');
  try { return new Response(await handle(ev.data.email_id)); }
  catch (e) { console.error(String((e as Error).message || e)); return new Response('try again', { status: 500 }); }
});
