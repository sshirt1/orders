// Runs the real SpeedX updater against a stand-in. deno run -A tests/track.test.ts
// deno-lint-ignore-file no-explicit-any
Deno.env.set('SUPABASE_URL', 'http://db'); Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'srv');
const eq = (a: any, b: any) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`got ${JSON.stringify(a)}\nwant ${JSON.stringify(b)}`); };
const html = (w: string) => `<div>Most Recent Event</div><div>${w}</div><div>${w}</div><div>Date &amp; Time</div><div>Jan 2 2027 at 09:12 AM PST</div><div>CITY</div><div>Springfield, IL</div><div>All SpeedX Events</div>`;
const row = (id: string, tracking: string, status = 'shipped') => ({ household_id: 'H', received_at: null, label: '', ord_orders: { title: 'Hat ' + id, completed_at: null, flag: null }, id, tracking, status, last_event: 'x', last_event_at: null });
let asked: string[] = [], rows: any[] = [], seen: string[] = [], saved: any = {};
globalThis.fetch = (async (u: string, o: any = {}) => {
  if (u.startsWith('http://db') && /ord_push/.test(u)) { asked.push(u); return new Response('[]'); } if (u.startsWith('http://db') && /ord_keys/.test(u)) return new Response(JSON.stringify([{ value: { token: 'tok' } }]));
  if (u.startsWith('http://db')) { if (!['Bearer me', 'Bearer srv'].includes(o.headers.authorization)) return new Response('{}', { status: 401 }); if (o.method === 'PATCH') { saved[u.split('eq.')[1]] = JSON.parse(o.body); return new Response(null, { status: 204 }); } seen.push(u); return new Response(JSON.stringify(rows)); }
  if (u.endsWith('SPXAAA11111111')) return new Response(html('Out for delivery')); if (u.endsWith('SPXBBB11111111')) return new Response('<p>No tracking information</p>'); return new Response('down', { status: 503 });
}) as any;
let serve: any; (Deno as any).serve = (f: any) => { serve = f; };
await import('../supabase/functions/orders-track/index.ts');
const call = async (h: any = { authorization: 'Bearer me', apikey: 'k' }, b: any = {}) => { const r = await serve(new Request('http://x', { method: 'POST', headers: h, body: JSON.stringify(b) })); return [r.status, await r.json()]; };
eq((await call({}))[0], 401); eq((await call({ authorization: 'Bearer other', apikey: 'k' }))[0], 401);
rows = [row('1', 'SPXAAA11111111'), row('2', 'SPXBBB11111111'), row('3', 'SPXCCC11111111'), row('4', 'http://evil')];
eq(await call(), [200, { checked: 2, changed: 1, failed: 1 }]); eq(Object.keys(saved), ['1', '2']); eq([saved[1].status, saved[1].last_event, Object.keys(saved[2])], ['out', 'Out for delivery (Springfield, IL)', ['checked_at']]);
await call(undefined, { id: 'abc&x=1' }); eq(/id=eq\.abc%26x%3D1&/.test(seen.at(-1)!), true);
await call(undefined, { all: true }); const age = (u: string) => Math.round((Date.now() - Date.parse(decodeURIComponent(u).match(/checked_at\.lt\.([^)]+)/)![1])) / 60000); eq([age(seen.at(-1)!), /id=eq/.test(seen.at(-1)!)], [5, false]); await call(); eq(age(seen.at(-1)!), 180);
eq(asked.length > 0, true); eq((await call({ 'x-cron': 'wrong' }))[0], 401); asked = []; eq((await call({ 'x-cron': 'tok' }))[0], 200); eq([age(seen.at(-1)!), asked.length], [90, 1]);
console.log('All updater checks passed');
