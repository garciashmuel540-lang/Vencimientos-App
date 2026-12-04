export const JPEG_DATA_PREFIX = "data:image/jpeg;base64,";
export const MAX_VISION_PHOTO_LENGTH = 2_800_000;

export function isVisionPhoto(photo: unknown): photo is string {
  return (
    typeof photo === "string" &&
    photo.length <= MAX_VISION_PHOTO_LENGTH &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(photo)
  );
}

export async function preparePhoto(file: Blob): Promise<string> {
  if (!file.size || (file.type && !file.type.startsWith("image/"))) {
    throw new Error("Elegí una foto de la galería.");
  }
  if (file.size > 25 * 1024 * 1024) {
    throw new Error("La foto supera 25 MB. Elegí una imagen más pequeña.");
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  const canvas = document.createElement("canvas");
  try {
    image.src = url;
    await image.decode().catch(() => {
      throw new Error("No pude abrir esa foto. Probá con una imagen JPG, PNG o WebP.");
    });
    const ratio = Math.min(1, 2200 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No se pudo preparar la fotografía.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    let photo = canvas.toDataURL("image/jpeg", 0.9);
    if (photo.length > 2_600_000) photo = canvas.toDataURL("image/jpeg", 0.76);
    if (!photo.startsWith(JPEG_DATA_PREFIX)) throw new Error("No se pudo preparar la fotografía.");
    return photo;
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
