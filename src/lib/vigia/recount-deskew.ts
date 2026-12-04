// Score long, parallel horizontal rules. Short strokes in product names and handwriting
// rarely cover a large part of the page at the same slope across several rows.
export function inventorySlope(image: ImageData): number {
  const { data, width, height } = image;
  const step = Math.max(1, Math.floor(width / 220));
  const padding = Math.ceil(width * 0.17);
  const bins = new Uint16Array(height + padding * 2 + 2);
  const edges: { x: number; y: number }[] = [];
  for (let x = step; x < width - step; x += step) {
    for (let y = 2; y < height - 2; y++) {
      const i = (y * width + x) * 4;
      const dark = data[i];
      if (data[i - width * 8] - dark > 17 && data[i + width * 8] - dark > 17) edges.push({ x, y });
    }
  }
  let bestScore = 0;
  let bestSlope = 0;
  const minimum = (width / step) * 0.27;
  for (let n = -80; n <= 80; n++) {
    const slope = n / 500;
    bins.fill(0);
    for (const edge of edges) bins[Math.round(edge.y - edge.x * slope) + padding]++;
    let score = 0;
    let peaks = 0;
    for (let y = 1; y < bins.length - 1; y++) {
      const count = bins[y];
      if (count < minimum || count < bins[y - 1] || count <= bins[y + 1]) continue;
      peaks++;
      score += count * count;
    }
    if (peaks >= 4 && score > bestScore) {
      bestScore = score;
      bestSlope = slope;
    }
  }
  return bestSlope;
}

export function straightenInventoryPage(canvas: HTMLCanvasElement) {
  const sample = document.createElement("canvas");
  const ratio = Math.min(1, 720 / Math.max(canvas.width, canvas.height));
  sample.width = Math.max(1, Math.round(canvas.width * ratio));
  sample.height = Math.max(1, Math.round(canvas.height * ratio));
  const ctx = sample.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
  const slope = inventorySlope(ctx.getImageData(0, 0, sample.width, sample.height));
  if (Math.abs(slope) * canvas.width < 2) return;
  const width = canvas.width,
    height = canvas.height;
  sample.width = width;
  sample.height = height;
  ctx.drawImage(canvas, 0, 0);
  canvas.height = height + Math.ceil(Math.abs(slope) * width);
  const target = canvas.getContext("2d")!;
  target.fillStyle = "white";
  target.fillRect(0, 0, canvas.width, canvas.height);
  target.setTransform(1, -slope, 0, 1, 0, Math.max(0, slope * width));
  target.drawImage(sample, 0, 0);
  target.resetTransform();
}
