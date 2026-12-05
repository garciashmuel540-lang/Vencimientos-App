-- Provision the initial verified administrator with the Auth Admin API before rollout.
do $$
begin
  if not exists (
    select 1 from auth.users where raw_app_meta_data->>'vigia_role' = 'admin'
  ) then
    raise exception 'Provision a verified Vigía administrator before applying this migration';
  end if;
end
$$;

-- Check current authorization in Auth, even when the caller holds an older JWT.
create schema if not exists vigia_private;
revoke all on schema vigia_private from public, anon, authenticated;
grant usage on schema vigia_private to authenticated;

create or replace function vigia_private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from auth.users as u
    where u.id = (select auth.uid())
      and u.raw_app_meta_data->>'vigia_role' = 'admin'
  );
$$;
revoke all on function vigia_private.is_admin() from public, anon, authenticated;
grant execute on function vigia_private.is_admin() to authenticated;

alter policy "Admins see all inventory" on public.inventory_items
  using ((select vigia_private.is_admin()));
alter policy "Admins see all fs counts" on public.food_service_counts
  using ((select vigia_private.is_admin()));
alter policy catalog_write_admin on public.catalog
  using ((select vigia_private.is_admin()))
  with check ((select vigia_private.is_admin()));
alter policy promotions_write_admin on public.promotions
  using ((select vigia_private.is_admin()))
  with check ((select vigia_private.is_admin()));

create or replace function public.get_user_emails()
returns table(user_id uuid, email text)
language sql stable security definer set search_path = ''
as $$
  select u.id, u.email::text
  from auth.users as u
  where (select auth.uid()) is not null
    and u.email is not null
    and (u.id = (select auth.uid()) or (select vigia_private.is_admin()))
  order by u.email;
$$;
revoke all on function public.get_user_emails() from public, anon, authenticated;
grant execute on function public.get_user_emails() to authenticated;
