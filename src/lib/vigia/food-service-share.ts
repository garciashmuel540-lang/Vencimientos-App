import { calcFSItem, formatFSNumber, roundFSQuantity, type FSInput } from "./food-service-calc.ts";
import type { FSProduct } from "./food-service-catalog";
import type { CountSheetRow } from "./recount-share";

export function hasFSShareData(count: FSInput | null | undefined): boolean {
  return Boolean(
    count &&
    [count.opened, count.sealed, count.system_qty].some(
      (value) => typeof value === "number" && Number.isFinite(value),
    ),
  );
}

export function foodServiceShareRow(
  product: FSProduct,
  count: FSInput | null | undefined,
): CountSheetRow | null {
  if (!count || !hasFSShareData(count)) return null;
  const result = calcFSItem(product, count);
  const complete = result.status !== "incompleto";
  const system = count.system_qty;
  return {
    status: result.status === "incompleto" ? "pending" : result.status,
    cells: [
      product.itemCode ?? "",
      product.name.replace(/^FSI\s+/, ""),
      system !== null && Number.isFinite(system) ? formatFSNumber(roundFSQuantity(system)) : "—",
      complete ? formatFSNumber(result.inventory) : "—",
      complete ? formatFSNumber(Math.max(0, -result.difference)) : "—",
      complete ? formatFSNumber(Math.max(0, result.difference)) : "—",
    ],
  };
}
