// Reads the text of SpeedX's own tracking page (tracking.speedx.io/<number>). No browser or database code, so it can be tested alone.
(function (root) {
  function text(h) {
    return h.replace(/<(style|script|svg|head)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '\n').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ')
      .split('\n').map(x => x.trim()).filter(Boolean);
  }
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  // "Dec 30 2026 at 18:47 PM PST" -> "12/30/26 6:47 PM PST"
  function when(s) {
    const m = String(s || '').match(/([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}),? (\d{4}) at (\d{1,2}):(\d{2})\s*([AP]M)?\s*([A-Z]{2,4})?/); if (!m || !MON[m[1].toLowerCase()]) return null;
    let h = +m[4]; const pm = h > 12 || (m[6] === 'PM'); h = h % 12 || 12;
    return `${MON[m[1].toLowerCase()]}/${+m[2]}/${m[3].slice(2)} ${h}:${m[5]} ${pm ? 'PM' : 'AM'}${m[7] ? ' ' + m[7] : ''}`;
  }
  function status(s) {
    if (/undeliver|not (?:be )?deliver|attempt|unable|return|refus|damag|lost|exception/i.test(s)) return 'shipped';
    if (/out for delivery|\bOFD\b/i.test(s)) return 'out';
    if (/\bdelivered\b/i.test(s)) return 'delivered';
    if (/label created|pick-?up requested|created/i.test(s)) return 'ordered';
    return 'shipped';
  }
  function read(html) {
    const L = text(html), at = L.findIndex(l => /^Most Recent Event$/i.test(l)); if (at < 0) return null;
    const end = L.findIndex((l, i) => i > at && /^All SpeedX Events$/i.test(l)), B = L.slice(at + 1, end > 0 ? end : at + 12), dt = B.findIndex(l => /^Date & Time$/i.test(l)), c = B.findIndex(l => /^City$/i.test(l));
    const what = B.slice(0, dt > 0 ? dt : 2); if (!what.length) return null;
    const city = c >= 0 && /^[A-Za-z .'-]+,? ?[A-Z]{0,2}$/.test(B[c + 1] || '') ? B[c + 1] : '';
    return { status: status(what.join(' ')), last_event: what[what.length - 1] + (city ? ' (' + city + ')' : ''), last_event_at: dt >= 0 ? when(B[dt + 1]) : null };
  }
  root.SpeedX = { read };
})(globalThis);
