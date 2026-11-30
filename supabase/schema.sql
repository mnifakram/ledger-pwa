-- Ledger PWA — Supabase schema
-- Run this once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Every row belongs to the logged-in user; row-level security keeps each user's ledger private.

create extension if not exists pgcrypto;

-- Parties: people or companies money moves between (Me, Brother, Company A…)
create table if not exists public.parties (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  kind        text not null default 'person' check (kind in ('person','company')),
  is_me       boolean not null default false,
  created_at  timestamptz not null default now()
);

-- Accounts: where money sits / is paid from, owned by a party
-- (e.g. Capital One Spark business card → owned by "Company A")
create table if not exists public.accounts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  party_id    uuid not null references public.parties(id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  created_at  timestamptz not null default now()
);

-- Transactions: money moving FROM one party TO another.
-- Rule: when money goes A → B, B owes A that amount (B → A later cancels it out).
create table if not exists public.transactions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tx_date       date not null default current_date,
  from_party    uuid not null references public.parties(id) on delete restrict,
  from_account  uuid references public.accounts(id) on delete set null,
  to_party      uuid not null references public.parties(id) on delete restrict,
  to_account    uuid references public.accounts(id) on delete set null,
  amount        numeric(18,3) not null check (amount > 0),
  currency      text not null check (currency ~ '^[A-Z]{3}$'),
  note          text,
  created_at    timestamptz not null default now(),
  check (from_party <> to_party)
);

create index if not exists transactions_user_date_idx on public.transactions (user_id, tx_date desc);
create index if not exists accounts_party_idx on public.accounts (party_id);

-- Row-level security: each user sees and edits only their own rows
alter table public.parties      enable row level security;
alter table public.accounts     enable row level security;
alter table public.transactions enable row level security;

drop policy if exists "own parties" on public.parties;
create policy "own parties" on public.parties
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own accounts" on public.accounts;
create policy "own accounts" on public.accounts
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own transactions" on public.transactions;
create policy "own transactions" on public.transactions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
