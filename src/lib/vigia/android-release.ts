export const ANDROID_INSTALLED_KEY = "vigia:android:installed";

const RELEASES = "https://github.com/garciashmuel540-lang/Vencimientos-App/releases";

export const ANDROID_RELEASE_MANIFEST = `${RELEASES}/latest/download/vigia-android.json`;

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
