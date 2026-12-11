import assert from "node:assert/strict";
import test from "node:test";
import {
  collaboratorWorkspaceUrl, createIsolatedWorkspaceFrame,
} from "../../src/lib/vigia/workspace-collaborator-portal.ts";

test("solo abre direcciones previstas del portal oficial", () => {
  assert.equal(collaboratorWorkspaceUrl("/dashboard"),"https://workspace-app-63o.pages.dev/pizarra-agentes");
  assert.equal(collaboratorWorkspaceUrl("/localizacion"),"https://workspace-app-63o.pages.dev/localizacion");
  for (const path of ["/comprobantes","//example.org","/dashboard?x=1","https://other.org",undefined])
    assert.equal(collaboratorWorkspaceUrl(path),null);
});
test("no navega si el navegador no aísla la sesión", () => {
  const unsafe = {};
  assert.equal(createIsolatedWorkspaceFrame({createElement:()=>unsafe},"/dashboard"),null);
  assert.equal(unsafe.src,undefined);
  const frame = {credentialless:false,setAttribute(name,value){ this[name]=value; },
    set src(value){assert.equal(this.credentialless,true);this.target=value;}};
  assert.equal(createIsolatedWorkspaceFrame({createElement:()=>frame},"/dashboard"),frame);
  assert.match(frame.target,/workspace-app-63o\.pages\.dev\/pizarra-agentes$/);
  assert.equal(frame.referrerPolicy,"no-referrer");
  assert.doesNotMatch(frame.sandbox,/allow-top-navigation|allow-popups/);
});
