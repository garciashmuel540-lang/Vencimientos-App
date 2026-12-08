import { createFileRoute } from "@tanstack/react-router";
import { PriceCheckPage } from "@/components/pages/price-check-page";

export const Route = createFileRoute("/precio")({
  validateSearch: (search: Record<string, unknown>): { codigo?: string; imprimir?: true } => ({
    ...(typeof search.codigo === "string" && /^\d{1,14}$/.test(search.codigo) && { codigo: search.codigo }),
    ...(search.imprimir === true && { imprimir: true }),
  }),
  component: PriceRoute,
});

function PriceRoute() {
  const { codigo, imprimir } = Route.useSearch();
  return <PriceCheckPage initialCode={codigo} importLabels={imprimir} />;
}
