// Data layer: Supabase when configured, otherwise a local demo store (localStorage).
// Both expose the same interface and keep a full in-memory copy in `data`.

const cfg = window.LEDGER_CONFIG || {};
export const isDemo = !(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);

const empty = () => ({ parties: [], accounts: [], transactions: [] });

// ---------------------------------------------------------------- Supabase
async function supabaseStore() {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  const sb = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  const data = empty();
  const check = ({ data: d, error }) => { if (error) throw new Error(error.message); return d; };
  const tables = { parties: "parties", accounts: "accounts", transactions: "transactions" };

  async function insert(kind, row) {
    const r = check(await sb.from(tables[kind]).insert(row).select().single());
    data[kind].push(r);
    return r;
  }
  async function update(kind, id, patch) {
    const r = check(await sb.from(tables[kind]).update(patch).eq("id", id).select().single());
    data[kind] = data[kind].map((x) => (x.id === id ? r : x));
    return r;
  }
  async function remove(kind, id) {
    check(await sb.from(tables[kind]).delete().eq("id", id));
    data[kind] = data[kind].filter((x) => x.id !== id);
  }

  async function insertMany(kind, rows) {
    const out = [];
    for (let i = 0; i < rows.length; i += 500) {
      const r = check(await sb.from(tables[kind]).insert(rows.slice(i, i + 500)).select());
      data[kind].push(...r); out.push(...r);
    }
    return out;
  }

  return {
    data, insertMany,
    async session() {
      const { data: d } = await sb.auth.getSession();
      return d.session ? { email: d.session.user.email } : null;
    },
    async signIn(email, password) {
      check(await sb.auth.signInWithPassword({ email, password }));
      return { email };
    },
    async signUp(email, password) {
      const d = check(await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.href.split("#")[0] } }));
      return d.session ? { email } : { needsConfirm: true };
    },
    async resetPassword(email) {
      check(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split("#")[0] }));
    },
    async signOut() { await sb.auth.signOut(); Object.assign(data, empty()); },
    async load() {
      const [p, a, t] = await Promise.all([
        sb.from("parties").select("*").order("created_at"),
        sb.from("accounts").select("*").order("created_at"),
        sb.from("transactions").select("*").order("tx_date", { ascending: false }).order("created_at", { ascending: false }),
      ]);
      data.parties = check(p); data.accounts = check(a); data.transactions = check(t);
      return data;
    },
    insert, update, remove,
  };
}

// ---------------------------------------------------------------- Local demo
function localStore() {
  const USERS = "ledger.demo.users";
  const SESSION = "ledger.demo.session";
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  let data = empty();
  let user = read(SESSION, null);
  const dbKey = () => `ledger.demo.db.${user}`;
  const save = () => write(dbKey(), data);
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  async function hash(s) {
    if (!crypto.subtle) return s;
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
    return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
  }

  const api = {
    get data() { return data; },
    async session() { return user ? { email: user } : null; },
    async signIn(email, password) {
      const users = read(USERS, {});
      if (!users[email] || users[email] !== (await hash(password))) throw new Error("Invalid login credentials");
      user = email; write(SESSION, user); return { email };
    },
    async signUp(email, password) {
      const users = read(USERS, {});
      if (users[email]) throw new Error("User already registered");
      if (password.length < 6) throw new Error("Password should be at least 6 characters");
      users[email] = await hash(password); write(USERS, users);
      user = email; write(SESSION, user); return { email };
    },
    async resetPassword() { throw new Error("Password reset isn't available in demo mode"); },
    async signOut() { user = null; localStorage.removeItem(SESSION); data = empty(); },
    async load() { data = Object.assign(empty(), read(dbKey(), {})); return data; },
    async insert(kind, row) {
      const r = { id: uid(), created_at: new Date().toISOString(), ...row };
      data[kind].push(r); save(); return r;
    },
    async insertMany(kind, rows) {
      const out = rows.map((row) => ({ id: uid(), created_at: new Date().toISOString(), ...row }));
      data[kind].push(...out); save(); return out;
    },
    async update(kind, id, patch) {
      let r; data[kind] = data[kind].map((x) => (x.id === id ? (r = { ...x, ...patch }) : x)); save(); return r;
    },
    async remove(kind, id) {
      if (kind === "parties" && data.transactions.some((t) => t.from_party === id || t.to_party === id))
        throw new Error("This party has transactions; delete those first");
      data[kind] = data[kind].filter((x) => x.id !== id);
      if (kind === "parties") data.accounts = data.accounts.filter((a) => a.party_id !== id);
      if (kind === "accounts") data.transactions.forEach((t) => {
        if (t.from_account === id) t.from_account = null;
        if (t.to_account === id) t.to_account = null;
      });
      save();
    },
  };
  return api;
}

export async function createStore() {
  return isDemo ? localStore() : supabaseStore();
}
