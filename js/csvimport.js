// Bank CSV parsing — pure functions, no DOM.

// ---------------------------------------------------------------- CSV
function detectDelimiter(text) {
  const sample = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 30);
  let best = ",", bestScore = -1;
  for (const d of [",", ";", "\t", "|"]) {
    const counts = sample.map((l) => { let n = 0, q = false; for (const c of l) { if (c === '"') q = !q; else if (c === d && !q) n++; } return n; });
    const freq = {}; counts.forEach((c) => c > 0 && (freq[c] = (freq[c] || 0) + 1));
    const score = Math.max(0, ...Object.entries(freq).map(([c, f]) => f * 1000 + Number(c)));
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

export function parseCSV(text) {
  text = text.replace(/^﻿/, "");
  const d = detectDelimiter(text);
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === d) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

// ---------------------------------------------------------------- dates
const MONTHS = { jan: 1, feb: 2, fev: 2, fév: 2, mar: 3, apr: 4, avr: 4, may: 5, mai: 5, jun: 6, jui: 6, jul: 7, aug: 8, aou: 8, aoû: 8, sep: 9, oct: 10, nov: 11, dec: 12, déc: 12 };
const pad = (n) => String(n).padStart(2, "0");
const valid = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1900 && y < 2200;

function parts(s) {
  const m = String(s).match(/(\d{1,4})[\/\-. ](\d{1,2})[\/\-. ](\d{2,4})/);
  return m ? [m[1], m[2], m[3]] : null;
}

export function parseDate(s, fmt) {
  if (!s) return null;
  const p = parts(s);
  if (p) {
    let y, mo, d;
    if (p[0].length === 4) [y, mo, d] = p.map(Number);
    else if (fmt === "mdy") [mo, d, y] = p.map(Number);
    else [d, mo, y] = p.map(Number);
    if (y < 100) y += 2000;
    return valid(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  // "30 Nov 2026", "Nov 30, 2026", "30-nov-26"
  const t = String(s).toLowerCase();
  const mm = t.match(/[a-zéû]{3,}/); const nums = t.match(/\d+/g);
  if (mm && nums && nums.length >= 2) {
    const mo = MONTHS[mm[0].slice(0, 3)];
    let y = Number(nums.find((n) => n.length === 4) || nums[nums.length - 1]);
    const d = Number(nums.find((n) => n.length <= 2 && Number(n) <= 31));
    if (y < 100) y += 2000;
    if (mo && valid(y, mo, d)) return `${y}-${pad(mo)}-${pad(d)}`;
  }
  return null;
}

export function detectDateFormat(values) {
  let dmy = 0, mdy = 0;
  for (const v of values) {
    const p = parts(v); if (!p) continue;
    if (p[0].length === 4) return "ymd";
    if (Number(p[0]) > 12) dmy++;
    if (Number(p[1]) > 12) mdy++;
  }
  return mdy > dmy ? "mdy" : "dmy";
}

// ---------------------------------------------------------------- amounts
export function detectDecimal(values) {
  let dot = 0, comma = 0;
  for (const raw of values) {
    const v = String(raw).replace(/[^\d.,]/g, "");
    if (!v) continue;
    const lastDot = v.lastIndexOf("."), lastComma = v.lastIndexOf(",");
    if (lastDot > -1 && lastComma > -1) (lastDot > lastComma ? dot++ : comma++);
    else if (lastDot > -1 && v.length - lastDot - 1 !== 3) dot++;
    else if (lastComma > -1 && v.length - lastComma - 1 !== 3) comma++;
    else if (lastDot > -1 && (v.match(/\./g) || []).length === 1) dot += 0.5; // "1.500" — likely TND decimal
    else if (lastComma > -1 && (v.match(/,/g) || []).length === 1) comma += 0.4;
  }
  return comma > dot ? "," : ".";
}

export function parseAmount(raw, dec = ".") {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  let neg = /^\(.*\)$/.test(s) || /^-|-$|^−|\bDR\b|\bD$/i.test(s);
  s = s.replace(/[^\d.,]/g, "");
  if (!s) return null;
  s = dec === "," ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  const n = Number(s);
  if (!isFinite(n)) return null;
  return neg ? -n : n;
}

// ---------------------------------------------------------------- columns
const RX = {
  date: /^(transaction date|trans\.? date|date|date op[ée]ration|date de l'op[ée]ration|booking date|datum)$|date/i,
  desc: /descri|libell|memo|payee|details?|narrative|merchant|label|b[ée]n[ée]ficiaire|r[ée]f[ée]rence|op[ée]ration/i,
  debit: /d[ée]bit|withdraw|money out|paid out|sortie|retrait/i,
  credit: /cr[ée]dit|deposit|money in|paid in|entr[ée]e|versement/i,
  amount: /amount|montant|value|sum|somme/i,
  currency: /currency|devise|ccy|monnaie/i,
};

export function detectHeader(rows) {
  const width = (r) => r.filter((c) => c !== "").length;
  for (let i = 0; i < Math.min(rows.length - 1, 25); i++) {
    const r = rows[i];
    if (width(r) < 2) continue;
    const textual = r.filter((c) => c && !/\d/.test(c)).length;
    const next = rows[i + 1] || [];
    if (textual >= 2 && next.some((c) => parseDate(c, "dmy") || parseDate(c, "mdy"))) return i;
  }
  return 0;
}

export function guessColumns(headers, body) {
  const pick = (rx, exclude = []) => headers.findIndex((h, i) => !exclude.includes(i) && rx.test(h));
  const map = { date: -1, desc: -1, amount: -1, debit: -1, credit: -1, currency: -1 };
  // Prefer "Transaction Date" over "Posted/Value date"
  map.date = headers.findIndex((h) => /transaction date|trans\.? date|date op/i.test(h));
  if (map.date < 0) map.date = pick(RX.date);
  map.debit = pick(RX.debit);
  map.credit = pick(RX.credit, [map.debit]);
  map.amount = pick(RX.amount, [map.debit, map.credit]);
  map.currency = pick(RX.currency);
  map.desc = pick(RX.desc, [map.date, map.debit, map.credit, map.amount, map.currency]);
  // Fall back to the data itself
  const sample = body.slice(0, 20);
  const isDateCol = (i) => sample.filter((r) => parseDate(r[i], "dmy") || parseDate(r[i], "mdy")).length >= sample.length * 0.6;
  const isNumCol = (i) => sample.filter((r) => r[i] && /^[\s()\-−+]*[$€£]?\s*[\d.,\s]+\s*[A-Z]{0,3}[)\s]*$/.test(r[i])).length >= sample.length * 0.6;
  if (map.date < 0) map.date = headers.findIndex((_, i) => isDateCol(i));
  if (map.amount < 0 && map.debit < 0) map.amount = headers.findIndex((_, i) => i !== map.date && isNumCol(i));
  if (map.desc < 0) {
    let best = -1, len = 0;
    headers.forEach((_, i) => {
      if (Object.values(map).includes(i)) return;
      const l = sample.reduce((s, r) => s + (r[i] || "").length, 0);
      if (l > len) { len = l; best = i; }
    });
    map.desc = best;
  }
  if (map.debit >= 0 && map.credit < 0) map.amount = map.amount >= 0 ? map.amount : -1; // lone debit column
  return map;
}

// Build import items. Each: { idx, date, desc, amount (positive), dir: "out" | "in", currency }
export function buildItems(body, map, opts) {
  const { dateFmt, dec, outSign, defaultCurrency } = opts;
  const items = [], skipped = [];
  body.forEach((r, idx) => {
    const date = parseDate(r[map.date], dateFmt);
    let amount, dir;
    if (map.debit >= 0 || map.credit >= 0) {
      const de = map.debit >= 0 ? parseAmount(r[map.debit], dec) : null;
      const cr = map.credit >= 0 ? parseAmount(r[map.credit], dec) : null;
      if (de) { amount = Math.abs(de); dir = "out"; }
      else if (cr) { amount = Math.abs(cr); dir = "in"; }
    } else if (map.amount >= 0) {
      const a = parseAmount(r[map.amount], dec);
      if (a) { amount = Math.abs(a); dir = (a < 0) === (outSign === "neg") ? "out" : "in"; }
    }
    const cur = map.currency >= 0 && /^[A-Za-z]{3}$/.test(r[map.currency] || "") ? r[map.currency].toUpperCase() : defaultCurrency;
    if (!date || !amount) { skipped.push(idx); return; }
    items.push({ idx, date, desc: (r[map.desc] || "").replace(/\s+/g, " ").trim(), amount: Math.round(amount * 1000) / 1000, dir, currency: cur });
  });
  return { items, skipped };
}

export function detectOutSign(body, map, dec) {
  if (map.amount < 0) return "neg";
  let neg = 0, pos = 0;
  body.forEach((r) => { const a = parseAmount(r[map.amount], dec); if (a < 0) neg++; else if (a > 0) pos++; });
  return neg >= pos ? "neg" : "pos";
}
