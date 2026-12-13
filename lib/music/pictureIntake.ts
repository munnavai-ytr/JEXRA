'use client';

import { saveUploadedImageBlob, deleteUploadedImageBlob } from '@/lib/cryptoVault';
import type { UploadedPictureData } from './types';

export const MAX_MUSIC_PICTURES = 30;
export const MAX_MUSIC_PICTURE_BYTES = 12 * 1024 * 1024; // 12 MB
export const MAX_MUSIC_PICTURE_LONG_SIDE = 1600;

const ALLOWED_IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'avif',
  'heic',
  'heif',
  'bmp',
]);

export function validateMusicPictureCandidate(file: {
  name: string;
  size: number;
  type?: string;
}): { ok: true } | { ok: false; error: string } {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  const isImageMime = mime.startsWith('image/');
  const hasImageExt = ALLOWED_IMAGE_EXTENSIONS.has(ext);

  if (!isImageMime && !hasImageExt) {
    return {
      ok: false,
      error: `"${file.name || 'File'}" is not a supported image format.`,
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      ok: false,
      error: `"${file.name || 'Image'}" appears to be empty.`,
    };
  }
  if (file.size > MAX_MUSIC_PICTURE_BYTES) {
    return {
      ok: false,
      error: `"${file.name || 'Image'}" exceeds the 12 MB limit.`,
    };
  }
  return { ok: true };
}

export function computeResizedDimensions(
  srcWidth: number,
  srcHeight: number,
  maxLongSide: number = MAX_MUSIC_PICTURE_LONG_SIDE
): { width: number; height: number; resized: boolean } {
  const w = Math.max(1, Math.round(srcWidth));
  const h = Math.max(1, Math.round(srcHeight));
  const longSide = Math.max(w, h);
  if (longSide <= maxLongSide) {
    return { width: w, height: h, resized: false };
  }
  const scale = maxLongSide / longSide;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    resized: true,
  };
}

function createPictureId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `pic_${crypto.randomUUID()}`;
  }
  return `pic_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function decodeImageFile(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file);
    } catch {
      // Fallback to <img> element for older codecs
    }
  }
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode this image file.'));
    };
    img.src = url;
  });
}

function getSourceDimensions(src: ImageBitmap | HTMLImageElement): { width: number; height: number } {
  if ('naturalWidth' in src) {
    return { width: src.naturalWidth || src.width, height: src.naturalHeight || src.height };
  }
  return { width: src.width, height: src.height };
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not encode image.'));
      },
      mimeType,
      quality
    );
  });
}

export async function ingestUploadedMusicPicture(
  file: File,
  order: number
): Promise<UploadedPictureData> {
  const valid = validateMusicPictureCandidate(file);
  if (!valid.ok) {
    throw new Error(valid.error);
  }

  const decoded = await decodeImageFile(file);
  try {
    const srcDims = getSourceDimensions(decoded);
    const target = computeResizedDimensions(
      srcDims.width,
      srcDims.height,
      MAX_MUSIC_PICTURE_LONG_SIDE
    );

    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize image processor.');
    }
    ctx.drawImage(decoded, 0, 0, target.width, target.height);

    const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const storedBlob =
      !target.resized && (outMime === 'image/png' || outMime === 'image/jpeg') && file.size <= 3 * 1024 * 1024
        ? file
        : await canvasToBlob(canvas, 'image/jpeg', 0.9);

    // Compact thumbnail (160px long side) for thumbnail strip
    const thumbDims = computeResizedDimensions(target.width, target.height, 160);
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbDims.width;
    thumbCanvas.height = thumbDims.height;
    const tCtx = thumbCanvas.getContext('2d');
    let thumbDataUrl: string | undefined;
    if (tCtx) {
      tCtx.drawImage(canvas, 0, 0, thumbDims.width, thumbDims.height);
      try {
        thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
      } catch {
        thumbDataUrl = undefined;
      }
    }

    const id = createPictureId();
    const name = file.name || `picture-${order + 1}.jpg`;
    await saveUploadedImageBlob(id, storedBlob, name);

    return {
      id,
      name,
      width: target.width,
      height: target.height,
      mimeType: storedBlob.type || 'image/jpeg',
      sizeBytes: storedBlob.size,
      order,
      ...(thumbDataUrl ? { thumbDataUrl } : {}),
    };
  } finally {
    if ('close' in decoded && typeof decoded.close === 'function') {
      try {
        decoded.close();
      } catch {
        // Ignore
      }
    }
  }
}

export async function removeUploadedMusicPicture(imageId: string): Promise<void> {
  await deleteUploadedImageBlob(imageId).catch(() => undefined);
}
