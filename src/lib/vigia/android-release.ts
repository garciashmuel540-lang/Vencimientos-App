export const ANDROID_MARCAJE_ENTRY_KEY = "vigia:android:marcaje-entrada";
export const ANDROID_PRIVATE_MARCAJE_KEY = "vigia:android:marcaje-privado";
export const ANDROID_INSTALLED_KEY = "vigia:android:installed";

const RELEASES = "https://github.com/garciashmuel540-lang/Vencimientos-App/releases";

export const ANDROID_RELEASE_MANIFEST = `${RELEASES}/latest/download/vigia-android-update.json`;

export function androidReleaseApk(versionCode: number) {
  return `${RELEASES}/download/android-${versionCode}/Vigia.apk`;
}

export function parseAndroidVersion(value: unknown): number {
  const version = typeof value === "string" && /^\d{1,10}$/.test(value) ? Number(value) : value;
  return typeof version === "number" &&
    Number.isSafeInteger(version) &&
    version > 0 &&
    version <= 2_100_000_000
    ? version
    : 0;
}

export function parseWebVersion(value: unknown): string {
  return typeof value === "string" && /^[a-f0-9]{20}$/.test(value) ? value : "";
}

export function pickUpdateNotice(options: {
  loaded: unknown;
  published: unknown;
  installed: unknown;
  latest: unknown;
  dismissedWeb?: string;
  dismissedAndroid?: number;
}) {
  const loaded = parseWebVersion(options.loaded);
  const published = parseWebVersion(options.published);
  const installed = parseAndroidVersion(options.installed);
  const latest = parseAndroidVersion(options.latest);

  if (loaded && published && loaded !== published && published !== options.dismissedWeb) {
    return { kind: "web", version: published } as const;
  }
  if (installed && latest > installed && latest !== options.dismissedAndroid) {
    return { kind: "android", version: latest } as const;
  }
  return null;
}
