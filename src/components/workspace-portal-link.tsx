import type { ComponentProps } from "react";

const workspaceHost = "workspace-app-63o.pages.dev";

type Props = Omit<ComponentProps<"a">, "href" | "onClick"> & { path: string };

export function WorkspacePortalLink({ path, ...props }: Props) {
  // Use the regular browser profile, not Android's separate embedded WebView.
  // Workspace remains responsible for sign-in and session expiry.
  return (
    <a
      {...props}
      href={`https://${workspaceHost}${path}`}
      target="_blank"
      rel="noopener noreferrer"
    />
  );
}
