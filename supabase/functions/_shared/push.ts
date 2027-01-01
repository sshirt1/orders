// Sends notifications with the standard Web Push protocol (RFC 8291 and RFC 8292), no outside service or library.
// deno-lint-ignore-file no-explicit-any
const enc = new TextEncoder();
export const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const un64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const join = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hkdf(salt: Uint8Array, key: Uint8Array, info: Uint8Array, n: number) {
  const k = await crypto.subtle.importKey('raw', key as any, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info } as any, k, n * 8));
}
export async function seal(p256dh: string, auth: string, text: string) {
  const them = un64(p256dh), me = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair, mine = new Uint8Array(await crypto.subtle.exportKey('raw', me.publicKey));
  const pub = await crypto.subtle.importKey('raw', them as any, { name: 'ECDH', namedCurve: 'P-256' }, false, []), shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub } as any, me.privateKey, 256));
  const ikm = await hkdf(un64(auth), shared, join(enc.encode('WebPush: info\0'), them, mine), 32), salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16) as any, 'AES-GCM', false, ['encrypt']), iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv } as any, key, join(enc.encode(text), new Uint8Array([2])) as any));
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, body);
}
type DB = (path: string, method?: string, body?: unknown) => Promise<any>;
// The signing pair is made here the first time it is needed and kept in a table only the server can read
export async function keys(db: DB) {
  let [row] = await db('ord_keys?name=eq.push&select=value');
  if (!row) {
    const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    try { await db('ord_keys', 'POST', { name: 'push', value: { private: await crypto.subtle.exportKey('jwk', k.privateKey), public: b64(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))) } }); } catch { /* another request made it first */ }
    [row] = await db('ord_keys?name=eq.push&select=value');
  }
  return row.value;
}
async function pass(endpoint: string, k: any) {
  const part = (x: unknown) => b64(enc.encode(JSON.stringify(x))), msg = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://orders.jamesgames.online' });
  const key = await crypto.subtle.importKey('jwk', k.private, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return `vapid t=${msg}.${b64(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(msg))))}, k=${k.public}`;
}
// Only the browsers' own push services, so a saved address can never point anywhere else
const OK = /^https:\/\/(?:[\w-]+\.)*(?:push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;
async function post(db: DB, k: any, s: any, note: unknown) {
  if (!OK.test(s.endpoint)) return 'blocked';
  const r = await fetch(s.endpoint, { method: 'POST', headers: { authorization: await pass(s.endpoint, k), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' }, body: await seal(s.p256dh, s.auth, JSON.stringify(note)) as any, signal: AbortSignal.timeout(10000) });
  if (r.status === 404 || r.status === 410) { await db(`ord_push?id=eq.${s.id}`, 'DELETE'); return 'gone'; } // turned off on that device
  if (!r.ok) { console.error('Push refused:', new URL(s.endpoint).host, r.status, (await r.text()).slice(0, 200)); return 'refused'; }
  return 'sent';
}
// How many things are waiting to be checked off: packages marked delivered, and received orders not yet confirmed
export async function waiting(db: DB, H: string) {
  const open = await db(`ord_orders?household_id=eq.${H}&completed_at=is.null&flag=is.null&select=id,ord_packages(status,received_at)`), loose = await db(`ord_packages?household_id=eq.${H}&order_id=is.null&received_at=is.null&status=eq.delivered&label=neq.&select=id`);
  return loose.length + open.reduce((n: number, o: any) => { const p = o.ord_packages || []; return n + (p.length && p.every((x: any) => x.received_at) ? 1 : p.filter((x: any) => !x.received_at && x.status === 'delivered').length); }, 0);
}
export const TROUBLE = /fail|attempt|undeliver|unable|return to sender|exception|damaged|refused|could not be delivered/i;
// What a change to a package means to a person, or null if it is not worth a notification
export function news(was: any, u: any, title: string) {
  if (was.received_at || u.received_at) return null;
  const ev = u.last_event ?? '', text = ev.replace(/^(?:Vinted|Amazon) says delivered[^.]*\.?\s*/i, '');
  if (u.status && u.status !== was.status) { if (u.status === 'delivered') return { kind: 'delivered', title, text }; if (u.status === 'out') return { kind: 'out', title, text: '' }; }
  if (ev && ev !== was.last_event && (u.status || was.status) !== 'delivered' && TROUBLE.test(ev) && !TROUBLE.test(was.last_event || '')) return { kind: 'problem', title, text: ev };
  return null;
}
const SAY: Record<string, [string, string]> = { delivered: ['Delivered', 'Tap to check it off.'], out: ['Out for delivery', 'It should come today.'], problem: ['Delivery problem', ''] };
// Never throws: a notification that fails must not stop an order from being saved
export async function tell(db: DB, H: string, items: any[], skipUser = '') {
  try {
    if (!items.length) return;
    const subs = (await db(`ord_push?household_id=eq.${H}&select=*`)).filter((s: any) => s.user_id !== skipUser); if (!subs.length) return;
    const k = await keys(db), badge = await waiting(db, H);
    await Promise.all(subs.map(async (s: any) => {
      for (const kind of ['problem', 'delivered', 'out']) {
        const l = items.filter(x => x.kind === kind); if (!l.length || !s.wants.includes(kind)) continue;
        const [head, hint] = SAY[kind], note = l.length === 1 ? { title: `${head}: ${l[0].title}`, body: [l[0].text, hint].filter(Boolean).join(' ') } : { title: `${head}: ${l.length} packages`, body: l.map(x => x.title).join(', ').slice(0, 180) };
        await post(db, k, s, { ...note, badge, tag: kind + '-' + Date.now() }).catch(e => console.error('Push failed:', e.message));
      }
    }));
  } catch (e) { console.error('Notifications skipped:', String((e as Error).message)); }
}
export async function test(db: DB, user: string, H: string) {
  const subs = await db(`ord_push?user_id=eq.${user}&select=*`), k = await keys(db), badge = await waiting(db, H);
  return await Promise.all(subs.map((s: any) => post(db, k, s, { title: 'Notifications are on', body: 'This is what a delivery update will look like.', badge, tag: 'test' }).catch(() => 'failed')));
}
export function server(): DB {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', base = Deno.env.get('SUPABASE_URL');
  return async (path, method = 'GET', body) => {
    const r = await fetch(`${base}/rest/v1/${path}`, { method, headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', prefer: 'return=representation' }, body: body === undefined ? undefined : JSON.stringify(body) }), t = await r.text();
    if (!r.ok) throw new Error(`${method} ${path.split('?')[0]}: ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : [];
  };
}
