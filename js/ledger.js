// Pure ledger logic — no DOM. Rule: money going A → B means B owes A.
// Amounts are summed in thousandths (integers) so TND's 3 decimals never drift.

const toUnits = (n) => Math.round(Number(n) * 1000);
export const fromUnits = (u) => u / 1000;

// Net position between every pair of parties, per currency.
// Returns a list of { debtor, creditor, currency, amount } with amount > 0.
export function debts(transactions) {
  const net = new Map(); // "lo|hi|CUR" -> units; positive => hi owes lo
  for (const t of transactions) {
    const [a, b] = [t.from_party, t.to_party];
    if (!a || !b || a === b) continue;
    const u = toUnits(t.amount);
    const [lo, hi, sign] = a < b ? [a, b, 1] : [b, a, -1];
    const k = `${lo}|${hi}|${t.currency}`;
    net.set(k, (net.get(k) || 0) + sign * u);
  }
  const out = [];
  for (const [k, v] of net) {
    if (v === 0) continue;
    const [lo, hi, currency] = k.split("|");
    out.push(v > 0
      ? { debtor: hi, creditor: lo, currency, amount: fromUnits(v) }
      : { debtor: lo, creditor: hi, currency, amount: fromUnits(-v) });
  }
  return out;
}

// From one party's point of view: for each counterparty, per currency,
// positive = they owe this party, negative = this party owes them.
export function positionsFor(partyId, debtList) {
  const byOther = new Map();
  const totals = { owedToMe: {}, iOwe: {} };
  for (const d of debtList) {
    let other, signed;
    if (d.creditor === partyId) { other = d.debtor; signed = d.amount; }
    else if (d.debtor === partyId) { other = d.creditor; signed = -d.amount; }
    else continue;
    if (!byOther.has(other)) byOther.set(other, []);
    byOther.get(other).push({ currency: d.currency, amount: signed });
    const bucket = signed > 0 ? totals.owedToMe : totals.iOwe;
    bucket[d.currency] = fromUnits((toUnits(bucket[d.currency] || 0)) + toUnits(Math.abs(signed)));
  }
  return { byOther, totals };
}

export function formatMoney(amount, currency) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, currencyDisplay: "code" }).format(amount);
  } catch {
    return `${currency} ${Number(amount).toLocaleString(undefined, { maximumFractionDigits: 3 })}`;
  }
}

// CSV export of all transactions, with party/account names resolved.
export function toCSV(data) {
  const p = Object.fromEntries(data.parties.map((x) => [x.id, x.name]));
  const a = Object.fromEntries(data.accounts.map((x) => [x.id, x.name]));
  const esc = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [["date", "from", "from_account", "to", "to_account", "amount", "currency", "note"]];
  for (const t of [...data.transactions].sort((x, y) => (x.tx_date < y.tx_date ? -1 : 1)))
    rows.push([t.tx_date, p[t.from_party], a[t.from_account], p[t.to_party], a[t.to_account], t.amount, t.currency, t.note]);
  return rows.map((r) => r.map(esc).join(",")).join("\n");
}
