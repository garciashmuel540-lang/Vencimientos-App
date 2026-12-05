import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  confirmWorkspaceNotice,
  noticeSeenIntent,
  selectWorkspaceNotice,
  workspaceNoticeLabel,
} from "../../src/lib/vigia/workspace-notices.ts";

const account = { owner: "vigia-test", token: "workspace-test", workspaceUserId: "7" };
const notice = { id: "11", storeId: "8", text: "Aviso de prueba", createdAt: "2026-12-05T15:00:00Z" };
const other = { ...notice, id: "12" };
const choice = { account, notice, preparedAt: 1_000 };

function fake(options = {}) {
  let seen = options.seen ?? false;
  const posts = [];
  const request = async (table, query, token, rows) => {
    assert.equal(token, account.token);
    if (table === "pizarra") {
      assert.equal(query.get("id"), "eq.11");
      assert.equal(query.get("activa"), "eq.true");
      return [{ id: "11", texto: options.text ?? notice.text, created_at: notice.createdAt }];
    }
    if (table === "pizarra_notificaciones") {
      assert.equal(query.get("pizarra_id"), "eq.11");
      assert.equal(query.get("tienda_id"), "eq.8");
      return options.ambiguous ? [{ id: "100" }, { id: "101" }] : [{ id: "100" }];
    }
    assert.equal(table, "pizarra_vistas");
    if (!rows) {
      assert.equal(query.get("usuario_id"), "eq.7");
      assert.equal(query.get("notificacion_id"), "eq.100");
      return seen ? [{ notificacion_id: "100" }] : [];
    }
    posts.push(rows);
    if (!options.unverified) seen = true;
    if (options.timeout) throw new Error("timeout");
  };
  return { request, posts };
}

test("la selección es específica: un aviso mostrado o un número, nunca todos", () => {
  assert.equal(noticeSeenIntent("Sôm, márcalo como visto"), "single");
  assert.equal(noticeSeenIntent("Marcá el aviso 2 como leído"), 2);
  assert.equal(noticeSeenIntent("Marca el último aviso como visto"), "latest");
  assert.equal(noticeSeenIntent("Marcalos todos como visto"), "choose");
  assert.equal(noticeSeenIntent("¿Qué está marcado como visto?"), null);
  assert.equal(selectWorkspaceNotice("single", [notice, other]), null);
  assert.equal(selectWorkspaceNotice("choose", [notice]), null);
  assert.equal(selectWorkspaceNotice(2, [notice, other]), other);
  assert.match(workspaceNoticeLabel(notice), /Aviso de prueba/);
});

test("la escritura solo se conecta al botón de confirmación del aviso", async () => {
  const source = await readFile(new URL("../../src/components/chat-ia.tsx", import.meta.url), "utf8");
  assert.equal([...source.matchAll(/await confirmWorkspaceNotice\(/g)].length, 1);
  assert.match(source, /<AlertDialogAction[\s\S]*?await confirmWorkspaceNotice\(action.workspaceNotice/);
  assert.match(source, /Todavía no hice el cambio/);
});

test("confirmación registra solo el aviso, para la misma cuenta, y verifica el resultado", async () => {
  const backend = fake();
  assert.equal(await confirmWorkspaceNotice(choice, async () => account, backend.request, 1_100), "marked");
  assert.deepEqual(backend.posts, [[{ notificacion_id: "100", usuario_id: "7" }]]);
  assert.equal(await confirmWorkspaceNotice(choice, async () => account, backend.request, 1_200), "already-seen");
  assert.equal(backend.posts.length, 1);
});

test("cuenta cambiada, aviso cambiado, varias coincidencias o confirmación vencida impiden escribir", async () => {
  for (const [backend, active, now] of [
    [fake(), async () => ({ ...account, token: "changed" }), 1_100],
    [fake({ text: "otro aviso" }), async () => account, 1_100],
    [fake({ ambiguous: true }), async () => account, 1_100],
    [fake(), async () => account, 122_000],
  ]) {
    await assert.rejects(confirmWorkspaceNotice(choice, active, backend.request, now));
    assert.deepEqual(backend.posts, []);
  }
});

test("una respuesta incierta se verifica, sin repetir la escritura", async () => {
  const saved = fake({ timeout: true });
  assert.equal(await confirmWorkspaceNotice(choice, async () => account, saved.request, 1_100), "marked");
  assert.equal(saved.posts.length, 1);
  const unknown = fake({ timeout: true, unverified: true });
  await assert.rejects(confirmWorkspaceNotice(choice, async () => account, unknown.request, 1_100), /no confirmó/);
  assert.equal(unknown.posts.length, 1);
});
