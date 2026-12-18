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
 * Detects an explicit SENA program-level declaration ("Nivel formativo a orientar",
 * e.g. item 1.7 "Título o certificado que obtendrá") without confusing candidate
 * qualifications in item 4.8 ("4.8.1 Requisitos Académicos" / "4.8.2 Experiencia
 * laboral y/o especialización") with the training level of the program.
 */
function detectExplicitProgramLevelFromHeader(
  normHeader: string
): ProgramLevel | null {
  // 1. Explicit SENA item 1.7 / "Nivel del Programa" / "Nivel: Titulado - ..." declarations
  const explicitLevelMatch = normHeader.match(
    /(?:1\.7\s*titulo(?:\s*o\s*certificado)?\s*que\s*obtendra|nivel\s+formativo(?:\s+del\s+programa)?(?:\s*\(item\s*1\.7\))?|nivel\s+del\s+programa(?:\s*\(item\s*1\.7\))?|nivel\s+de\s+formacion|nivel)\s*[:\-]\s*(?:titulado\s*[\-–—:]\s*)?([a-z\s\/]{3,45})/
  );

  if (explicitLevelMatch) {
    const val = explicitLevelMatch[1].trim();
    if (/formacion\s+complementaria|curso\s+corto|complementaria/.test(val)) {
      return 'formacion_complementaria';
    }
    if (/especializacion\s+tecnologica/.test(val)) {
      return 'especializacion_tecnologica';
    }
    if (/tecnologo|tecnologico/.test(val)) {
      return 'tecnologo';
    }
    if (/tecnico/.test(val)) {
      return 'tecnico';
    }
    if (/auxiliar|operario/.test(val)) {
      return 'auxiliar_operario';
    }
  }

  // 2. Explicit "Programa de formación (a orientar): <Nivel> ..." declaration
  const programLineMatch = normHeader.match(
    /programa(?:\s+de\s+formacion)?(?:\s+a\s+orientar)?\s*[:\-]\s*([^\n|]{3,100})/
  );
  if (programLineMatch) {
    const val = programLineMatch[1].trim();
    if (/formacion\s+complementaria|curso\s+corto/.test(val)) {
      return 'formacion_complementaria';
    }
    if (/^especializacion\s+tecnologica\b/.test(val)) {
      return 'especializacion_tecnologica';
    }
    if (/^tecnologo\b/.test(val)) {
      return 'tecnologo';
    }
    if (/^tecnico(?:\s+laboral|\s+profesional|\s+en)?\b/.test(val)) {
      return 'tecnico';
    }
    if (/^(?:auxiliar|operario)\b/.test(val)) {
      return 'auxiliar_operario';
    }
  }

  return null;
}

/**
 * Inspects the pasted curriculum profile text and warns ONLY if the program's
 * training level ("Nivel formativo a orientar", item 1.7) clearly conflicts
 * with the selected ProgramLevel dropdown before submitting to Gemini.
 * Never triggers on candidate degree or specialization requirements in item 4.8.
 */
export function detectProfileLevelMismatch(
  profileText: string,
  selectedLevel: ProgramLevel
): ProfileLevelMismatch | null {
  const text = (profileText || '').trim();
  if (text.length < 25) return null;

  const normFull = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  // Isolate the program header portion before section 4.8 (Instructor Profile requirements)
  // so candidate requirements ("título de tecnólogo", "experiencia laboral y/o especialización",
  // "con especialización tecnológica") are never misread as the program's training level.
  const section48CutIndex = normFull.search(
    /\b4\.8(?:\.\d)?\b|perfil\s+(?:academico\s+)?del\s+instructor|requisitos\s+academicos|experiencia\s+laboral\s+y\/o\s+especializacion|\balternativa\s*1\b/
  );
  const normHeader =
    section48CutIndex > 0
      ? normFull.slice(0, Math.min(section48CutIndex, 700))
      : normFull.slice(0, 450);

  let detected = detectExplicitProgramLevelFromHeader(normHeader);

  // Fallback only inside the header zone with strict program-level phrasing
  if (!detected) {
    if (
      /formacion\s+complementaria|acciones\s+de\s+formacion\s+complementaria|curso\s+corto|cursos\s+cortos/.test(
        normHeader
      )
    ) {
      detected = 'formacion_complementaria';
    } else if (
      /(?:programa(?:\s+de\s+formacion)?|titulacion|titulo\s+que\s+obtendra)[^.\n]{0,40}especializacion\s+tecnologica/.test(
        normHeader
      )
    ) {
      detected = 'especializacion_tecnologica';
    } else if (
      /(?:programa(?:\s+de\s+formacion)?|titulacion|titulo\s+que\s+obtendra)[^.\n]{0,40}tecnologo|nivel\s+tecnologico/.test(
        normHeader
      )
    ) {
      detected = 'tecnologo';
    } else if (
      /(?:programa(?:\s+de\s+formacion)?|titulacion|titulo\s+que\s+obtendra)[^.\n]{0,40}tecnico(?:\s+laboral|\s+profesional|\s+en)?\b/.test(
        normHeader
      )
    ) {
      detected = 'tecnico';
    } else if (
      /(?:programa(?:\s+de\s+formacion)?|titulacion|titulo\s+que\s+obtendra)[^.\n]{0,40}(?:auxiliar|operario)\b/.test(
        normHeader
      )
    ) {
      detected = 'auxiliar_operario';
    }
  }

  if (!detected || detected === selectedLevel) return null;

  const reasonByLevel: Record<ProgramLevel, string> = {
    formacion_complementaria:
      'El encabezado del perfil indica un programa de "Formación Complementaria / Curso Corto" (se valida por Alternativas 1 y 2 del Perfil Técnico, sin restricción de título superior de Tecnólogo).',
    especializacion_tecnologica:
      'El encabezado del diseño curricular (ítem 1.7) indica un programa de "Especialización Tecnológica".',
    tecnologo:
      'El encabezado del diseño curricular (ítem 1.7) indica un programa de nivel "Tecnólogo" (Circular 216 Lit. c exige título superior al nivel tecnológico).',
    tecnico:
      'El encabezado del diseño curricular (ítem 1.7) indica un programa de nivel "Técnico".',
    auxiliar_operario:
      'El encabezado del diseño curricular (ítem 1.7) indica un programa de nivel "Auxiliar / Operario".',
  };

  return {
    suggestedLevel: detected,
    suggestedLabel: PROGRAM_LEVEL_LABELS[detected] || detected,
    reason: reasonByLevel[detected],
  };
}
