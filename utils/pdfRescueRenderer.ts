/**
 * Browser-side PDF-to-JPEG automatic rescue renderer.
 * When a re-compressed or non-standard PDF (e.g., *_compressed.pdf) fails direct
 * multimodal PDF ingestion on the server, we rasterize its pages locally onto
 * clean white canvases and submit crisp JPEG images so extraction succeeds
 * seamlessly without interrupting the candidate's dossier.
 */

export interface PdfRescueResult {
  images: File[];
  totalPages: number;
  renderedPages: number;
  errorReason?: string;
}

const DEFAULT_MAX_PAGES = 8;
const DEFAULT_MAX_SIDE_PX = 1650;
const DEFAULT_JPEG_QUALITY = 0.84;

let workerConfigured = false;

async function loadPdfJs() {
  const pdfjs = await import('pdfjs-dist');
  if (!workerConfigured && typeof window !== 'undefined') {
    try {
      const workerUrl = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    } catch {
      // Fallback: pdfjs-dist will run on fake worker if URL resolution fails
    }
    workerConfigured = true;
  }
  return pdfjs;
}

export function isPdfFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

export async function rasterizePdfToCleanImages(
  file: File,
  options?: {
    maxPages?: number;
    maxSidePx?: number;
    jpegQuality?: number;
    signal?: AbortSignal;
  }
): Promise<PdfRescueResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      images: [],
      totalPages: 0,
      renderedPages: 0,
      errorReason: 'Entorno sin navegador para renderizado de rescate.',
    };
  }

  if (!file || file.size === 0) {
    return {
      images: [],
      totalPages: 0,
      renderedPages: 0,
      errorReason: 'Archivo vacío (0 bytes).',
    };
  }

  const maxPages = options?.maxPages ?? DEFAULT_MAX_PAGES;
  const maxSidePx = options?.maxSidePx ?? DEFAULT_MAX_SIDE_PX;
  const jpegQuality = options?.jpegQuality ?? DEFAULT_JPEG_QUALITY;

  let pdfDoc: any = null;
  try {
    if (options?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const pdfjs = await loadPdfJs();
    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(arrayBuffer),
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });

    pdfDoc = await loadingTask.promise;
    const totalPages = Number(pdfDoc.numPages) || 0;
    if (totalPages === 0) {
      return {
        images: [],
        totalPages: 0,
        renderedPages: 0,
        errorReason: 'El PDF no contiene páginas legibles.',
      };
    }

    const pagesToRender = Math.min(totalPages, maxPages);
    const baseName = file.name.replace(/\.pdf$/i, '').trim() || 'documento';
    const images: File[] = [];

    for (let pageNum = 1; pageNum <= pagesToRender; pageNum++) {
      if (options?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const page = await pdfDoc.getPage(pageNum);
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const maxBaseSide = Math.max(baseViewport.width || 1, baseViewport.height || 1);
        const scale = Math.min(2.4, Math.max(1.2, maxSidePx / maxBaseSide));
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) continue;

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvasContext: ctx,
          viewport,
          background: '#FFFFFF',
        }).promise;

        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', jpegQuality)
        );

        // Immediately release GPU/RAM backing store
        canvas.width = 0;
        canvas.height = 0;

        if (blob && blob.size > 0) {
          const suffix = pagesToRender === 1 ? '' : `_pag${pageNum}`;
          images.push(
            new File([blob], `${baseName}${suffix}.jpg`, {
              type: 'image/jpeg',
              lastModified: file.lastModified,
            })
          );
        }
      } finally {
        page.cleanup?.();
      }
    }

    return {
      images,
      totalPages,
      renderedPages: images.length,
      errorReason:
        images.length === 0
          ? 'No se logró renderizar ninguna página válida del PDF.'
          : undefined,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    const rawName = String(err?.name || '');
    const rawMsg = String(err?.message || '');
    if (rawName === 'PasswordException' || /password/i.test(rawMsg)) {
      return {
        images: [],
        totalPages: 0,
        renderedPages: 0,
        errorReason: 'PDF protegido con contraseña.',
      };
    }
    return {
      images: [],
      totalPages: 0,
      renderedPages: 0,
      errorReason:
        rawMsg
          ? `PDF con estructura dañada o no estándar (${rawMsg.slice(0, 120)}).`
          : 'PDF con estructura dañada o no estándar.',
    };
  } finally {
    if (pdfDoc) {
      try {
        await pdfDoc.destroy();
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}
