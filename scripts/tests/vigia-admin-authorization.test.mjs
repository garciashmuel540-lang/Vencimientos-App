import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const EMPLOYEE = "00000000-0000-4000-8000-000000000002";
const migration = await readFile(new URL(
  "../../supabase/migrations/20261205_vigia_admin_authorization.sql", import.meta.url,
), "utf8");

test("Vigía aplica permisos actuales del servidor sin cambiar el acceso de dueños", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role authenticated;
      create role anon;
      create schema auth;
      create table auth.users(id uuid primary key, email text, raw_app_meta_data jsonb);
      create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
      grant usage on schema auth to authenticated, anon;
      insert into auth.users values
        ('${ADMIN}', 'admin@example.test', '{}'),
        ('${EMPLOYEE}', 'employee@example.test', '{"vigia_role":"employee"}');
      create table public.inventory_items(user_id uuid, note text);
      create table public.food_service_counts(user_id uuid, note text);
      create table public.catalog(note text);
      create table public.promotions(note text);
      alter table inventory_items enable row level security;
      alter table food_service_counts enable row level security;
      alter table catalog enable row level security;
      alter table promotions enable row level security;
      grant select, update on inventory_items, food_service_counts to authenticated;
      grant select, insert on catalog, promotions to authenticated;
      create policy "Admins see all inventory" on inventory_items for select to authenticated using (false);
      create policy "Admins see all fs counts" on food_service_counts for select to authenticated using (false);
      create policy own_inventory on inventory_items for select to authenticated using (auth.uid() = user_id);
      create policy own_food on food_service_counts for select to authenticated using (auth.uid() = user_id);
      create policy own_inventory_update on inventory_items for update to authenticated using (auth.uid() = user_id);
      create policy own_food_update on food_service_counts for update to authenticated using (auth.uid() = user_id);
      create policy catalog_read on catalog for select to authenticated using (true);
      create policy promotions_read on promotions for select to authenticated using (true);
      create policy catalog_write_admin on catalog to authenticated using (false);
      create policy promotions_write_admin on promotions to authenticated using (false);
      insert into inventory_items values ('${ADMIN}','A'), ('${EMPLOYEE}','B');
      insert into food_service_counts select * from inventory_items;
    `);
    await assert.rejects(db.exec(migration), /Provision a verified Vigía administrator/);
    await db.query("update auth.users set raw_app_meta_data = '{\"vigia_role\":\"admin\"}' where id=$1", [ADMIN]);
    await db.exec(migration);

    const query = async (sql) => (await db.query(sql)).rows;
    async function signIn(id) {
      await db.exec("set role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
    }

    await signIn(EMPLOYEE);
    for (const table of ["inventory_items", "food_service_counts"]) {
      assert.deepEqual(await query(`select note from ${table}`), [{ note: "B" }]);
      assert.equal((await query(`update ${table} set note = 'B' returning note`)).length, 1);
    }
    assert.deepEqual((await query("select email from public.get_user_emails()")).map(r => r.email), ["employee@example.test"]);
    for (const table of ["catalog", "promotions"])
      await assert.rejects(db.exec(`insert into ${table} values ('test')`), /row-level security/);

    await signIn(ADMIN);
    for (const table of ["inventory_items", "food_service_counts"]) {
      assert.equal((await query(`select note from ${table}`)).length, 2);
      assert.equal((await query(`update ${table} set note = 'A' returning note`)).length, 1);
    }
    assert.equal((await query("select email from public.get_user_emails()")).length, 2);
    for (const table of ["catalog", "promotions"])
      await db.exec(`insert into ${table} values ('test')`);

    await db.exec("reset role");
    await db.query("update auth.users set raw_app_meta_data = '{\"vigia_role\":\"employee\"}' where id=$1", [ADMIN]);
    await signIn(ADMIN);
    assert.equal((await query("select * from inventory_items")).length, 1);
    assert.equal((await query("select * from public.get_user_emails()")).length, 1);
    await db.exec("set role anon");
    await assert.rejects(query("select * from public.get_user_emails()"), /permission denied/);
  } finally {
    await db.close();
  }
});
