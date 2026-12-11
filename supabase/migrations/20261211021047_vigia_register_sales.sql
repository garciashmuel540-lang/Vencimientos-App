create table public.vigia_register_sales (
  owner uuid not null,
  id uuid not null,
  created_at timestamptz not null,
  state text not null check (state in ('pending', 'posted')),
  lines jsonb not null check (case when jsonb_typeof(lines) = 'array' then jsonb_array_length(lines) between 1 and 150 else false end),
  payment text check (payment is null or payment in ('Efectivo', 'Tarjeta', 'Transferencia', 'Otro')),
  cash jsonb check (cash is null or jsonb_typeof(cash) = 'object'),
  posted_at timestamptz,
  reference text check (reference is null or char_length(reference) <= 80),
  archived_at timestamptz check (archived_at is null or state = 'posted'),
  primary key (owner, id)
);
create index vigia_register_sales_visible
  on public.vigia_register_sales (owner, created_at desc, id) where archived_at is null;
alter table public.vigia_register_sales enable row level security;
revoke all on table public.vigia_register_sales from public, anon, authenticated;
grant select, insert on table public.vigia_register_sales to authenticated;
grant update (state, posted_at, reference, archived_at) on table public.vigia_register_sales to authenticated;
create policy read_own_vigia_register_sales on public.vigia_register_sales
  for select to authenticated using ((select auth.uid()) = owner);
create policy insert_own_vigia_register_sales on public.vigia_register_sales
  for insert to authenticated with check ((select auth.uid()) = owner);
create policy update_own_vigia_register_sales on public.vigia_register_sales
  for update to authenticated using ((select auth.uid()) = owner)
  with check ((select auth.uid()) = owner);
