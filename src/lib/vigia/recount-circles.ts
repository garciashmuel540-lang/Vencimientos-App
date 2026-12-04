import type { InventoryGrid } from "./recount-grid";

/** Look for a pen outline at row scale, then isolate the ink inside the outline. */
export function circledStockCell(image: ImageData, grid: InventoryGrid, row: number) {
  const upper = grid.rules[row],
    lower = grid.rules[row + 1];
  const left = grid.stock.x + (upper.y - grid.headerY) * grid.stock.slope;
  const top = upper.y + (left - grid.rail) * upper.slope;
  const bottom = lower.y + (left - grid.rail) * lower.slope;
  const height = bottom - top;
  if (height < 10) return null;
  const middle = (top + bottom) / 2;
  const shade = (x: number, y: number) =>
    image.data[(Math.round(y) * image.width + Math.round(x)) * 4] ?? 255;
  const angles = Array.from({ length: 32 }, (_, i) => [
    Math.cos((i * Math.PI) / 16),
    Math.sin((i * Math.PI) / 16),
  ]);
  let best = 0;
  let ring: { x: number; y: number; rx: number; ry: number } | undefined;
  for (let ry = height * 0.34; ry <= height * 0.6; ry += height * 0.04) {
    for (let rx = height * 0.24; rx <= height * 0.62; rx += height * 0.04) {
      for (let x = left; x <= left + height; x += Math.max(1, height * 0.055)) {
        for (
          let y = middle - height * 0.14;
          y <= middle + height * 0.14;
          y += Math.max(1, height * 0.05)
        ) {
          let hits = 0;
          let misses = 0;
          for (const [dx, dy] of angles) {
            const sx = rx * dx,
              sy = ry * dy;
            const rim = Math.min(
              shade(x + sx, y + sy),
              shade(x + 0.94 * sx, y + 0.94 * sy),
              shade(x + 1.06 * sx, y + 1.06 * sy),
            );
            const outside = shade(x + (rx + height * 0.11) * dx, y + (ry + height * 0.11) * dy);
            if (outside - rim > 35) hits++;
            else if (++misses > 8) break;
          }
          if (hits >= 24 && hits > best) {
            best = hits;
            ring = { x, y, rx, ry };
          }
        }
      }
    }
  }
  if (!ring) return null;
  const canvas = document.createElement("canvas");
  const scale = 40 / ring.ry;
  canvas.width = Math.ceil(ring.rx * scale * 2) + 20;
  canvas.height = 100;
  const ctx = canvas.getContext("2d")!;
  const pixels = ctx.createImageData(canvas.width, canvas.height);
  pixels.data.fill(255);
  for (let y = 10; y < 90; y++)
    for (let x = 10; x < canvas.width - 10; x++) {
      const dx = (x - canvas.width / 2) / scale,
        dy = (y - 50) / scale;
      if ((dx / ring.rx) ** 2 + (dy / ring.ry) ** 2 > 0.76) continue;
      const color = shade(ring.x + dx, ring.y + dy);
      const index = (y * canvas.width + x) * 4;
      pixels.data[index] = pixels.data[index + 1] = pixels.data[index + 2] = color;
    }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
