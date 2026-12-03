import type { ComponentProps } from "react";
import { ANDROID_INSTALLED_KEY, parseAndroidVersion } from "@/lib/vigia/android-release";

const workspaceHost = "workspace-app-63o.pages.dev";

function isAndroidApp() {
  try {
    return Boolean(parseAndroidVersion(sessionStorage.getItem(ANDROID_INSTALLED_KEY)));
  } catch {
    return false;
  }
}

type Props = Omit<ComponentProps<"a">, "href" | "onClick"> & { path: string };

export function WorkspacePortalLink({ path, ...props }: Props) {
  const url = `https://${workspaceHost}${path}`;
  return (
    <a
      {...props}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        if (!isAndroidApp() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        const fallback = encodeURIComponent(url);
        window.location.assign(
          `intent://${workspaceHost}${path}#Intent;scheme=vigia-workspace;package=app.vigia.android;S.browser_fallback_url=${fallback};end`,
        );
      }}
    />
  );
}
