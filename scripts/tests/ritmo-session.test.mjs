import assert from "node:assert/strict";
import test from "node:test";
import {
  disconnectRitmoSession,
  readRitmoSession,
  replaceRitmoSession,
  saveRitmoSession,
} from "../../src/lib/vigia/ritmo-session.ts";

function testBrowser(t) {
  const storage = () => {
    const data = new Map();
    return {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
      removeItem: (key) => data.delete(key),
      entries: () => [...data.values()],
    };
  };
  const browser = { localStorage: storage(), sessionStorage: storage() };
  globalThis.window = browser;
  t.after(() => delete globalThis.window);
  return { browser, storage };
}

const connection = { email: "example@example.test", refreshToken: "first-token" };

test("mantiene la conexión dentro de la pestaña y recuerda el dispositivo solo al elegirlo", (t) => {
  const { browser, storage } = testBrowser(t);
  const login = { ...connection, password: "do-not-store", token: "short-lived-token" };
  saveRitmoSession("vigia-owner", login, false);
  assert.deepEqual(browser.localStorage.entries(), []);
  assert.equal(readRitmoSession("vigia-owner")?.refreshToken, "first-token");
  assert.doesNotMatch(browser.sessionStorage.entries()[0], /do-not-store|short-lived-token/);
  browser.sessionStorage = storage();
  assert.equal(readRitmoSession("vigia-owner"), null);

  saveRitmoSession("vigia-owner", login, true);
  assert.deepEqual(browser.sessionStorage.entries(), []);
  browser.sessionStorage = storage();
  assert.equal(readRitmoSession("vigia-owner")?.refreshToken, "first-token");
  assert.equal(readRitmoSession("otra-cuenta"), null);
  assert.doesNotMatch(browser.localStorage.entries()[0], /do-not-store|short-lived-token/);
});

test("renueva el token guardado y una respuesta tardía no restaura una sesión cerrada", (t) => {
  testBrowser(t);
  const saved = saveRitmoSession("vigia-owner", connection, true);
  const next = { ...connection, refreshToken: "next-token" };
  assert.equal(replaceRitmoSession(saved, next)?.refreshToken, "next-token");
  assert.equal(replaceRitmoSession(saved, connection), null);

  disconnectRitmoSession("vigia-owner", "first-token");
  assert.equal(readRitmoSession("vigia-owner")?.refreshToken, "next-token");
  const renewed = readRitmoSession("vigia-owner");
  disconnectRitmoSession();
  assert.equal(readRitmoSession("vigia-owner"), null);
  assert.equal(replaceRitmoSession(renewed, next), null);
});

test("funciona en la pestaña cuando el navegador bloquea el recuerdo persistente", (t) => {
  const { browser } = testBrowser(t);
  Object.defineProperty(browser, "localStorage", {
    get() {
      throw new Error("Storage disabled");
    },
  });
  assert.equal(saveRitmoSession("vigia-owner", connection, true)?.location, "sessionStorage");
  assert.equal(readRitmoSession("vigia-owner")?.refreshToken, "first-token");
  disconnectRitmoSession();
  assert.equal(readRitmoSession("vigia-owner"), null);
});
