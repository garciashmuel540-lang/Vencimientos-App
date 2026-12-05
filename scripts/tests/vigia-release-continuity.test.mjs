import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ANDROID_RELEASE_MANIFEST,
  pickUpdateNotice,
} from "../../src/lib/vigia/android-release.ts";

const before = "0123456789abcdef0123";
const after = "123456789abcdef01234";

test("A missing release or an old APK does not become a version gate", () => {
  assert.equal(pickUpdateNotice({ installed: 120, latest: null }), null);
  assert.equal(pickUpdateNotice({ installed: 120, latest: 120 }), null);
  assert.equal(pickUpdateNotice({ installed: 120, latest: 1 }), null);
  assert.equal(pickUpdateNotice({ installed: 120, latest: "not a version" }), null);
  assert.deepEqual(pickUpdateNotice({ installed: 120, latest: 125 }), {
    kind: "android",
    version: 125,
  });
  assert.equal(pickUpdateNotice({ installed: 120, latest: 125, dismissedAndroid: 125 }), null);
  assert.equal(pickUpdateNotice({ installed: 0, latest: 125 }), null);
});

test("A new web deployment can be noticed even if Android metadata is unavailable", () => {
  assert.deepEqual(pickUpdateNotice({ loaded: before, published: after, installed: 120 }), {
    kind: "web",
    version: after,
  });
  assert.equal(pickUpdateNotice({ loaded: before, published: before }), null);
  assert.equal(pickUpdateNotice({ loaded: before, published: after, dismissedWeb: after }), null);
});

test("The launcher opens the existing production URL with no release lookup", () => {
  const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
  const launcher = read("android-vigia/app/src/main/java/app/vigia/android/MainActivity.java");
  const gradle = read("android-vigia/app/build.gradle");
  const workflow = read(".github/workflows/vigia-android.yml");
  const banner = read("src/components/android-update.tsx");
  assert.match(launcher, /https:\/\/vencimientos-app-liart\.vercel\.app\//);
  assert.match(launcher, /protected void onResume\(\)[\s\S]*?openSite\(\)/);
  assert.doesNotMatch(launcher, /HttpURLConnection|latestVersion|requiredVersion/);
  assert.match(gradle, /applicationId 'app\.vigia\.android'/);
  assert.match(workflow, /'\{"versionCode":1\}' > android-vigia\/out\/vigia-android\.json/);
  assert.match(workflow, /vigia-android-update\.json --clobber/);
  assert.match(ANDROID_RELEASE_MANIFEST, /\/vigia-android-update\.json$/);
  assert.doesNotMatch(banner, /showModal\(|<dialog\b/);
});
