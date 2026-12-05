// Project a photographed, flat sheet back onto a rectangle. Only accept a bright
// page with four supported edges and a margin; leave ambiguous photos alone.
type Point = { x: number; y: number };
export type Corners = [Point, Point, Point, Point];
export function documentCorners(
  image: Pick<ImageData, "data" | "width" | "height">,
): Corners | null {
  const { data, width, height } = image;
  if (Math.min(width, height) < 32) return null;
  const light = (x: number, y: number) => {
    const i = (Math.round(y) * width + Math.round(x)) * 4;
    return (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
  };
  const border = [
    light(0, 0),
    light(width - 1, 0),
    light(width - 1, height - 1),
    light(0, height - 1),
  ];
  const middle = [];
  for (let y = 0.25; y <= 0.75; y += 0.05)
    for (let x = 0.25; x <= 0.75; x += 0.05) middle.push(light(x * (width - 1), y * (height - 1)));
  const paper = middle.sort((a, b) => a - b)[Math.floor(middle.length * 0.75)];
  const background = Math.max(...border);
  if (paper - background < 50) return null;
  const threshold = (paper + background) / 2;
  const best = [-Infinity, -Infinity, -Infinity, -Infinity];
  const corners: Corners = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (light(x, y) < threshold || light(x - 1, y) < threshold || light(x, y + 1) < threshold)
        continue;
      const nx = x / width,
        ny = y / height;
      const scores = [-nx - ny, nx - ny, nx + ny, ny - nx];
      scores.forEach((score, i) => {
        if (score > best[i]) {
          best[i] = score;
          corners[i] = { x, y };
        }
      });
    }
  }
  for (let i = 0; i < 4; i++) {
    const a = corners[i],
      b = corners[(i + 1) % 4];
    const dx = b.x - a.x,
      dy = b.y - a.y,
      length = Math.hypot(dx, dy);
    if (length < (i % 2 ? height : width) * 0.45) return null;
    let supported = 0;
    const offset = Math.max(3, Math.min(width, height) * 0.025);
    for (let j = 1; j < 16; j++) {
      const x = a.x + (dx * j) / 16,
        y = a.y + (dy * j) / 16;
      const ox = (-dy / length) * offset,
        oy = (dx / length) * offset;
      if (x < offset || y < offset || x >= width - 1 - offset || y >= height - 1 - offset)
        return null;
      if (light(x + ox, y + oy) - light(x - ox, y - oy) > 30) supported++;
    }
    if (supported < 12) return null;
  }
  return corners;
}

export function flattenDocument(source: HTMLCanvasElement): HTMLCanvasElement | null {
  const small = document.createElement("canvas");
  const scale = Math.min(1, 220 / Math.max(source.width, source.height));
  small.width = Math.round(source.width * scale);
  small.height = Math.round(source.height * scale);
  const sample = small.getContext("2d");
  if (!sample) return null;
  sample.drawImage(source, 0, 0, small.width, small.height);
  const corners = documentCorners(sample.getImageData(0, 0, small.width, small.height));
  if (!corners) return null;
  return projectDocument(
    source,
    corners.map((p) => ({ x: p.x / small.width, y: p.y / small.height })) as Corners,
  );
}

// Normalized corners run clockwise from the upper left of the source.
export function validDocumentCrop(points: Corners) {
  return points.every((a, i) => {
    const b = points[(i + 1) % 4],
      c = points[(i + 2) % 4];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0.015;
  });
}

export function projectDocument(
  source: HTMLCanvasElement,
  corners: Corners,
): HTMLCanvasElement | null {
  if (!validDocumentCrop(corners)) return null;
  const [a, b, c, d] = corners.map((p) => ({
    x: p.x * (source.width - 1),
    y: p.y * (source.height - 1),
  }));
  const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
  const output = document.createElement("canvas");
  output.width = Math.round(Math.max(distance(a, b), distance(c, d)));
  output.height = Math.round(Math.max(distance(a, d), distance(b, c)));
  const target = output.getContext("2d");
  const ctx = source.getContext("2d");
  if (!ctx || !target) return null;
  // Inverse homography from unit-square output coordinates to source pixels.
  const dx1 = b.x - c.x,
    dx2 = d.x - c.x,
    dx3 = a.x - b.x + c.x - d.x;
  const dy1 = b.y - c.y,
    dy2 = d.y - c.y,
    dy3 = a.y - b.y + c.y - d.y;
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1) return null;
  const g = (dx3 * dy2 - dx2 * dy3) / det,
    h = (dx1 * dy3 - dx3 * dy1) / det;
  const ax = b.x - a.x + g * b.x,
    ay = b.y - a.y + g * b.y;
  const bx = d.x - a.x + h * d.x,
    by = d.y - a.y + h * d.y;
  const pixels = ctx.getImageData(0, 0, source.width, source.height).data;
  const out = target.createImageData(output.width, output.height);
  let pos = 0;
  for (let y = 0; y < output.height; y++) {
    const v = y / (output.height - 1);
    for (let x = 0; x < output.width; x++) {
      const u = x / (output.width - 1),
        w = g * u + h * v + 1;
      const sx = (ax * u + bx * v + a.x) / w,
        sy = (ay * u + by * v + a.y) / w;
      const ix = Math.max(0, Math.min(source.width - 2, Math.floor(sx))),
        iy = Math.max(0, Math.min(source.height - 2, Math.floor(sy))),
        fx = sx - ix,
        fy = sy - iy;
      const base = (iy * source.width + ix) * 4,
        below = base + source.width * 4;
      for (let ch = 0; ch < 3; ch++) {
        out.data[pos++] =
          (1 - fy) * ((1 - fx) * pixels[base + ch] + fx * pixels[base + 4 + ch]) +
          fy * ((1 - fx) * pixels[below + ch] + fx * pixels[below + 4 + ch]);
      }
      out.data[pos++] = 255;
    }
  }
  target.putImageData(out, 0, 0);
  return output;
}
