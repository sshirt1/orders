// Made-up orders in the same layout as the real emails.
const assert = require('node:assert'); require('../parse.js'); const P = globalThis.OrderParse;
const amazon = 'On Dec 18, 2026, at 1:54 PM, Amazon.com <auto-confirm@amazon.com> wrote:\n\nthanks for your order!\nOrdered\nShipped\nDelivered\nArriving Wednesday\n2 items: 2 Books\nSam - SPRINGFIELD, IL\nOrder # \u202b111-1111111-2222222\nView or edit order\nArriving December 26 - December 27\n1 item: Toys\nOrder # 111-1111111-2222222\nGrand Total:\t$0.00';
let r = P.read(amazon); assert.equal(r.orders.length, 1); let o = r.orders[0];
assert.deepEqual([o.order_number, o.purchase_date, o.total, o.packages.map(p => p.est_to)], ['111-1111111-2222222', '2026-12-18', null, ['2026-12-23', '2026-12-27']]); assert(o.todo.includes('payment'));
const walmart = 'On Jun 27, 2026, at 10:34 PM, Walmart.com <help@walmart.com> wrote:\nOrder date: Sat, Jun 27, 2026\nOrder number: #2000111-12345678\nArrives Mon, Jun 29\n1 item  See item\n quantity 2 item Desk Lamp\nOrder total\nIncludes all fees, taxes and discounts\t$40.00\nPayment method\nVISA card image\nEnding in 1111\n$40.00\nRecently viewed items\nquantity 1 item Not Mine';
o = P.read(walmart).orders[0]; assert.deepEqual([o.items, o.total, o.payments[0].last4, o.packages[0].est_to], ['2x Desk Lamp', 40, '1111', '2026-06-29']);
const vinted = 'On Dec 30, 2026, at 1:32 AM, Team Vinted <no-reply@vinted.com> wrote:\nYour Vinted purchase receipt:\nSeller\tsomeone1\nOrder\t\nBlue shirt\nPaid\t$17.01\nItem\t$10.00\nShipping\t$3.00\nDiscount\t-$1.00\nPayment method\tVinted Wallet ($4.00), Apple Pay ($13.01)\nPayment date\t12/30/2026 12:31 AM\nTransaction ID\t12345678901\nSellers have up to 7 days';
o = P.read(vinted).orders[0]; assert.deepEqual([o.total, o.seller, o.ship_by, P.mismatch(o).off], [17.01, 'someone1', '2027-01-06', -5.01]);
const page = P.read('Track package\nTracking code SPXCHI111111111111\nDelivery by Jan 08\nTracking details\nYd Departed sort facility\n12/31/26, 5:12 AM').pkg;
assert.deepEqual([page.carrier, page.track_date, page.track_deadline, page.last_event], ['SpeedX', '2027-01-08', true, 'Departed sort facility']);
const rem = P.readReminders('Walmart\n#2000111-12345678\n10/7/26\n$53.04 ($40 gift card and $13.04)\nbeans, wipes\nDue: Oct 10, 2026 at 8:00 PM\nDone: Yes\n=====\nCall the dentist');
assert.deepEqual([rem.good[0].payments.map(p => p.amount), rem.good[0].packages[0].received_at, rem.bad.length], [[40, 13.04], '2026-10-10', 1]);
const old = P.readReminders('Shop One\nOrder: 219111\\\\nDec. 1\\\\\\, 2014\\\\n\\\\nReceived one case. \\\\nCharged for 5.\nTags:\nDue: Dec 24, 2014 at 5:00 PM\nDone: Yes\n=====\nShop Two\nOrder:\\\\n007001111155-9000011\\\\nDec. 7\\\\\\, 2014\nTags:\nDue:\nDone: Yes\n=====\nShop Three\nHeadphones\\\\nOrder ID: 162911111184\\\\nNov. 22\\\\\\, 2014\nDue:\nDone: Yes\n=====\nAmazon - socks\nDue:\nDone: Yes');
assert.deepEqual(old.good.map(o => [o.store, o.order_number, o.purchase_date, o.items, o.packages[0].received_at === null]), [['Shop One', '219111', '2014-12-01', 'Charged for 5.', false], ['Shop Two', '007001111155-9000011', '2014-12-07', '', false], ['Shop Three', '162911111184', '2014-11-22', 'Headphones', false], ['Amazon', null, null, 'socks', false]]);
assert(!/Oak|60601|555/.test(P.scrub('12 Oak Street\nChicago, IL 60601\n(312) 555-0100')));
assert.deepEqual(['Bed, Bath, and Beyond', 'Children\u2019s Place', 'jet.com', 'Macy\u2019s', 'Shoes.com', 'amazon'].map(x => P.cleanStore(x)), ['Bed Bath & Beyond', "The Children's Place", 'Jet', "Macy's", 'Shoes.com', 'Amazon']);
assert.equal(P.cleanStore('CORNER shop', ['Corner Shop']), 'Corner Shop');
const sorted = P.sortEntry({ store: 'Temu', items: 'PO-211-07377450000001515\n2x Toys\nToy drum returned on 4/5/23 for a $13.76 refund', payments: [], notes: '' });
assert.deepEqual([sorted.length, sorted[0].order_number, sorted[0].items, /refund/.test(sorted[0].notes)], [1, 'PO-211-07377450000001515', '2x Toys', true]);
const multi = P.sortEntry({ store: 'Amazon', order_number: '111-1111111-1111111', total: 5, purchase_date: '2018-01-01', items: 'Soap\nOrder: 112-2222222-2222222\nJan. 2, 2018\n$6.98 ($5.37 gift card and $1.61)\nWipes\n$100 Apple gift card', payments: [], notes: '' });
assert.deepEqual(multi.map(x => [x.order_number, x.purchase_date, x.total, x.items]), [['111-1111111-1111111', '2018-01-01', 5, 'Soap'], ['112-2222222-2222222', '2018-01-02', 6.98, 'Wipes\n$100 Apple gift card']]);
// Amazon's order details page
const ap = (sum, rest, pay = 'Visa •••• 1111') => `Order Details\nOrder placed December 28, 2026  Order # 111-1111111-2222222\nShip to\nSam Example\n12 OAK ST\nPayment method\n${pay}\nOrder Summary\n${sum}\n${rest}`;
const it = (n, q, c, by = 'Shop A', w = '\nReturn or replace items: Eligible through January 31, 2027') => `${n}${q > 1 ? q : ''}\n${n}\nSold by: ${by}${w}\n$${c}\nBuy it again\nView your item`;
o = P.read(ap('Item(s) Subtotal:\n$35.00\nShipping & Handling:\n$0.00\nTotal before tax:\n$35.00\nEstimated tax to be collected:\n$2.00\nGift Card Amount:\n-$10.00\nGrand Total:\n$27.00', 'Arriving tomorrow\n' + it('Green Mug, 12 oz', 2, '10.00') + '\nTrack package\nDelivered December 30\n' + it('Lamp 3000', 1, '15.00', 'Shop B', '\nReturn or replace items: Eligible through January 20, 2027') + '\nWrite a product review', 'Amazon Gift Card\n$10.00 balance applied\nVisa •••• 1111')).orders[0];
assert.deepEqual([o.total, o.payments, o.charges.length, P.mismatch(o), o.todo, o.return_by, o.seller], [37, [{ method: 'Gift card', amount: 10 }, { method: 'Visa', amount: 27, last4: '1111' }], 2, null, [], '2027-01-20', 'Shop A, Shop B']);
assert.deepEqual([o.items, o.packages.map(p => [p.label, p.status, p.est_to, p.track_date])], ['2x Green Mug, 12 oz ($10.00 each)\nLamp 3000 ($15.00)', [['2x Green Mug', 'ordered', P.addDays(P.today(), 1), null], ['Lamp 3000', 'delivered', null, '2026-12-30']]]);
// amounts on the same line, a count on its own line, and a canceled item
o = P.read(ap('Item(s) Subtotal: $30.00\nGrand Total: $30.00\nRefund Total: $5.00', 'Out for delivery\nBlue Sock\n3\nBlue Sock\nSold by: Shop A\n$10.00\nCancelled\nRed Sock\nRed Sock\nSold by: Shop A\n$0.00')).orders[0];
assert.deepEqual([o.total, o.items.split('\n')[0], o.packages.map(p => p.status), o.notes, o.todo], [30, '3x Blue Sock ($10.00 each)', ['out'], 'Amazon shows a refund of $5.00.\nCancelled: Red Sock.', []]);
// a missed quantity is flagged, never guessed
assert.deepEqual(P.read(ap('Item(s) Subtotal:\n$20.00\nGrand Total:\n$20.00', 'Delivered December 30\n' + it('Mug', 1, '10.00'))).orders[0].todo, ['check']);
const mp = P.mergePacks([{ id: 'a', status: 'ordered', est_to: '2026-12-23' }, { id: 'b', status: 'ordered', est_from: '2026-12-26', est_to: '2026-12-27' }], [P.pack({ status: 'delivered', track_date: '2026-12-27' }), P.pack({ status: 'delivered', track_date: '2026-12-22' }), P.pack({ status: 'shipped' })]);
assert.deepEqual([mp.updates.map(([id, u]) => [id, u.status, u.track_date]), mp.inserts.length], [[['b', 'delivered', '2026-12-27'], ['a', 'delivered', '2026-12-22']], 1]);
console.log('All reader checks passed');
