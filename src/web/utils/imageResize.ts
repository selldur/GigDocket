/** Options controlling client-side receipt image downscaling and compression. */
export interface ResizeReceiptOptions {
  readonly maxDimension?: number;
  readonly quality?: number;
  readonly maxBytes?: number;
}

interface DecodedImage {
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  readonly cleanup: () => void;
}

/** Supported receipt MIME types matching the server upload contract. */
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DEFAULT_MAX_DIMENSION = 1600;
const DEFAULT_QUALITY = 0.82;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

/** Resize and compress a receipt image on-device before uploading to save cellular data. */
export async function resizeReceiptImage(
  file: File | Blob,
  options: ResizeReceiptOptions = {},
): Promise<Blob> {
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const quality = options.quality ?? DEFAULT_QUALITY;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  if (file.size === 0) {
    throw new Error('Selected receipt file is empty.');
  }

  if (typeof document === 'undefined') {
    return file;
  }

  const image = await decodeImage(file);
  const { width, height } = fitWithinBounds(
    image.width,
    image.height,
    maxDimension,
  );

  // Skip re-encoding if already small enough and in a supported format.
  if (
    width === image.width &&
    height === image.height &&
    file.size <= maxBytes &&
    ALLOWED_MIME_TYPES.has(file.type)
  ) {
    return file;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return file;
  }

  // Paint a clean white backdrop so transparent PNGs convert cleanly to JPEG.
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image.source, 0, 0, width, height);
  image.cleanup();

  const preferredType =
    file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
  const primaryBlob = await canvasToBlob(canvas, preferredType, quality);
  if (primaryBlob && primaryBlob.size <= maxBytes) {
    return primaryBlob;
  }

  // Retry once at lower quality for very detailed receipt photos.
  const fallbackBlob = await canvasToBlob(canvas, 'image/jpeg', 0.68);
  if (fallbackBlob) {
    return fallbackBlob;
  }

  return primaryBlob ?? file;
}

/** Compute aspect-ratio-preserving dimensions fitted within `maxDimension`. */
export function fitWithinBounds(
  width: number,
  height: number,
  maxDimension: number,
): { readonly width: number; readonly height: number } {
  if (width <= 0 || height <= 0 || maxDimension <= 0) {
    return { width: Math.max(1, width), height: Math.max(1, height) };
  }
  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return { width, height };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

async function decodeImage(file: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode receipt image.'));
    img.src = src;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}
