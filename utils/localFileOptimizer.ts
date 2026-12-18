const IMAGE_OPTIMIZE_MIN_BYTES = 450 * 1024; // 450 KB
const IMAGE_MAX_DIMENSION = 1800; // Crisp readability for certificates/diplomas at ~5x smaller size
const IMAGE_JPEG_QUALITY = 0.82;

const OPTIMIZABLE_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/bmp',
]);

/**
 * Runs locally in the user's browser (PC) to downscale oversized photos/scans
 * before cloud upload, dramatically cutting upload latency and memory pressure
 * while keeping text crisp and readable for document verification.
 */
export async function optimizeFileLocally(file: File): Promise<File> {
  const mime = (file.type || '').toLowerCase();
  if (!OPTIMIZABLE_IMAGE_MIMES.has(mime) || file.size < IMAGE_OPTIMIZE_MIN_BYTES) {
    return file;
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return file;
  }

  try {
    const imgUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode error'));
        el.src = imgUrl;
      });

      const origW = img.naturalWidth || img.width;
      const origH = img.naturalHeight || img.height;
      if (!origW || !origH) return file;

      const maxSide = Math.max(origW, origH);
      const scale = maxSide > IMAGE_MAX_DIMENSION ? IMAGE_MAX_DIMENSION / maxSide : 1;
      const targetW = Math.max(1, Math.round(origW * scale));
      const targetH = Math.max(1, Math.round(origH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;

      // White canvas fill prevents transparent PNGs from turning black in JPEG
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', IMAGE_JPEG_QUALITY)
      );
      if (!blob || blob.size >= file.size * 0.92) {
        return file;
      }

      const newName = file.name.replace(/\.(png|webp|bmp|jpe?g)$/i, '.jpg');
      return new File([blob], newName, {
        type: 'image/jpeg',
        lastModified: file.lastModified,
      });
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  } catch {
    return file;
  }
}

export async function optimizeFilesLocally(
  files: File[]
): Promise<{ files: File[]; savedBytes: number; optimizedCount: number }> {
  let savedBytes = 0;
  let optimizedCount = 0;
  const result: File[] = [];

  for (const file of files) {
    const optimized = await optimizeFileLocally(file);
    if (optimized !== file && optimized.size < file.size) {
      savedBytes += file.size - optimized.size;
      optimizedCount += 1;
    }
    result.push(optimized);
  }

  return { files: result, savedBytes, optimizedCount };
}
