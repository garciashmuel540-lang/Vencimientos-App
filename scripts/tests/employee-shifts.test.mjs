import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith("/employee-shifts.ts") && specifier === "@/lib/supabase")
      return next("data:text/javascript,export const supabase=null;", context);
    if (context.parentURL?.endsWith("/employee-shifts.ts") && specifier === "./ritmo-schedule")
      return next("./ritmo-schedule.ts", context);
    return next(specifier, context);
  },
});
const { privateShiftProjection } = await import("../../src/lib/vigia/employee-shifts.ts");
hooks.deregister();
test("solo proyecta turnos regulares del colaborador elegido, sin campos sensibles", () => {
  const snapshot = {weeks:[{days:[
    {date:"2026-12-11",people:[
      {id:"self",name:"Nombre privado",salary:777,shifts:[{start:"07:00",end:"15:00",area:"Caja"},
        {start:"15:00",end:"17:00",extra:true,area:"Horas extra"}]},
      {id:"otro",shifts:[{start:"10:00",end:"19:00"}]},
    ]},
    {date:"2026-12-12",people:[{id:"self",note:"Extraordinario",shifts:[{start:"07:00",end:"15:00"}]}]},
  ]}]};
  assert.deepEqual(privateShiftProjection(snapshot, "self", "2026-12-11"),
    [{date:"2026-12-11",start:"07:00",end:"15:00"}]);
});
