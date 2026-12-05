import type { ComponentProps } from "react";
import { ANDROID_INSTALLED_KEY, parseAndroidVersion } from "@/lib/vigia/android-release";

const workspaceHost = "workspace-app-63o.pages.dev";
const mobileViewKey = "vigia:workspace:mobile-view";

export function workspaceMobileAvailable() {
  try {
    return Boolean(parseAndroidVersion(sessionStorage.getItem(ANDROID_INSTALLED_KEY)));
  } catch {
    return false;
  }
}

export function workspaceMobileEnabled() {
  return workspaceMobileAvailable() && localStorage.getItem(mobileViewKey) === "1";
}

export function setWorkspaceMobileEnabled(enabled: boolean) {
  localStorage.setItem(mobileViewKey, enabled ? "1" : "0");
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
        if (
          !workspaceMobileEnabled() ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        const palette = document.documentElement.classList.contains("dark") ? "dark" : "light";
        window.location.assign(
          `intent://${workspaceHost}${path}#Intent;scheme=vigia-workspace;package=app.vigia.android;S.vigia_palette=${palette};S.browser_fallback_url=${encodeURIComponent(url)};end`,
        );
      }}
    />
  );
}
