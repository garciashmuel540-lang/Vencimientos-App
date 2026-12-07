import { useEffect, useState, type ComponentProps } from "react";
import { ANDROID_MARCAJE_ENTRY_KEY, ANDROID_PRIVATE_MARCAJE_KEY } from "@/lib/vigia/android-release";

export const marcajeUrl = "https://marcajeampm.vercel.app/";
const marcajePrivateIntent =
  "intent://marcajeampm.vercel.app/#Intent;scheme=vigia-marcaje;package=app.vigia.android;end";
function marcajeEntryIntent(blocked: boolean) {
  return `intent://marcajeampm.vercel.app/entrada#Intent;scheme=vigia-marcaje;package=app.vigia.android;S.permitir_ubicacion=${!blocked};end`;
}

const blockedKey = "vigia:marcaje:block-location";

function supportsMarcaje(key: string) {
  try {
    return sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function privateMarcajeAvailable() {
  return supportsMarcaje(ANDROID_PRIVATE_MARCAJE_KEY);
}

export function marcajeLocationBlocked() {
  try {
    return localStorage.getItem(blockedKey) === "1";
  } catch {
    return false;
  }
}

export function setMarcajeLocationBlocked(blocked: boolean) {
  localStorage.setItem(blockedKey, blocked ? "1" : "0");
}

type MarcajeLinkProps = Omit<ComponentProps<"a">, "href" | "target" | "rel"> & {
  locationBlocked?: boolean;
  entry?: boolean;
};

export function MarcajeLink({ locationBlocked, entry, ...props }: MarcajeLinkProps) {
  const [savedBlocked, setSavedBlocked] = useState(false);
  const [entryAvailable, setEntryAvailable] = useState(false);
  useEffect(() => {
    if (locationBlocked === undefined) setSavedBlocked(marcajeLocationBlocked());
    setEntryAvailable(supportsMarcaje(ANDROID_MARCAJE_ENTRY_KEY));
  }, [locationBlocked]);
  const blocked = locationBlocked ?? savedBlocked;
  const useEntry = entry && entryAvailable;
  const embedded = useEntry || blocked;
  return (
    <a
      {...props}
      href={useEntry ? marcajeEntryIntent(blocked) : blocked ? marcajePrivateIntent : marcajeUrl}
      target={embedded ? undefined : "_blank"}
      rel={embedded ? undefined : "noopener noreferrer"}
      onClick={(event) => {
        props.onClick?.(event);
        if (event.defaultPrevented) return;
        const protectedNow = blocked || marcajeLocationBlocked();
        if (entry && supportsMarcaje(ANDROID_MARCAJE_ENTRY_KEY)) {
          event.preventDefault();
          window.location.assign(marcajeEntryIntent(protectedNow));
        } else if (protectedNow) {
          event.preventDefault();
          if (privateMarcajeAvailable()) window.location.assign(marcajePrivateIntent);
          else window.location.assign("/workspace");
        }
      }}
    />
  );
}
