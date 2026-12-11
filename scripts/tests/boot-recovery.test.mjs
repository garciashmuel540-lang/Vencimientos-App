import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const html=readFileSync(new URL("../../src/routes/__root.tsx",import.meta.url),"utf8");
const script=/const BOOT_RECOVERY = `([^\x60]+)`/.exec(html)?.[1];
assert.ok(script);

test("shows a retry if the app never loads and preserves the original route",()=>{
  const classes=new Set(); const attributes=new Map(); let timeout, click, target;
  const splash={classList:{contains:(name)=>classes.has(name),add:(name)=>classes.add(name)},setAttribute:(key,value)=>attributes.set(key,value)};
  runInNewContext(script,{
    URL,Date:{now:()=>123},
    document:{getElementById:id=>id==="vigia-boot"?splash:{addEventListener:(event,fn)=>{if(event==="click")click=fn;}}},
    window:{setTimeout:(fn,delay)=>{assert.equal(delay,12000);timeout=fn;},addEventListener:()=>{},
      location:{href:"https://vigia.example/workspace?turno=hoy#section",replace:(value)=>target=value}},
  });
  assert.equal(classes.has("recover"),false);
  timeout();
  assert.ok(classes.has("recover"));
  assert.match(attributes.get("aria-label"),/No se ha completado/);
  click();
  assert.equal(target,"https://vigia.example/workspace?turno=hoy&vigia-reintento=123#section");
});

test("does not show recovery after a successful boot",()=>{
  let timeout; let changed=false;
  const splash={classList:{contains:()=>true,add:()=>{changed=true;}},setAttribute:()=>{changed=true;}};
  runInNewContext(script,{
    document:{getElementById:id=>id==="vigia-boot"?splash:null},
    window:{setTimeout:(fn)=>{timeout=fn;},addEventListener:()=>{}},
  });
  timeout();
  assert.equal(changed,false);
});
