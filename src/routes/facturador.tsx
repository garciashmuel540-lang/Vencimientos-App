import { createFileRoute } from "@tanstack/react-router";
import { OfflineSalesPage } from "@/components/pages/offline-sales-page";

export const Route = createFileRoute("/facturador")({ component: OfflineSalesPage });
