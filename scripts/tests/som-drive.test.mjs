import assert from "node:assert/strict";
import test from "node:test";
import { readDriveMemory, reconcileDriveMemory, somDriveTurns, verifyDriveIdentity, writeDriveMemory } from "../../src/lib/vigia/ai/som-drive.ts";

const turns = [{role:"user",text:"Mostrame los vencimientos"}, {role:"model",text:"Hay tres vencimientos."}];

test("la copia excluye conversaciones de Workspace, RITMO y preguntas con credenciales", () => {
  const result = somDriveTurns([
    ...turns,
    { role:"user",text:"Mi turno",localSchedule:true },
    { role:"model",text:"Turno de prueba",localSchedule:true },
    { role:"user",text:"Pizarra",workspaceScope:["pizarra"] },
    { role:"model",text:"Aviso privado",workspaceScope:["pizarra"] },
    { role:"user",text:"Mi contraseña es DATO PRIVADO" },
    { role:"model",text:"No compartás la contraseña" },
  ]);
  assert.deepEqual(result, turns);
  assert.equal(somDriveTurns(Array(50).fill({role:"user",text:"x"})).length, 24);
});

test("restaura un hilo vacío y no mezcla dos conversaciones distintas", () => {
  assert.equal(reconcileDriveMemory([], turns).kind, "import");
  assert.equal(reconcileDriveMemory(turns, []).kind, "upload");
  assert.equal(reconcileDriveMemory(turns, turns).kind, "same");
  assert.equal(reconcileDriveMemory([...turns, { role:"user",text:"Y mañana" }], turns).kind, "upload");
  assert.equal(reconcileDriveMemory([{ role:"user",text:"Otra conversación" }], turns).kind, "conflict");
});

test("Drive se restringe a appDataFolder y no sobrescribe una copia que cambió", async t => {
  const signal = new AbortController().signal;
  let fileId = null;
  let body = null;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer fixture");
    const request = new URL(url);
    calls.push([request.pathname, init.method]);
    if (request.pathname.endsWith("userinfo")) return Response.json({ email:"sam@example.test",email_verified:true });
    if (request.searchParams.has("spaces")) {
      assert.equal(request.searchParams.get("spaces"),"appDataFolder");
      assert.match(request.searchParams.get("q"),/vigia-som-[\da-f]{64}\.json/);
      return Response.json({ files: fileId ? [{ id:fileId, size:500 }] : [] });
    }
    if (request.searchParams.get("alt")==="media") return Response.json(body);
    if (request.searchParams.get("uploadType")==="multipart") {
      assert.match(init.body,/"parents":\["appDataFolder"\]/);
      fileId = "fixture-file";
      body = {v:1,owner:"owner",turns};
      return Response.json({id:fileId});
    }
    assert.fail("unexpected write");
  });
  await verifyDriveIdentity("sam@example.test","fixture",signal);
  await assert.rejects(() => verifyDriveIdentity("other@example.test","fixture",signal), /mismo correo/);
  const empty = await readDriveMemory("owner","fixture",signal);
  assert.deepEqual(empty,{fileId:null,saved:[]});
  const saved = await writeDriveMemory("owner","fixture",empty,turns,signal);
  assert.deepEqual(saved,{fileId,saved:turns});
  assert.deepEqual(await readDriveMemory("owner","fixture",signal),saved);
  body = {...body,turns:[...turns,{role:"user",text:"otro dispositivo"}]};
  await assert.rejects(() => writeDriveMemory("owner","fixture",saved,turns,signal), /Otra sesión/);
  assert.equal(calls.filter(([,method]) => method==="POST").length,1);
});
