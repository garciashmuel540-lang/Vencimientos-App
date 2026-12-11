import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
const hook=registerHooks({resolve(specifier,ctx,next){
  if(ctx.parentURL?.endsWith("/team-shifts.ts") && specifier==="@/lib/supabase")
    return next("data:text/javascript,export const supabase=null;",ctx);
  if(ctx.parentURL?.endsWith("/team-shifts.ts") && specifier==="./ritmo-schedule")
    return next("./ritmo-schedule.ts",ctx);
  return next(specifier,ctx);
}});
const {projectTeamSchedule,teamShiftDay}=await import("../../src/lib/vigia/team-shifts.ts");
hook.deregister();
test("publica quién tiene turno regular y quién no, sin motivo, horas extra, nómina ni identificadores",()=>{
  const snapshot={staff:[{id:"a",name:"Agente A"},{id:"b",name:"Agente B"},{id:"c",name:"Agente C"}],
    weeks:[{days:[{date:"2026-12-11",people:[
      {id:"a",shifts:[{area:"Caja 1",start:"06:00",end:"18:00"},{area:"Extra",extra:true,start:"18:00",end:"20:00"}]},
      {id:"b",note:"Vacaciones",shifts:[]},
      {id:"c",shifts:[{area:"Planilla de prueba",start:"18:00",end:"06:00"}]},
    ]}]}]};
  const entries=projectTeamSchedule(snapshot,"2026-12-07");
  assert.deepEqual(entries,[
    {date:"2026-12-11",name:"Agente A",area:"Caja 1",start:"06:00",end:"18:00"},
    {date:"2026-12-11",name:"Agente B",area:null,start:null,end:null},
    {date:"2026-12-11",name:"Agente C",area:null,start:"18:00",end:"06:00"},
  ]);
  const day=teamShiftDay("2026-12-11",entries);
  assert.deepEqual(day.areas.flatMap(a=>a.shifts.map(x=>[x.person,x.overnight])),[["Agente A",false],["Agente C",true]]);
});
