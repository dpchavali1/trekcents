// A self-contained, print-friendly HTML page for the trip summary PDF. Text only (the OS print engine supplies the
// fonts, so rupee signs, Hindi and Telugu print correctly); every value is escaped. Pure.
// The <style> block must stay static: the web prints it in a srcdoc iframe under the production CSP, which allows it
// only by its sha256 in web/public/_headers (web/test/csp.test.ts fails with the new hash whenever this CSS changes).
export interface PrintableSection { heading: string; head?: string[]; rows: string[][] }
export interface PrintableDoc { title: string; subtitle: string; facts: [string, string][]; sections: PrintableSection[]; footer: string }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function printableHtml(d: PrintableDoc, lang = 'en'): string {
  const table = (s: PrintableSection) => `<h2>${esc(s.heading)}</h2><table>${s.head ? `<thead><tr>${s.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>` : ''}<tbody>${
    s.rows.map((r) => `<tr>${r.map((c, i) => `<td${i > 0 ? ' class="n"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.title)}</title><style>
body{font:14px/1.45 -apple-system,Helvetica,Arial,sans-serif;color:#1c1c1e;margin:32px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:16px;margin:24px 0 8px;border-bottom:1px solid #d0d0d5;padding-bottom:4px}
.sub{color:#6b6b72;margin:0 0 16px}dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;margin:0}dt{color:#6b6b72}dd{margin:0;font-weight:600}
table{width:100%;border-collapse:collapse}th,td{padding:5px 8px;text-align:left;border-bottom:1px solid #ececf0}th{color:#6b6b72;font-weight:600}.n{text-align:right;font-variant-numeric:tabular-nums}th:not(:first-child){text-align:right}
.foot{margin-top:28px;color:#6b6b72;font-size:12px}tr{break-inside:avoid}
</style></head><body><h1>${esc(d.title)}</h1><p class="sub">${esc(d.subtitle)}</p><dl>${d.facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${d.sections.filter((s) => s.rows.length).map(table).join('')}<p class="foot">${esc(d.footer)}</p></body></html>`;
}
