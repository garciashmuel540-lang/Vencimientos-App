import type { PriceLabelItem } from "./shelf-price";

let transfer: { owner: string; items: PriceLabelItem[] } | null = null;

export function stagePriceLabels(owner: string, items: PriceLabelItem[]) {
  transfer = { owner, items };
}

export function takePriceLabels(owner: string) {
  if (transfer?.owner !== owner) return [];
  const { items } = transfer;
  transfer = null;
  return items;
}
