// Runs the real inbox function against a stand-in for Resend and the database. Made-up data only.
// deno run -A tests/inbox.test.ts
// deno-lint-ignore-file no-explicit-any
const SECRET = btoa('a-test-signing-secret-0123456789');
for (const [k, v] of Object.entries({ RESEND_WEBHOOK_SECRET: 'whsec_' + SECRET, RESEND_API_KEY: 're_test', SUPABASE_URL: 'http://db', SUPABASE_SERVICE_ROLE_KEY: 'srv' })) Deno.env.set(k, v);
const eq = (a: any, b: any, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}\n got ${JSON.stringify(a)}\nwant ${JSON.stringify(b)}`); };
const files: any = {}; let T: any, mails: any = {}, n = 0, failOn = '';
const reset = () => T = { ord_members: [{ household_id: 'H', role: 'owner', name: 'Sam', emails: ['sam@yahoo.test', 'sam@gmail.test'], joined_at: '1' }, { household_id: 'H', role: 'member', name: 'Alex', emails: ['alex@msn.test'], joined_at: '2' }], ord_orders: [], ord_packages: [], ord_unread: [], ord_mail: [] };
globalThis.fetch = (async (url: string, o: any = {}) => {
  const u = new URL(url), J = (x: any, s = 200) => new Response(JSON.stringify(x), { status: s });
  if (u.host === 'files') return new Response(files[u.pathname.slice(1)]);
  if (u.host === 'api.resend.com' && u.pathname.endsWith('/attachments')) return J({ data: mails[u.pathname.split('/').at(-2)!].attachments.map((a: any) => ({ ...a, download_url: 'http://files/' + a.filename })) });
  if (u.host === 'api.resend.com') { const m = mails[u.pathname.split('/').pop()!]; return m ? J(m) : J({}, 404); }
  const t = u.pathname.split('/').pop()!, m = o.method || 'GET'; if (!T[t]) return J({ message: 'no table ' + t }, 404);
  if (failOn === `${m} ${t}`) return J({ message: 'down' }, 503);
  const hit = (r: any) => [...u.searchParams].every(([k, v]) => ['select', 'order', 'limit'].includes(k) || (v.startsWith('eq.') ? String(r[k]) === v.slice(3) : r[k] == null));
  if (m === 'POST') { const rows = [].concat(JSON.parse(o.body)) as any[]; if (t === 'ord_mail' && T[t].some((r: any) => r.id === rows[0].id)) return J({}, 409); const k = rows.map(r => Object.keys(r).sort().join()); if (new Set(k).size > 1) return J({ message: 'All object keys must match' }, 400); const add = rows.map(r => ({ id: 'x' + ++n, ...r })); T[t].push(...add); return J(add, 201); }
  const rows = T[t].filter(hit);
  if (m === 'PATCH') { rows.forEach((r: any) => Object.assign(r, JSON.parse(o.body))); return J(rows); }
  if (m === 'DELETE') { T[t] = T[t].filter((r: any) => !hit(r)); return J(rows); }
  return J(rows.map((r: any) => t === 'ord_orders' ? { ...r, ord_packages: T.ord_packages.filter((p: any) => p.order_id === r.id) } : r));
}) as any;
let serve: any; (Deno as any).serve = (f: any) => { serve = f; };
await import('../supabase/functions/orders-inbox/index.ts');
async function hook(id: string, bad = '') {
  const body = JSON.stringify({ type: 'email.received', data: { email_id: id } }), ts = String(Math.floor(Date.now() / 1000) - (bad === 'old' ? 999 : 0));
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(atob(SECRET), c => c.charCodeAt(0)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`m1.${ts}.${body}`)))));
  const r = await serve(new Request('http://x', { method: 'POST', body: bad === 'edit' ? body + ' ' : body, headers: { 'svix-id': 'm1', 'svix-timestamp': ts, 'svix-signature': 'v1,AAAA v1,' + sig } }));
  return `${r.status} ${await r.text()}`;
}
const send = (from: string, x: any) => { const id = 'mail' + ++n; mails[id] = { from, subject: 'Fwd: order', created_at: '2026-12-31T20:00:00Z', headers: {}, ...x }; return hook(id); };

const body = (head: string) => `${head}\nOrder date: Tue, Dec 29, 2026\nOrder number: #2000111-12345678\nThanks for your order, Sam!\nArrives Mon, Jan 4\n12 Oak Street\n1 item  See item\n quantity 2 item Desk Lamp\nOrder total\nIncludes all fees, taxes and discounts\t$40.00\nPayment method\nVISA card image\nEnding in 1111\n$40.00\nRecently viewed items\nquantity 1 item Not Mine`;
const heads: Record<string, string> = {
  iPhone: 'Begin forwarded message:\n\nFrom: "Walmart.com" <help@walmart.com>\nDate: December 29, 2026 at 10:34:01 PM CST\nTo: sam@yahoo.test\nSubject: Thanks for your order',
  Gmail: '---------- Forwarded message ---------\nFrom: Walmart.com <help@walmart.com>\nDate: Tue, Dec 29, 2026 at 10:34 PM\nSubject: Thanks for your order\nTo: <sam@gmail.test>',
  Yahoo: '----- Forwarded Message -----\nFrom: "Walmart.com" <help@walmart.com>\nTo: "sam@yahoo.test" <sam@yahoo.test>\nSent: Tuesday, December 29, 2026 at 10:34:01 PM CST\nSubject: Thanks for your order',
  Outlook: '________________________________\nFrom: Walmart.com <help@walmart.com>\nSent: Tuesday, December 29, 2026 10:34 PM\nTo: alex@msn.test <alex@msn.test>\nSubject: Thanks for your order',
};
const html = (t: string) => `<html><head><style>.a{color:red}</style></head><body>${t.split('\n').map(l => `<div>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').split('\t').map(c => `<span>${c}</span>`).join('&nbsp;')}</div>`).join('\n')}</body></html>`;
eq(await hook('none', 'edit'), '401 bad signature'); eq(await hook('none', 'old'), '401 bad signature');
for (const [app, h] of Object.entries(heads)) for (const kind of ['text', 'html']) {
  reset(); const who = app === 'Outlook' ? 'Alex <alex@msn.test>' : 'Sam <sam@yahoo.test>';
  eq(await send(who, kind === 'text' ? { text: body(h) } : { html: html(body(h)) }), '200 saved', `${app} ${kind}`);
  const o = T.ord_orders[0]; eq([T.ord_orders.length, o.store, o.order_number, o.purchase_date, o.total, o.items, o.buyer, T.ord_packages[0].est_to], [1, 'Walmart', '2000111-12345678', '2026-12-29', 40, '2x Desk Lamp', app === 'Outlook' ? 'Alex' : 'Sam', '2027-01-04'], `${app} ${kind}`);
}
// item named only in the picture description, filled in when the email is sent again
reset(); await send('sam@yahoo.test', { html: html(body(heads.Yahoo)).replace(/<div><span> quantity 2 item Desk Lamp<\/span><\/div>/, '') }); eq(T.ord_orders[0].todo, ['items']);
await send('sam@yahoo.test', { html: html(body(heads.Yahoo)).replace(/<span> quantity 2 item Desk Lamp<\/span>/, '<img width="80" alt="quantity 2 item Desk Lamp, 15&quot; &amp; Shade" src="x">') }); eq([T.ord_orders.length, T.ord_orders[0].title, T.ord_orders[0].todo], [1, '2x Desk Lamp, 15" & Shade', []], 'alt');
reset(); await send('sam@gmail.test', { text: body(heads.Gmail) });
// the same email twice, then a shipping notice
eq(await send('sam@gmail.test', { text: body(heads.Gmail) }), '200 updated'); eq([T.ord_orders.length, T.ord_packages.length], [1, 1]);
const id = T.ord_mail[0].id; eq(await hook(id), '200 already handled'); eq(T.ord_orders.length, 1);
// nothing typed by hand is overwritten
T.ord_orders[0].title = 'My lamp'; T.ord_orders[0].notes = 'gift'; await send('sam@gmail.test', { text: body(heads.Gmail) }); eq([T.ord_orders[0].title, T.ord_orders[0].notes], ['My lamp', 'gift']);
const ship = (x: string) => `From: Walmart.com <help@walmart.com>\nDate: Dec 31, 2026\nSubject: Shipped\n\nYour package has shipped\nOrder number: #2000111-12345678\n${x}`;
eq(await send('sam@gmail.test', { text: ship('Arrives Tue, Jan 5\nFedEx tracking number 123456789012') }), '200 updated');
eq([T.ord_packages.length, T.ord_packages[0].tracking, T.ord_packages[0].status, T.ord_packages[0].track_date], [1, '123456789012', 'shipped', '2027-01-05']);
T.ord_packages[0].received_at = '2027-01-05'; T.ord_orders[0].completed_at = '2027-01-05'; eq(await send('sam@gmail.test', { text: body(heads.Gmail) }), '200 updated'); eq(T.ord_packages.length, 1);
// a shipping notice with no order yet, then its confirmation
reset(); eq(await send('sam@gmail.test', { text: ship('Arrives Tue, Jan 5\nFedEx tracking number 123456789012') }), '200 saved'); await send('sam@gmail.test', { text: body(heads.Gmail) });
eq([T.ord_orders.length, T.ord_packages.length, T.ord_orders[0].total, T.ord_orders[0].items, T.ord_orders[0].purchase_date, T.ord_orders[0].title, T.ord_orders[0].todo], [1, 1, 40, '2x Desk Lamp', '2026-12-29', '2x Desk Lamp', []], 'late confirmation');
// Vinted tracking with no order number or item is never guessed at
reset(); await send('sam@yahoo.test', { text: 'On Dec 30, 2026, at 1:32 AM, Team Vinted <no-reply@vinted.com> wrote:\nYour Vinted purchase receipt:\nSeller\tsomeone1\nOrder\t\nBlue shirt\nPaid\t$17.01\nPayment method\tVinted Wallet ($4.00), Apple Pay ($13.01)\nPayment date\t12/30/2026 12:31 AM\nTransaction ID\t12345678901\nSellers have up to 7 days' });
eq(await send('sam@yahoo.test', { text: 'From: Team Vinted <no-reply@vinted.com>\nDate: Dec 31, 2026\n\nYour order has been shipped\nTracking code SPXCHI111111111111\nDelivery by Jan 08' }), '200 unmatched', 'vinted ship'); eq([T.ord_packages.length, T.ord_packages[0].tracking], [2, null]);
// Vinted updates name only the item
const up = (x: string) => `---------- Forwarded message ---------\nFrom: Team Vinted <no-reply@vinted.com>\nDate: Thu, Dec 31, 2026 at 9:00 AM\nSubject: Order update for ${x}\nTo: <sam@gmail.test>\n\nHi,\n\nYour order is on its way! It\u2019ll be delivered by the end of the day on Jan 01 for ${x.replace(' ', '\n')}\n\nGo to conversation\n\nThis email was sent by Vinted, Vinted Inc., 1000 N. West Street`;
const V = (title: string, items: string, x: any = {}) => { const id = 'v' + ++n; T.ord_orders.push({ id, household_id: 'H', store: 'Vinted', order_number: id, purchase_date: '2026-12-23', title, items, flag: null, completed_at: null, ...x }); T.ord_packages.push({ id: 'p' + id, household_id: 'H', order_id: id, status: 'ordered', tracking: null, received_at: x.completed_at || null, label: '' }); return id; };
const at = (id: string) => { const p = T.ord_packages.find((p: any) => p.order_id === id); return [p.status, p.track_date ?? null]; };
reset(); const jacket = V('Blue wool jacket', 'Blue wool jacket'), renamed = V('Kids stuff', 'Red hat\nGloves\nScarf'), other = V('Blue wool jacket size 4', 'Blue wool jacket size 4'), pile = V('Coats', 'Blue wool jacket\nGreen coat');
eq(await send('sam@gmail.test', { text: up('Blue wool jacket') }), '200 updated'); eq([at(jacket), at(renamed), at(other), at(pile)], [['shipped', '2027-01-01'], ['ordered', null], ['ordered', null], ['ordered', null]], 'exact item');
eq(await send('sam@gmail.test', { text: up('Bundle 3 items') }), '200 updated'); eq([at(renamed), at(pile)], [['shipped', '2027-01-01'], ['ordered', null]], 'bundle');
// a bundle update names the first item in the subject and the count in the text; another bundle of the same size is left alone
const bundle = (first: string, k: number, by: string) => `---------- Forwarded message ---------\nFrom: Team Vinted <no-reply@vinted.com>\nDate: Thu, Dec 31, 2026 at 9:00 AM\nSubject: Order update for ${first}\n\nYour order is on its way! It\u2019ll be delivered by the end of the day on ${by} for your bundle of ${k} items\n\nGo to conversation`;
const three = V('My name for it', 'Green sock\nBlue sock\nRed sock'), three2 = V('Bundle 3 items', 'Plate\nBowl\nCup');
eq(await send('sam@gmail.test', { text: bundle('Plate', 3, 'Jan 11') }), '200 updated'); eq([at(three), at(three2)], [['ordered', null], ['shipped', '2027-01-11']]); eq(await send('sam@gmail.test', { text: bundle('Green sock', 2, 'Jan 9') }), '200 unmatched');
// Vinted's delivered email
const done = (x: string) => `---------- Forwarded message ---------\nFrom: Team Vinted <no-reply@vinted.com>\nDate: Thu, Dec 31, 2026 at 9:00 AM\nSubject: ${x} - Confirmation needed\n\nYour order has been marked as delivered.\n\nIf your order wasn\u2019t delivered, you can report the issue.\n\nYou have until Jan 02 10:56 AM to report an issue.`;
const sole = V('Long-sleeve shirt - red', 'Long-sleeve shirt - red'); for (const [t, id] of [['Long-sleeve shirt - red', sole], ['Green sock', three]]) { eq(await send('sam@gmail.test', { text: done(t) }), '200 updated', t); const p = T.ord_packages.find((p: any) => p.order_id === id); eq([p.status, p.received_at, p.last_event], ['delivered', null, 'Vinted says delivered. Report a problem by Jan 02, 10:56 AM']); }
eq(await send('sam@gmail.test', { text: up('Long-sleeve shirt - red') }), '200 updated'); eq(at(sole)[0], 'delivered', 'a late shipping email does not undo delivery');
V('Blue wool jacket', 'Blue wool jacket'); const was = T.ord_packages.length; for (const _ of [1, 2]) eq(await send('sam@gmail.test', { text: up('Blue wool jacket') }), '200 unmatched', 'two fit'); eq([T.ord_packages.length, T.ord_packages.at(-1).last_event], [was + 1, 'Vinted item: Blue wool jacket']);
eq(await send('sam@gmail.test', { text: up('Mystery lamp') }), '200 unmatched'); V('Old boots', 'Old boots', { completed_at: '2026-12-30' }); eq(await send('sam@gmail.test', { text: up('Old boots') }), '200 ignored');
eq(await send('sam@gmail.test', { html: html(up('Coats')) }), '200 updated'); eq(at(pile), ['shipped', '2027-01-01'], 'html');
// USPS daily digest
const dig = (a: string) => `---------- Forwarded message ---------\nFrom: USPS Informed Delivery <USPSInformeddelivery@email.informeddelivery.usps.com>\nDate: Thu, Dec 31, 2026 at 7:19 AM\nSubject: Your Daily Digest for Thu, 12/31 is ready to view\n\nYou have 0 mailpiece(s) and 3 inbound package(s) arriving soon.\nPACKAGES\nExpected Today\n0 item(s)\nNo packages are available to display.\nExpected 1-2 Days\n1 item(s)\nFROM:\n9400100000000000000001\nEstimated Delivery on: Saturday, ${a}\nAwaiting From Sender\n2 item(s)\nFROM:\nSOME SHOP\n9400100000000000000002\nFROM:\n9400100000000000000003\nOutbound\n1 item(s)\nFROM:\n9400100000000000000009\nInformed Delivery at Your Fingertips!`;
reset(); const hat = V('Hat', 'Hat'); T.ord_packages[0].tracking = '9400100000000000000001'; T.ord_packages[0].track_date = '2027-01-05';
eq(await send('sam@gmail.test', { html: html(dig('Jan 02')) }), '200 updated'); eq(at(hat), ['shipped', '2027-01-02']); eq(T.ord_packages.slice(1).map((p: any) => [p.tracking, p.status, p.last_event, p.order_id ?? null]), [['9400100000000000000002', 'ordered', 'USPS: waiting for the sender to ship, from SOME SHOP', null], ['9400100000000000000003', 'ordered', 'USPS: waiting for the sender to ship', null]]);
T.ord_packages[1].received_at = '2026-12-31'; await send('sam@gmail.test', { text: dig('Jan 03') }); eq([T.ord_packages.length, at(hat)[1], T.ord_mail.at(-1).detail], [3, '2027-01-03', '3 USPS packages'], 'next day');
// USPS's one-package emails (layout assumed until a real one is seen)
const mv = (s: string, b: string) => `---------- Forwarded message ---------\nFrom: auto-reply@usps.com <auto-reply@usps.com>\nDate: Sat, Jan 2, 2027 at 7:00 AM\nSubject: USPS\u00ae ${s} 9400100000000000000001\n\nHello,\n${b}\nTracking Number: 9400100000000000000001`;
await send('sam@gmail.test', { text: mv('Expected Delivery on Saturday, January 2, 2027 arriving by 9:00pm', 'Your item is out for delivery on January 2, 2027 at 6:10 am in SPRINGFIELD, IL 62701.') }); eq([at(hat), T.ord_packages[0].last_event], [['out', '2027-01-02'], 'USPS: out for delivery']);
await send('sam@gmail.test', { text: mv('Item Delivered, In/At Mailbox', 'Your item was delivered in or at the mailbox at 1:12 pm on January 2, 2027 in SPRINGFIELD, IL 62701.') }); eq([at(hat)[0], T.ord_packages[0].received_at, T.ord_packages.length], ['delivered', null, 3]);
// reading an email again once its order exists, and putting things back if that fails
reset(); eq(await send('sam@gmail.test', { text: up('Teapot') }), '200 unmatched'); await send('sam@gmail.test', { text: 'Hi there' }); const pot = V('Teapot', 'Teapot'), mid = T.ord_mail[0].id;
const again = (id: string, who = 'Bearer me') => serve(new Request('http://x', { method: 'POST', headers: { authorization: who, apikey: 'k' }, body: JSON.stringify({ reread: id }) })).then(async (r: any) => [r.status, await r.json()]);
eq(await again('nope'), [404, { error: 'Not found' }]); const keep = mails[mid]; delete mails[mid]; eq((await again(mid))[0], 500); eq([T.ord_mail.length, T.ord_packages.filter((p: any) => !p.order_id).length], [2, 1]); mails[mid] = keep;
eq(await again(mid), [200, { result: 'updated' }]); eq([at(pot)[0], T.ord_packages.length], ['shipped', 1]); eq(await again(T.ord_mail.find((m: any) => m.result === 'unread').id), [200, { result: 'unread' }]); eq(T.ord_unread.length, 1);
// Amazon: the progress bar lists every step, the subject says which one it is
const amz = (sub: string, x = '') => `---------- Forwarded message ---------\nFrom: Amazon.com <shipment-tracking@amazon.com>\nDate: Wed, Dec 30, 2026 at 9:00 AM\nSubject: ${sub}\nTo: <sam@gmail.test>\n\nOrdered\nShipped\nOut for delivery\nDelivered\nArriving Saturday\nOrder #\n111-1111111-2222222\n${x}`;
reset(); await send('sam@gmail.test', { text: amz('Ordered: "Blue mug"', 'Grand Total:\t$9.00') }); eq([T.ord_orders.length, T.ord_orders[0].total], [1, 9]);
for (const [s, want] of [['Shipped: "Blue mug"', 'shipped'], ['Out for delivery: "Blue mug"', 'out'], ['Delivered: "Blue mug"', 'delivered']]) { eq(await send('sam@gmail.test', { text: amz(s, 'Grand Total:\t$9.00') }), '200 updated', s); eq([T.ord_orders.length, T.ord_packages.at(-1).status, T.ord_packages.at(-1).received_at, T.ord_orders[0].completed_at], [1, want, null, null], s); }
// the order details page, emailed as a web page, fills in the order its confirmation started
reset(); await send('sam@gmail.test', { text: amz('Ordered: 1 item: Kitchen', '1 item: Kitchen\nOrder # 111-1111111-2222222\nGrand Total:\t$0.00').replace('Arriving Saturday\nOrder #\n111-1111111-2222222\n', '') });
const det = `<div>Order Details</div><div>Order placed December 30, 2026</div><div>Order # 111-1111111-2222222</div><div>Payment method</div><div>Visa •••• 1111</div><div>Order Summary</div><table><tr><td>Item(s) Subtotal:</td><td>$9.00</td></tr><tr><td>Gift Card Amount:</td><td>-$9.00</td></tr><tr><td>Grand Total:</td><td>$0.00</td></tr></table><div>Delivered December 31</div><img alt="Green Mug, 12 oz" src="x"><div>3</div><div><a href="x">Green Mug, 12 oz</a></div><div>Sold by: Shop A</div><div>$3.00</div>`;
eq(await send('Sam <sam@gmail.test>', { subject: 'amazon', html: det }), '200 updated'); { const o = T.ord_orders[0]; eq([T.ord_orders.length, o.items, o.title, o.total, o.payments, o.todo, T.ord_packages.map((p: any) => [p.status, p.received_at])], [1, '3x Green Mug, 12 oz ($3.00 each)', '3x Green Mug', 9, [{ method: 'Gift card', amount: 9 }], [], [['delivered', null]]], 'details page'); }
// PDFs: one with text is read, one that is a picture waits for the phone, and the phone can fetch it
const pdf = (lines: string[]) => { const text = lines.map((l, i) => `BT /F1 11 Tf 40 ${760 - i * 16} Td (${l.replace(/[()\\\\]/g, '\\\\$&')}) Tj ET`).join('\n'), o = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']; let s = '%PDF-1.4\n'; const at = o.map((x, i) => { const p = s.length; s += `${i + 1} 0 obj\n${x}\nendobj\n`; return p; }), x = s.length; return new TextEncoder().encode(s + `xref\n0 6\n0000000000 65535 f \n${at.map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`); };
files['a.pdf'] = pdf(['Order Details', 'Order placed December 30, 2026', 'Order # 111-1111111-3333333', 'Payment method', 'Visa ending in 1111', 'Order Summary', 'Item(s) Subtotal: $9.00', 'Grand Total: $9.00', 'Delivered December 31', 'Green Mug, 12 oz', 'Sold by: Shop A', '$9.00']); files['pic.pdf'] = pdf([]);
const withPdf = (f: string, x: any = {}) => send('alex@msn.test', { subject: '', text: '', html: '', attachments: [{ filename: f, content_type: 'application/pdf', size: 5000 }], ...x });
reset(); eq(await withPdf('a.pdf'), '200 saved', 'pdf'); eq([T.ord_orders[0].order_number, T.ord_orders[0].items, T.ord_orders[0].total, T.ord_orders[0].buyer, T.ord_unread.length], ['111-1111111-3333333', 'Green Mug, 12 oz ($9.00)', 9, 'Alex', 0]);
eq(await withPdf('pic.pdf'), '200 unread'); eq(/^Picture:/.test(T.ord_unread[0].reason), true); { const r = await serve(new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer me', apikey: 'k' }, body: JSON.stringify({ files: T.ord_mail.at(-1).id }) })), j = await r.json(); eq([r.status, j.files.map((f: any) => [f.name, f.type, atob(f.data).slice(0, 5)])], [200, [['pic.pdf', 'application/pdf', '%PDF-']]]); }
eq(await send('alex@msn.test', { text: 'see picture', attachments: [{ filename: 'shot.png', content_type: 'image/png', size: 900000 }] }), '200 unread'); eq(/^Picture:/.test(T.ord_unread.at(-1).reason), true); eq(await send('alex@msn.test', { text: 'hello', attachments: [{ filename: 'logo.png', content_type: 'image/png', size: 900 }] }), '200 unread'); eq(/^Picture:/.test(T.ord_unread.at(-1).reason), false);
// two packages: later news follows the one that already shipped
reset(); await send('sam@gmail.test', { text: amz('Ordered: "Mug" and more', 'Arriving January 9\n1 item: Toys\nOrder # 111-1111111-2222222\nGrand Total:\t$9.00') }); eq(T.ord_packages.length, 2);
for (const s of ['Shipped: "Mug"', 'Out for delivery: "Mug"']) await send('sam@gmail.test', { text: amz(s).replace('Arriving Saturday', 'Arriving tomorrow') }); eq(T.ord_packages.map((p: any) => p.status), ['out', 'ordered']);
// old order goes straight to history
reset(); await send('sam@yahoo.test', { text: body(heads.Yahoo).replaceAll('2026', '2025').replace('Jan 4', 'Jan 5') }); eq([T.ord_orders[0].purchase_date, !!T.ord_orders[0].completed_at], ['2025-12-29', true], 'old');
// a digital gift card, and receipts from stores without their own reader
reset(); await send('sam@yahoo.test', { text: 'Begin forwarded message:\n\nFrom: orderstatus@giftcards-email.walmart.com\nDate: September 18, 2026 at 11:42:14 AM CDT\nTo: sam@yahoo.test\nSubject: Thanks for your Walmart.com Order 200011111-222222\n\nThanks for your order, Sam!\nYour order is confirmed and will be e-delivered.\nWhat to expect\nDigital delivery\nArrives Fri, Sep 18\nOrder total\nTotal: \t$10.00\nPayment method\nDiscover \t Discover ending in 1111\nWalmart protects your security and privacy.' });
eq([T.ord_orders[0].store, T.ord_orders[0].order_number, T.ord_orders[0].title, T.ord_orders[0].total, T.ord_orders[0].payments, T.ord_orders[0].todo], ['Walmart', '200011111-222222', 'Digital gift card', 10, [{ method: 'Discover', amount: 10, last4: '1111' }], []], 'gift');
T.ord_orders[0].store = 'Springfield Plates Office';
await send('sam@yahoo.test', { text: 'Begin forwarded message:\n\nFrom: no-reply@plates.test\nDate: July 24, 2026 at 3:10:06 PM CDT\nSubject: Thank you - Springfield Plates Office\n\nConfirmation Number : 71111111\nRenewal Fee : $51.00\nTotal Fee : $54.40' });
await send('sam@yahoo.test', { text: '---------- Forwarded message ---------\nFrom: Corner Shop Orders <orders@cornershop.test>\nDate: Tue, Dec 29, 2026 at 10:34 PM\nSubject: Your order is confirmed\n\nOrder #CS-10234\nSubtotal $20.00\nTotal $23.50\nYou saved $4.00 in total' });
eq(T.ord_orders.slice(1).map((o: any) => [o.store, o.order_number, o.purchase_date, o.total, o.title]), [['Springfield Plates Office', '71111111', '2026-07-24', 54.4, 'Thank you - Springfield Plates Office'], ['Corner Shop', 'CS-10234', '2026-12-29', 23.5, 'Your order is confirmed']], 'receipts');
// strangers, auto-forwarding, Gmail's confirmation, unreadable
reset(); eq(await send('spam@bad.test', { text: body(heads.Gmail) }), '200 held'); eq([T.ord_orders.length, T.ord_unread.length, /Oak/.test(T.ord_unread[0].body)], [0, 1, false]);
eq(await send('Walmart.com <help@walmart.com>', { text: body('').trim(), headers: { 'X-Forwarded-For': 'sam@gmail.test orders@jamesgames.test', 'Return-Path': '<sam+caf_=orders=jamesgames.test@gmail.test>' } }), '200 saved', 'auto'); eq([T.ord_orders[0].store, T.ord_orders[0].buyer], ['Walmart', 'Sam']);
eq(await send('Gmail Team <forwarding-noreply@google.com>', { subject: 'Gmail Forwarding Confirmation - Receive Mail from sam@gmail.test', text: 'Confirm: https://mail-settings.google.com/mail/vf-abc123' }), '200 held'); eq([/Gmail wants/.test(T.ord_unread[1].reason), /vf-abc123/.test(T.ord_unread[1].body)], [true, true]);
eq(await send('sam@yahoo.test', { text: 'Hi, lunch tomorrow?' }), '200 unread'); eq(await send('sam@yahoo.test', { text: null, html: null }), '200 unread');
// a failure part way leaves nothing behind, so the retry works
reset(); failOn = 'POST ord_packages'; eq(await send('sam@yahoo.test', { text: body(heads.Yahoo) }), '500 try again'); eq([T.ord_orders.length, T.ord_mail.length], [0, 0]); failOn = ''; eq(await hook('mail' + Math.max(...Object.keys(mails).map(k => +k.slice(4)))), '200 saved');
console.log('All inbox checks passed');
