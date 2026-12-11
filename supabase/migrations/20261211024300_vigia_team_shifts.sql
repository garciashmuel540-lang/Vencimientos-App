create table public.vigia_team_shift_snapshots (
  publisher uuid not null references auth.users(id) on delete cascade,
  source_store text not null check (char_length(source_store) between 1 and 80),
  store_label text not null check (char_length(store_label) between 1 and 100),
  entries jsonb not null check (jsonb_typeof(entries) = 'array'),
  updated_at timestamptz not null default now(),
  primary key (publisher, source_store)
);
alter table public.vigia_team_shift_snapshots enable row level security;
revoke all on public.vigia_team_shift_snapshots from public, anon, authenticated;

create function public.vigia_publish_team_shifts(p_store text,p_label text,p_entries jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); filtered jsonb;
begin
  if actor is null or not exists (select 1 from auth.users
    where id=actor and raw_app_meta_data->>'vigia_role'='admin') then raise exception 'Administrador requerido'; end if;
  if not exists (select 1 from public.vigia_employee_shift_bindings where publisher=actor and source_store=p_store)
    then return; end if;
  if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries)>5000
    then raise exception 'Horario no válido'; end if;
  if exists(select 1 from jsonb_array_elements(p_entries) as item
    where coalesce(item->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(char_length(item->>'name'),0) not between 1 and 150
      or coalesce(char_length(item->>'area'),0)>100
      or ((item->>'start' is null) <> (item->>'end' is null))
      or (item->>'start' is not null and (
        item->>'start' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or item->>'end' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')))
    then raise exception 'Filas de horario no válidas'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'date',(item->>'date')::date,'name',item->>'name','area',item->>'area',
    'start',item->>'start','end',item->>'end')), '[]'::jsonb)
    into filtered from jsonb_array_elements(p_entries) as item;
  insert into public.vigia_team_shift_snapshots values(actor,p_store,p_label,filtered,now())
  on conflict(publisher,source_store) do update set store_label=excluded.store_label,
    entries=excluded.entries,updated_at=excluded.updated_at;
end;
$$;

-- No store parameter or employee identifier can override the caller's existing binding.
create function public.vigia_read_team_shifts() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('store',s.store_label,'updatedAt',s.updated_at,'entries',s.entries)
  from public.vigia_employee_shift_bindings b
  join public.vigia_team_shift_snapshots s on s.publisher=b.publisher and s.source_store=b.source_store
  join auth.users employee on employee.id=b.employee_id
  join auth.users publisher on publisher.id=b.publisher
  where b.employee_id=auth.uid() and coalesce(employee.raw_app_meta_data->>'vigia_role','employee')='employee'
    and publisher.raw_app_meta_data->>'vigia_role'='admin';
$$;
revoke all on function public.vigia_publish_team_shifts(text,text,jsonb), public.vigia_read_team_shifts() from public, anon;
grant execute on function public.vigia_publish_team_shifts(text,text,jsonb), public.vigia_read_team_shifts() to authenticated;
