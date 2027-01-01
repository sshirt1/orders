// Checks notifications: real encryption, who gets told what, and the icon's number. deno run -A tests/push.test.ts
// deno-lint-ignore-file no-explicit-any
import { b64, keys, news, tell, un64, waiting } from '../supabase/functions/_shared/push.ts';
const eq = (a: any, b: any, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} got ${JSON.stringify(a)}\nwant ${JSON.stringify(b)}`); };
const dev = async (id: string, user: string, wants: string[], host = 'web.push.apple.com') => { const k = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair, auth = crypto.getRandomValues(new Uint8Array(16)); return { k, row: { id, user_id: user, household_id: 'H', wants, endpoint: `https://${host}/${id}`, p256dh: b64(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey))), auth: b64(auth) } }; };
// What a phone does with the message, written from the standard rather than from the sender
async function open(d: any, body: Uint8Array) {
  const salt = body.slice(0, 16), n = body[20], from = body.slice(21, 21 + n), data = body.slice(21 + n), t = new TextEncoder();
  const mac = async (k: Uint8Array, m: Uint8Array) => new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', k as any, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), m as any)), cat = (...a: Uint8Array[]) => new Uint8Array(a.flatMap(x => [...x]));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', from as any, { name: 'ECDH', namedCurve: 'P-256' }, false, []) } as any, d.k.privateKey, 256)), one = new Uint8Array([1]);
  const ikm = await mac(await mac(un64(d.row.auth), shared), cat(t.encode('WebPush: info\0'), un64(d.row.p256dh), from, one)), prk = await mac(salt, ikm);
  const key = (await mac(prk, cat(t.encode('Content-Encoding: aes128gcm\0'), one))).slice(0, 16), iv = (await mac(prk, cat(t.encode('Content-Encoding: nonce\0'), one))).slice(0, 12);
  const out = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv } as any, await crypto.subtle.importKey('raw', key as any, 'AES-GCM', false, ['decrypt']), data as any)); eq(out.at(-1), 2); return JSON.parse(new TextDecoder().decode(out.slice(0, -1)));
}
const a = await dev('a', 'u1', ['delivered', 'problem']), b = await dev('b', 'u2', ['out']), gone = await dev('gone', 'u2', ['delivered']), evil = await dev('evil', 'u2', ['delivered'], 'push.apple.com.evil.test');
const T: any = { ord_keys: [], ord_push: [a, b, gone, evil].map(d => d.row), ord_packages: [{ id: 'l' }], ord_orders: [{ id: 1, ord_packages: [{ status: 'delivered', received_at: null }, { status: 'shipped', received_at: null }] }, { id: 2, ord_packages: [{ status: 'shipped', received_at: '2027-01-01' }] }, { id: 3, ord_packages: [{ status: 'out', received_at: null }] }, { id: 4, ord_packages: [] }] };
const db = async (p: string, m = 'GET', x?: any) => { const t = p.split('?')[0]; if (m === 'POST') { T[t].push(x); return [x]; } if (m === 'DELETE') { const id = p.split('id=eq.')[1]; T[t] = T[t].filter((r: any) => r.id !== id); return []; } return T[t]; };
let sent: any[] = []; globalThis.fetch = (async (u: string, o: any) => { const id = u.split('/').pop()!; if (id === 'gone') return new Response('', { status: 410 }); sent.push({ id, u, h: o.headers, note: await open({ a, b, evil }[id], new Uint8Array(o.body)) }); return new Response('', { status: 201 }); }) as any;
eq(await waiting(db, 'H'), 3); // one delivered, one received but not confirmed, one named package
const was = { status: 'shipped', last_event: 'In transit', received_at: null };
eq([news(was, { status: 'delivered', last_event: 'Vinted says delivered. Report a problem by Jan 02, 10:56 AM' }, 'Hat'), news(was, { status: 'out' }, 'Hat')?.kind, news(was, { last_event: 'Pickup Failure: No Package Ready' }, 'Hat')?.kind, news({ ...was, last_event: 'Pickup Failure' }, { last_event: 'Pickup Failure again' }, 'Hat'), news(was, { track_date: '2027-01-02' }, 'Hat'), news({ ...was, received_at: 'x' }, { status: 'delivered' }, 'Hat')], [{ kind: 'delivered', title: 'Hat', text: 'Report a problem by Jan 02, 10:56 AM' }, 'out', 'problem', null, null, null]);
await tell(db, 'H', [{ kind: 'delivered', title: 'Hat', text: '' }, { kind: 'out', title: 'Mug', text: '' }]);
eq(sent.map(s => [s.id, s.note.title, s.note.badge]).sort(), [['a', 'Delivered: Hat', 3], ['b', 'Out for delivery: Mug', 3]]); eq(T.ord_push.map((r: any) => r.id), ['a', 'b', 'evil'], 'a device that turned it off is forgotten');
const [, jwt, pub] = sent[0].h.authorization.match(/^vapid t=([^,]+), k=(.+)$/), [h, p, s] = jwt.split('.'), claims = JSON.parse(new TextDecoder().decode(un64(p)));
eq([claims.aud, claims.exp - Date.now() / 1000 < 86400, pub], ['https://web.push.apple.com', true, (await keys(db)).public]); eq(T.ord_keys.length, 1);
eq(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await crypto.subtle.importKey('raw', un64(pub) as any, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']), un64(s) as any, new TextEncoder().encode(h + '.' + p)), true);
sent = []; await tell(db, 'H', [1, 2, 3].map(i => ({ kind: 'delivered', title: 'Box ' + i, text: '' }))); eq([sent.length, sent[0].note.title, sent[0].note.body], [1, 'Delivered: 3 packages', 'Box 1, Box 2, Box 3']); sent = []; await tell(db, 'H', [{ kind: 'delivered', title: 'x', text: '' }], 'u1'); eq(sent.length, 0);
await tell((async () => { throw new Error('db down'); }) as any, 'H', [{ kind: 'delivered', title: 'x' }]);
console.log('All notification checks passed');
