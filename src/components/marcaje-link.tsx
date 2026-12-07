import { useEffect, useState, type ComponentProps } from "react";
import { ANDROID_PRIVATE_MARCAJE_KEY } from "@/lib/vigia/android-release";

export const marcajeUrl = "https://marcajeampm.vercel.app/";
const marcajePrivateIntent =
  "intent://marcajeampm.vercel.app/#Intent;scheme=vigia-marcaje;package=app.vigia.android;end";
const blockedKey = "vigia:marcaje:block-location";

export function privateMarcajeAvailable() {
  try {
    return sessionStorage.getItem(ANDROID_PRIVATE_MARCAJE_KEY) === "1";
  } catch {
    return false;
  }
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
};

export function MarcajeLink({ locationBlocked, ...props }: MarcajeLinkProps) {
  const [savedBlocked, setSavedBlocked] = useState(false);
  useEffect(() => {
    if (locationBlocked === undefined) {
      setSavedBlocked(marcajeLocationBlocked());
    }
  }, [locationBlocked]);
  const blocked = locationBlocked ?? savedBlocked;
  return (
    <a
      {...props}
      href={blocked ? marcajePrivateIntent : marcajeUrl}
      target={blocked ? undefined : "_blank"}
      rel={blocked ? undefined : "noopener noreferrer"}
      onClick={(event) => {
        props.onClick?.(event);
        const protectedNow = blocked || marcajeLocationBlocked();
        if (!event.defaultPrevented && protectedNow) {
          event.preventDefault();
          if (privateMarcajeAvailable()) window.location.assign(marcajePrivateIntent);
          else window.location.assign("/workspace");
        }
      }}
    />
  );
}
