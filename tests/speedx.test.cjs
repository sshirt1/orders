const assert = require('node:assert'); require('../speedx.js');
const page = (head, title, what, at, city) => `<html><head><title>x</title></head><body><div>${head}<img alt="delivered"/></div><div>Tracking Number</div><div>SPXCHI111111111111</div><div>Most Recent Event</div><div><div>${title}</div><div>${what}</div></div><div>Date &amp; Time</div><div>${at}</div><div>CITY</div><div>${city}</div><div>All SpeedX Events</div><div>Delivered</div></body></html>`;
const R = (...a) => globalThis.SpeedX.read(page(...a));
assert.deepEqual(R('Processing', 'Last Mile Enroute', 'In transit to destination facility', 'Dec 31 2026 at 04:12 AM PST', 'Springfield, IL'), { status: 'shipped', last_event: 'In transit to destination facility (Springfield, IL)', last_event_at: '12/31/26 4:12 AM PST' });
assert.equal(R('Processing', 'Origin', 'Processing at Origin Facility', 'Dec 30 2026 at 18:47 PM PST', '').last_event_at, '12/30/26 6:47 PM PST');
assert.deepEqual(['Out for delivery', 'Delivered', 'Delivery attempted', 'Undeliverable', 'Shipping Label Created'].map(x => R('', x, x, '', '').status), ['out', 'delivered', 'shipped', 'shipped', 'ordered']);
assert.equal(globalThis.SpeedX.read('<p>No tracking information for <span>SPX1</span></p>'), null);
console.log('All SpeedX checks passed');
