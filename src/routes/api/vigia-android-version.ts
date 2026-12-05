import { createFileRoute } from "@tanstack/react-router";
import { ANDROID_RELEASE_MANIFEST, parseAndroidVersion } from "@/lib/vigia/android-release";

export const Route = createFileRoute("/api/vigia-android-version")({
  server: {
    handlers: {
      GET: async () => {
        try {
          const manifest = await fetch(ANDROID_RELEASE_MANIFEST, {
            cache: "no-store",
            signal: AbortSignal.timeout(5_000),
          });
          if (!manifest.ok) return new Response(null, { status: 503 });
          const { versionCode } = await manifest.json();
          const version = parseAndroidVersion(versionCode);
          if (version) {
            return Response.json(
              { versionCode: version },
              { headers: { "Cache-Control": "public, max-age=0, s-maxage=30" } },
            );
          }
        } catch {
          // Release information is advisory. An outage must not affect app access.
        }
        return new Response(null, { status: 503 });
      },
    },
  },
});
