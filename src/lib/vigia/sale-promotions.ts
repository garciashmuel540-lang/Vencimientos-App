import type { Promotion } from "./types";

export type SalePromotion = {
  minimum: number;
  totalCents: number;
  expiresAt?: number;
  review?: string;
};

type PricedLine = { unitCents: number; quantity: number; promo?: SalePromotion };

export function salePromotion(p: Promotion | null, unitCents: number, now = Date.now()): SalePromotion | undefined {
  if (!p) return;
  const starts = p.startDate ? Date.parse(p.startDate + "T00:00:00-06:00") : -Infinity;
  const expiresAt = p.expiresAt ?? (p.endDate
    ? Date.parse(p.endDate + "T00:00:00-06:00") + 86400000 : undefined);
  if (!(starts <= now) || (expiresAt !== undefined && !(now < expiresAt))) return;
  const minimum = p.quantityOffer?.minimum ?? 1;
  const amount = p.quantityOffer ? p.quantityOffer.total : p.priceNow;
  const totalCents = Math.round(amount * 100);
  if (!Number.isInteger(minimum) || minimum < 1 || minimum > 9999 ||
      !Number.isFinite(amount) || !Number.isSafeInteger(totalCents) || totalCents <= 0 ||
      totalCents >= unitCents * minimum) return;
  // Imported free-text conditions can't establish a bundle size or eligibility.
  const terms = p.dynamic?.trim();
  const review = !p.quantityOffer && p.sourceFile !== "Workspace" && terms &&
    !/^(?:oferta|precio (?:especial|oferta|promocional)|descuento directo|promo(?:ci[oó]n)?|rebaja)$/i.test(terms)
    ? terms : undefined;
  return { minimum, totalCents, expiresAt, review };
}

export function saleLineTotal({ unitCents, quantity, promo }: PricedLine) {
  if (!promo || promo.review) return unitCents * quantity;
  return Math.floor(quantity / promo.minimum) * promo.totalCents + (quantity % promo.minimum) * unitCents;
}

export function withoutExpiredPromos<T extends { promo?: SalePromotion }>(lines: T[], now = Date.now()): T[] {
  if (!lines.some(({ promo }) => promo?.expiresAt !== undefined && promo.expiresAt <= now)) return lines;
  return lines.map(line => line.promo?.expiresAt !== undefined && line.promo.expiresAt <= now
    ? { ...line, promo: undefined } : line);
}
