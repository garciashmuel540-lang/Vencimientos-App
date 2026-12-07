import type { LookupResult } from "./types";

export function makePriceLabel(
  product: Pick<LookupResult, "barcode" | "name" | "brand" | "presentation" | "found" | "priceC">,
) {
  const { barcode, name, brand, presentation, priceC: amount } = product;
  if (!product.found || typeof amount !== "number" || !Number.isFinite(amount) || amount < 0)
    return null;
  return { barcode, name, brand, presentation, amount };
}

export type PriceLabelItem = NonNullable<ReturnType<typeof makePriceLabel>> & { copies: number };
