'use client';
// Image decoding and OCR pre-processing in the browser. EXIF orientation is
// applied by the decoder; large photos are scaled down, small screenshots
// scaled up, then converted to contrast-stretched grayscale.

import { FILE_LIMITS } from './limits';
import { FileImportError } from './errors';

export async function decodeImage(file: Blob, mime: string): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Safari can decode HEIC through <img> but not always createImageBitmap.
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return await createImageBitmap(img);
    } catch {
      throw new FileImportError(mime === 'image/heic' || mime === 'image/heif' ? 'heic_unsupported' : 'image_decode');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

type Drawable = ImageBitmap | HTMLCanvasElement;

// rotation: clockwise degrees (0 / 90 / 180 / 270).
export function prepareForOcr(src: Drawable, rotation = 0): HTMLCanvasElement {
  const { width, height } = src;
  if (width * height > FILE_LIMITS.maxImagePixels) throw new FileImportError('image_too_large');
  const side = Math.max(width, height);
  const scale = side > FILE_LIMITS.ocrMaxSide ? FILE_LIMITS.ocrMaxSide / side : side < 1200 ? Math.min(2, 1600 / side) : 1;
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const turned = rotation % 180 !== 0;
  const canvas = document.createElement('canvas');
  canvas.width = turned ? h : w;
  canvas.height = turned ? w : h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new FileImportError('image_decode');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(src, -w / 2, -h / 2, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  toGrayscale(ctx, canvas.width, canvas.height);
  return canvas;
}

// Grayscale with a 1%–99% level stretch: helps faded scans and dark-mode
// screenshots (light text on dark is inverted).
function toGrayscale(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const y = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    d[i] = y;
    hist[y | 0]++;
  }
  const n = w * h;
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255 && (acc += hist[lo]) < n * 0.01; lo++);
  acc = 0;
  for (; hi > 0 && (acc += hist[hi]) < n * 0.01; hi--);
  let mean = 0;
  for (let v = 0; v < 256; v++) mean += v * hist[v];
  const invert = mean / n < 110;                    // mostly dark → dark mode
  const range = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    let v = ((d[i] - lo) * 255) / range;
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    if (invert) v = 255 - v;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
}
