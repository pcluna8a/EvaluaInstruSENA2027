import type { ProgramLevel, UploadedFileItem } from '../types';
import { PROGRAM_LEVEL_LABELS } from '../data/normativa2027';

export interface FileQualityWarning {
  fileName: string;
  reason: string;
}

export interface FileValidationReport {
  acceptedFiles: File[];
  rejectedMessages: string[];
  qualityWarnings: FileQualityWarning[];
}

const MAX_FILE_SIZE_BYTES = 18 * 1024 * 1024; // 18 MB
export const HEAVY_PACKAGE_WARNING_BYTES = 15 * 1024 * 1024; // 15 MB total dossier advisory
export const HEAVY_SINGLE_FILE_WARNING_BYTES = 8 * 1024 * 1024; // 8 MB single file advisory
const MIN_IMAGE_DIMENSION_PX = 450;

export interface PackageWeightStatus {
  totalBytes: number;
  isHeavyPackage: boolean;
  heavyFileNames: string[];
}

export function getPackageWeightStatus(
  items: UploadedFileItem[]
): PackageWeightStatus {
  let totalBytes = 0;
  const heavyFileNames: string[] = [];
  for (const item of items) {
    totalBytes += item.file.size;
    if (item.file.size >= HEAVY_SINGLE_FILE_WARNING_BYTES) {
      heavyFileNames.push(item.file.name);
    }
  }
  return {
    totalBytes,
    isHeavyPackage:
      totalBytes >= HEAVY_PACKAGE_WARNING_BYTES || heavyFileNames.length > 0,
    heavyFileNames,
  };
}

const ALLOWED_EXTENSIONS = new Set([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'docx',
  'xlsx',
  'pptx',
]);

const getImageDimensions = (
  file: File
): Promise<{ width: number; height: number } | null> => {
  return new Promise((resolve) => {
    if (!file.type.startsWith('image/')) {
      resolve(null);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dims = { width: img.naturalWidth, height: img.naturalHeight };
      URL.revokeObjectURL(url);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
};

export async function validateSelectedFiles(
  incoming: File[],
  existing: UploadedFileItem[]
): Promise<FileValidationReport> {
  const acceptedFiles: File[] = [];
  const rejectedMessages: string[] = [];
  const qualityWarnings: FileQualityWarning[] = [];

  const existingKeys = new Set(
    existing.map(
      (item) => `${item.file.name.trim().toLowerCase()}::${item.file.size}`
    )
  );
  const batchKeys = new Set<string>();

  for (const file of incoming) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const key = `${file.name.trim().toLowerCase()}::${file.size}`;

    if (file.size === 0) {
      rejectedMessages.push(
        `"${file.name}" está vacío (0 KB) y fue omitido.`
      );
      continue;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      rejectedMessages.push(
        `"${file.name}" supera el límite de 18 MB (${(
          file.size /
          (1024 * 1024)
        ).toFixed(1)} MB). Comprímelo antes de cargarlo.`
      );
      continue;
    }

    if (ext && !ALLOWED_EXTENSIONS.has(ext) && !file.type.startsWith('image/')) {
      rejectedMessages.push(
        `"${file.name}" tiene un formato no soportado (.${ext}). Usa PDF, imagen, DOCX, XLSX o PPTX.`
      );
      continue;
    }

    if (existingKeys.has(key) || batchKeys.has(key)) {
      rejectedMessages.push(
        `"${file.name}" ya estaba cargado (archivo duplicado omitido).`
      );
      continue;
    }

    batchKeys.add(key);

    // Check low-resolution image scans that could degrade OCR reliability
    if (file.type.startsWith('image/')) {
      const dims = await getImageDimensions(file);
      if (!dims) {
        rejectedMessages.push(
          `"${file.name}" no pudo abrirse como imagen válida (archivo posiblemente dañado).`
        );
        continue;
      }
      if (
        dims.width < MIN_IMAGE_DIMENSION_PX ||
        dims.height < MIN_IMAGE_DIMENSION_PX
      ) {
        qualityWarnings.push({
          fileName: file.name,
          reason: `Resolución baja (${dims.width}×${dims.height}px): los textos o fechas podrían leerse borrosos; verifica manualmente el resultado.`,
        });
      }
    } else if (ext === 'pdf' && file.size < 4 * 1024) {
      qualityWarnings.push({
        fileName: file.name,
        reason:
          'Archivo PDF muy pequeño (< 4 KB): confirma que contenga páginas legibles antes de emitir concepto.',
      });
    }

    acceptedFiles.push(file);
  }

  return { acceptedFiles, rejectedMessages, qualityWarnings };
}

export interface ProfileLevelMismatch {
  suggestedLevel: ProgramLevel;
  suggestedLabel: string;
  reason: string;
}

/**
 * Inspects the pasted curriculum profile text and warns if it clearly conflicts
 * with the selected ProgramLevel dropdown before submitting to Gemini.
 */
export function detectProfileLevelMismatch(
  profileText: string,
  selectedLevel: ProgramLevel
): ProfileLevelMismatch | null {
  const text = (profileText || '').trim();
  if (text.length < 25) return null;

  const norm = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const looksComplementaria =
    /formacion complementaria|acciones de formacion complementaria|curso corto|cursos cortos|duracion maxima\s*:?\s*\d{1,3}\s*horas/.test(
      norm
    );
  const looksEspecializacion = /especializacion tecnologica/.test(norm);
  const looksTecnologo =
    /programa\s*:?\s*tecnologo|nivel\s*:?\s*tecnologo|nivel tecnologico|titulacion tecnologo/.test(
      norm
    );
  const looksTecnico =
    /programa\s*:?\s*tecnico(\s+laboral|\s+profesional|\s+en)|nivel\s*:?\s*tecnico/.test(
      norm
    );
  const looksAuxiliar =
    /programa\s*:?\s*(auxiliar|operario)\s+en|nivel\s*:?\s*(auxiliar|operario)/.test(
      norm
    );

  let detected: ProgramLevel | null = null;
  let reason = '';

  if (looksComplementaria) {
    detected = 'formacion_complementaria';
    reason =
      'El perfil pegado menciona "Formación Complementaria / Curso Corto" (se valida por Alternativas 1 y 2 del Perfil Técnico, sin restricción de título superior de Tecnólogo).';
  } else if (looksEspecializacion) {
    detected = 'especializacion_tecnologica';
    reason =
      'El perfil pegado corresponde a una "Especialización Tecnológica".';
  } else if (looksTecnologo) {
    detected = 'tecnologo';
    reason =
      'El perfil pegado corresponde a un programa de nivel "Tecnólogo" (Circular 216 Lit. c exige título superior al nivel tecnológico).';
  } else if (looksTecnico) {
    detected = 'tecnico';
    reason = 'El perfil pegado menciona un programa de nivel "Técnico".';
  } else if (looksAuxiliar) {
    detected = 'auxiliar_operario';
    reason = 'El perfil pegado menciona un programa de nivel "Auxiliar / Operario".';
  }

  if (!detected || detected === selectedLevel) return null;

  return {
    suggestedLevel: detected,
    suggestedLabel: PROGRAM_LEVEL_LABELS[detected] || detected,
    reason,
  };
}
