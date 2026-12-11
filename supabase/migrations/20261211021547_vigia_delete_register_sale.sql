alter table public.vigia_register_sales
  drop constraint vigia_register_sales_state_check,
  drop constraint vigia_register_sales_lines_check,
  drop constraint vigia_register_sales_check;
alter table public.vigia_register_sales
  add constraint vigia_register_sales_state_check check (state in ('pending', 'posted', 'deleted')),
  add constraint vigia_register_sales_lines_check check (
    case when state = 'deleted' then lines = '[]'::jsonb
         when jsonb_typeof(lines) = 'array' then jsonb_array_length(lines) between 1 and 150
         else false end
  ),
  add constraint vigia_register_sales_archived_at_check check (archived_at is null or state in ('posted', 'deleted')),
  add constraint vigia_register_deleted_has_no_details check (
    state <> 'deleted' or (
      payment is null and cash is null and posted_at is null and reference is null
      and archived_at is not null and created_at = '1970-01-01 00:00:00+00'::timestamptz
    )
  );

alter policy insert_own_vigia_register_sales on public.vigia_register_sales
  with check ((select auth.uid()) = owner and state <> 'deleted');
alter policy update_own_vigia_register_sales on public.vigia_register_sales
  using ((select auth.uid()) = owner and state <> 'deleted')
  with check ((select auth.uid()) = owner and state <> 'deleted');

-- Keep only the owner/key marker so a delayed import cannot recreate the sale.
create function public.vigia_delete_register_sale(p_sale_id uuid) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare caller uuid := auth.uid();
begin
  if caller is null then return false; end if;
  update public.vigia_register_sales
  set state = 'deleted', lines = '[]'::jsonb, payment = null, cash = null,
    posted_at = null, reference = null, created_at = '1970-01-01 00:00:00+00'::timestamptz,
    archived_at = now()
  where owner = caller and id = p_sale_id and state <> 'deleted';
  if found then return true; end if;
  return exists (
    select 1 from public.vigia_register_sales
    where owner = caller and id = p_sale_id and state = 'deleted'
  );
end;
$$;
revoke all on function public.vigia_delete_register_sale(uuid) from public, anon;
grant execute on function public.vigia_delete_register_sale(uuid) to authenticated;
