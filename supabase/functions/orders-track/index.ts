// Looks up open SpeedX packages on SpeedX's public tracking page. From the app it acts with the signed-in person's own access,
// so the database rules decide which packages it can see or change. The database's own timer also calls it, with a private token. It is slow on purpose: a few packages, a few times a day.
// deno-lint-ignore-file no-explicit-any
import '../../../speedx.js';
import { news, server, tell } from '../_shared/push.ts';
const X = (globalThis as any).SpeedX;
const cors = { 'access-control-allow-origin': 'https://orders.jamesgames.online', 'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type', 'access-control-allow-methods': 'POST, OPTIONS' };
const say = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { ...cors, 'content-type': 'application/json' } });
const RANK: Record<string, number> = { ordered: 0, shipped: 1, out: 2, delivered: 3 };
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  let auth = req.headers.get('authorization') || '', apikey = req.headers.get('apikey') || ''; const db = server(), token = req.headers.get('x-cron');
  if (token) { const [k] = await db('ord_keys?name=eq.cron&select=value').catch(() => []); if (!k || token !== k.value.token) return say({ error: 'No' }, 401); apikey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''; auth = 'Bearer ' + apikey; }
  if (req.method !== 'POST' || !auth || !apikey) return say({ error: 'Sign in first' }, 401);
  const ask = (await req.json().catch(() => ({}))) || {}, only = typeof ask.id === 'string' ? ask.id : '', rest = (path: string, method = 'GET', body?: unknown) => fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/${path}`, { method, headers: { authorization: auth, apikey, 'content-type': 'application/json', prefer: 'return=minimal' }, body: body ? JSON.stringify(body) : undefined });
  const wait = only || ask.all === true ? 5 : token ? 90 : 180, before = new Date(Date.now() - wait * 60000).toISOString();
  const r = await rest(`ord_packages?carrier=eq.SpeedX&received_at=is.null&status=neq.delivered&tracking=not.is.null&or=(checked_at.is.null,checked_at.lt.${before})${only ? '&id=eq.' + encodeURIComponent(only) : ''}&select=id,household_id,tracking,status,last_event,last_event_at,received_at,label,ord_orders(title,completed_at,flag)&order=checked_at.asc.nullsfirst&limit=25`);
  if (!r.ok) return say({ error: 'Sign in first' }, r.status === 400 ? 400 : 401);
  let checked = 0, changed = 0, failed = 0; const told = new Map<string, any[]>();
  for (const p of await r.json()) {
    if (!/^SPX[A-Z0-9]{8,24}$/.test(p.tracking) || p.ord_orders?.completed_at || p.ord_orders?.flag === 'canceled') continue;
    try {
      const page = await fetch('https://tracking.speedx.io/' + p.tracking, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(10000) }); if (!page.ok) throw new Error(String(page.status));
      const now = X.read(await page.text()), u: any = { checked_at: new Date().toISOString() };
      if (now) { u.last_event = now.last_event; u.last_event_at = now.last_event_at; if (RANK[now.status] > RANK[p.status]) u.status = now.status; if (now.last_event !== p.last_event || now.last_event_at !== p.last_event_at) changed++; }
      const s = await rest(`ord_packages?id=eq.${p.id}`, 'PATCH', u); if (!s.ok) throw new Error('save ' + s.status);
      const n = now && news(p, u, p.ord_orders?.title || p.label || 'SpeedX package ending ' + p.tracking.slice(-4)); if (n) told.set(p.household_id, [...(told.get(p.household_id) || []), n]);
      checked++;
    } catch (e) { failed++; console.error('SpeedX lookup failed:', String((e as Error).message)); }
    await new Promise(f => setTimeout(f, 400));
  }
  // Someone looking at the app already sees the news; the others get it
  let me = ''; if (!token) try { me = JSON.parse(atob(auth.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub || ''; } catch { /* tell everyone */ }
  for (const [H, l] of told) await tell(db, H, l, me);
  return say({ checked, changed, failed });
});
