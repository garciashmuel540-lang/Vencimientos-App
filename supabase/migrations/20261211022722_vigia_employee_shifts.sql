create table public.vigia_employee_shifts (
  employee_id uuid primary key references auth.users(id) on delete cascade,
  shifts jsonb not null check (jsonb_typeof(shifts) = 'array'),
  updated_at timestamptz not null default now()
);
create table public.vigia_employee_shift_bindings (
  employee_id uuid primary key references auth.users(id) on delete cascade,
  publisher uuid not null references auth.users(id) on delete cascade,
  source_store text not null check (char_length(source_store) between 1 and 80),
  source_person text not null check (char_length(source_person) between 1 and 80)
);
alter table public.vigia_employee_shifts enable row level security;
alter table public.vigia_employee_shift_bindings enable row level security;
revoke all on public.vigia_employee_shifts, public.vigia_employee_shift_bindings from public, anon, authenticated;
grant select on public.vigia_employee_shifts, public.vigia_employee_shift_bindings to authenticated;
create policy read_own_employee_shifts on public.vigia_employee_shifts for select to authenticated
  using ((select auth.uid()) = employee_id);
create policy read_published_employee_bindings on public.vigia_employee_shift_bindings for select to authenticated
  using ((select auth.uid()) = publisher and (select auth.jwt())->'app_metadata'->>'vigia_role' = 'admin');

-- The only shared data is a projection of dates and start/end times.
create function public.vigia_publish_employee_shifts(
  p_employee uuid, p_store text, p_person text, p_shifts jsonb, p_bind boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  projected jsonb;
begin
  if actor is null or not exists (
    select 1 from auth.users where id=actor and raw_app_meta_data->>'vigia_role'='admin'
  ) then raise exception 'Administrador requerido'; end if;
  if not exists (
    select 1 from auth.users where id=p_employee and coalesce(raw_app_meta_data->>'vigia_role','employee')='employee'
  ) then raise exception 'Cuenta de colaborador no válida'; end if;
  if not p_bind then
    perform 1 from public.vigia_employee_shift_bindings where employee_id=p_employee and publisher=actor
      and source_store=p_store and source_person=p_person for update;
    if not found then raise exception 'Vinculación no autorizada'; end if;
  end if;
  if jsonb_typeof(p_shifts) is distinct from 'array' or jsonb_array_length(p_shifts) > 150
    then raise exception 'Turnos no válidos'; end if;
  if exists (select 1 from jsonb_array_elements(p_shifts) as item
    where coalesce(item->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(item->>'start','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(item->>'end','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
    then raise exception 'Fecha u hora inválida'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('date',(item->>'date')::date,
    'start',item->>'start','end',item->>'end')), '[]'::jsonb)
    into projected from jsonb_array_elements(p_shifts) as item;
  if p_bind then
    insert into public.vigia_employee_shift_bindings values (p_employee,actor,p_store,p_person)
    on conflict (employee_id) do update set publisher=excluded.publisher,source_store=excluded.source_store,
      source_person=excluded.source_person;
  end if;
  insert into public.vigia_employee_shifts values(p_employee,projected,now())
  on conflict (employee_id) do update set shifts=excluded.shifts, updated_at=excluded.updated_at;
end;
$$;
revoke all on function public.vigia_publish_employee_shifts(uuid,text,text,jsonb,boolean) from public, anon;
grant execute on function public.vigia_publish_employee_shifts(uuid,text,text,jsonb,boolean) to authenticated;
