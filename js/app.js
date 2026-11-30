import { createStore, isDemo } from "./store.js";
import { debts, positionsFor, formatMoney, toCSV } from "./ledger.js";

// ------------------------------------------------------------------ state & helpers
const $app = document.getElementById("app");
const $sheet = document.getElementById("sheet-root");
const $toast = document.getElementById("toast");
const COMMON_CURRENCIES = ["TND", "USD", "EUR", "GBP", "CAD", "AED", "SAR", "TRY"];

const state = {
  store: null, user: null,
  tab: "balances", balMode: "party", balParty: null,
  txFilter: { party: "", currency: "" },
  authMode: "login", installPrompt: null,
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const D = () => state.store.data;
const party = (id) => D().parties.find((p) => p.id === id);
const account = (id) => D().accounts.find((a) => a.id === id);
const nm = (id) => party(id)?.name ?? "—";
const me = () => D().parties.find((p) => p.is_me);
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const money = formatMoney;

function sortedParties() {
  return [...D().parties].sort((a, b) => (Number(!!b.is_me) - Number(!!a.is_me)) || a.name.localeCompare(b.name));
}
function sortedTx(list = D().transactions) {
  return [...list].sort((a, b) => (a.tx_date === b.tx_date ? (b.created_at || "").localeCompare(a.created_at || "") : a.tx_date < b.tx_date ? 1 : -1));
}
function usedCurrencies() {
  const count = {};
  D().transactions.forEach((t) => (count[t.currency] = (count[t.currency] || 0) + 1));
  return Object.keys(count).sort((a, b) => count[b] - count[a]);
}
function currencyOptions(selected) {
  const list = [...new Set([...usedCurrencies(), ...COMMON_CURRENCIES, ...(selected ? [selected] : [])])];
  return list.map((c) => `<option ${c === selected ? "selected" : ""}>${c}</option>`).join("") + `<option value="__other">Other…</option>`;
}
function friendlyError(e) {
  const m = e?.message || String(e);
  if (/foreign key|violates/i.test(m)) return "This party still has transactions — delete or move those first.";
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "No connection. Check your internet and try again.";
  return m;
}
function toast(msg, kind = "") {
  $toast.textContent = msg;
  $toast.className = `show ${kind}`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($toast.className = ""), 3200);
}
async function busy(btn, fn) {
  const label = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner sm"></span>'; }
  try { return await fn(); }
  catch (e) { toast(friendlyError(e), "error"); throw e; }
  finally { if (btn) { btn.disabled = false; btn.innerHTML = label; } }
}

const icon = {
  scale: '<svg viewBox="0 0 24 24"><path d="M12 3v18M5 21h14M6 7h12M6 7l-3 7a3 3 0 0 0 6 0L6 7Zm12 0-3 7a3 3 0 0 0 6 0l-3-7Z"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>',
  users: '<svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  menu: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/></svg>',
  swap: '<svg viewBox="0 0 24 24"><path d="M7 4v16M7 20l-4-4M7 20l4-4M17 20V4M17 4l-4 4M17 4l4 4"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" class="arrow"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  person: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  building: '<svg viewBox="0 0 24 24"><path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4"/></svg>',
  card: '<svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};
const avatar = (p) => `<span class="avatar ${p?.kind === "company" ? "co" : ""} ${p?.is_me ? "me" : ""}">${p?.kind === "company" ? icon.building : esc((p?.name || "?").trim()[0]?.toUpperCase())}</span>`;

// ------------------------------------------------------------------ boot & auth
async function boot() {
  try {
    state.store = await createStore();
    state.user = await state.store.session();
  } catch (e) {
    $app.innerHTML = `<div class="auth"><div class="auth-card"><h1>Ledger</h1><p class="err">Couldn't start: ${esc(friendlyError(e))}</p><button class="btn primary" onclick="location.reload()">Retry</button></div></div>`;
    return;
  }
  if (state.user) await afterLogin(); else renderAuth();
}

async function afterLogin() {
  $app.innerHTML = '<div class="splash"><div class="spinner"></div></div>';
  try {
    await state.store.load();
    if (!me()) await state.store.insert("parties", { name: "Me", kind: "person", is_me: true });
  } catch (e) {
    $app.innerHTML = `<div class="auth"><div class="auth-card"><h1>Ledger</h1><p class="err">${esc(friendlyError(e))}</p><button class="btn primary" onclick="location.reload()">Retry</button></div></div>`;
    return;
  }
  state.balParty = me()?.id;
  render();
}

function renderAuth(msg = "") {
  const login = state.authMode === "login";
  const reset = state.authMode === "reset";
  $app.innerHTML = `
  <div class="auth">
    <div class="auth-card">
      <img src="icons/icon-192.png" alt="" class="auth-logo">
      <h1>Ledger</h1>
      <p class="muted">Every transfer between you, your family and your companies — traced.</p>
      ${isDemo ? '<p class="demo-note">Demo mode: data stays in this browser only. Add Supabase keys in config.js to sync across devices.</p>' : ""}
      ${msg ? `<p class="info">${esc(msg)}</p>` : ""}
      <form id="authf" autocomplete="on">
        <label>Email<input name="email" type="email" required autocomplete="email" inputmode="email"></label>
        ${reset ? "" : `<label>Password<input name="password" type="password" required minlength="6" autocomplete="${login ? "current-password" : "new-password"}"></label>`}
        <button class="btn primary block" type="submit">${reset ? "Send reset link" : login ? "Log in" : "Create account"}</button>
      </form>
      <div class="auth-links">
        ${reset
          ? `<button class="link" data-mode="login">Back to log in</button>`
          : `<button class="link" data-mode="${login ? "register" : "login"}">${login ? "No account? Register" : "Have an account? Log in"}</button>
             ${login && !isDemo ? `<button class="link" data-mode="reset">Forgot password?</button>` : ""}`}
      </div>
    </div>
  </div>`;
  $app.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { state.authMode = b.dataset.mode; renderAuth(); }));
  const f = document.getElementById("authf");
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const email = f.email.value.trim().toLowerCase();
    const btn = f.querySelector("button[type=submit]");
    try {
      if (reset) { await busy(btn, () => state.store.resetPassword(email)); state.authMode = "login"; return renderAuth("Check your email for a reset link."); }
      const res = await busy(btn, () => (login ? state.store.signIn(email, f.password.value) : state.store.signUp(email, f.password.value)));
      if (res?.needsConfirm) { state.authMode = "login"; return renderAuth("Account created. Confirm your email, then log in."); }
      state.user = res; await afterLogin();
    } catch {}
  };
}

// ------------------------------------------------------------------ main shell
function render() {
  const titles = { balances: "Balances", transactions: "Transactions", parties: "Parties" };
  const views = { balances: viewBalances, transactions: viewTransactions, parties: viewParties };
  $app.innerHTML = `
    <header class="top">
      <h1>${titles[state.tab]}</h1>
      <button class="icon-btn" id="menuBtn" aria-label="Menu">${icon.menu}</button>
    </header>
    ${isDemo ? '<div class="demo-bar">Demo mode — data saved in this browser only</div>' : ""}
    <main id="main">${views[state.tab]()}</main>
    <button class="fab" id="fab" aria-label="Add transaction">${icon.plus}</button>
    <nav class="tabs">
      ${[["balances", icon.scale, "Balances"], ["transactions", icon.list, "Transactions"], ["parties", icon.users, "Parties"]]
        .map(([k, i, l]) => `<button data-tab="${k}" class="${state.tab === k ? "active" : ""}">${i}<span>${l}</span></button>`).join("")}
    </nav>`;
  $app.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { state.tab = b.dataset.tab; render(); window.scrollTo(0, 0); }));
  document.getElementById("fab").onclick = () => txSheet();
  document.getElementById("menuBtn").onclick = menuSheet;
  bindView();
}

function bindView() {
  const main = document.getElementById("main");
  main.querySelectorAll("[data-balmode]").forEach((b) => (b.onclick = () => { state.balMode = b.dataset.balmode; render(); }));
  main.querySelectorAll("[data-balparty]").forEach((b) => (b.onclick = () => { state.balParty = b.dataset.balparty; render(); }));
  main.querySelectorAll("[data-pair]").forEach((b) => (b.onclick = () => { const [x, y] = b.dataset.pair.split("|"); pairSheet(x, y); }));
  main.querySelectorAll("[data-tx]").forEach((b) => (b.onclick = () => txSheet(D().transactions.find((t) => t.id === b.dataset.tx))));
  main.querySelectorAll("[data-party]").forEach((b) => (b.onclick = () => partySheet(party(b.dataset.party))));
  main.querySelector("#addParty")?.addEventListener("click", () => partySheet());
  main.querySelector("#addFirstTx")?.addEventListener("click", () => txSheet());
  const fp = main.querySelector("#fParty"), fc = main.querySelector("#fCur");
  if (fp) fp.onchange = () => { state.txFilter.party = fp.value; render(); };
  if (fc) fc.onchange = () => { state.txFilter.currency = fc.value; render(); };
}

// ------------------------------------------------------------------ views
function amountsLine(obj) {
  const entries = Object.entries(obj);
  if (!entries.length) return '<span class="muted">Nothing</span>';
  return entries.sort().map(([c, a]) => `<span class="pill">${money(a, c)}</span>`).join("");
}

function viewBalances() {
  const all = debts(D().transactions);
  const seg = `<div class="seg">
      <button data-balmode="party" class="${state.balMode === "party" ? "on" : ""}">By party</button>
      <button data-balmode="all" class="${state.balMode === "all" ? "on" : ""}">Who owes whom</button>
    </div>`;
  if (!D().transactions.length) {
    return seg + `<div class="empty">${icon.scale}<h2>No transactions yet</h2><p>Log the first transfer — for example money you took out of a company, or lent to someone.</p><button class="btn primary" id="addFirstTx">Add transaction</button></div>`;
  }
  if (state.balMode === "all") {
    if (!all.length) return seg + `<div class="empty"><h2>All settled</h2><p>Nobody owes anybody anything.</p></div>`;
    const byDebtor = new Map();
    all.forEach((d) => { if (!byDebtor.has(d.debtor)) byDebtor.set(d.debtor, []); byDebtor.get(d.debtor).push(d); });
    const cards = [...byDebtor.entries()].sort((a, b) => nm(a[0]).localeCompare(nm(b[0]))).map(([debtor, list]) => `
      <section class="card">
        <div class="card-h">${avatar(party(debtor))}<div><strong>${esc(nm(debtor))}</strong><div class="muted small">owes</div></div></div>
        ${list.sort((a, b) => nm(a.creditor).localeCompare(nm(b.creditor)) || a.currency.localeCompare(b.currency)).map((d) => `
          <button class="line" data-pair="${debtor}|${d.creditor}">
            <span>${icon.arrow} ${esc(nm(d.creditor))}</span>
            <span class="neg amt">${money(d.amount, d.currency)}</span>
          </button>`).join("")}
      </section>`).join("");
    return seg + cards;
  }

  const sel = party(state.balParty) ? state.balParty : me()?.id;
  const selP = party(sel);
  const you = selP?.is_me;
  const { byOther, totals } = positionsFor(sel, all);
  const chips = `<div class="chips">${sortedParties().map((p) => `<button data-balparty="${p.id}" class="chip ${p.id === sel ? "on" : ""}">${esc(p.name)}</button>`).join("")}</div>`;
  const summary = `<section class="card summary">
      <div><div class="label">Owed to ${you ? "you" : esc(selP.name)}</div><div class="pos">${amountsLine(totals.owedToMe)}</div></div>
      <div><div class="label">${you ? "You owe" : esc(selP.name) + " owes"}</div><div class="neg">${amountsLine(totals.iOwe)}</div></div>
    </section>`;
  const rows = [...byOther.entries()].sort((a, b) => nm(a[0]).localeCompare(nm(b[0]))).map(([other, lines]) => `
    <button class="card row-card" data-pair="${sel}|${other}">
      ${avatar(party(other))}
      <div class="grow">
        <strong>${esc(nm(other))}</strong>
        ${lines.sort((a, b) => a.currency.localeCompare(b.currency)).map((l) => l.amount > 0
          ? `<div class="small pos">owes ${you ? "you" : esc(selP.name)} <b>${money(l.amount, l.currency)}</b></div>`
          : `<div class="small neg">${you ? "you owe" : esc(selP.name) + " owes"} <b>${money(-l.amount, l.currency)}</b></div>`).join("")}
      </div>
    </button>`).join("");
  return seg + chips + summary + (rows || `<div class="empty slim"><p>${you ? "You're" : esc(selP.name) + " is"} all settled with everyone.</p></div>`);
}

function txRow(t) {
  const fa = account(t.from_account), ta = account(t.to_account);
  const via = [fa && `from ${esc(fa.name)}`, ta && `into ${esc(ta.name)}`].filter(Boolean).join(" · ");
  return `<button class="tx" data-tx="${t.id}">
      <div class="grow">
        <div class="tx-parties">${esc(nm(t.from_party))} ${icon.arrow} ${esc(nm(t.to_party))}</div>
        ${via ? `<div class="small muted">${icon.card} ${via}</div>` : ""}
        ${t.note ? `<div class="small note">${esc(t.note)}</div>` : ""}
      </div>
      <div class="amt">${money(t.amount, t.currency)}</div>
    </button>`;
}

function groupByDate(list) {
  let out = "", last = "";
  for (const t of list) {
    if (t.tx_date !== last) {
      last = t.tx_date;
      const d = new Date(t.tx_date + "T00:00:00");
      out += `<h3 class="date-h">${d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</h3>`;
    }
    out += txRow(t);
  }
  return out;
}

function viewTransactions() {
  const { party: fp, currency: fc } = state.txFilter;
  const list = sortedTx(D().transactions.filter((t) => (!fp || t.from_party === fp || t.to_party === fp) && (!fc || t.currency === fc)));
  const filters = `<div class="filters">
      <select id="fParty" aria-label="Filter by party"><option value="">All parties</option>${sortedParties().map((p) => `<option value="${p.id}" ${p.id === fp ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
      <select id="fCur" aria-label="Filter by currency"><option value="">All currencies</option>${usedCurrencies().map((c) => `<option ${c === fc ? "selected" : ""}>${c}</option>`).join("")}</select>
    </div>`;
  if (!D().transactions.length)
    return `<div class="empty">${icon.list}<h2>No transactions yet</h2><p>Tap + to log money moving between two parties.</p><button class="btn primary" id="addFirstTx">Add transaction</button></div>`;
  return filters + (list.length ? `<div class="tx-list">${groupByDate(list)}</div>` : `<div class="empty slim"><p>No transactions match these filters.</p></div>`);
}

function viewParties() {
  const items = sortedParties().map((p) => {
    const accs = D().accounts.filter((a) => a.party_id === p.id);
    const n = D().transactions.filter((t) => t.from_party === p.id || t.to_party === p.id).length;
    return `<button class="card row-card" data-party="${p.id}">
        ${avatar(p)}
        <div class="grow"><strong>${esc(p.name)}</strong>${p.is_me ? ' <span class="tag">you</span>' : ""}
          <div class="small muted">${p.kind === "company" ? "Company" : "Person"} · ${n} transaction${n === 1 ? "" : "s"}</div>
          ${accs.length ? `<div class="small muted">${icon.card} ${accs.map((a) => esc(a.name)).join(", ")}</div>` : ""}
        </div>
      </button>`;
  }).join("");
  return `<button class="btn ghost block" id="addParty">${icon.plus} Add party</button>${items}`;
}

// ------------------------------------------------------------------ sheets
function openSheet(html) {
  $sheet.innerHTML = `<div class="backdrop"></div><div class="sheet" role="dialog" aria-modal="true"><div class="grabber"></div>${html}</div>`;
  requestAnimationFrame(() => $sheet.classList.add("open"));
  $sheet.querySelector(".backdrop").onclick = closeSheet;
  $sheet.querySelectorAll("[data-close]").forEach((b) => (b.onclick = closeSheet));
  return $sheet.querySelector(".sheet");
}
function closeSheet() {
  $sheet.classList.remove("open");
  setTimeout(() => { if (!$sheet.classList.contains("open")) $sheet.innerHTML = ""; }, 220);
}
// Two-tap confirm instead of blocking browser dialogs
function confirmTap(btn, label, action) {
  btn.onclick = async () => {
    if (btn.dataset.armed) return action();
    btn.dataset.armed = "1"; const orig = btn.textContent; btn.textContent = label; btn.classList.add("armed");
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = orig; btn.classList.remove("armed"); }, 3000);
  };
}

function partyOptions(selected) {
  return `<option value="" disabled ${selected ? "" : "selected"}>Choose…</option>` +
    sortedParties().map((p) => `<option value="${p.id}" ${p.id === selected ? "selected" : ""}>${esc(p.name)}</option>`).join("") +
    `<option value="__new">+ New party…</option>`;
}
function accountOptions(partyId, selected) {
  const accs = D().accounts.filter((a) => a.party_id === partyId);
  return `<option value="">— none —</option>` + accs.map((a) => `<option value="${a.id}" ${a.id === selected ? "selected" : ""}>${esc(a.name)}</option>`).join("") +
    (partyId && partyId !== "__new" ? `<option value="__new">+ New account…</option>` : "");
}

function txSheet(t) {
  const editing = !!t;
  const lastCur = localStorage.getItem("ledger.lastCurrency") || "TND";
  const v = t || { tx_date: today(), from_party: "", to_party: me()?.id, currency: lastCur, amount: "", note: "" };
  const el = openSheet(`
    <div class="sheet-h"><h2>${editing ? "Edit transaction" : "New transaction"}</h2><button class="icon-btn" data-close aria-label="Close">${icon.x}</button></div>
    <form id="txf" novalidate>
      <fieldset class="side">
        <legend>From</legend>
        <select name="from_party" required>${partyOptions(v.from_party)}</select>
        <input name="from_party_new" placeholder="New party name" hidden>
        <select name="from_account" aria-label="From account">${accountOptions(v.from_party, v.from_account)}</select>
        <input name="from_account_new" placeholder="New account name, e.g. Capital One Spark" hidden>
      </fieldset>
      <button type="button" class="swap" id="swap" aria-label="Swap from and to">${icon.swap}</button>
      <fieldset class="side">
        <legend>To</legend>
        <select name="to_party" required>${partyOptions(v.to_party)}</select>
        <input name="to_party_new" placeholder="New party name" hidden>
        <select name="to_account" aria-label="To account">${accountOptions(v.to_party, v.to_account)}</select>
        <input name="to_account_new" placeholder="New account name" hidden>
      </fieldset>
      <div class="row2">
        <label class="grow">Amount<input name="amount" inputmode="decimal" placeholder="0.00" value="${esc(v.amount)}" required></label>
        <label>Currency<select name="currency">${currencyOptions(v.currency)}</select></label>
      </div>
      <input name="currency_other" placeholder="3-letter code, e.g. CHF" maxlength="3" hidden>
      <label>Date<input name="tx_date" type="date" value="${esc(v.tx_date)}" required></label>
      <label>Note<input name="note" placeholder="What was it for?" value="${esc(v.note)}"></label>
      <p class="hint" id="hint"></p>
      <button class="btn primary block" type="submit">${editing ? "Save changes" : "Add transaction"}</button>
      ${editing ? `<button class="btn danger block" type="button" id="delTx">Delete</button>` : ""}
    </form>`);
  const f = el.querySelector("#txf");
  const toggleNew = (sel, input) => { input.hidden = sel.value !== "__new"; if (!input.hidden) input.focus(); };
  const hint = () => {
    const a = f.from_party.value, b = f.to_party.value;
    const an = a === "__new" ? f.from_party_new.value || "new party" : nm(a);
    const bn = b === "__new" ? f.to_party_new.value || "new party" : nm(b);
    el.querySelector("#hint").textContent = a && b ? `${bn} will owe ${an} this amount.` : "";
  };
  for (const side of ["from", "to"]) {
    const ps = f[`${side}_party`], as = f[`${side}_account`];
    ps.onchange = () => { toggleNew(ps, f[`${side}_party_new`]); as.innerHTML = accountOptions(ps.value); toggleNew(as, f[`${side}_account_new`]); hint(); };
    as.onchange = () => toggleNew(as, f[`${side}_account_new`]);
    f[`${side}_party_new`].oninput = hint;
  }
  f.currency.onchange = () => toggleNew(f.currency, f.currency_other);
  el.querySelector("#swap").onclick = () => {
    const snap = (s) => ({ p: f[`${s}_party`].value, a: f[`${s}_account`].value, pn: f[`${s}_party_new`].value, an: f[`${s}_account_new`].value });
    const A = snap("from"), B = snap("to");
    const put = (s, x) => {
      f[`${s}_party`].innerHTML = partyOptions(x.p); f[`${s}_party`].value = x.p;
      f[`${s}_account`].innerHTML = accountOptions(x.p, x.a); f[`${s}_account`].value = x.a;
      f[`${s}_party_new`].value = x.pn; f[`${s}_account_new`].value = x.an;
      toggleNew(f[`${s}_party`], f[`${s}_party_new`]); toggleNew(f[`${s}_account`], f[`${s}_account_new`]);
    };
    put("from", B); put("to", A); hint();
  };
  hint();

  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const amount = Number(String(f.amount.value).replace(/\s/g, "").replace(",", "."));
    const currency = (f.currency.value === "__other" ? f.currency_other.value : f.currency.value).trim().toUpperCase();
    const err = (m) => toast(m, "error");
    if (!f.from_party.value || !f.to_party.value) return err("Choose who the money came from and went to.");
    if (f.from_party.value === "__new" && !f.from_party_new.value.trim()) return err("Type the new party's name.");
    if (f.to_party.value === "__new" && !f.to_party_new.value.trim()) return err("Type the new party's name.");
    if (f.from_party.value !== "__new" && f.from_party.value === f.to_party.value) return err("From and To must be different parties.");
    if (!(amount > 0)) return err("Enter an amount greater than zero.");
    if (!/^[A-Z]{3}$/.test(currency)) return err("Currency must be a 3-letter code like TND, USD or EUR.");
    if (!f.tx_date.value) return err("Pick a date.");
    const btn = f.querySelector("button[type=submit]");
    try {
      await busy(btn, async () => {
        const ids = {};
        for (const side of ["from", "to"]) {
          let pid = f[`${side}_party`].value;
          if (pid === "__new") pid = (await state.store.insert("parties", { name: f[`${side}_party_new`].value.trim(), kind: "person" })).id;
          let aid = f[`${side}_account`].value || null;
          if (aid === "__new") aid = f[`${side}_account_new`].value.trim() ? (await state.store.insert("accounts", { party_id: pid, name: f[`${side}_account_new`].value.trim() })).id : null;
          ids[side] = { pid, aid };
        }
        if (ids.from.pid === ids.to.pid) throw new Error("From and To must be different parties.");
        const row = { tx_date: f.tx_date.value, from_party: ids.from.pid, from_account: ids.from.aid, to_party: ids.to.pid, to_account: ids.to.aid, amount, currency, note: f.note.value.trim() || null };
        if (editing) await state.store.update("transactions", t.id, row);
        else await state.store.insert("transactions", row);
        localStorage.setItem("ledger.lastCurrency", currency);
      });
      closeSheet(); render(); toast(editing ? "Saved" : "Transaction added", "ok");
    } catch {}
  };
  if (editing) confirmTap(el.querySelector("#delTx"), "Tap again to delete", async () => {
    try { await busy(el.querySelector("#delTx"), () => state.store.remove("transactions", t.id)); closeSheet(); render(); toast("Deleted"); } catch {}
  });
}

function partySheet(p) {
  const editing = !!p;
  const accs = () => (p ? D().accounts.filter((a) => a.party_id === p.id) : []);
  const accList = () => accs().map((a) => `<li>${icon.card}<span class="grow">${esc(a.name)}</span><button class="icon-btn sm" data-delacc="${a.id}" aria-label="Delete ${esc(a.name)}">${icon.x}</button></li>`).join("") || '<li class="muted">No accounts yet</li>';
  const el = openSheet(`
    <div class="sheet-h"><h2>${editing ? esc(p.name) : "New party"}</h2><button class="icon-btn" data-close aria-label="Close">${icon.x}</button></div>
    <form id="pf">
      <label>Name<input name="name" required value="${esc(p?.name)}" placeholder="e.g. My brother, Company A"></label>
      <div class="seg">
        <label><input type="radio" name="kind" value="person" ${p?.kind !== "company" ? "checked" : ""}><span>${icon.person} Person</span></label>
        <label><input type="radio" name="kind" value="company" ${p?.kind === "company" ? "checked" : ""}><span>${icon.building} Company</span></label>
      </div>
      <button class="btn primary block" type="submit">${editing ? "Save" : "Add party"}</button>
    </form>
    ${editing ? `
      <h3 class="sub">Accounts &amp; cards</h3>
      <p class="small muted">Bank accounts, cards or wallets owned by ${esc(p.name)} — pick them on a transaction to trace how money moved.</p>
      <ul class="acc-list" id="accList">${accList()}</ul>
      <form id="af" class="inline-add"><input name="name" placeholder="e.g. Capital One Spark business" required><button class="btn" type="submit">Add</button></form>
      <button class="btn link block" id="seeTx">See ${esc(p.name)}'s transactions</button>
      ${p.is_me ? "" : `<button class="btn danger block" id="delParty">Delete party</button>`}` : ""}`);
  const f = el.querySelector("#pf");
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const row = { name: f.name.value.trim(), kind: f.kind.value };
    if (!row.name) return toast("Enter a name.", "error");
    try {
      const saved = await busy(f.querySelector("button[type=submit]"), () => (editing ? state.store.update("parties", p.id, row) : state.store.insert("parties", row)));
      render();
      if (editing) { closeSheet(); toast("Saved", "ok"); } else { partySheet(saved); toast("Party added — you can add its accounts now", "ok"); }
    } catch {}
  };
  if (!editing) return;
  const bindAcc = () => el.querySelectorAll("[data-delacc]").forEach((b) => confirmTap(b, "✓", async () => {
    try { await busy(b, () => state.store.remove("accounts", b.dataset.delacc)); el.querySelector("#accList").innerHTML = accList(); bindAcc(); render(); } catch {}
  }));
  bindAcc();
  const af = el.querySelector("#af");
  af.onsubmit = async (ev) => {
    ev.preventDefault();
    const name = af.name.value.trim(); if (!name) return;
    try { await busy(af.querySelector("button"), () => state.store.insert("accounts", { party_id: p.id, name })); af.reset(); el.querySelector("#accList").innerHTML = accList(); bindAcc(); render(); } catch {}
  };
  el.querySelector("#seeTx").onclick = () => { state.tab = "transactions"; state.txFilter = { party: p.id, currency: "" }; closeSheet(); render(); };
  const del = el.querySelector("#delParty");
  if (del) confirmTap(del, "Tap again to delete", async () => {
    if (D().transactions.some((t) => t.from_party === p.id || t.to_party === p.id)) return toast("This party has transactions — delete those first.", "error");
    try { await busy(del, () => state.store.remove("parties", p.id)); if (state.balParty === p.id) state.balParty = me()?.id; closeSheet(); render(); toast("Deleted"); } catch {}
  });
}

function pairSheet(a, b) {
  const list = sortedTx(D().transactions.filter((t) => (t.from_party === a && t.to_party === b) || (t.from_party === b && t.to_party === a)));
  const pos = positionsFor(a, debts(list)).byOther.get(b) || [];
  const el = openSheet(`
    <div class="sheet-h"><h2>${esc(nm(a))} &amp; ${esc(nm(b))}</h2><button class="icon-btn" data-close aria-label="Close">${icon.x}</button></div>
    <section class="card summary">
      ${pos.length ? pos.map((l) => `<div class="${l.amount > 0 ? "pos" : "neg"}"><b>${esc(l.amount > 0 ? nm(b) : nm(a))}</b> owes <b>${esc(l.amount > 0 ? nm(a) : nm(b))}</b> <span class="pill">${money(Math.abs(l.amount), l.currency)}</span></div>`).join("") : '<div class="muted">Settled</div>'}
    </section>
    <div class="tx-list">${groupByDate(list)}</div>
    <button class="btn primary block" id="settle">Add transaction between them</button>`);
  el.querySelectorAll("[data-tx]").forEach((x) => (x.onclick = () => txSheet(D().transactions.find((t) => t.id === x.dataset.tx))));
  el.querySelector("#settle").onclick = () => {
    // Pre-fill as a repayment: debtor pays creditor
    const owing = pos.find((l) => l.amount !== 0);
    const from = owing ? (owing.amount > 0 ? b : a) : a;
    const to = from === a ? b : a;
    txSheet(); const f = $sheet.querySelector("#txf");
    f.from_party.value = from; f.from_party.onchange(); f.to_party.value = to; f.to_party.onchange();
    if (owing) { f.amount.value = Math.abs(owing.amount); const has = [...f.currency.options].some((o) => o.value === owing.currency); if (has) f.currency.value = owing.currency; }
  };
}

function menuSheet() {
  const el = openSheet(`
    <div class="sheet-h"><h2>Ledger</h2><button class="icon-btn" data-close aria-label="Close">${icon.x}</button></div>
    <p class="muted">Signed in as <b>${esc(state.user?.email)}</b>${isDemo ? " (demo)" : ""}</p>
    ${state.installPrompt ? `<button class="btn primary block" id="install">Install app on this device</button>` : `<p class="small muted">To install: in Safari tap Share → <b>Add to Home Screen</b>; in Chrome tap ⋮ → <b>Install app</b>.</p>`}
    <button class="btn block" id="export">Export transactions (CSV)</button>
    <button class="btn block" id="reload">Refresh data</button>
    <button class="btn danger block" id="logout">Log out</button>
    <p class="small muted center">Rule: money going A → B means B owes A.</p>`);
  el.querySelector("#install")?.addEventListener("click", async () => { state.installPrompt.prompt(); state.installPrompt = null; closeSheet(); });
  el.querySelector("#export").onclick = () => {
    const blob = new Blob([toCSV(D())], { type: "text/csv" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `ledger-${today()}.csv` });
    document.body.appendChild(a); a.click(); a.remove();
  };
  el.querySelector("#reload").onclick = async (e) => { try { await busy(e.currentTarget, () => state.store.load()); closeSheet(); render(); toast("Up to date", "ok"); } catch {} };
  el.querySelector("#logout").onclick = async () => { await state.store.signOut(); state.user = null; state.authMode = "login"; closeSheet(); renderAuth(); };
}

// ------------------------------------------------------------------ PWA hooks
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); state.installPrompt = e; });
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
// Re-sync when the app comes back to the foreground (e.g. after logging on the PC)
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible" && state.user && !isDemo && !$sheet.innerHTML) {
    try { await state.store.load(); render(); } catch {}
  }
});

boot();
