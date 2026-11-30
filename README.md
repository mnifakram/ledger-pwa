# Ledger — who owes whom

A mobile-first PWA that traces money moving between **parties** (you, family, partners, companies) and the **accounts/cards** it moved through, and shows who owes whom **per currency** (no conversion).

**Rule:** when money goes A → B, B owes A that amount. A later B → A transfer cancels it out.

## Features
- Email + password login/register (each user has a private ledger)
- Parties (person or company), each with its own accounts/cards (e.g. *Capital One Spark business* owned by the company)
- Transactions: date, from party (+ account), to party (+ account), amount, currency, note. Parties and accounts can be created inline while logging a transaction.
- Balances: per-party view ("Owed to you / You owe" by currency), plus an all-parties "Who owes whom" view; tap any pair to see its history and pre-fill a settlement
- **Bulk import from bank/card CSV:** pick who paid (party + account), load the statement, then choose for each row who it was for. Columns, date and number formats are auto-detected (US and Tunisian bank formats, Debit/Credit or signed amounts) and remembered per bank. Money-in rows (refunds, card payments) are recorded in reverse, and rows already imported are flagged.
- Filters by party and currency, CSV export, installable to the home screen, works offline for viewing the app shell

## Setup (about 10 minutes)

### 1. Create the database (Supabase, free)
1. Go to https://supabase.com and create a free project.
2. Open **SQL Editor → New query**, paste everything from `supabase/schema.sql`, then click **Run**.
3. Under **Authentication → URL Configuration**, set **Site URL** to your app's URL (for example `https://mnifakram.github.io/ledger-pwa/`).
4. Optional: to skip email confirmation, turn off **Authentication → Providers → Email → Confirm email**.
5. Under **Project Settings → API**, copy the **Project URL** and the **anon public** key.

### 2. Connect the app
Paste both values into `config.js`:
```js
window.LEDGER_CONFIG = {
  SUPABASE_URL: "https://xxxx.supabase.co",
  SUPABASE_ANON_KEY: "eyJ..."
};
```
The anon key is safe to publish: row-level security makes sure each user can only read and write their own rows.

While `config.js` is empty, the app runs in **demo mode**, which saves data in that browser only.

### 3. Install on your phone
- **iPhone (Safari):** tap Share → **Add to Home Screen**
- **Android (Chrome):** tap ⋮ → **Install app**

## Run locally
```
python3 -m http.server 8080   # then open http://localhost:8080
```

## Files
- `index.html`, `styles.css`: the app shell
- `js/app.js`: UI (screens and forms)
- `js/ledger.js`: balance logic. Amounts are summed in thousandths, so TND's 3 decimals stay exact.
- `js/csvimport.js`: bank CSV parsing (delimiter, header row, dates, amounts)
- `js/store.js`: data layer (Supabase, or localStorage in demo mode)
- `sw.js`, `manifest.webmanifest`, `icons/`: PWA install and offline support
- `supabase/schema.sql`: database tables and security policies
