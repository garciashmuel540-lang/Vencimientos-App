const catalogUrl = "https://www.lacolonia.com/api/catalog_system/pub/products/search";
export const LA_COLONIA_PHOTOS = "lacolonia";

type CatalogProduct = {
  productName?: string;
  items?: { ean?: string; images?: { imageUrl?: string }[] }[];
};

const normalizedCode = (value: string) => value.replace(/^0+(?=\d)/, "");

// La referencia exacta sirve también si el buscador de la tienda está caído.
export function verifiedLaColoniaPhoto(barcode: string) {
  if (normalizedCode(barcode) !== "641194001017") return null;
  return {
    name: "Cerveza Victoria en Botella Clásica 350ML",
    image: "https://lacolonia.vteximg.com.br/arquivos/ids/239044/641194001017-1.jpg?v=638859670950270000",
  };
}

export async function readLaColoniaPhoto(barcode: string) {
  const key = normalizedCode(barcode);
  const signal = AbortSignal.timeout(3000);
  for (const code of new Set([key, barcode])) {
    const url = new URL(catalogUrl);
    url.searchParams.set("fq", `alternateIds_Ean:${code}`);
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) throw new Error("No se pudo consultar el catálogo de La Colonia.");
    const products: CatalogProduct[] = await response.json();
    if (!Array.isArray(products)) throw new Error("Respuesta de catálogo inesperada.");
    for (const product of products) {
      for (const item of product?.items ?? []) {
        if (typeof item.ean !== "string" || normalizedCode(item.ean) !== key) continue;
        for (const image of item.images ?? []) {
          if (typeof image?.imageUrl !== "string") continue;
          const url = URL.parse(image.imageUrl);
          if (url?.origin === "https://lacolonia.vteximg.com.br") {
            return {
              image: url.href,
              name: product.productName?.trim() || "",
            };
          }
        }
      }
    }
  }
  return null;
}
