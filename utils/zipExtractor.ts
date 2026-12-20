import JSZip from 'jszip';
import type { FileCategory } from '../types';

export interface ExtractedClassifiedFile {
  file: File;
  category: FileCategory;
}

export interface ZipExtractionReport {
  items: ExtractedClassifiedFile[];
  zipSummaries: string[];
  warnings: string[];
}

const MAX_ZIP_BYTES = 60 * 1024 * 1024; // 60 MB compressed
const MAX_EXTRACTED_FILES_PER_ZIP = 60;
const MAX_UNCOMPRESSED_BYTES_PER_ZIP = 120 * 1024 * 1024; // 120 MB safety cap

const SUPPORTED_EXT_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/**
 * Classifies an extracted APE dossier file into academic, experience, or special
 * based on its folder path and filename keywords.
 */
export function classifyApeFileCategory(
  relativePath: string,
  fallback: FileCategory
): FileCategory {
  if (fallback === 'revision') return 'revision';

  const norm = normalize(relativePath);

  if (
    /prelacion|proteccion|constitucional|circular.?246|embaraz|matern|cabeza.?de.?familia|prepension|discapacid|enfermedad.?catastrofic|\bg\.?1\b/.test(
      norm
    )
  ) {
    return 'special';
  }

  if (
    /diploma|acta.?de.?grado|acta.?grado|titulo|tarjeta.?profesional|copnia|convalidacion|pregrado|posgrado|especializacion|maestria|doctorado|tecnologo|tecnico|estudios|academ|formacion|snies|bilingu|ingles|universidad|ies/.test(
      norm
    )
  ) {
    return 'academic';
  }

  if (
    /experiencia|laboral|docent|instructor|sena|contrato|cps|certificad|constancia|empleo|trabajo|tiempo.?de.?servicio|liquidacion|hoja.?de.?vida|sigep|\bhv\b/.test(
      norm
    )
  ) {
    return 'experience';
  }

  return fallback;
}

const cleanFlattenedName = (entryPath: string): string => {
  const parts = entryPath
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..');
  const baseName = parts[parts.length - 1] || 'soporte.pdf';
  if (parts.length > 1) {
    const parent = parts[parts.length - 2].replace(/[^a-zA-Z0-9_\-\s]/g, '').trim();
    if (parent && parent.length <= 28 && !baseName.toLowerCase().includes(parent.toLowerCase())) {
      return `${parent}_${baseName}`;
    }
  }
  return baseName;
};

/**
 * Expands any .zip files in a File[] list into classified File objects in the browser.
 * Non-zip files pass through unchanged with `defaultCategory`.
 */
export async function expandZipAndClassifyFiles(
  rawFiles: File[],
  defaultCategory: FileCategory,
  autoClassify = false
): Promise<ZipExtractionReport> {
  const items: ExtractedClassifiedFile[] = [];
  const zipSummaries: string[] = [];
  const warnings: string[] = [];

  for (const file of rawFiles) {
    const isZip =
      file.name.toLowerCase().endsWith('.zip') ||
      file.type === 'application/zip' ||
      file.type === 'application/x-zip-compressed';

    if (!isZip) {
      items.push({
        file,
        category: autoClassify
          ? classifyApeFileCategory(file.name, defaultCategory)
          : defaultCategory,
      });
      continue;
    }

    if (file.size > MAX_ZIP_BYTES) {
      warnings.push(
        `"${file.name}" supera el límite de 60 MB para archivos .ZIP. Descomprímelo localmente o divídelo.`
      );
      continue;
    }

    try {
      const zip = await JSZip.loadAsync(file);
      const entries = Object.values(zip.files).filter((entry) => {
        if (entry.dir) return false;
        const name = entry.name;
        if (
          name.startsWith('__MACOSX/') ||
          name.includes('/__MACOSX/') ||
          name.endsWith('.DS_Store') ||
          name.toLowerCase().endsWith('thumbs.db')
        ) {
          return false;
        }
        return true;
      });

      let extractedCount = 0;
      let skippedUnsupported = 0;
      let totalUncompressed = 0;
      const counts: Record<FileCategory, number> = {
        academic: 0,
        experience: 0,
        special: 0,
        revision: 0,
      };

      for (const entry of entries) {
        if (extractedCount >= MAX_EXTRACTED_FILES_PER_ZIP) {
          warnings.push(
            `"${file.name}" contiene más de ${MAX_EXTRACTED_FILES_PER_ZIP} archivos; se extrajeron los primeros ${MAX_EXTRACTED_FILES_PER_ZIP}.`
          );
          break;
        }

        const ext = entry.name.split('.').pop()?.toLowerCase() || '';
        const mimeType = SUPPORTED_EXT_MIME[ext];
        if (!mimeType) {
          skippedUnsupported += 1;
          continue;
        }

        const blob = await entry.async('blob');
        totalUncompressed += blob.size;
        if (totalUncompressed > MAX_UNCOMPRESSED_BYTES_PER_ZIP) {
          warnings.push(
            `"${file.name}" excedió el límite seguro de 120 MB descomprimidos; algunos archivos finales fueron omitidos.`
          );
          break;
        }

        const cleanName = cleanFlattenedName(entry.name);
        const extractedFile = new File([blob], cleanName, {
          type: mimeType,
          lastModified: entry.date ? entry.date.getTime() : Date.now(),
        });

        const category = autoClassify
          ? classifyApeFileCategory(entry.name, defaultCategory)
          : defaultCategory;

        items.push({ file: extractedFile, category });
        counts[category] += 1;
        extractedCount += 1;
      }

      if (extractedCount === 0) {
        warnings.push(
          `"${file.name}" no contenía soportes compatibles (PDF, imágenes o documentos Office).`
        );
      } else if (autoClassify && defaultCategory !== 'revision') {
        zipSummaries.push(
          `"${file.name}" descomprimido: ${extractedCount} soporte${extractedCount === 1 ? '' : 's'} (${counts.academic} Académicos · ${counts.experience} Experiencia · ${counts.special} Prelación)${skippedUnsupported > 0 ? ` · ${skippedUnsupported} omitido(s)` : ''}.`
        );
      } else {
        zipSummaries.push(
          `"${file.name}" descomprimido: ${extractedCount} soporte${extractedCount === 1 ? '' : 's'} extraído${extractedCount === 1 ? '' : 's'}${skippedUnsupported > 0 ? ` · ${skippedUnsupported} formato(s) no compatible(s) omitido(s)` : ''}.`
        );
      }
    } catch {
      warnings.push(
        `No se pudo descomprimir "${file.name}". Verifica que sea un archivo .ZIP válido y sin contraseña.`
      );
    }
  }

  return { items, zipSummaries, warnings };
}
