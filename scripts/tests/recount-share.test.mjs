import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const entry = new URL("../../src/lib/vigia/recount-share.ts", import.meta.url).href;
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === entry && specifier === "./recount-font")
      return next("data:text/javascript,export function loadSavedRecountFont(){}", context);
    if ((context.parentURL === entry || context.parentURL?.endsWith("/recount-cross.ts")) && specifier === "./recounts")
      return next("./recounts.ts", context);
    if (context.parentURL === entry && specifier === "./recount-cross")
      return next("./recount-cross.ts", context);
    return next(specifier, context);
  },
});
const { recountShareRow, makeRecountShareCaption } = await import(entry);
const { recountCrosses, describeRecountCross } = await import("../../src/lib/vigia/recount-cross.ts");
hook.deregister();

test("la imagen compartida separa faltantes y sobrantes, sin compensarlos", () => {
  const item = { code: "001", name: "Producto de prueba", system: "10" };
  const row = (physical, system = item.system) => recountShareRow({ ...item, physical, system });
  const cells = (physical, system) => row(physical, system)?.cells ?? null;
  assert.deepEqual(cells("12"), ["001", item.name, "10", "12", "0", "2"]);
  assert.deepEqual(cells("7"), ["001", item.name, "10", "7", "3", "0"]);
  assert.deepEqual(cells("10").slice(-2), ["0", "0"]);
  assert.deepEqual(cells("0").slice(-2), ["10", "0"]);
  assert.deepEqual(cells("2", "").slice(-2), ["—", "—"]);
  assert.deepEqual(cells("2,5", "1").slice(-2), ["0", (1.5).toLocaleString("es-NI")]);
  assert.equal(cells(""), null);
  assert.equal(row("7").status, "falta");
  assert.equal(row("12").status, "sobra");
  assert.equal(row("10").status, "ok");
  assert.equal(row("2", "").status, "pending");
});

const unit = { code: "101", name: "Cerveza Toña 355", system: "8", physical: "19" };
const pack = { code: "202", name: "Toña 355ml paquete de 12", system: "4", physical: "3" };

test("muestra 11 sueltas contra el paquete de 12 y deja una pendiente", () => {
  const original = structuredClone([unit, pack]);
  const matches = recountCrosses(original);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].offered, 11);
  assert.equal(matches[0].needed, 12);
  assert.equal(describeRecountCross(matches[0]), "Cruce: Cerveza Toña 355 sobran 11 → Toña 355ml paquete de 12 falta 1 paquete x12 | Falta 1 unidad");
  assert.deepEqual(original, [unit, pack]);
});

test("solo marca completo cuando las unidades equivalentes cuadran", () => {
  const [exact] = recountCrosses([{...unit, physical: "20"}, pack]);
  assert.equal(describeRecountCross(exact), "Cruce: Cerveza Toña 355 sobran 12 → Toña 355ml paquete de 12 falta 1 paquete x12 | Completo");
  const [extra] = recountCrosses([{...unit, physical: "21"}, pack]);
  assert.equal(describeRecountCross(extra), "Cruce: Cerveza Toña 355 sobran 13 → Toña 355ml paquete de 12 falta 1 paquete x12 | Sobra 1 unidad");
  const [reverse] = recountCrosses([{...unit, physical: "0", system: "12"},
    {...pack, physical: "5", name: "Toña 12x355ml"}]);
  assert.equal(describeRecountCross(reverse), "Cruce: Toña 12x355ml sobra 1 paquete x12 → Cerveza Toña 355 faltan 12 | Completo");
});

test("no cruza tamaños, presentaciones ambiguas o SKU repetidos", () => {
  for (const name of ["Toña Light 355ml x12", "Toña 473ml x12", "Toña botella 355ml x12",
    "Victoria 355ml x12", "Toña 355ml paquete", "Toña 355ml x12 x6"]) {
    assert.deepEqual(recountCrosses([unit, {...pack, name}]), [], name);
  }
  assert.deepEqual(recountCrosses([unit, {...pack, code: unit.code}]), []);
  assert.deepEqual(recountCrosses([unit, pack, {...unit, code: "303"}]), []);
  assert.deepEqual(recountCrosses([{...unit, physical: "8.5"}, pack]), []);
  assert.deepEqual(recountCrosses([{...unit, system: "-1"}, pack]), []);
});

test("Frost en lata de 355: 6 sueltas cubren 6, no un paquete de 12", () => {
  const loose = {...unit, name: "Cerveza Frost lata 355 mL", physical: "14"};
  const [exact] = recountCrosses([loose, {...pack, name: "Frost paquete de 6 latas de 355 ml"}]);
  assert.match(describeRecountCross(exact), /falta 1 paquete x6 \| Completo$/);
  const [partial] = recountCrosses([loose, {...pack, name: "Frost 12 latas de 355 ml"}]);
  assert.match(describeRecountCross(partial), /falta 1 paquete x12 \| Faltan 6 latas$/);
  assert.deepEqual(recountCrosses([loose, {...pack, name: "Frost 6 botellas de 355 ml"}]), []);
  assert.deepEqual(recountCrosses([loose, {...pack, name: "Frost Light 6 latas de 355 ml"}]), []);
});

test("detecta los tres cruces del reporte aun si las etiquetas de los paquetes no traen mililitros", () => {
  const loose = (code, name, n) => ({code, name, system:"10", physical:String(10+n)});
  const missing = (code, name) => ({code, name, system:"10", physical:"9"});
  const rows = [
    loose("101", "Victoria Clasica Lata 350 ml", 6),
    missing("102", "Victoria Clásic Lata x 6"),
    loose("103", "Victoria Clasica Lata 473 ml", 0),
    loose("641194101120", "Victoria Frost Lata 350ml", 6),
    missing("641194010125", "Victoria Frost Lata 6x5"),
    loose("106", "Victoria Frost Botella 350ml", 0),
    loose("107", "Toña Lata 350 ml (Unidad)", 11),
    missing("108", "Toña Lata x 12"),
    loose("109", "Toña Lata x 6", 0),
    loose("110", "Toña Lata 18x15", 0),
    loose("111", "Toña Lata 473ml 1 unidad", 0),
  ];
  const crosses = recountCrosses(rows);
  assert.deepEqual(crosses.map(x => [x.offered,x.needed,x.verifySize]), [[6,6,undefined],[6,6,true],[11,12,true]]);
  assert.equal(describeRecountCross(crosses[2]), "Cruce: Toña Lata 350 ml sobran 11 → Toña Lata x 12 falta 1 paquete x12 | Por verificar*");
  assert.equal(describeRecountCross(crosses[0]), "Cruce: Victoria Frost Lata 350ml sobran 6 → Victoria Frost Lata 6x5 falta 1 paquete x6 | Completo");
  assert.deepEqual(makeRecountShareCaption(rows), {text: "Faltantes\n• Victoria Clásic Lata x 6: falta 1\n• Toña Lata x 12: falta 1", needsSizeCheck: true});
  assert.equal(recountCrosses([...rows, loose("112", "Victoria Clasica Lata 473 ml", 4)]).length, 2);
  assert.equal(recountCrosses(rows.map(r => r.code === "641194010125" ? {...r,code:"unknown"} : r)).length, 2);
});

test("el mensaje para compartir solo incluye faltantes cuantificados", () => {
  const row = (code, name, system, physical) => ({ code, name, system, physical });
  assert.equal(makeRecountShareCaption([
    row("001", "Café", "10", "7"),
    row("002", "Azúcar", "2", "3"),
    row("003", "Harina", "1", "1"),
    row("004", "Pendiente", "", "1"),
    row("005", "Arroz", "8", ""),
    row("006", "Sal", "4", "3"),
  ]).text, "Faltantes\n• Café: faltan 3\n• Sal: falta 1");
  assert.deepEqual(makeRecountShareCaption([row("001", "Café", "10", "10")]), {text: "", needsSizeCheck: false});
});

test("el texto descuenta solo cruces confirmados y conserva los pendientes", () => {
  const loose = { ...unit, name: "Toña Lata 350 ml", system: "5", physical: "16" };
  const packaged = { ...pack, name: "Toña Lata 350 ml x 12", system: "5", physical: "4" };
  assert.equal(makeRecountShareCaption([loose, packaged]).text, "Faltantes\n• Toña Lata 350 ml x 12: falta 1 lata");
  const exact = { ...loose, physical: "17" };
  assert.equal(makeRecountShareCaption([exact, packaged]).text, "");
  assert.deepEqual(makeRecountShareCaption([exact, { ...packaged, name: "Toña Lata x 12" }]),
    {text: "Faltantes\n• Toña Lata x 12: falta 1", needsSizeCheck: true});
  assert.deepEqual(makeRecountShareCaption([exact, { ...packaged, name: "Toña Lata 473 ml x 12" }]),
    {text: "Faltantes\n• Toña Lata 473 ml x 12: falta 1", needsSizeCheck: false});
});

test("Frost 6×5 cuadra solo con la lata autorizada, incluido el EAN con cero inicial", () => {
  const loose = { code: "0641194101120", name: "Victoria Frost Lata 350ml", system: "5", physical: "11" };
  const pack = { code: "0641194010125", name: "Victoria Frost Lata 6x5 - 354 ml", system: "10", physical: "9" };
  assert.deepEqual(makeRecountShareCaption([loose, pack]), { text: "", needsSizeCheck: false });
  assert.equal(recountCrosses([loose, pack])[0].needed, 6);
  assert.match(describeRecountCross(recountCrosses([loose, pack])[0]), /Completo$/);
  assert.equal(makeRecountShareCaption([{...loose, code: "otro"}, pack]).text, "Faltantes\n• Victoria Frost Lata 6x5 - 354 ml: falta 1");
  assert.equal(recountCrosses([loose, {...loose, code: "641194101120"}, pack]).length, 0);
});
