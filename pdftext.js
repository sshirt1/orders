// Turns a PDF into plain lines of text, keeping each row together and a tab between columns. Used by the site and the email inbox.
(function (root) {
  async function read(lib, bytes, maxPages = 12) {
    const doc = await lib.getDocumentProxy(new Uint8Array(bytes)), out = [];
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = await doc.getPage(n), { items } = await page.getTextContent(), rows = [];
      for (const i of items) {
        if (!i.str || !i.str.trim()) continue;
        const x = i.transform[4], y = i.transform[5], h = Math.abs(i.transform[3]) || i.height || 10, r = rows.find(r => Math.abs(r.y - y) < Math.max(2, h * 0.4));
        r ? r.cells.push({ x, w: i.width, h, s: i.str }) : rows.push({ y, cells: [{ x, w: i.width, h, s: i.str }] });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) {
        r.cells.sort((a, b) => a.x - b.x); let s = '', end = null;
        for (const c of r.cells) { const gap = end == null ? 0 : c.x - end; s += (end == null ? '' : gap > c.h * 1.2 ? '\t' : gap > c.h * 0.12 && !/\s$/.test(s) && !/^\s/.test(c.s) ? ' ' : '') + c.s; end = c.x + c.w; }
        out.push(s.trim());
      }
      out.push('');
    }
    return out.join('\n').trim();
  }
  root.PdfText = { read };
})(globalThis);
