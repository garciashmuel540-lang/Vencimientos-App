import { getKv, setKv } from "./db";

const fontKey = "recuento-bell-mt";
const family = "VigiaRecountBell";
let active: FontFace | undefined;

function dataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("No se pudo leer la fuente."));
    reader.readAsDataURL(file);
  });
}

export async function saveRecountFont(file: File) {
  const url = await dataUrl(file);
  const face = await new FontFace(family, `url("${url}")`).load();
  await setKv(fontKey, url);
  if (active) document.fonts.delete(active);
  document.fonts.add(face);
  active = face;
}

export async function recountFontCss() {
  const url = await getKv<string>(fontKey, "").catch(() => "");
  if (url && !active) {
    const face = await new FontFace(family, `url("${url}")`).load();
    document.fonts.add(face);
    active = face;
  }
  return url ? `@font-face{font-family:${family};src:url("${url}")}` : "";
}
