import { memo } from "react";
import { CalendarClock, MapPin, Package, User } from "lucide-react";
import { Card } from "@/components/ui/card";
import { StatusBadge } from "@/components/status-badge";
import { daysLabel, productStatus } from "@/lib/vigia/dates";
import { LOCATION_LABEL, type Product } from "@/lib/vigia/types";
import { cn } from "@/lib/utils";

export const ProductCard = memo(function ProductCard({
  product,
  soonWithin,
  onSelect,
  ownerLabel,
}: {
  product: Product;
  soonWithin: number;
  onSelect: (product: Product) => void;
  ownerLabel?: string;
}) {
  const status = productStatus(product, soonWithin);
  const expiration = daysLabel(product.expiresAt);

  return (
    <button
      type="button"
      aria-haspopup="dialog"
      data-ui-sound="open"
      onClick={() => onSelect(product)}
      className="w-full text-left"
      aria-label={`${product.name}, ${expiration}`}
    >
      <Card className="flex gap-3 p-3 transition-[box-shadow] duration-150 hover:shadow-md">
        <div
          className={cn(
            "flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted",
            status === "expired" && "ring-2 ring-bad/40",
            status === "soon" && "ring-2 ring-warn/40",
          )}
        >
          {product.image ? (
            <img
              src={product.image}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
            />
          ) : (
            <Package className="size-6 text-muted-foreground" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate font-medium leading-tight">{product.name}</p>
              <p className="truncate text-sm text-muted-foreground">
                {product.brand || "Sin marca"}
                {product.presentation ? ` · ${product.presentation}` : ""}
              </p>
            </div>
            <StatusBadge status={status} />
          </div>
          {ownerLabel && (
            <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
              <User className="size-2.5" />
              <span className="truncate max-w-[140px]">
                {ownerLabel}
              </span>
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="size-3.5" />
              {expiration}
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5" />
              {LOCATION_LABEL[product.location]}
            </span>
            <span className="tabular">{product.quantity} u.</span>
          </div>
        </div>
      </Card>
    </button>
  );
});
