// Reads order emails, tracking pages, tracking numbers and Reminders entries.
// No page or database code in here, so it can be tested on its own and reused by the email inbox later.
(function (root) {
  'use strict';
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const MON = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
  const pad = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null; };
  const toUTC = s => Date.parse(s + 'T00:00:00Z');
  const addDays = (s, n) => new Date(toUTC(s) + n * 864e5).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
  const today = () => { if (root.ORD_TZ) return new Intl.DateTimeFormat('en-CA', { timeZone: root.ORD_TZ }).format(new Date()); const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const money = s => { const m = String(s).replace(/,/g, '').match(/(-)?\s*\$\s*(-)?(\d+(?:\.\d{1,2})?|\.\d{1,2})/); return m ? (m[1] || m[2] ? -1 : 1) * Number(m[3]) : null; };
  const cents = n => Math.round(Number(n || 0) * 100);

  function clean(t) {
    return String(t || '').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/\r\n?|[\u2028\u2029\u0085\u000b]/g, '\n');
  }
  const linesOf = t => t.split(/[\n\u2028\u2029\u0085\u000b]/).map(x => x.trim()).filter(Boolean);

  // One date out of a piece of text. ref = the day the text was written, used when the year or month is missing.
  function readDate(s, ref) {
    ref = ref || today();
    let m;
    if ((m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) return iso(+m[1], +m[2], +m[3]);
    if ((m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/))) return iso(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
    if ((m = s.match(new RegExp('\\b(' + MON + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4})\\b)?', 'i')))) {
      const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, d = +m[2];
      if (m[3]) return iso(+m[3], mo, d);
      const y = +ref.slice(0, 4), c = [y - 1, y, y + 1].map(v => iso(v, mo, d)).filter(Boolean);
      return c.sort((a, b) => Math.abs(daysBetween(ref, a)) - Math.abs(daysBetween(ref, b)))[0] || null;
    }
    if (/\btoday\b/i.test(s)) return ref;
    if (/\btomorrow\b/i.test(s)) return addDays(ref, 1);
    if ((m = s.match(/\b(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?\b/i))) {
      const want = DAYS.indexOf(m[1].slice(0, 3).toLowerCase()), have = new Date(toUTC(ref)).getUTCDay();
      return addDays(ref, (want - have + 7) % 7 || 7);
    }
    return null;
  }
  function readRange(s, ref) {
    const m = s.match(new RegExp('(' + MON + '\\.?\\s+\\d{1,2})\\s*[-\u2013\u2014]\\s*(' + MON + '\\.?\\s+)?(\\d{1,2})\\b', 'i'));
    if (m) { const a = readDate(m[1], ref), b = readDate((m[2] || m[1].replace(/\d+$/, '')) + ' ' + m[3], ref); return [a, b]; }
    const d = readDate(s, ref); return [d, d];
  }

  // When the email was sent: works for iPhone replies ("On ... wrote:") and Gmail, Yahoo and Outlook forwards.
  function sentOn(t) {
    const m = t.match(/^\s*On\s+(.{6,60}?)\b.{0,80}wrote:/im) && t.match(/^\s*On\s+(.{6,140}?)wrote:/im) || t.match(/^\s*\*?(?:Date|Sent):\*?\s*(.+)$/im);
    return m ? readDate(m[1]) : null;
  }
  function senderOf(t) {
    const m = t.match(/^\s*On\s.+?<([^>\s]+@[^>\s]+)>\s*wrote:/im) || t.match(/^\s*\*?From:\*?.*?<?([\w.+-]+@[\w.-]+)>?/im);
    return m ? m[1].toLowerCase() : '';
  }

  /* ---------- tracking numbers ---------- */
  const TRACK = [
    ['SpeedX', /\bSPX[A-Z]{2,5}\d{9,16}\b/],
    ['UPS', /\b1Z[0-9A-Z]{16}\b/],
    ['Amazon', /\bTB[ACM]\d{12}\b/],
    ['USPS', /\b9[1-5]\d{18,20}\b/],
    ['USPS', /\b[A-Z]{2}\d{9}US\b/]
  ];
  function findTracking(t) {
    const joined = t.replace(/\b(9[1-5]\d{2}(?: \d{4}){4}(?: \d{2,4})?)\b/g, x => x.replace(/ /g, '')).replace(/\b1Z(?: ?[0-9A-Z]{2,4}){4,8}\b/g, x => x.replace(/ /g, ''));
    const out = [];
    for (const [carrier, re] of TRACK) for (const m of joined.matchAll(new RegExp(re.source, 'g'))) if (!out.some(o => o.tracking === m[0])) out.push({ carrier, tracking: m[0] });
    if (/fed\s?ex/i.test(joined)) for (const m of joined.matchAll(/\b(\d{12}|\d{15}|\d{20})\b/g)) if (!out.some(o => o.tracking === m[0])) out.push({ carrier: 'FedEx', tracking: m[0] });
    return out;
  }
  function carrierOf(num) {
    const s = String(num || '').replace(/\s/g, '').toUpperCase();
    for (const [c, re] of TRACK) if (new RegExp('^(?:' + re.source.replace(/\\b/g, '') + ')$').test(s)) return c;
    return /^(\d{12}|\d{15})$/.test(s) ? 'FedEx' : null;
  }
  const trackLink = (carrier, n) => {
    const q = encodeURIComponent(n);
    return { SpeedX: 'https://tracking.speedx.io/' + q, USPS: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=' + q, UPS: 'https://www.ups.com/track?tracknum=' + q, FedEx: 'https://www.fedex.com/fedextrack/?trknbr=' + q, Amazon: 'https://www.amazon.com/gp/css/order-history' }[carrier] || 'https://t.17track.net/en#nums=' + q;
  };

  /* ---------- stores ---------- */
  function amazon(t, ref) {
    const L = linesOf(t), orders = new Map();
    let when = null, what = [];
    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      if (/^(now )?(arriving|expected|delivery)\b/i.test(l)) { when = readRange(l, ref); continue; }
      if (/^\d+ items?\b/i.test(l)) { what.push(l.replace(/^\d+ items?:?\s*/i, m => m.replace(/:?\s*$/, ': ')).replace(/: $/, '')); continue; }
      const m = l.match(/\b(\d{3}-\d{7}-\d{7})\b/) || (/order\s*#\s*$/i.test(l) && L[i + 1] || '').match(/^(\d{3}-\d{7}-\d{7})/);
      if (m) {
        const o = orders.get(m[1]) || { number: m[1], packages: [] };
        if (when || what.length) o.packages.push({ label: what.join('; '), est_from: when && when[0], est_to: when && when[1] });
        orders.set(m[1], o); when = null; what = [];
      }
    }
    if (!orders.size) return null;
    const tm = t.match(/(?:Grand|Order)\s+Total:?\s*(\$[\d,.]+)/i), total = tm ? money(tm[1]) : null;
    const many = orders.size > 1;
    return [...orders.values()].map(o => {
      const labels = o.packages.map(p => p.label).filter(Boolean);
      const r = base('Amazon', o.number, ref);
      r.title = labels.map(x => x.replace(/^\d+ items?:\s*/i, '')).join(', ') || 'Amazon order';
      r.items = labels.join('\n');
      r.todo = ['items', 'payment'];
      if (total && !many) { r.total = total; r.payments = [{ method: 'Card', amount: total }]; }
      if (many) r.notes = 'This email covered ' + orders.size + ' orders' + (total != null ? ' with a combined total of $' + total.toFixed(2) : '') + '.';
      else if (total === 0) r.notes = 'Email total was $0.00, so this was probably paid by gift card.';
      r.packages = o.packages.length ? o.packages.map(p => pack(p)) : [pack({})];
      return r;
    });
  }

  // Amazon's "Order Details" page, copied from the browser or emailed
  const isAmazonPage = t => /Order\s*Summary/i.test(t) && /Sold by:/i.test(t) && /Order\s*(?:placed|date)/i.test(t) && /\b(?:\d{3}|D\d{2})-\d{7}-\d{7}\b/.test(t);
  function amazonPage(t, ref) {
    const BTN = /\s+(?:Get product support|Track package|Return or replace items|Share gift receipt|View your Subscribe & Save|Leave seller feedback|Write a product review|Buy it again|View your item|Ask Product Question|Problem with order)$/i;
    const L = linesOf(t.split('\n').map(l => { const c = l.split(/\t+/); return c.length > 1 ? c.filter((x, i) => !i || !BTN.test(' ' + x.trim())).join('\n') : l; }).join('\n')).map(l => /^(?:Return or replace items: )/i.test(l) ? l : l.replace(BTN, '')), num = t.match(/Order\s*(?:#|number)\s*:?\s*((?:\d{3}|D\d{2})-\d{7}-\d{7})\b/i) || t.match(/\b((?:\d{3}|D\d{2})-\d{7}-\d{7})\b/), pd = t.match(/Order\s*(?:placed|date):?\s*([A-Z][a-z]+\.? \d{1,2},? \d{4})/i);
    const r = base('Amazon', num[1], pd ? readDate(pd[1], ref) : null), near = r.purchase_date || ref;
    // Order Summary: a label, then its amount on the same line or the next
    const from = L.findIndex(l => /^Order\s*Summary\b|Order\s*Summary$/i.test(l)); let before = null, grand = null, gift = 0, sub = null, back = null, end = from + 1;
    for (let i = from + 1; i < L.length; i++) {
      const same = L[i].match(/^(.+?):?\s*(-?\s*\$\s*-?[\d,]+\.\d\d)$/), next = !same && L[i + 1] && /^-?\s*\$\s*-?[\d,]+\.\d\d$/.test(L[i + 1]);
      if (!same && !next) { if (/^(sold by|delivered|arriving|shipped)/i.test(L[i]) || (grand != null && !/:$/.test(L[i]))) break; continue; }
      if (/^sold by|eligible through/i.test(L[i])) break;
      const k = (same ? same[1] : L[i]).replace(/:\s*$/, '').trim(), v = money(same ? same[2] : L[i + 1]); if (next) i++; end = i + 1;
// Pictures run columns together, so the label is judged by how it ends: "SKOKIE, IL 60076 Total before tax" is still "Total before tax"
      const is = re => re.test(k.replace(/[^A-Za-z&%() ]+$/, '').trim());
      if (is(/refund(?: total| amount)?$/i)) back = Math.abs(v);
      else if (is(/before\s*ta\w?$|before\s*tax/i)) before = v;
      else if (is(/(?:grand|order)\s*tota\w$/i)) grand = v;
      else if (is(/gift\s*card(?:\(s\)|s)?(?:\s*(?:amount|balance|applied))?$/i)) gift += Math.abs(v);
      else if (is(/(?:^|\s)(?:payment\s+)?total$/i) && !is(/sub\s*total$/i)) { if (grand == null) grand = v; }
      else {
        const item = is(/items?\s*(?:\(s\))?\s*sub\s*tota\w$|sub\s*total$/i); if (item) sub = v;
        const clean = k.replace(/^.*\$\s?[\d,.]+ balance applied\s+|^.*\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\s+|^.*\bUnited States\s+|^\d{1,6}\s+(?:[A-Z0-9.'-]+\s+){1,5}?(?:AVE|AVENUE|ST|STREET|RD|ROAD|DR|DRIVE|LN|LANE|CT|COURT|BLVD|WAY|PL|PLACE|TER|CIR|PKWY)\b\.?\s*(?:(?:APT|UNIT|#)\s*\w+\s+)?|^.*\b(?:ending in|[•*.]{2,})\s*\d{4}\s+/, '').replace(/^.*\bUnited States\s+/, '').trim();
        if (v) r.charges.push({ label: item ? 'Items' : is(/free\s+shipping$/i) ? 'Free Shipping' : is(/shipping(?:\s*(?:&|and|8)?\s*(?:handling)?)?$/i) ? 'Shipping' : is(/tax(?:\s*to\s*be(?:\s*collected)?)?$/i) ? 'Sales tax' : clean || 'Other', amount: v });
      }
    }
    // What the order cost: the grand total leaves out whatever a gift card paid
    if (grand != null) r.total = (cents(grand) + cents(gift)) / 100;
    const pay = L.slice(Math.max(0, L.findIndex(l => /^payment methods?/i.test(l))), end), card = pay.map(l => l.match(/\b(Prime Visa|Visa|Mastercard|American Express|Amex|Discover|Amazon Store Card|Amazon Secured Card)\b\D{0,16}(\d{4})\b/i) || l.match(/^([A-Z][A-Za-z .]+?)\s*(?:[•*.]{2,}|ending in)\s*(\d{4})\b/)).filter(Boolean);
    // A running total read as a charge gives itself away: it equals everything above it, and without it the receipt adds up
    if (r.total != null) { const C = r.charges, all = C.reduce((a, c) => a + cents(c.amount), 0); let run = 0; if (all !== cents(r.total)) for (let i = 0; i < C.length; i++) { if (i && cents(C[i].amount) === run && all - run === cents(r.total)) { C.splice(i, 1); break; } run += cents(C[i].amount); } }
    if (gift) r.payments.push({ method: 'Gift card', amount: gift });
    if (grand > 0) r.payments.push(Object.assign({ method: card[0] ? card[0][1].trim() : 'Card', amount: grand }, card[0] ? { last4: card[0][2] } : {}));
    if (card.length > 1 && grand > 0) r.todo.push('payment'); // the page doesn't say how two cards were split
    // Packages and their items
    const STATE = /^(?:(delivered|arriving|arrived|expected|now expected|now arriving|out for delivery|shipped|on the way|not yet shipped|preparing for shipment|order received|cancell?ed|refunded|return(?:ed| (?:complete|received|started))|delivery attempted|package was left)\b)(.{0,50})$/i;
    const items = [], packs = []; let cur = null;
    for (let i = end; i < L.length; i++) {
      const s = L[i].match(STATE);
      if (s && !/^sold by/i.test(L[i + 1] || '')) {
        const w = s[1].toLowerCase(), range = readRange(L[i], /\b(?:today|tomorrow|yesterday|(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b/i.test(s[2]) && !/\d/.test(s[2]) ? ref : near), yes = /yesterday/i.test(s[2]) ? addDays(ref, -1) : null;
        cur = { off: /cancel|refund|return/.test(w), names: [], p: pack({ status: /^delivered|^package/.test(w) ? 'delivered' : /out for/.test(w) ? 'out' : /not yet|preparing|received/.test(w) ? 'ordered' : 'shipped' }), head: L[i] };
        if (/^(arriving|expected|now)/.test(w)) { cur.p.status = /^now arriving/.test(w) ? 'out' : 'ordered'; cur.p.est_from = range[0]; cur.p.est_to = range[1]; }
        else if (yes || range[0]) cur.p.track_date = yes || range[0];
        if (cur.p.status === 'delivered') cur.p.last_event = 'Amazon says ' + L[i].charAt(0).toLowerCase() + L[i].slice(1);
        packs.push(cur); continue;
      }
      if (!/^sold by:/i.test(L[i])) continue;
      let name = L[i - 1] || '', n = 1, soft = false; const start = x => tidy(x).toLowerCase().split(/\s+/).slice(0, 2).join(' '), prev = L[i - 2] || '', glued = prev.startsWith(name) && prev.slice(name.length).match(/^\s*(\d{1,3})$/);
      if (/^\d{1,3}$/.test(name)) { n = +name; name = prev; } else if (glued) n = +glued[1]; else if (/^\d{1,3}$/.test(prev)) n = +prev;
      else if (prev !== name && (prev.length > 110 || start(prev) === start(name))) { const q = prev.match(/[^\d\s.,$#-](\d{1,2})$/); if (q) { n = +q[1]; soft = true; } } // the photo's description, worded differently from the title
      else if (prev !== name) { // the name was wrapped over several lines: walk back to where it starts
        const stop = /^(?:sold by|buy it again|view your item|auto-delivered|return or replace|return window|your package|package was|grand total|get product|track package|share gift|view your subscribe|leave seller|write a product|ask product|problem with|supplied by|condition|-?\$)|\$[\d,]+\.\d\d$|^.{0,2}$/i, scrap = /^[^A-Z]{1,5}$/; let all = [name], b = i - 2; while (b >= end && all.length < 9 && !stop.test(L[b]) && !scrap.test(L[b]) && !STATE.test(L[b])) all.unshift(L[b--]);
        all = all.map(tidy).filter(Boolean);
        if (all.length > 1 && /^(?:your )?package was|^your package/i.test(L[b] || '') && !/\.$/.test(L[b]) && /\.$/.test(all[0])) all.shift();
        name = all.join(' '); const half = name.length >> 1; if (name.slice(0, half) === name.slice(half + 1)) name = name.slice(0, half); // and said twice
      }
      let price = null; for (let j = i + 1; j < L.length && j < i + 9; j++) { if (/^sold by:/i.test(L[j]) || STATE.test(L[j])) break; if (/^-?\$/.test(L[j])) { price = money(L[j]); break; } }
      name = tidy(name);
      const ret = L.slice(i + 1, i + 5).join(' ').match(/Eligible through ([A-Z][a-z]+ \d{1,2},? \d{4})/i), it = { n, soft, name, price, seller: L[i].replace(/^sold by:\s*/i, '').trim(), until: ret && readDate(ret[1], ref) };
      items.push(it); if (!cur) packs.push(cur = { names: [], p: pack({}) }); cur.names.push((n > 1 ? n + 'x ' : '') + brief(name)); (cur.its = cur.its || []).push(it);
    }
    // Pictures often lose the little quantity badge. If exactly one set of quantities gives Amazon's subtotal, use it and ask for a check.
    const adds = () => items.reduce((a, x) => a + x.n * cents(x.price), 0); let worked = false;
    if (sub != null && adds() !== cents(sub)) items.forEach(x => { if (x.soft) x.n = 1; });
    if (sub != null && items.length && items.length < 9 && items.every(x => x.price > 0) && adds() < cents(sub)) {
      const fits = []; const go = (i, left, extra) => { if (fits.length > 1) return; if (!left) { fits.push(extra); return; } if (i >= items.length) return; for (let k = 0, p = cents(items[i].price); k * p <= left && k < 12; k++) go(i + 1, left - k * p, [...extra, k]); };
      go(0, cents(sub) - adds(), []); if (fits.length === 1) { fits[0].forEach((k, i) => { items[i].n += k; }); worked = true; packs.forEach(p => { if (p.its) p.names = p.its.map(x => (x.n > 1 ? x.n + 'x ' : '') + brief(x.name)); }); }
    }
    r.items = items.map(x => (x.n > 1 ? x.n + 'x ' : '') + x.name + (x.price != null ? ` ($${x.price.toFixed(2)}${x.n > 1 ? ' each' : ''})` : '')).join('\n');
    r.title = few(items.map(x => (x.n > 1 ? x.n + 'x ' : '') + brief(x.name))) || 'Amazon order';
    r.seller = [...new Set(items.map(x => x.seller).filter(Boolean))].join(', ') || null;
    r.return_by = items.map(x => x.until).filter(Boolean).sort()[0] || null;
    const notes = []; if (back) notes.push(`Amazon shows a refund of $${back.toFixed(2)}.`); packs.filter(x => x.off).forEach(x => notes.push(`${x.head}${x.names.length ? ': ' + x.names.join(', ') : ''}.`)); r.notes = notes.join('\n');
    // If the items don't add up to the subtotal, something was misread: say so instead of guessing
    if (!items.length) r.todo.push('items'); else if (sub != null && adds() !== cents(sub)) r.todo.push('check'); else if (worked) r.todo.push('qty');
    if (grand == null) r.todo.push('payment');
    const live = packs.filter(x => !x.off); r.packages = (live.length ? live : [{ names: [], p: pack({}) }]).map((x, i) => ({ ...x.p, label: live.length > 1 ? few(x.names) : '' }));
    return [r];
  }
  // Edges of a product photo get read as marks like ~\\~ or \\ (| at the start of a line. Drop marks standing alone there, and stray ones anywhere.
  const tidy = s => s.replace(/^(?:[^\p{L}\p{N}\s]{1,4}\s+)+/u, '').replace(/(?:^|\s)[~\\|\u00ab\u00bb_=<>{}^`\u00a2\u00a9\u00ae]{1,4}(?=\s|$)/g, ' ').replace(/^[^\p{L}\p{N}("'#$]+/u, '').replace(/\s+/g, ' ').trim();
  // Store listings are whole paragraphs. The short name is the part before the first comma, dash, "with" or "for", without the size that trails it.
  const brief = n => {
    const g = String(n || '').split(/,\s|\s[-\u2013\u2014|]\s|\u2014|\s(?:with|for)\s|\s\(/).map(x => x.trim()).filter(Boolean); let s = g[0] || ''; if (!/\s/.test(s) && g[1]) s += ' ' + g[1];
    const m = s.match(/^(.{20,}?)\s+\d+(?:\.\d+)?["\u201d]?\s*-?\s*(?:x\s*\d|(?:fl\.?|oz|ounces?|ct|count|packs?|pcs|pieces?|hours?|hrs?|inch(?:es)?|in|ft|feet|ml|l|lbs?|g|kg|mah|sheets?|rolls?|loads?)\b)/i); if (m) s = m[1];
    return s.length > 60 ? s.slice(0, 58).replace(/\s+\S*$/, '') + '\u2026' : s;
  };
  // Two names if they fit on a line or so, otherwise the first and a count
  const few = l => { const two = l.slice(0, 2).join(', '), k = two.length <= 70 ? 2 : 1; return l.slice(0, k).join(', ') + (l.length > k ? ` +${l.length - k} more` : ''); };
  // One line of "what's in it": how many, the full name, the short name and the price
  function itemLine(l) {
    const m = l.match(/^(?:(\d{1,3})x\s+)?(.+?)(?:\s+\((-?\$[\d,.]+)( each)?\))?$/), name = m[2];
    return { n: +(m[1] || 1), name, short: m[3] || name.length > 90 ? brief(name) : name, price: m[3] ? m[3] + (m[4] || '') : '' };
  }

  // Line up the packages in new information with the ones already saved: same tracking number, then same day, then in order
  function mergePacks(mine, adds) {
    const R = { ordered: 0, shipped: 1, out: 2, delivered: 3 }, left = [...mine], updates = [], inserts = [], days = p => [p.track_date, p.est_to, p.est_from].filter(Boolean);
    const pairs = adds.map(a => { const i = left.findIndex(b => a.tracking && b.tracking === a.tracking); return i < 0 ? [a] : [a, left.splice(i, 1)[0]]; });
    for (const p of pairs) if (!p[1]) { const i = left.findIndex(b => days(b).some(d => days(p[0]).includes(d))); if (i >= 0) p[1] = left.splice(i, 1)[0]; }
    for (const p of pairs) if (!p[1] && left.length) p[1] = left.shift();
    for (const [a, b] of pairs) {
      if (!b) { if (!mine.length || !mine.every(m => m.received_at)) inserts.push(a); continue; }
      const u = {}; for (const k of ['label', 'carrier', 'tracking', 'est_from', 'est_to', 'received_at']) if (!b[k] && a[k]) u[k] = a[k];
      if (!b.received_at) { if (R[a.status] > R[b.status]) u.status = a.status; if (a.track_date && a.track_date !== b.track_date) { u.track_date = a.track_date; u.track_deadline = !!a.track_deadline; } if (a.last_event && a.last_event !== b.last_event) { u.last_event = a.last_event; u.last_event_at = a.last_event_at || null; } }
      if (Object.keys(u).length) updates.push([b.id, u]);
    }
    return { updates, inserts };
  }

  function walmart(t, ref) {
    const num = t.match(/Order\s*(?:number|#)?:?\s*#?\s*(\d{7,9}-\d{6,9})\b/i) || t.match(/#\s*(\d{7,9}-\d{6,9})\b/);
    if (!num) return null;
    const gift = /giftcards?-email\.walmart|digital delivery|e-delivered/i.test(t);
    const od = t.match(/Order date:\s*(.+)/i), r = base('Walmart', num[1], od ? readDate(od[1], ref) : ref);
    const L = linesOf(t), end = L.findIndex(l => /^(recently viewed|explore more|shop anywhere|questions\?)/i.test(l)), B = end > 0 ? L.slice(0, end) : L;
    const totalAt = B.findIndex(l => /^order total/i.test(l)), payAt = B.findIndex(l => /^payment method/i.test(l));
    const names = [], packs = []; let cur = null;
    B.slice(0, totalAt > 0 ? totalAt : B.length).forEach(l => {
      if (/^(arrives|arriving|delivery by|get it by)\b/i.test(l)) { const [a, b] = readRange(l, r.purchase_date); cur = { est_from: a, est_to: b, names: [] }; packs.push(cur); return; }
      const m = l.match(/^quantity\s+(\d+)\s+items?\s+(.+)$/i) || l.match(/^(\d+)\s*x\s+(.+)$/i);
      if (m) { const n = (+m[1] > 1 ? m[1] + 'x ' : '') + m[2]; names.push(n); if (cur) cur.names.push(n); }
    });
    r.items = names.join('\n'); r.title = short(names);
    if (!names.length && gift) { r.items = r.title = 'Digital gift card'; }
    else if (!names.length) { r.title = 'Walmart order'; r.todo.push('items'); }
    const tm = t.match(/Includes all fees[^\n$]*(\$[\d,.]+)/i) || t.match(/Order total[^$]{0,120}(\$[\d,.]+)/i);
    if (tm) r.total = money(tm[1]);
    if (payAt >= 0) {
      let label = '', last4 = null;
      for (const l of B.slice(payAt + 1)) {
        const e = l.match(/ending in\s*(\d{4})/i), $ = money(l), words = l.replace(/ending in\s*\d{4}/i, '').replace(/-?\$[\d,.]+/, '').replace(/\bcard image\b|\bimage\b/ig, '').trim();
        if (/^(walmart protects|please do not|questions)|©/i.test(l)) break;
        if (e) last4 = e[1];
        if (words) label = /gift/i.test(words) ? 'Gift card' : words.replace(/^(\w+)\s+\1$/i, '$1');
        if ($ != null) { const p = { method: label || 'Card', amount: Math.abs($) }; if (last4) p.last4 = last4; r.payments.push(p); label = ''; last4 = null; }
      }
      // Some receipts name the card without repeating the amount
      if (!r.payments.length && last4 && r.total != null) r.payments.push({ method: label || 'Card', amount: r.total, last4 });
    }
    if (!r.payments.length) r.todo.push('payment');
    const sv = t.match(/saved a total of\s*(\$[\d,.]+)/i); if (sv) r.notes = 'Saved ' + sv[1] + ' on this order.';
    r.packages = packs.length ? packs.map((p, i) => pack({ est_from: p.est_from, est_to: p.est_to, label: packs.length > 1 ? short(p.names) || 'Package ' + (i + 1) : '' })) : [pack({})];
    return [r];
  }

  function vinted(t, ref) {
    const id = t.match(/Transaction ID\s*:?\s*(\d{6,})/i);
    if (!id) return null;
    const pd = t.match(/Payment date\s*:?\s*(.+)/i), r = base('Vinted', id[1], pd ? readDate(pd[1], ref) : ref);
    const sel = t.match(/^\s*Seller\s*:?\s+(\S+)/im); if (sel) r.seller = sel[1];
    const block = t.match(/^\s*Order\b[ \t]*:?[ \t]*([\s\S]*?)^\s*Paid\b/im), names = block ? linesOf(block[1]) : [];
    const bundle = t.match(/"(Bundle \d+ items?)"/i);
    r.items = names.join('\n'); r.title = bundle ? bundle[1] + (names[0] ? ' (' + names[0] + ', …)' : '') : short(names) || 'Vinted order';
    const get = k => { const m = t.match(new RegExp('^\\s*' + k + '\\s*:?\\s*(-?\\s*\\$\\s*-?[\\d,.]+)', 'im')); return m ? money(m[1]) : null; };
    r.total = get('Paid');
    for (const [k, n] of [['Item', 'Items'], ['Items', 'Items'], ['Shipping', 'Shipping'], ['Vinted fee', 'Vinted fee'], ['Buyer Protection(?: fee)?', 'Buyer protection'], ['Sales tax', 'Sales tax'], ['Discount', 'Discount']]) {
      const v = get(k); if (v != null) r.charges.push({ label: n, amount: v });
    }
    const pm = t.match(/Payment method\s*:?\s*(.+)/i);
    if (pm) {
      const parts = [...pm[1].matchAll(/([^,(]+?)\s*\((\$[\d,.]+)\)/g)].map(m => ({ method: m[1].trim(), amount: money(m[2]) }));
      r.payments = parts.length ? parts : [{ method: pm[1].trim(), amount: r.total }];
    } else r.todo.push('payment');
    const days = t.match(/up to (\d+) days/i); if (r.purchase_date) r.ship_by = addDays(r.purchase_date, days ? +days[1] : 7);
    r.packages = [pack({})];
    return [r];
  }

  const base = (store, number, date) => ({ store, order_number: number || null, purchase_date: date || null, total: null, payments: [], charges: [], title: '', items: '', seller: null, ship_by: null, notes: '', todo: [], packages: [] });
  const pack = p => Object.assign({ label: '', carrier: null, tracking: null, est_from: null, est_to: null, track_date: null, track_deadline: false, status: 'ordered', last_event: null, last_event_at: null }, p);
  const short = names => { const s = (names || []).slice(0, 2).map(n => n.length > 60 ? n.slice(0, 58).replace(/\s+\S*$/, '') + '…' : n).join(', '); return s + (names && names.length > 2 ? ' +' + (names.length - 2) + ' more' : ''); };

  // Vinted's "Track package" page, pasted or read from a screenshot
  function trackPage(t, ref) {
    if (!/tracking (code|number|details)/i.test(t)) return null;
    const f = findTracking(t)[0]; if (!f) return null;
    const L = linesOf(t), at = L.findIndex(l => /tracking details/i.test(l)), ev = [];
    for (let i = Math.max(at, 0); i < L.length; i++) {
      const m = L[i].match(/^(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}\s*[AP]M)/i);
      if (m && i) { let k = i - 1, txt = L[k]; if (/^(postal service|SPX|\d{8,})/i.test(txt) && k) txt = L[--k] + ' ' + txt; ev.push({ text: tidyEvent(txt), at: m[1] + ' ' + m[2].toUpperCase(), day: readDate(m[1]) }); }
    }
    const by = t.match(/(Deliver(?:y|ed)|Arriv(?:es|ing|al))\s+(by|on)?\s*([^\n]+)/i), d = by && readDate(by[3], ev[0] && ev[0].day || ref || undefined);
    const last = ev[0];
    return pack({ carrier: f.carrier, tracking: f.tracking, track_date: d, track_deadline: !!(by && /by/i.test(by[2] || '')), status: statusFrom(last ? last.text : 'in transit'), last_event: last && last.text, last_event_at: last && last.at, created_on: ev.length ? ev[ev.length - 1].day : null });
  }
  // Screenshots can leave stray marks where the checkmarks were
  function tidyEvent(s) {
    const m = s.match(/\b(arriv|depart|in transit|shipped|out for|deliver|tracking code|label|available|accepted|picked up|held|return|attempt|processed)/i);
    return (m && m.index < 8 ? s.slice(m.index) : s).replace(/[^\w)]+$/, '').trim();
  }
  function statusFrom(s) {
    if (/out for delivery/i.test(s)) return 'out';
    if (/\bdelivered\b/i.test(s) && !/not delivered|will be delivered|to be delivered/i.test(s)) return 'delivered';
    if (/(tracking code|label) created/i.test(s)) return 'ordered';
    return 'shipped';
  }

  function orderNo(t) {
    const m = t.match(/\b(\d{3}-\d{7}-\d{7})\b/) || t.match(/#\s*(\d{7}-\d{7,9})\b/) || t.match(/order\s*(?:number|no\.?|id|#)?\s*[:#]\s*#?\s*([A-Z0-9][A-Z0-9-]{4,})/i);
    return m && /\d{3}/.test(m[1]) ? m[1] : null;
  }
  // "Subject: Fwd: Shipped: ..." settles what kind of email it is
  function subjectOf(t) {
    for (const m of t.matchAll(/^\s*\*?Subject:\*?\s*(?:(?:fwd?|fw|re):\s*)*(.+)$/gim)) {
      if (/^out for delivery|\bis out for delivery/i.test(m[1])) return 'out';
      if (/^delivered\b|(?:was|has been|is) delivered/i.test(m[1])) return 'delivered';
      if (/^shipped\b|(?:has|have|was|is) (?:been )?shipped|on (?:its|the) way/i.test(m[1])) return 'shipped';
    }
    return null;
  }

  // Vinted's "Order update for <item>" emails: an item name and maybe a date, never an order or tracking number
  function vintedUpdate(t, ref) {
    const flat = t.replace(/\s+/g, ' '), m = flat.match(/Your order is on its way!?[^.!]*?deliver\w* by (?:the )?(?:end of the day )?(?:on )?([A-Z][a-z]{2,8}\.? \d{1,2})(?:,? \d{4})? for (.{2,200}?)\s*(?:Go to conversation|This email was sent|$)/i);
    const sub = re => [...t.matchAll(re)].map(x => x[1].trim()).pop();
    const done = /order has been marked as delivered/i.test(flat), named = sub(/^\s*\*?Subject:\*?\s*(?:(?:fwd?|fw|re):\s*)*Order update for\s+(.+)$/gim) || sub(/^\s*\*?Subject:\*?\s*(?:(?:fwd?|fw|re):\s*)*(.+?)\s+-\s+Confirmation needed\s*$/gim);
    // A bundle's subject gives its first item and the text gives the count: "for your bundle of 3 items"
    const n = m && m[2].match(/^your bundle of (\d+) items?$/i), item = n ? named : (m ? m[2].trim() : named); if (!item) return null;
    const status = done ? 'delivered' : m || /\bon (?:its|the) way\b/i.test(flat) ? 'shipped' : /(?:has been|was|is) delivered|has arrived/i.test(flat) ? 'delivered' : null; if (!status) return null;
    const by = done && flat.match(/You have until ([A-Z][a-z]{2,8}\.? \d{1,2}) (\d{1,2}:\d{2} ?[AP]M) to report/i);
    return { type: 'package', store: 'Vinted', order_number: null, item, count: n ? +n[1] : done ? 0 : 1, pkg: pack({ tracking: null, track_date: m ? readDate(m[1], ref) : null, track_deadline: !!m, status, last_event: done ? 'Vinted says delivered' + (by ? `. Report a problem by ${by[1]}, ${by[2]}` : '') : null }) };
  }
  // Which orders could an item name belong to? Whole names only. count: how many things the email says are in the order, 0 if it doesn't say.
  function itemMatch(orders, store, item, on, count = 1) {
    const key = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{N}]+/gu, ' ').trim(), k = key(item), b = item.match(/^Bundle (\d+) items?$/i);
    if (!k) return [];
    return orders.filter(o => {
      if (storeKey(o.store) !== storeKey(store) || o.flag || (o.purchase_date && on && (o.purchase_date > on || daysBetween(o.purchase_date, on) > 60))) return false;
      const L = linesOf(o.items || ''), first = L.length && key(L[0]) === k;
      if (b) return L.length === +b[1];
      if (count > 1) return L.length === count && first;
      return (count === 0 && first) || key(o.title) === k || (L.length === 1 && first);
    });
  }

  // USPS's email about one package each time it moves
  function uspsUpdate(t, ref, from) {
    const f = findTracking(t).find(x => x.carrier === 'USPS'); if (!/@(?:[\w-]+\.)*usps\.com$/i.test(from) || !f) return null;
    const flat = t.replace(/\s+/g, ' '), sub = ([...t.matchAll(/^\s*\*?Subject:\*?\s*(.+)$/gim)].map(m => m[1]).pop() || '').replace(/^(?:(?:fwd?|fw|re):\s*)*USPS\W*/i, '').replace(f.tracking, '').trim(), said = (flat.match(/\b(?:Your|The) (?:item|package|shipment)\b.{5,160}?(?=\s+(?:in|at)\s+[A-Z][A-Z .]+,?\s+[A-Z]{2}\b|\.\s|\s+on\s+[A-Z][a-z]+ \d|$)/) || [''])[0], words = sub + ' ' + said;
    const st = /could not be delivered|undeliver|attempt|no access|held|alert|delay|return/i.test(words) ? 'shipped' : /\bitem delivered\b|was delivered|^delivered/i.test(words) ? 'delivered' : /out for delivery/i.test(words) ? 'out' : /awaiting item|label created|pre-shipment|not yet in (?:the )?(?:system|possession)/i.test(words) ? 'ordered' : 'shipped';
    const eta = flat.match(/(?:Expected|Scheduled) Delivery(?: by| on)?:?\s*((?:[A-Z][a-z]+day,?\s*)?[A-Z][a-z]+ \d{1,2}(?:,? \d{4})?)/i), on = ref || today();
    return { type: 'package', store: null, order_number: null, digest: true, pkg: pack({ carrier: 'USPS', tracking: f.tracking, status: st, track_date: st === 'delivered' ? null : eta ? readDate(eta[1], on) : st === 'out' ? on : null, last_event: 'USPS: ' + (said || sub || 'update').replace(/^(?:Your|The) (?:item|package|shipment) (?:was |is |has )?/i, '').replace(/[.\s]+$/, ''), last_event_at: on.slice(5).replace('-', '/').replace(/\b0/g, '') }) };
  }
  // USPS Informed Delivery "Daily Digest": tracking numbers and dates for everything headed to the address
  function uspsDigest(t, ref) {
    if (!/Informed Delivery/i.test(t) || !/inbound package|Expected Today|Awaiting From Sender/i.test(t)) return null;
    const out = [], on = ref || today(); let part = '', from = [], grab = false, cur = null;
    for (const l of linesOf(t)) {
      if (/^(Expected\b.*|Awaiting From Sender|Delivered\b.*|Out for Delivery.*|Available for Pick-?up.*|Outbound|Arriving\b.*|Delayed.*)$/i.test(l) && l.length < 40) { part = l; grab = false; cur = null; continue; }
      if (/^FROM:/i.test(l)) { from = [l.replace(/^FROM:\s*/i, '')].filter(Boolean); grab = true; cur = null; continue; }
      const num = l.replace(/\s/g, '').match(/^(?:USPS)?(9[1-5]\d{18,20}|[A-Z]{2}\d{9}US|\d{20,30})$/i);
      if (num && part && !/outbound/i.test(part)) {
        const today_ = /today/i.test(part), st = /awaiting/i.test(part) ? 'ordered' : /^delivered/i.test(part) ? 'delivered' : /out for delivery/i.test(part) ? 'out' : 'shipped', who = from.join(' ').slice(0, 60);
        cur = pack({ carrier: 'USPS', tracking: num[1].toUpperCase(), status: st, track_date: today_ && st !== 'delivered' ? on : null, last_event: 'USPS: ' + (st === 'ordered' ? 'waiting for the sender to ship' : st === 'delivered' ? 'delivered' : st === 'out' ? 'out for delivery' : 'on the way') + (who ? ', from ' + who : ''), last_event_at: on.slice(5).replace('-', '/').replace(/\b0/g, '') });
        if (!out.some(p => p.tracking === cur.tracking)) out.push(cur); from = []; grab = false; continue;
      }
      const est = cur && l.match(/(?:Estimated|Expected) Delivery(?: on)?:?\s*(.+)/i); if (est) { cur.track_date = readDate(est[1], on); continue; }
      if (grab && from.length < 3 && !/item\(s\)|available to display/i.test(l)) from.push(l);
    }
    return { type: 'digest', list: out.map(pkg => ({ type: 'package', store: null, order_number: null, digest: true, pkg })) };
  }

  // Shipping emails: matched by order number or tracking number.
  function shipping(t, ref, store) {
    // Lines that are only a step name are the progress bar, which lists every step
    const head = linesOf(t).filter(l => !/^(ordered|shipped|out for delivery|delivered|pending|completed)$/i.test(l)).slice(0, 40).join('\n'), sub = subjectOf(t);
    if (!sub && !/(has|have|was|is) (been )?(shipped|delivered)|on (its|the) way|out for delivery|package (was |has been )?(delivered|shipped)|\bshipped!|\bdelivered!/i.test(head)) return null;
    const num = orderNo(t), tr = findTracking(t)[0];
    if (!num && !tr) return null;
    const [a, b] = [...t.matchAll(/(?:arriv(?:es|ing)|expected|estimated|deliver(?:y|s) by|by)\b[^\n]*/gi)].map(m => readRange(m[0], ref)).find(x => x && x[0]) || [null, null];
    const st = sub || (/out for delivery/i.test(head) ? 'out' : /(was|has been|is|package) delivered|\bdelivered!/i.test(head) && !/will be delivered/i.test(head) ? 'delivered' : 'shipped');
    return { type: 'package', store, order_number: num, pkg: pack({ carrier: tr && tr.carrier, tracking: tr && tr.tracking, est_from: a, est_to: b, status: st }) };
  }

  const STORES = [['Amazon', /amazon\.com/i], ['Walmart', /walmart/i], ['Vinted', /vinted/i], ['Target', /target\.com/i], ['eBay', /ebay\.com/i], ['Etsy', /etsy\.com/i], ['Best Buy', /bestbuy/i], ['Costco', /costco/i], ['Temu', /temu/i], ['Poshmark', /poshmark/i], ['Mercari', /mercari/i]];

  // One spelling per store: curly or straight apostrophes, "&" or "and", a leading "The", ".com", commas and capitals don't matter
  const storeKey = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/^the\s+/, '').replace(/\.com$/, '').replace(/[^a-z0-9]/g, '');
  const NAMES = ['AdoramaPix', 'ArtsCow', 'Bed Bath & Beyond', 'CamelBak', "The Children's Place", 'Fisher-Price', 'GearBest', 'Jet', 'Jos. A. Bank', "Lands' End", 'Lord & Taylor', 'Meh', 'MeUndies', 'MidwayUSA', 'Vistaprint'];
  const TYPOS = { colehahn: 'Cole Haan', shuterfly: 'Shutterfly', pgateamsuperstore: 'PGA Tour Superstore' };
  function cleanStore(name, have) {
    const k = storeKey(name), tidy = String(name || '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
    if (!k) return tidy;
    return TYPOS[k] || [...STORES.map(x => x[0]), ...NAMES].find(n => storeKey(n) === k) || (have || []).find(n => storeKey(n) === k) || tidy;
  }

  // A receipt from a store without its own reader. Needs a number and a total; what was bought is left for the person to check.
  function receipt(t, ref, store, have) {
    const n = [...t.matchAll(/\b(?:order|confirmation|transaction|invoice|receipt)\s*(?:number|no\.?|id|#)?\s*[:#]\s*#?\s*([A-Z0-9][A-Z0-9-]{4,})/gi)].map(m => m[1]).find(x => /\d{3}/.test(x));
    const sums = [...t.matchAll(/^[^\n$]{0,40}\b(?:total|amount (?:paid|charged)|paid)\b[^\n$]{0,40}(\$\s?[\d,]+\.\d\d)/gim)].filter(m => !/sub-?\s?total|items? total|saved|savings/i.test(m[0]));
    const sum = sums.find(m => /grand|order total|total (?:fee|paid|charged)|amount/i.test(m[0])) || sums[sums.length - 1];
    if (!n || !sum) return null;
    const subs = [...t.matchAll(/^\s*\*?Subject:\*?\s*(?:(?:fwd?|fw|re):\s*)*(.+)$/gim)].map(m => m[1].trim()), sub = subs[subs.length - 1] || '';
    const name = ((t.match(/^\s*\*?From:\*?\s*"?([^"<\n@]{2,60}?)"?\s*</im) || t.match(/^\s*On\s.+?[AP]M,?\s+"?([^"<\n@]{2,60}?)"?\s*</im) || [])[1] || '').replace(/\b(?:orders?|customer (?:service|care|support)|no-?reply|support|team|receipts?|notifications?|\.com)\b/gi, '').trim();
    const host = (senderOf(t).split('@')[1] || '').split('.'), dom = host.length > 1 && !/^(gmail|yahoo|outlook|hotmail|msn|icloud|aol)$/.test(host[host.length - 2]) ? host[host.length - 2] : '';
    const known = have.filter(s => storeKey(s).length > 3), sk = storeKey(sub);
    const s = store || known.find(x => storeKey(x) === storeKey(name) || storeKey(x) === dom) || known.filter(x => sk.includes(storeKey(x))).sort((a, b) => b.length - a.length)[0] || name || (dom && dom[0].toUpperCase() + dom.slice(1));
    if (!s) return null;
    const r = base(cleanStore(s, have), n, ref), tr = findTracking(t)[0], eta = [...t.matchAll(/(?:arriv(?:es|ing)|estimated delivery|expected delivery|delivery date)\b[^\n]*/gi)].map(m => readRange(m[0], ref || today())).find(x => x && x[0]);
    r.total = money(sum[1]); r.title = sub || r.store + ' order'; r.todo = ['items', 'payment']; if (!ref) r.todo.push('date');
    r.packages = [pack({ ...(tr || {}), ...(eta ? { est_from: eta[0], est_to: eta[1] } : {}) })];
    return r;
  }

  // Main door: returns {type:'orders'|'package'|'unknown', ...}
  function read(raw, have) {
    const t = clean(raw).trim();
    if (!t) return { type: 'unknown', reason: 'Nothing was pasted.' };
    const solo = t.replace(/\s/g, '').toUpperCase(), sc = t.length < 60 && carrierOf(solo);
    if (sc) return { type: 'package', pkg: pack({ carrier: sc, tracking: solo, status: 'shipped' }) };
    const ref = sentOn(t), from = senderOf(t), hit = STORES.find(([, re]) => re.test(from)) || STORES.find(([, re]) => re.test(t)), store = hit ? hit[0] : null;
    const day = ref || today();
    if (isAmazonPage(t)) return { type: 'orders', orders: amazonPage(t, day), dated: true };
    const confirms = /thank(?:s| you) for your order|payment has been received|purchase receipt|grand total|order total/i.test(t);
    const usps = uspsDigest(t, day); if (usps) return usps;
    const one = uspsUpdate(t, day, from); if (one) return one;
    const vin = !confirms && store === 'Vinted' && !findTracking(t).length && vintedUpdate(t, day); if (vin) return { ...vin, on: day };
    const page = !confirms && trackPage(t, day); if (page) return { type: 'package', store, order_number: orderNo(t), pkg: page };
    const ship = (!confirms || subjectOf(t)) && shipping(t, day, store); if (ship) return ship;
    const fn = { Amazon: amazon, Walmart: walmart, Vinted: vinted }[store], got = fn && fn(t, day);
    if (got && !ref && store === 'Amazon') got.forEach(o => { o.purchase_date = null; o.todo.push('date'); });
    if (got) return { type: 'orders', orders: got, dated: !!ref || store !== 'Amazon' };
    const mailed = from || /^\s*(?:From|Subject):/im.test(t);
    const gen = mailed && receipt(t, ref, store, have || []); if (gen) return { type: 'orders', orders: [gen], dated: !!ref };
    const rem = !mailed && reminder(t); if (rem && rem.order_number && rem.total != null) return { type: 'orders', orders: [rem], dated: true };
    const g = base(store || '', null, ref);
    const n = t.match(/(?:order|transaction|confirmation)\s*(?:number|no\.?|id|#)?\s*[:#]\s*#?\s*([A-Z0-9][A-Z0-9-]{4,})/i); if (n && /\d/.test(n[1])) g.order_number = n[1];
    const tot = t.match(/(?:grand|order)?\s*total(?: paid)?\s*:?\s*(\$[\d,.]+)/i); if (tot) g.total = money(tot[1]);
    g.packages = [pack(findTracking(t)[0] || {})]; g.todo = ['items', 'payment'];
    return { type: 'unknown', reason: store ? `This doesn't look like the ${store} emails I know how to read.` : "I don't know this store's emails yet.", guess: g };
  }

  const flat = rs => rs.flatMap(r => r.type === 'digest' ? r.list : [r]);
  // Several emails pasted at once
  function readMany(raw, have) {
    const t = clean(raw), at = [...t.matchAll(/^\s*(?:On .{10,160}wrote:|-{3,}\s*Forwarded message\s*-{3,}|Begin forwarded message:)\s*$/gim)].map(m => m.index);
    if (at.length < 2) return flat([Object.assign(read(t, have), { raw: t })]);
    return flat(at.map((a, i) => t.slice(a, at[i + 1])).map(x => Object.assign(read(x, have), { raw: x })));
  }

  /* ---------- Reminders ---------- */
  // "$53.04 ($40 gift card and $13.04)" -> total + how it was paid
  function readPaid(l) {
    const total = money(l); if (total == null) return null;
    const how = s => /gift|\bgc\b/i.test(s) ? 'Gift card' : /cash/i.test(s) ? 'Cash' : /paypal/i.test(s) ? 'PayPal' : /wallet|balance/i.test(s) ? 'Wallet' : /credit|promo|reward/i.test(s) && !/card/i.test(s) ? 'Store credit' : 'Card';
    const inside = l.match(/\(([^)]*(?:\$|\d?\.\d\d)[^)]*)\)/);
    if (inside) {
      const p = inside[1].split(/\s+(?:and|ans|&)\s+|\s*[,+]\s+/i).filter(x => /\d/.test(x)).map(x => ({ method: how(x), amount: money(/\$/.test(x) ? x : x.replace(/(\d*\.?\d+)/, '$$$1')) })).filter(x => x.amount != null);
      if (p.length === 1 && cents(p[0].amount) < cents(total)) p.push({ method: p[0].method === 'Card' ? 'Gift card' : 'Card', amount: (cents(total) - cents(p[0].amount)) / 100 });
      return { total, payments: p };
    }
    const rest = l.replace(/\$[\d,.]+/g, '');
    return { total, payments: /gift|\bgc\b|cash|paypal|wallet|balance|credit|card|visa/i.test(rest) ? [{ method: how(rest), amount: total }] : [] };
  }
  // Older reminders carry leftover escape marks: "219111\\nDec. 1\\\, 2014" means a new line and a comma
  const unescapeOld = t => t.replace(/\\+n/g, '\n').replace(/\\+/g, '');
  const NUM = '#?\\s*([A-Z0-9][A-Z0-9-]{3,}[A-Z0-9])';
  const LABEL = '(?:order|confirmation|transaction|invoice|reference|ref)\\s*(?:number|num|no\\.?|id|#)?';
  function reminder(raw) {
    let L = linesOf(unescapeOld(clean(raw))); if (!L.length) return null;
    const meta = {}; L = L.filter(l => { const m = l.match(/^(Due|Done|Completed|Tags):\s*(.*)$/i); if (!m) return true; meta[m[1].toLowerCase()] = m[2]; return false; });
    if (meta.tags) L.push(...meta.tags.split(/[\n, ]+/).filter(x => /\d{5,}/.test(x)).map(x => '#' + x.replace(/^#/, '')));
    const r = base('', null, null), rest = [];
    const number = l => { const m = l.match(new RegExp('^' + LABEL + '\\s*[:#-]*\\s*' + NUM + '$', 'i')) || l.match(new RegExp('^#\\s*([A-Z0-9][A-Z0-9-]{4,})$', 'i')) || l.match(/^(\d{3}-\d{7}-\d{7}|\d{7}-\d{7,9}|\d{9,}(?:-\d+)*)$/); return m && /\d{3}/.test(m[1]) ? m[1] : null; };
    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      if (!r.store) {
        const known = STORES.find(([s]) => new RegExp('^' + s + '(?:\\.com)?(?:$|\\s*[-:\u2013\u2014(])', 'i').test(l));
        r.store = known ? known[0] : l;
        const more = known && l.replace(new RegExp('^' + known[0] + '(?:\\.com)?\\s*[-:\u2013\u2014]?\\s*', 'i'), '').replace(/^\((.*)\)$/, '$1').trim(); if (more) rest.push(more);
        continue;
      }
      if (new RegExp('^' + LABEL + '\\s*:?\\s*#?$', 'i').test(l) && L[i + 1] && /^#?[A-Z0-9-]*\d{3}[A-Z0-9-]*$/i.test(L[i + 1]) && !r.order_number) { r.order_number = L[++i].replace(/^#/, ''); continue; }
      const n = number(l); if (n) { if (!r.order_number) { r.order_number = n; continue; } if (n === r.order_number) continue; }
      const dm = l.replace(/^(?:ordered|purchased|bought|order date|purchase date|date)\s*(?:on)?\s*:?\s*/i, '');
      if (!r.purchase_date && (/^\d{1,2}\/\d{1,2}\/\d{2,4}\.?$/.test(dm) || new RegExp('^(?:[a-z]{3,9},?\\s+)?' + MON + '\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\.?$', 'i').test(dm))) { const d = readDate(dm); if (d) { r.purchase_date = d; continue; } }
      if (r.total == null && /^(?:(?:order |grand )?total|paid|amount|cost|price)?\s*:?\s*\$\s*\.?\d/i.test(l) && !isNote(l) && isPrice(l)) { const p = readPaid(l); r.total = p.total; r.payments = p.payments; continue; }
      rest.push(l);
    }
    r.store = cleanStore(r.store);
    const fromList = 'done' in meta || 'due' in meta;
    if (!r.store || (r.total == null && !r.order_number && !fromList)) return null;
    if (r.total == null && !r.order_number) r.todo.push('check');
    const tr = findTracking(rest.join('\n'))[0];
    r.items = rest.join('\n'); r.title = short([rest.join(' ')]) || r.store + ' order';
    const due = meta.due ? readDate(meta.due, r.purchase_date) : null, done = /^(yes|true|1)/i.test(meta.done || meta.completed || '');
    r.packages = [pack(Object.assign({ est_from: due, est_to: due, received_at: done ? due || r.purchase_date || today() : null }, tr || {}))];
    if (r.total != null && r.payments.length && r.payments.reduce((a, p) => a + cents(p.amount), 0) !== cents(r.total)) r.todo.push('payment');
    return r;
  }
  // A line that is only a price, with or without how it was paid. "$100 Apple gift card" is something bought, not a price.
  const isPrice = l => /^(?:(?:order |grand )?total|paid|amount|cost|price)?\s*:?\s*\$\s*[\d,]*\.?\d+\s*(?:\(.*\)?|(?:prepaid |visa |amazon )?(?:gift ?card|gc|cash|courtesy credit|promo credit|store credit|paypal|credit card|after .*))?\.?$/i.test(l) && !/^\$\d+ gift ?cards?$/i.test(l);
  // Updates about the order (refunds, returns, calls) as opposed to what was bought
  const DATED = /^\*{0,2}\s*\d{1,2}\/\d{1,2}\/\d{2,4}\s*[-\u2013:]?\s*\S/;
  const NOTE = new RegExp([
    '\\brefund(?:ed|s|ing)?\\b', '^(?:items? |order |orders |package |product |one part |return )?(?:was |were |is |has been |have been )?(?:returned|cancell?ed|replaced)\\b', '\\b(?:was|were) (?:cancell?ed|returned|replaced|refunded)\\b', '\\bwill be (?:cancell?ed|mailed|refunded|sent|billed)\\b',
    '^(?:still )?(?:expecting|awaiting|waiting|missing \\$|requested|returning|called|contact(?:ed)? (?:them|customer|amazon)|emailed|mailed|to receive|should receive|will receive|ended up|awarded|redeemed|used (?:a )?\\$|did not|came (?:damaged|with \\$)|arrived|need(?:s)? |sent )', '^(?:also )?received\\b', '^replacement received',
    '^(?:order|package|purchase|product|phones?|cups|shoes|pictures|album|two items|they|email|price|issue|item|return|amazon provided|amazon refunded|employee|comes with|purchased with|paid|no charge|net cost|total\\b|estimated|ships on|pickup|free [\\d-]+ ?day) ?.*\\b(?:arriv\\w*|deliver\\w*|earned|charged?|shipped|promo|credit|store|did not|didn.t|bring|price match|days?|damaged|gift card|gift cards|paypal|\\d+/\\d+|\\$[\\d.,]+)\\b',
    '\\bdid(?: not|n.t) (?:arrive|work|fit)\\b', '\\bprice match\\b', '\\bpaid on \\d', '\\bcredit (?:should|shows|applied)\\b', '\\brebate\\b', '\\bscorecard (?:points|reward)', '^\\*\\*?', '^\\$[\\d.,]+ (?:promo received|promo credit for|credit|no rush|courtesy credit for|to be received)', '^(?:a|the) .*\\b(?:will be|has been) ', '\\b(?:my funds|guaranteed delivery|cash back|bill,)\\b', '^also a \\$', '^no need\\b', '^picked up on', '^\\(\\d{3}\\) ?\\d{3}-\\d{4}$', '^(?:1-)?\\d{3}-\\d{3}-\\d{4}$', '^net cost', '^(?:total|subtotal)\\s*[-:]', '^ships on\\b', '\\b(?:case|file|account) (?:number|id)\\b', '^https?:', '^new order number', '^(?:back to|used towards|spent balance|check mailed|points were|not able to|offered|laser)', '^replacement (?:one |shirt ordered)', '\\b(?:lost package|need to call|if we call|billed to the account|will arrive in)\\b', '^requested \\d'
  ].join('|'), 'i');
  const isNote = l => DATED.test(l) || NOTE.test(l);
  const AMZ = /\b(1\s?\d{2}-\d{7}-\d{7})\b/;
  // An order number on its own line. "2x", "12 Pack" and sizes are not order numbers.
  function numberLine(l, store) {
    let m = l.match(new RegExp('^' + LABEL + '\\s*[:#]+\\s*(.*)$', 'i'));
    if (m) { const v = m[1].replace(AMZ, x => x.replace(/\s/g, '')).trim(); return !v ? { num: '', sure: true } : /^\S+$/.test(v) || /^[\w-]+(?:\s*,\s*[\w-]+)+$/.test(v) ? { num: v, sure: true } : null; }
    if ((m = l.match(/^#?(1\d{2}-\d{7}-\d{7})\b\s*(.*)$/))) return { num: m[1], sure: true, more: m[2] };
    const t = l.replace(/^#\s*/, '');
    if (/^(?:meh|morningsave)$/i.test(store) && /^[a-z]+(?:-[a-z]+){2,3}$/.test(t)) return { num: t, sure: true };
    if (!/^[A-Za-z0-9][\w.-]*$/.test(t) || /^(?:1-)?\d{3}-\d{3}-\d{4}$/.test(t) || /^\d+x$/i.test(t) || /^\d{1,2}[.-]\d{1,2}[.-]\d{2,4}$/.test(t)) return null;
    const digits = (t.match(/\d/g) || []).length;
    return digits >= 6 || (digits >= 4 && /^[\d-]+$/.test(t)) || (digits >= 3 && t.length >= 6 && /^[A-Z0-9-]+$/.test(t)) || /^[a-z]{2,4}\d{5,}$/.test(t) ? { num: t, sure: digits >= 8 && /-/.test(t) } : null;
  }
  const dateLine = l => { const d = l.replace(/^(?:ordered|purchased|bought|order date|purchase date|date)\s*(?:on)?\s*:?\s*/i, ''); return /^\d{1,2}\/\d{1,2}\/\d{2,4}\.?$/.test(d) || new RegExp('^(?:[a-z]{3,9},?\\s+)?' + MON + '\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s*\\d{4}\\.?$', 'i').test(d) ? readDate(d.replace(/,(\d{4})/, ', $1')) : null; };

  // Sort an imported entry's text into number, date, price, items and notes. One entry can hold several orders.
  function sortEntry(o) {
    const first = Object.assign({}, o, { payments: o.payments || [], rest: [], said: [] }), out = [first]; let cur = first;
    const q = linesOf(o.items || '').slice();
    while (q.length) {
      const l = q.shift().replace(/^(?=\.\d{2}(?:\s|$))/, '$'), n = numberLine(l, o.store);
      if (n) {
        if (!n.num) { if (q.length && numberLine(q[0], o.store)) continue; cur.said.push(l); continue; }
        if (n.more) q.unshift(...n.more.replace(/^(\d{1,2}\/\d{1,2}\/\d{2,4})\s+/, '$1\n').replace(/^((?:.*\n)?\$[\d,.]+(?:\s*\([^)]*\))?)\s+/, '$1\n').split('\n'));
        if (!cur.order_number) { cur.order_number = n.num; continue; }
        if (cur.order_number.split(', ').includes(n.num)) continue;
        if (cur !== first && !cur.rest.length && cur.total == null && !cur.purchase_date) { cur.order_number += ', ' + n.num; continue; }
        if (n.sure) { cur = Object.assign(base(o.store, n.num, null), { rest: [], said: [], extra: true }); out.push(cur); continue; }
        cur.said.push('Other number: ' + n.num); continue;
      }
      const d = dateLine(l); if (d) { if (!cur.purchase_date) cur.purchase_date = d; else if (cur.purchase_date !== d) cur.said.push(l); continue; }
      if (/^free(?:\s*\(.*\)|\s+after .*)?\.?$/i.test(l)) { if (cur.total == null) cur.total = 0; cur.said.push(l); continue; }
      if (isPrice(l)) { if (cur.total == null) { const p = readPaid(l); cur.total = p.total; cur.payments = p.payments; } else if (cents(cur.total) !== cents(money(l)) || /\(/.test(l)) cur.said.push(l); continue; }
      // after an update, another full sentence is usually more of the same update
      (isNote(l) || (cur.said.length && /^[A-Z].{24,}\.$/.test(l) && /\b(?:was|were|is|are|will|have|has|need|should|to)\b/.test(l)) ? cur.said : cur.rest).push(l);
    }
    // a second number with nothing bought under it is a case or reference number, not another order
    for (let i = out.length - 1; i > 0; i--) if (!out[i].rest.length && out[i].total == null) { out[i - 1].said.push('Other number: ' + out[i].order_number, ...out[i].said); out.splice(i, 1); }
    return out.map(x => {
      const items = x.rest.join('\n'), said = x.said.filter(t => !(x.notes || '').includes(t));
      const r = Object.assign({}, x, { items, title: short([x.rest.join(' ')]) || o.store + ' order', notes: [x.notes, ...said].filter(Boolean).join('\n') });
      if (x.extra && !r.purchase_date) r.purchase_date = first.purchase_date;
      if (r.order_number || r.total != null) r.todo = (r.todo || []).filter(k => k !== 'check');
      delete r.rest; delete r.said; return r;
    });
  }
  function readReminders(raw) {
    const blocks = clean(raw).split(/^\s*={3,}\s*$/m).map(b => b.trim()).filter(Boolean), good = [], bad = [];
    for (const b of blocks) {
      const r = reminder(b); if (!r) { bad.push(b); continue; }
      good.push(...sortEntry(r).map(x => { if (!x.packages || !x.packages.length) x.packages = r.packages.map(p => Object.assign({}, p, { tracking: null, carrier: null })); delete x.extra; return x; }));
    }
    return { good, bad };
  }

  // Difference between what was paid and what the lines or payments add up to
  function mismatch(o) {
    if (o.total == null) return null;
    const sum = a => (a || []).reduce((x, y) => x + cents(y.amount), 0), T = cents(o.total);
    if ((o.payments || []).length && sum(o.payments) !== T) return { kind: 'payments', off: (sum(o.payments) - T) / 100 };
    if ((o.charges || []).length && sum(o.charges) !== T) return { kind: 'charges', off: (sum(o.charges) - T) / 100 };
    return null;
  }

  // Add new details to an order already saved. Never overwrites something that is already filled in.
  function merge(old, add) {
    const out = {}, todo = new Set(old.todo || []);
    for (const k of ['purchase_date', 'seller', 'ship_by', 'return_by', 'buyer']) if (!old[k] && add[k]) out[k] = add[k];
    const addPay = (add.payments || []).length && !(add.todo || []).includes('payment');
    if (add.total != null && (old.total == null || (todo.has('payment') && addPay))) out.total = add.total;
    if (addPay && (!(old.payments || []).length || todo.has('payment'))) { out.payments = add.payments; todo.delete('payment'); }
    if (!(old.charges || []).length && (add.charges || []).length) out.charges = add.charges;
    if (add.purchase_date && todo.has('date')) { out.purchase_date = add.purchase_date; todo.delete('date'); }
    if (add.items && !(add.todo || []).includes('items') && (!old.items || todo.has('items'))) { out.items = add.items; out.title = add.title; todo.delete('items'); }
    if (add.notes && !(old.notes || '').includes(add.notes)) out.notes = [old.notes, add.notes].filter(Boolean).join('\n');
    if (todo.size !== (old.todo || []).length) out.todo = [...todo];
    return out;
  }

  // Take out street addresses, phone numbers and personal email addresses before anything is saved or copied
  function scrub(raw) {
    const street = '(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|blvd|boulevard|way|pl|place|ter|terrace|cir|circle|pkwy|parkway|hwy)';
    return clean(raw)
      .replace(/^.*\b[A-Z]{2},?\s+\d{5}(?:-\d{4})?\b.*$/gm, '[address removed]')
      .replace(new RegExp('^\\s*\\d{1,6}\\s+[^\\n$]{2,50}\\b' + street + '\\b\\.?[^\\n$]{0,30}$', 'gim'), '[address removed]')
      .replace(/^.{1,40}\s-\s[A-Za-z .]+,\s*[A-Z]{2}\s*$/gm, '[name and city removed]')
      .replace(/[\w.+-]+@([\w-]+\.)+[a-z]{2,}/gi, m => /@.*(amazon|walmart|vinted|target|ebay|etsy|bestbuy|costco|temu|poshmark|mercari|usps|ups|fedex)\./i.test(m) ? m : '[email removed]')
      .replace(/\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/g, '[phone removed]');
  }

  root.OrderParse = { read, readMany, readReminders, reminder, sortEntry, readPaid, mismatch, merge, scrub, readDate, addDays, daysBetween, today, carrierOf, trackLink, cleanStore, storeKey, pack, base, cents, sentOn, senderOf, itemMatch, mergePacks, itemLine };
})(typeof globalThis !== 'undefined' ? globalThis : this);
