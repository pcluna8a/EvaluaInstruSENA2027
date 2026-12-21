import * as XLSX from 'xlsx';
import {
  CONTRACT_MODALITIES_2027,
  PROGRAM_LEVEL_LABELS,
} from '../data/normativa2027';
import {
  getSpreadsheetMetadata,
  googleApiFetch,
  moveFileIntoFolder,
} from './googleSheetsService';
import type {
  CandidateProfile,
  CorroborationLogEntry,
  EducationItem,
  EvaluationResult,
  EvaluatorIdentity,
  ExperienceItem,
} from '../types';
import {
  deduplicateEducationItems,
  deduplicateExperienceCollections,
} from '../utils/experienceDeduplicator';
import {
  calculateNetDuration,
  resolveQualifyingTitleCutoff,
} from '../utils/deterministicExperienceEngine';

export interface CandidateValidationSheetInput {
  candidate: CandidateProfile;
  result: EvaluationResult;
  profileText: string;
  evaluatorIdentity: EvaluatorIdentity;
  corroborationLogs?: CorroborationLogEntry[];
  evaluationDate?: Date;
}

export interface CandidateSheetExportResult {
  spreadsheetId: string;
  spreadsheetTitle: string;
  tabTitle: string;
  sheetId: number;
  tabUrl: string;
  summaryAppended: boolean;
}

interface RgbColor {
  red: number;
  green: number;
  blue: number;
}

const rgb = (hex: string): RgbColor => {
  const clean = hex.replace('#', '');
  return {
    red: parseInt(clean.slice(0, 2), 16) / 255,
    green: parseInt(clean.slice(2, 4), 16) / 255,
    blue: parseInt(clean.slice(4, 6), 16) / 255,
  };
};

// Exact palette mirrored from "Formato Validación HV.xlsx" (pestaña Yenifer andrea Lara Mosquera)
const SENA_COLORS = {
  headerDarkGreen: rgb('#548235'),
  subBannerGreen: rgb('#70AD47'),
  labelLightGreen: rgb('#A9D08E'),
  evaluatorYellow: rgb('#FFFF00'),
  nameCream: rgb('#FFF2CC'),
  cumpleBg: rgb('#D9EAD3'),
  cumpleText: rgb('#1E5C00'),
  noCumpleBg: rgb('#F4CCCC'),
  noCumpleText: rgb('#990000'),
  neutralStatusBg: rgb('#EDEDED'),
  neutralStatusText: rgb('#374151'),
  tableHeaderGray: rgb('#F2F2F2'),
  subtitleTint: rgb('#E2EFDA'),
  white: rgb('#FFFFFF'),
  black: rgb('#111827'),
  senaLogoGreen: rgb('#39A900'),
  borderDark: rgb('#595959'),
  borderLight: rgb('#BFBFBF'),
};

const PRIORITY_TIER_TEXT: Record<string, string> = {
  G1_PROTECCION_CONSTITUCIONAL:
    'g.1 Protección Constitucional Especial (Contratado 2026)',
  G2_CURVA_APRENDIZAJE: 'g.2 Curva de Aprendizaje (> 10 años experiencia SENA)',
  G3_CRITERIOS_OBJETIVOS:
    'g.3 Criterios Objetivos (Dirección de Formación Profesional)',
};

export const OFFICIAL_HV_SECTIONS = [
  '2. REQUISITOS ACADEMICOS',
  '2.1 EXPERIENCIA LABORAL EN EL AREA - PROFESIONAL - LABORAL - DOCENTE - INSTRUCTOR SENA (MINIMA REQUERIDA EN EL PERFIL)',
  '3. PROTECCIÓN CONSTITUCIONAL, SIEMPRE Y CUANDO EXISTA LA NECESIDAD CONTRACTUAL DEFINIDA EN EL RESPECTIVO PLAN DE CONTRATACIÓN',
  '4. EXPERIENCIA LABORAL EN EL AREA - PROFESIONAL ADICIONAL (NO REPETIR EXPERIENCIAS REGISTRADAS EN EL PERFIL MÍNIMO REQUERIDO)',
  '4.1 EXPERIENCIA DOCENTE HORAS CÁTEDRA',
  '5. EXPERIENCIA LABORAL EN EL AREA - PROFESIONAL ESPECIFICA CON RESPECTO A CONOCIMIENTOS Y/O HABILIDADES ESPECIFICAS (NO REPETIR EXPERIENCIAS REGISTRADAS EN EL PERFIL MÍNIMO REQUERIDO O DEL CRITERIO 4)',
  '6. EXPERIENCIA INSTRUCTOR SENA (NO REPETIR EXPERIENCIAS REGISTRADAS EN EL PERFIL MÍNIMO REQUERIDO)',
  '7. GRADO DE SATISFACCIÓN REPORTADO EN EL INFORME FINAL DE SUPERVISIÓN COMO EXCELENTE O BUENO EN LA EJECUCIÓN CONTRACTUAL DE LA VIGENCIA 2024',
  'CERTIFICACIONES DE COMPETENCIA',
] as const;

export function formatColombiaDate(date: Date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Sanitizes a candidate name into a valid Google Sheets / Excel tab title (max 95 chars, no []:*?/\).
 */
export function sanitizeTabTitle(rawName: string, fallback = 'Aspirante SENA'): string {
  const cleaned = (rawName || '')
    .replace(/[\[\]\:\*\?\/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || fallback;
  return base.slice(0, 95);
}

/**
 * Deduplicates a tab title against existing tabs in a spreadsheet (e.g., "Nombre (2)").
 */
export function resolveUniqueTabTitle(
  desiredTitle: string,
  existingTitles: string[]
): string {
  const base = sanitizeTabTitle(desiredTitle);
  const existingSet = new Set(existingTitles.map((t) => t.trim().toLowerCase()));
  if (!existingSet.has(base.toLowerCase())) {
    return base;
  }
  let counter = 2;
  while (counter < 99) {
    const suffix = ` (${counter})`;
    const candidate = `${base.slice(0, 95 - suffix.length)}${suffix}`;
    if (!existingSet.has(candidate.toLowerCase())) {
      return candidate;
    }
    counter += 1;
  }
  return `${base.slice(0, 82)} (${Date.now().toString().slice(-5)})`;
}

function quoteSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

function normalizeMatchText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function deriveProfileProgramName(
  profileText: string,
  programLevel: CandidateProfile['programLevel']
): string {
  const clean = (profileText || '').trim();
  if (!clean) {
    return PROGRAM_LEVEL_LABELS[programLevel] || 'Perfil Instructor SENA 2027';
  }
  const progMatch = clean.match(
    /(?:programa(?:\s+de\s+formaci[oó]n)?|denominaci[oó]n(?:\s+del\s+programa)?|perfil(?:\s+t[eé]cnico)?)\s*[:\-]\s*([^\n.;]{4,110})/i
  );
  if (progMatch && progMatch[1]) {
    return progMatch[1].trim();
  }
  const firstLine = clean
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 3);
  return (firstLine || PROGRAM_LEVEL_LABELS[programLevel]).slice(0, 110);
}

function mapRevisionStatus(item: {
  authenticityStatus?: string;
  meetsProfileRequirement?: boolean;
}): string {
  if (item.authenticityStatus === 'ALERTA_AUTENTICIDAD') {
    return 'ALERTA AUTENTICIDAD';
  }
  if (item.authenticityStatus === 'REQUIERE_CORROBORACIÓN') {
    return 'CORROBORAR (DIR. 022)';
  }
  if (item.meetsProfileRequirement === false) {
    return 'NO PERTINENTE';
  }
  return 'VALIDADA';
}

function mapEducationTypeLabel(item: EducationItem): string {
  if (item.academicLevel && item.academicLevel.trim()) {
    return item.academicLevel.trim().toUpperCase();
  }
  const titleUpper = `${item.title || ''} ${item.educationCategory || ''}`.toUpperCase();
  if (/DOCTOR|PH\.?D/.test(titleUpper)) return 'DOCTORADO';
  if (/MAGISTER|MAESTR[IÍ]A|MASTER/.test(titleUpper)) return 'MAESTRÍA';
  if (/ESPECIALIZ/.test(titleUpper)) return 'ESPECIALIZACIÓN';
  if (/TECN[OÓ]LOG/.test(titleUpper)) return 'TECNÓLOGO';
  if (/T[EÉ]CNIC/.test(titleUpper)) return 'TÉCNICO';
  if (item.educationCategory === 'Educación para el Trabajo (ETDH)') return 'ETDH';
  if (item.educationCategory === 'Educación Informal') return 'FORMACIÓN COMPLEMENTARIA';
  return 'PROFESIONAL';
}

function isProfessionalCardItem(item: EducationItem): boolean {
  if (item.type === 'Tarjeta') return true;
  const combined = `${item.title || ''} ${item.academicLevel || ''}`.toUpperCase();
  return /TARJETA\s+PROFESIONAL|MATR[IÍ]CULA\s+PROFESIONAL|REGISTRO\s+PROFESIONAL|COPNIA|CONALTEL|RETHUS|JCC/.test(
    combined
  );
}

/**
 * Identifies TIC / vendor / competency certifications for the final "CERTIFICACIONES DE COMPETENCIA"
 * section (IBM, Microsoft, Java, Oracle, HTML, AWS, Cisco, Norma de Competencia Laboral, etc.).
 */
function isCompetencyOrTicCertification(item: EducationItem): boolean {
  if (isProfessionalCardItem(item)) return false;
  const combined = normalizeMatchText(
    `${item.title || ''} ${item.institution || ''} ${item.issuingEntity || ''} ${item.academicLevel || ''} ${item.educationCategory || ''}`
  );

  // Formal university undergraduate / graduate degrees belong to section 2, never TIC certifications
  if (
    item.educationCategory === 'Educación Formal' &&
    /(profesional|pregrado|tecnolog|tecnico profesional|especializacion|maestria|magister|doctorado|licenciad|ingenier|administrador|contador)/.test(
      combined
    ) &&
    !/(certificacion de competencia|norma de competencia|microsoft|oracle|ibm|cisco|aws|azure|java|html)/.test(
      combined
    )
  ) {
    return false;
  }

  const ticVendorOrCompetencyPattern =
    /\b(ibm|microsoft|java|oracle|html|css|javascript|python|aws|amazon web services|azure|google cloud|cisco|ccna|ccnp|linux|red hat|sap|scrum|pmi|itil|fortinet|vmware|autocad|solidworks|revit|adobe|power\s*bi|sql|excel\s+avanzado|ofimatica|herramientas\s+tic|tecnologias\s+de\s+informacion|competencia\s+laboral|norma\s+de\s+competencia|certificacion\s+de\s+competencia|inteligencia\s+artificial|ciberseguridad|marketing\s+digital|big\s+data|datos|cloud)\b/;

  if (ticVendorOrCompetencyPattern.test(combined)) {
    return true;
  }

  if (
    item.type === 'Certificacion' &&
    item.educationCategory === 'Educación Informal'
  ) {
    return true;
  }

  return false;
}

function isPostgraduateOrAdditionalEducation(item: EducationItem): boolean {
  if (isProfessionalCardItem(item) || isCompetencyOrTicCertification(item)) {
    return false;
  }
  const combined = `${item.academicLevel || ''} ${item.title || ''} ${item.educationCategory || ''}`.toUpperCase();
  if (
    item.educationCategory === 'Educación Informal' ||
    item.educationCategory === 'Educación para el Trabajo (ETDH)'
  ) {
    return true;
  }
  return /MAGISTER|MAESTR[IÍ]A|MASTER|ESPECIALIZ|DOCTOR|PH\.?D|DIPLOMADO|CURSO|SEMINARIO/.test(
    combined
  );
}

function splitEducationSections(items: EducationItem[]): {
  primaryFormal: EducationItem[];
  additionalFormation: EducationItem[];
  professionalCards: EducationItem[];
  competencyCertifications: EducationItem[];
} {
  const professionalCards: EducationItem[] = [];
  const competencyCertifications: EducationItem[] = [];
  const primaryFormal: EducationItem[] = [];
  const additionalFormation: EducationItem[] = [];

  for (const item of items || []) {
    if (isProfessionalCardItem(item)) {
      professionalCards.push(item);
    } else if (isCompetencyOrTicCertification(item)) {
      competencyCertifications.push(item);
    } else if (isPostgraduateOrAdditionalEducation(item)) {
      additionalFormation.push(item);
    } else {
      primaryFormal.push(item);
    }
  }

  // If the candidate only has postgraduate items and zero primary formal items, promote the first formal degree
  if (primaryFormal.length === 0 && additionalFormation.length > 0) {
    const firstFormalIdx = additionalFormation.findIndex(
      (i) =>
        i.educationCategory === 'Educación Formal' ||
        i.type === 'Diploma' ||
        i.type === 'Acta'
    );
    if (firstFormalIdx >= 0) {
      primaryFormal.push(additionalFormation.splice(firstFormalIdx, 1)[0]);
    }
  }

  return {
    primaryFormal,
    additionalFormation,
    professionalCards,
    competencyCertifications,
  };
}

export interface AllocatedExperienceBuckets {
  sec21MinimumRequired: ExperienceItem[];
  sec4AdditionalArea: ExperienceItem[];
  sec41DocenteHorasCatedra: ExperienceItem[];
  sec5SpecificSkills: ExperienceItem[];
  sec6InstructorSena: ExperienceItem[];
  excludedPreGraduation: ExperienceItem[];
  requiredLaborMonthsDetected: number;
  requiredTeachingMonthsDetected: number;
}

function parseMinimumExperienceRequirements(profileText: string): {
  requiredLaborMonths: number;
  requiredTeachingMonths: number;
} {
  const norm = normalizeMatchText(profileText);

  let requiredLaborMonths = 0;
  let requiredTeachingMonths = 0;

  // Match patterns like "12 meses de experiencia relacionada", "dieciocho (18) meses ... laboral/ventas"
  const teachingMatch =
    norm.match(/(\d{1,3})\s*\)?\s*meses[^.\n;]{0,65}(?:docen|formaci[oó]n|pedag[oó]g|ense[ñn]anza|instructor)/) ||
    norm.match(/(?:docen|formaci[oó]n\s+profesional)[^.\n;]{0,45}(\d{1,3})\s*\)?\s*meses/);
  if (teachingMatch) {
    requiredTeachingMonths = Math.min(60, Math.max(0, Number(teachingMatch[1]) || 0));
  }

  const laborMatch =
    norm.match(/(\d{1,3})\s*\)?\s*meses[^.\n;]{0,65}(?:laboral|profesional|ejercicio|relacionada\s+con\s+el\s+ejercicio|espec[ií]fica|t[eé]cnica)/) ||
    norm.match(/(?:experiencia\s+laboral|experiencia\s+profesional)[^.\n;]{0,45}(\d{1,3})\s*\)?\s*meses/);
  if (laborMatch) {
    requiredLaborMonths = Math.min(60, Math.max(0, Number(laborMatch[1]) || 0));
  }

  // Fallback: detect total months like "24 meses de experiencia" -> split 12 laboral + 12 docente
  if (requiredLaborMonths === 0 && requiredTeachingMonths === 0) {
    const totalMatch = norm.match(/(\d{1,3})\s*\)?\s*meses\s+de\s+experiencia/);
    const totalMonths = totalMatch ? Math.min(60, Number(totalMatch[1]) || 24) : 24;
    requiredTeachingMonths = Math.min(12, Math.floor(totalMonths / 2));
    requiredLaborMonths = Math.max(6, totalMonths - requiredTeachingMonths);
  }

  return { requiredLaborMonths, requiredTeachingMonths };
}

function isSenaExpItem(exp: ExperienceItem): boolean {
  if (exp.isSenaExperience) return true;
  const txt = normalizeMatchText(`${exp.company || ''} ${exp.issuingEntity || ''} ${exp.role || ''}`);
  return /\bsena\b|servicio nacional de aprendizaje/.test(txt);
}

function isHorasCatedraExpItem(exp: ExperienceItem): boolean {
  const txt = normalizeMatchText(`${exp.role || ''} ${exp.description || ''} ${exp.evidenceQuote || ''}`);
  return /hora[s]?\s+catedra|catedratic|hora\s+clase|docente\s+de\s+catedra|catedra/.test(txt);
}

function extractProfileSkillKeywords(profileText: string): string[] {
  const stopWords = new Set([
    'alternativa', 'titulo', 'profesional', 'tecnologo', 'tecnico', 'nucleo',
    'basico', 'conocimiento', 'experiencia', 'relacionada', 'meses', 'docencia',
    'programa', 'formacion', 'perfil', 'instructor', 'requisitos', 'minimo',
    'minima', 'entidades', 'certificada', 'sena', 'competencias', 'habilidades',
    'ejercicio', 'distribuida', 'afines', 'areas', 'para', 'como', 'este', 'esta',
    'estos', 'estas', 'sobre', 'deben', 'estar', 'asociados', 'citan', 'obtenidos',
  ]);
  const words = normalizeMatchText(profileText)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 5 && !stopWords.has(w) && !/^\d+$/.test(w));
  return Array.from(new Set(words)).slice(0, 24);
}

function sumExpMonthsDays(items: ExperienceItem[]): { months: number; days: number } {
  let totalDays = 0;
  for (const item of items) {
    totalDays += Math.max(0, Math.floor(item.durationMonths || 0)) * 30;
    totalDays += Math.max(0, Math.floor(item.durationDays || 0));
  }
  return {
    months: Math.floor(totalDays / 30),
    days: totalDays % 30,
  };
}

/**
 * Distributes all verified experience entries across official SENA sections:
 *  - 2.1 Minimum Required Experience in the Profile
 *  - 4. Additional Professional/Area Experience (NO DUPLICATES from 2.1)
 *  - 4.1 Teaching Experience - Horas Cátedra (NO DUPLICATES)
 *  - 5. Specific Knowledge/Skills Experience (NO DUPLICATES from 2.1 or 4)
 *  - 6. Instructor SENA Experience (NO DUPLICATES from 2.1)
 * Every single ExperienceItem appears in AT MOST ONE section.
 */
export function allocateExperiencesWithoutRepetition(
  profileText: string,
  professionalExperience: ExperienceItem[],
  teachingExperience: ExperienceItem[]
): AllocatedExperienceBuckets {
  const { requiredLaborMonths, requiredTeachingMonths } =
    parseMinimumExperienceRequirements(profileText);

  const isExcludedPreGraduation = (item: ExperienceItem): boolean =>
    Boolean(
      item.preGraduationExcluded ||
        ((item.durationMonths || 0) === 0 &&
          (item.durationDays || 0) === 0 &&
          (item.preGraduationDaysDiscounted || 0) > 0)
    );

  const excludedPreGraduation: ExperienceItem[] = [];
  const profList: Array<{ key: string; item: ExperienceItem }> = [];
  const teachList: Array<{ key: string; item: ExperienceItem }> = [];

  (professionalExperience || []).forEach((item, idx) => {
    if (isExcludedPreGraduation(item)) {
      excludedPreGraduation.push(item);
    } else {
      profList.push({ key: `prof-${idx}`, item });
    }
  });
  (teachingExperience || []).forEach((item, idx) => {
    if (isExcludedPreGraduation(item)) {
      excludedPreGraduation.push(item);
    } else {
      teachList.push({ key: `teach-${idx}`, item });
    }
  });

  const usedKeys = new Set<string>();
  const sec21MinimumRequired: ExperienceItem[] = [];
  const sec4AdditionalArea: ExperienceItem[] = [];
  const sec41DocenteHorasCatedra: ExperienceItem[] = [];
  const sec5SpecificSkills: ExperienceItem[] = [];
  const sec6InstructorSena: ExperienceItem[] = [];

  // Step 1: Fill Section 2.1 (Minimum Required Profile Experience)
  // Prefer non-SENA experiences first for minimum requirement so SENA experience can score in Section 6 if surplus exists
  const sortedProfForMin = [...profList].sort((a, b) => {
    const aSena = isSenaExpItem(a.item) ? 1 : 0;
    const bSena = isSenaExpItem(b.item) ? 1 : 0;
    return aSena - bSena;
  });
  let accLaborDays = 0;
  const targetLaborDays = requiredLaborMonths * 30;
  for (const entry of sortedProfForMin) {
    if (targetLaborDays > 0 && accLaborDays >= targetLaborDays) break;
    usedKeys.add(entry.key);
    sec21MinimumRequired.push(entry.item);
    accLaborDays +=
      Math.max(0, entry.item.durationMonths || 0) * 30 +
      Math.max(0, entry.item.durationDays || 0);
  }

  const sortedTeachForMin = [...teachList].sort((a, b) => {
    const aSena = isSenaExpItem(a.item) ? 1 : 0;
    const bSena = isSenaExpItem(b.item) ? 1 : 0;
    const aCat = isHorasCatedraExpItem(a.item) ? 1 : 0;
    const bCat = isHorasCatedraExpItem(b.item) ? 1 : 0;
    return aSena + aCat - (bSena + bCat);
  });
  let accTeachDays = 0;
  const targetTeachDays = requiredTeachingMonths * 30;
  for (const entry of sortedTeachForMin) {
    if (targetTeachDays > 0 && accTeachDays >= targetTeachDays) break;
    usedKeys.add(entry.key);
    sec21MinimumRequired.push(entry.item);
    accTeachDays +=
      Math.max(0, entry.item.durationMonths || 0) * 30 +
      Math.max(0, entry.item.durationDays || 0);
  }

  // Step 2: Section 4.1 — Remaining unused teaching experiences that are Horas Cátedra
  for (const entry of teachList) {
    if (usedKeys.has(entry.key)) continue;
    if (isHorasCatedraExpItem(entry.item)) {
      usedKeys.add(entry.key);
      sec41DocenteHorasCatedra.push(entry.item);
    }
  }

  // Step 3: Section 6 — Remaining unused Instructor SENA experiences (never repeating 2.1)
  for (const entry of [...teachList, ...profList]) {
    if (usedKeys.has(entry.key)) continue;
    if (isSenaExpItem(entry.item)) {
      usedKeys.add(entry.key);
      sec6InstructorSena.push(entry.item);
    }
  }

  // Step 4: Split remaining unused non-SENA experiences cleanly between
  // Section 5 (Specific knowledge/skills match) and Section 4 (Additional Area/Professional) — NO DUPLICATES!
  const skillKeywords = extractProfileSkillKeywords(profileText);
  const remainingEntries = [...profList, ...teachList].filter(
    (entry) => !usedKeys.has(entry.key)
  );

  for (const entry of remainingEntries) {
    usedKeys.add(entry.key);
    const expText = normalizeMatchText(
      `${entry.item.role || ''} ${entry.item.description || ''} ${entry.item.company || ''}`
    );
    const matchedKeywords = skillKeywords.filter((kw) => expText.includes(kw));
    if (matchedKeywords.length >= 2) {
      sec5SpecificSkills.push(entry.item);
    } else {
      sec4AdditionalArea.push(entry.item);
    }
  }

  return {
    sec21MinimumRequired,
    sec4AdditionalArea,
    sec41DocenteHorasCatedra,
    sec5SpecificSkills,
    sec6InstructorSena,
    excludedPreGraduation,
    requiredLaborMonthsDetected: requiredLaborMonths,
    requiredTeachingMonthsDetected: requiredTeachingMonths,
  };
}

function detectSupervision2024Status(
  result: EvaluationResult
): {
  statusLabel: string;
  isPositive: boolean;
  entity: string;
  contractInfo: string;
  rating: string;
  revision: string;
  notes: string;
} {
  const allTexts = [
    result.reasoning || '',
    ...(result.teachingExperience || []).map(
      (e) => `${e.company} ${e.role} ${e.startDate} ${e.endDate} ${e.description} ${e.evidenceQuote || ''}`
    ),
    ...(result.professionalExperience || []).map(
      (e) => `${e.company} ${e.role} ${e.startDate} ${e.endDate} ${e.description} ${e.evidenceQuote || ''}`
    ),
    ...(result.educationAnalysis || []).map(
      (e) => `${e.title} ${e.institution} ${e.date} ${e.evidenceQuote || ''}`
    ),
  ].join('\n');

  const normAll = normalizeMatchText(allTexts);
  const hasSupervisionEvidence =
    /(informe\s+final\s+de\s+supervision|grado\s+de\s+satisfaccion|evaluacion\s+de\s+desempeno|supervision\s+contractual)/.test(
      normAll
    );
  const hasExcelente = /\bexcelente\b/.test(normAll);
  const hasBueno = /\bbueno\b|\bbuena\b/.test(normAll);

  const sena2024Exp = [
    ...(result.teachingExperience || []),
    ...(result.professionalExperience || []),
  ].find(
    (e) =>
      isSenaExpItem(e) &&
      (`${e.startDate || ''} ${e.endDate || ''}`.includes('2024') ||
        (e.description || '').includes('2024'))
  );

  if (hasSupervisionEvidence && (hasExcelente || hasBueno)) {
    return {
      statusLabel: 'CUMPLE',
      isPositive: true,
      entity: sena2024Exp?.company?.toUpperCase() || 'SENA',
      contractInfo: sena2024Exp
        ? `${sena2024Exp.startDate || '2024'} a ${sena2024Exp.endDate || '2024'}`
        : 'Vigencia 2024',
      rating: hasExcelente ? 'EXCELENTE' : 'BUENO',
      revision: 'VALIDADA',
      notes: 'Informe final de supervisión / satisfacción detectado en expediente.',
    };
  }

  if (sena2024Exp) {
    return {
      statusLabel: 'POR VERIFICAR',
      isPositive: false,
      entity: (sena2024Exp.company || 'SENA').toUpperCase(),
      contractInfo: `${sena2024Exp.startDate || '2024'} a ${sena2024Exp.endDate || '2024'}`,
      rating: 'PENDIENTE VERIFICAR EN INFORME 2024',
      revision: 'VERIFICAR',
      notes:
        'Se detectó vinculación SENA en 2024; confirmar calificación (Excelente/Bueno) en Informe Final de Supervisión del Centro.',
    };
  }

  return {
    statusLabel: 'NO APLICA',
    isPositive: false,
    entity: 'NO APORTA / SIN EJECUCIÓN CONTRACTUAL SENA 2024 DETECTADA',
    contractInfo: '—',
    rating: 'NO REPORTADO',
    revision: 'NO APLICA',
    notes: 'Sin evidencia de informe final de supervisión vigencia 2024 en los soportes cargados.',
  };
}

function resolveSenaMonthsAndDays(result: EvaluationResult): {
  months: number;
  days: number;
  years: number;
} {
  const pc = result.preselectionCriteria;
  if (
    pc?.senaExperienceMonths !== undefined ||
    pc?.senaExperienceDays !== undefined
  ) {
    const months = Math.max(0, Math.floor(pc.senaExperienceMonths ?? 0));
    const days = Math.max(0, Math.floor(pc.senaExperienceDays ?? 0));
    return {
      months,
      days,
      years:
        pc.senaExperienceYears ??
        Math.round(((months * 30 + days) / 365.25) * 10) / 10,
    };
  }
  const approxDays = Math.max(
    0,
    Math.round((pc?.senaExperienceYears || 0) * 365.25)
  );
  return {
    months: Math.floor(approxDays / 30),
    days: approxDays % 30,
    years: pc?.senaExperienceYears || 0,
  };
}

function estimateWrappedRowHeight(
  text: string,
  charsPerLine: number,
  minHeight: number,
  maxHeight = 320
): number {
  if (!text) return minHeight;
  const paragraphs = text.split('\n');
  let lines = 0;
  for (const p of paragraphs) {
    lines += Math.max(1, Math.ceil(p.length / charsPerLine));
  }
  return Math.min(maxHeight, Math.max(minHeight, lines * 16 + 16));
}

export interface BuiltValidationSheetModel {
  values: string[][];
  summaryRow: string[];
  summaryHeaders: string[];
  allocation: AllocatedExperienceBuckets;
  competencyCertsCount: number;
  merges: Array<{
    startRow: number;
    endRow: number;
    startCol: number;
    endCol: number;
  }>;
  rowHeights: Array<{ rowIndex: number; pixelSize: number }>;
  cellStyles: Array<{
    startRow: number;
    endRow: number;
    startCol: number;
    endCol: number;
    bgColor?: RgbColor;
    textColor?: RgbColor;
    bold?: boolean;
    fontSize?: number;
    hAlign?: 'LEFT' | 'CENTER' | 'RIGHT';
    vAlign?: 'TOP' | 'MIDDLE' | 'BOTTOM';
    wrap?: boolean;
  }>;
  borderedRanges: Array<{
    startRow: number;
    endRow: number;
    startCol: number;
    endCol: number;
  }>;
}

export const SUMMARY_TAB_TITLE = 'CRITERIOS OBJETIVOS (RESUMEN)';

export const SUMMARY_TAB_HEADERS = [
  'FECHA EVALUACIÓN',
  'EVALUADOR',
  'CÓDIGO NECESIDAD',
  'CÉDULA',
  'NOMBRE ASPIRANTE',
  'NIVEL FORMATIVO',
  'MODALIDAD 2027',
  'CONCEPTO FINAL',
  'CAUSAL NO CUMPLE (LIT. f)',
  '3. PROTECCIÓN CONST.',
  '4. EXP. ADICIONAL (MESES)',
  '4.1 HORAS CÁTEDRA (MESES)',
  '5. EXP. ESPECÍFICA (MESES)',
  '6. EXP. SENA ADIC. (MESES)',
  'TOTAL SENA CURVA (MESES / DÍAS)',
  '7. SATISFACCIÓN 2024',
  'CERT. COMPETENCIA TIC',
  'PRELACIÓN 2027 (LIT. g)',
  'PESTAÑA DETALLE',
];

/**
 * Builds the exact 6-column (A..F) SENA "VERIFICACIÓN DE REQUISITOS - ASPIRANTES BANCO DE INSTRUCTORES SENA - 2027"
 * sheet values and Google Sheets API v4 formatting model mirroring "Formato Validación HV.xlsx"
 * (all official tabulated sections 1, 2, 2.1, 3, 4, 4.1, 5, 6, 7, and CERTIFICACIONES DE COMPETENCIA).
 */
export function buildCandidateValidationSheetModel(
  input: CandidateValidationSheetInput,
  resolvedTabTitle?: string
): BuiltValidationSheetModel {
  const {
    candidate,
    result,
    profileText,
    evaluatorIdentity,
    corroborationLogs = [],
    evaluationDate = new Date(),
  } = input;

  const dateStr = formatColombiaDate(evaluationDate);
  const evaluatorName = (evaluatorIdentity.name || 'EVALUADOR DESIGNADO')
    .trim()
    .toUpperCase();
  const evaluatorRole = (evaluatorIdentity.role || 'Evaluador designado').trim();
  const candidateName = (candidate.name || 'Aspirante sin nombre').trim();
  const candidateId = (candidate.documentId || 'Sin documento').trim();
  const needCode = (candidate.needCode || 'SIN-CODIGO').trim().toUpperCase();
  const programName = deriveProfileProgramName(profileText, candidate.programLevel);
  const levelLabel =
    PROGRAM_LEVEL_LABELS[candidate.programLevel] || candidate.programLevel;
  const modalityInfo = CONTRACT_MODALITIES_2027.find(
    (m) => m.id === candidate.contractModality
  );
  const modalityBoxText = `${levelLabel}\n${modalityInfo?.shortLabel || candidate.contractModality}`;

  const dedupEdu = deduplicateEducationItems(result.educationAnalysis || []);
  const dedupExp = deduplicateExperienceCollections(
    result.teachingExperience || [],
    result.professionalExperience || []
  );

  // Enforce post-graduation cutoff deterministically even on cached/pre-existing evaluation results
  const clonedTeaching = dedupExp.teachingExperience.map((item) => ({ ...item }));
  const clonedProfessional = dedupExp.professionalExperience.map((item) => ({ ...item }));
  const titleCutoff = resolveQualifyingTitleCutoff(dedupEdu.educationAnalysis);
  const cutoffOptions = titleCutoff
    ? {
        minQualifyingDateMs: titleCutoff.cutoffMs,
        qualifyingTitleDateLabel: titleCutoff.formattedDate,
        qualifyingTitleName: titleCutoff.title,
      }
    : undefined;

  const teachingAudit = calculateNetDuration(clonedTeaching, 'Experiencia Docente', cutoffOptions);
  const professionalAudit = calculateNetDuration(
    clonedProfessional,
    'Experiencia Laboral',
    cutoffOptions
  );
  const senaExpItems = [...clonedTeaching, ...clonedProfessional].filter((item) =>
    isSenaExpItem(item)
  );
  const senaAudit = calculateNetDuration(senaExpItems, 'Experiencia SENA', cutoffOptions);

  const {
    primaryFormal,
    additionalFormation,
    professionalCards,
    competencyCertifications,
  } = splitEducationSections(dedupEdu.educationAnalysis);

  const allocation = allocateExperiencesWithoutRepetition(
    profileText,
    clonedProfessional,
    clonedTeaching
  );

  const supervision2024 = detectSupervision2024Status(result);

  // Cross-check VRM requirements matrix so Section 2 (A8) and Section 2.1 (A23) stay 100% coherent with the App verdict
  const vrmRows = Array.isArray(result.vrmRequirementsMatrix) ? result.vrmRequirementsMatrix : [];
  const vrmAcademicRows = vrmRows.filter(
    (row) =>
      /educaci[oó]n\s*formal|formaci[oó]n\s*acad[eé]mica|t[ií]tulo|requisito.*acad[eé]mic/i.test(
        row.criterionArea || ''
      ) && !/informal|etdh/i.test(row.criterionArea || '')
  );
  const vrmAcademicExplicitPass =
    vrmAcademicRows.length > 0 && vrmAcademicRows.every((row) => row.status === 'CUMPLE');
  const vrmAcademicExplicitFail = vrmAcademicRows.some((row) => row.status === 'NO_CUMPLE');
  const vrmCardExplicitFail = vrmRows.some(
    (row) =>
      /tarjeta|matr[ií]cula|habilitaci[oó]n/i.test(row.criterionArea || '') &&
      row.status === 'NO_CUMPLE'
  );
  const vrmExpRows = vrmRows.filter((row) =>
    /experiencia\s*(laboral|profesional|docente|relacionada|m[ií]nima)|ruta\s*(sena|formativa)/i.test(
      row.criterionArea || ''
    )
  );
  const vrmExpExplicitFail = vrmExpRows.some(
    (row) => row.status === 'NO_CUMPLE' || row.status === 'PARCIAL'
  );

  // Official SENA causal codes:
  // C-02 = academic level inferior / fails tech higher-degree rule; C-06 = missing professional card
  // C-03 = insufficient / unrelated work or teaching experience (MUST NOT mark Section 2 academic as NO CUMPLE!)
  const hasQualifyingPrimaryDegree =
    primaryFormal.some((edu) => edu.meetsProfileRequirement === true) ||
    (primaryFormal.length > 0 && !primaryFormal.every((edu) => edu.meetsProfileRequirement === false));

  const academicCumple =
    result.concept === 'CUMPLE' ||
    (primaryFormal.length > 0 &&
      hasQualifyingPrimaryDegree &&
      (!result.technologicalLevelCheck?.applicable || result.technologicalLevelCheck.compliant) &&
      result.rejectionCausalCode !== 'C-02' &&
      result.rejectionCausalCode !== 'C-06' &&
      !vrmAcademicExplicitFail &&
      !vrmCardExplicitFail &&
      (vrmAcademicExplicitPass || result.rejectionCausalCode !== 'C-01'));

  const totalComputableExpDays = teachingAudit.totalDays + professionalAudit.totalDays;
  const sec21Computable = sumExpMonthsDays(allocation.sec21MinimumRequired);
  const hasPositiveSec21 = sec21Computable.months * 30 + sec21Computable.days > 0;

  const experienceMinCumple =
    (result.concept === 'CUMPLE' && totalComputableExpDays > 0) ||
    (allocation.sec21MinimumRequired.length > 0 &&
      hasPositiveSec21 &&
      totalComputableExpDays > 0 &&
      result.rejectionCausalCode !== 'C-03' &&
      result.rejectionCausalCode !== 'C-04' &&
      result.rejectionCausalCode !== 'C-01' &&
      !vrmExpExplicitFail);

  const hasConstProtection = Boolean(
    result.preselectionCriteria?.constitutionalProtection2026 ||
      candidate.specialProtectionClaimed
  );

  const sena =
    senaExpItems.length > 0
      ? {
          months: senaAudit.months,
          days: senaAudit.days,
          years: senaAudit.totalYears,
        }
      : resolveSenaMonthsAndDays(result);
  const hasValidSenaExperience =
    senaAudit.totalDays > 0 || (senaExpItems.length === 0 && Boolean(result.hasSenaExperience));

  const values: string[][] = [];
  const merges: BuiltValidationSheetModel['merges'] = [];
  const rowHeights: BuiltValidationSheetModel['rowHeights'] = [];
  const cellStyles: BuiltValidationSheetModel['cellStyles'] = [];
  const borderedRanges: BuiltValidationSheetModel['borderedRanges'] = [];

  const pushRow = (cells: string[], height?: number): number => {
    const rowIdx = values.length;
    values.push([
      cells[0] ?? '',
      cells[1] ?? '',
      cells[2] ?? '',
      cells[3] ?? '',
      cells[4] ?? '',
      cells[5] ?? '',
    ]);
    if (height !== undefined) {
      rowHeights.push({ rowIndex: rowIdx, pixelSize: height });
    }
    return rowIdx;
  };

  const pushSectionBanner = (
    statusText: string,
    statusTone: 'cumple' | 'no_cumple' | 'neutral' | 'none',
    bannerTitle: string,
    bannerHeight = 28
  ): number => {
    const rowIdx = pushRow([statusText, bannerTitle, '', '', '', ''], bannerHeight);
    merges.push({ startRow: rowIdx, endRow: rowIdx + 1, startCol: 1, endCol: 6 });

    if (statusTone !== 'none') {
      const bg =
        statusTone === 'cumple'
          ? SENA_COLORS.cumpleBg
          : statusTone === 'no_cumple'
          ? SENA_COLORS.noCumpleBg
          : SENA_COLORS.neutralStatusBg;
      const fg =
        statusTone === 'cumple'
          ? SENA_COLORS.cumpleText
          : statusTone === 'no_cumple'
          ? SENA_COLORS.noCumpleText
          : SENA_COLORS.neutralStatusText;

      cellStyles.push({
        startRow: rowIdx,
        endRow: rowIdx + 1,
        startCol: 0,
        endCol: 1,
        bgColor: bg,
        textColor: fg,
        bold: true,
        fontSize: 10,
        hAlign: 'CENTER',
        vAlign: 'MIDDLE',
        wrap: true,
      });
      borderedRanges.push({
        startRow: rowIdx,
        endRow: rowIdx + 1,
        startCol: 0,
        endCol: 1,
      });
    }

    cellStyles.push({
      startRow: rowIdx,
      endRow: rowIdx + 1,
      startCol: 1,
      endCol: 6,
      bgColor: SENA_COLORS.headerDarkGreen,
      textColor: SENA_COLORS.white,
      bold: true,
      fontSize: 10,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
      wrap: true,
    });
    return rowIdx;
  };

  const renderTabulatedExperienceBlock = (params: {
    statusText: string;
    statusTone: 'cumple' | 'no_cumple' | 'neutral';
    bannerTitle: string;
    bannerHeight: number;
    colHeaders: [string, string, string, string, string];
    items: ExperienceItem[];
    emptyMessage: string;
    subtotalLabel: string;
    overrideSubtotalValue?: string;
  }) => {
    const startRow = pushSectionBanner(
      params.statusText,
      params.statusTone,
      params.bannerTitle,
      params.bannerHeight
    );

    const rHdr = pushRow(['', ...params.colHeaders], 22);
    cellStyles.push({
      startRow: rHdr,
      endRow: rHdr + 1,
      startCol: 1,
      endCol: 6,
      bgColor: SENA_COLORS.tableHeaderGray,
      textColor: SENA_COLORS.black,
      bold: true,
      fontSize: 9,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
      wrap: true,
    });

    const minRows = Math.max(2, params.items.length);
    for (let i = 0; i < minRows; i++) {
      const exp = params.items[i];
      const entityCol = exp
        ? `${(exp.company || exp.issuingEntity || 'SIN ENTIDAD').toUpperCase()}${
            exp.isSenaExperience ? ' [SENA]' : ''
          }`
        : i === 0
        ? params.emptyMessage
        : '';
      const roleCol = exp
        ? `${(exp.role || exp.description || 'SIN CARGO').toUpperCase()} (${exp.category})`
        : '';
      const startCol = exp
        ? exp.effectiveStartDate && (exp.preGraduationDaysDiscounted || 0) > 0
          ? `${exp.startDate || '—'}\n(Corte título: ${exp.effectiveStartDate})`
          : exp.startDate || '—'
        : '';
      const durationCol = exp
        ? `${exp.durationMonths ?? 0}m ${exp.durationDays ?? 0}d${
            exp.effectiveStartDate && (exp.preGraduationDaysDiscounted || 0) > 0
              ? ' (post-grado)'
              : ''
          } · ${mapRevisionStatus(exp)}`
        : '';

      const rowIdx = pushRow(
        exp
          ? ['', entityCol, roleCol, startCol, exp.endDate || '—', durationCol]
          : ['', entityCol, '', '', '', ''],
        exp ? estimateWrappedRowHeight(roleCol, 30, 24, 68) : 24
      );
      cellStyles.push({
        startRow: rowIdx,
        endRow: rowIdx + 1,
        startCol: 1,
        endCol: 6,
        bgColor: SENA_COLORS.white,
        textColor: SENA_COLORS.black,
        bold: false,
        fontSize: 9,
        hAlign: 'CENTER',
        vAlign: 'MIDDLE',
        wrap: true,
      });
    }

    const sum = sumExpMonthsDays(params.items);
    const totalValue =
      params.overrideSubtotalValue ?? `${sum.months} meses, ${sum.days} días`;
    const rTot = pushRow(['', params.subtotalLabel, '', '', '', totalValue], 24);
    merges.push({ startRow: rTot, endRow: rTot + 1, startCol: 1, endCol: 5 });
    const subtotalBg =
      params.statusTone === 'no_cumple'
        ? SENA_COLORS.noCumpleBg
        : params.items.length > 0
        ? SENA_COLORS.cumpleBg
        : SENA_COLORS.neutralStatusBg;
    const subtotalFg =
      params.statusTone === 'no_cumple'
        ? SENA_COLORS.noCumpleText
        : params.items.length > 0
        ? SENA_COLORS.cumpleText
        : SENA_COLORS.neutralStatusText;
    cellStyles.push(
      {
        startRow: rTot,
        endRow: rTot + 1,
        startCol: 1,
        endCol: 5,
        bgColor: SENA_COLORS.tableHeaderGray,
        textColor: SENA_COLORS.black,
        bold: true,
        fontSize: 9,
        hAlign: 'RIGHT',
        vAlign: 'MIDDLE',
      },
      {
        startRow: rTot,
        endRow: rTot + 1,
        startCol: 5,
        endCol: 6,
        bgColor: subtotalBg,
        textColor: subtotalFg,
        bold: true,
        fontSize: 9,
        hAlign: 'CENTER',
        vAlign: 'MIDDLE',
      }
    );

    borderedRanges.push({
      startRow,
      endRow: values.length,
      startCol: 1,
      endCol: 6,
    });
  };

  // =========================================================================
  // HEADER BLOCK (ROWS 1..6) — EXACT MIRROR OF "Yenifer andrea Lara Mosquera"
  // =========================================================================
  const r0 = pushRow(
    [
      'SENA',
      'VERIFICACIÓN DE REQUISITOS - ASPIRANTES BANCO DE INSTRUCTORES SENA - 2027',
      '',
      '',
      '',
      '',
    ],
    44
  );
  merges.push({ startRow: r0, endRow: r0 + 1, startCol: 1, endCol: 6 });
  cellStyles.push(
    {
      startRow: r0,
      endRow: r0 + 1,
      startCol: 0,
      endCol: 1,
      bgColor: SENA_COLORS.white,
      textColor: SENA_COLORS.senaLogoGreen,
      bold: true,
      fontSize: 15,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    },
    {
      startRow: r0,
      endRow: r0 + 1,
      startCol: 1,
      endCol: 6,
      bgColor: SENA_COLORS.headerDarkGreen,
      textColor: SENA_COLORS.white,
      bold: true,
      fontSize: 12,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    }
  );

  const r1 = pushRow(
    ['NOMBRE DEL EVALUADOR', evaluatorName, '', 'FECHA', dateStr, ''],
    26
  );
  merges.push({ startRow: r1, endRow: r1 + 1, startCol: 1, endCol: 3 });
  merges.push({ startRow: r1, endRow: r1 + 1, startCol: 4, endCol: 6 });
  cellStyles.push(
    {
      startRow: r1,
      endRow: r1 + 1,
      startCol: 0,
      endCol: 1,
      bgColor: SENA_COLORS.labelLightGreen,
      textColor: SENA_COLORS.black,
      bold: true,
      fontSize: 9,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    },
    {
      startRow: r1,
      endRow: r1 + 1,
      startCol: 1,
      endCol: 3,
      bgColor: SENA_COLORS.evaluatorYellow,
      textColor: SENA_COLORS.black,
      bold: true,
      fontSize: 10,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    },
    {
      startRow: r1,
      endRow: r1 + 1,
      startCol: 3,
      endCol: 4,
      bgColor: SENA_COLORS.labelLightGreen,
      textColor: SENA_COLORS.black,
      bold: true,
      fontSize: 9,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    },
    {
      startRow: r1,
      endRow: r1 + 1,
      startCol: 4,
      endCol: 6,
      bgColor: SENA_COLORS.white,
      textColor: SENA_COLORS.black,
      bold: true,
      fontSize: 10,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    }
  );

  const r2 = pushRow(['NOMBRE', candidateName, '', '', '', ''], 24);
  merges.push({ startRow: r2, endRow: r2 + 1, startCol: 1, endCol: 6 });
  cellStyles.push(
    {
      startRow: r2,
      endRow: r2 + 1,
      startCol: 0,
      endCol: 1,
      bgColor: SENA_COLORS.headerDarkGreen,
      textColor: SENA_COLORS.white,
      bold: true,
      fontSize: 10,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    },
    {
      startRow: r2,
      endRow: r2 + 1,
      startCol: 1,
      endCol: 6,
      bgColor: SENA_COLORS.nameCream,
      textColor: SENA_COLORS.black,
      bold: true,
      fontSize: 11,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    }
  );

  const r3 = pushRow(['CEDULA', candidateId, '', '', '', ''], 22);
  merges.push({ startRow: r3, endRow: r3 + 1, startCol: 1, endCol: 6 });
  cellStyles.push(
    {
      startRow: r3,
      endRow: r3 + 1,
      startCol: 0,
      endCol: 1,
      bgColor: SENA_COLORS.headerDarkGreen,
      textColor: SENA_COLORS.white,
      bold: true,
      fontSize: 9,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    },
    {
      startRow: r3,
      endRow: r3 + 1,
      startCol: 1,
      endCol: 6,
      bgColor: SENA_COLORS.white,
      textColor: SENA_COLORS.black,
      bold: false,
      fontSize: 10,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    }
  );

  const r4 = pushRow(['1. PERFIL', needCode, programName, '', '', ''], 24);
  merges.push({ startRow: r4, endRow: r4 + 1, startCol: 2, endCol: 6 });
  cellStyles.push(
    {
      startRow: r4,
      endRow: r4 + 1,
      startCol: 0,
      endCol: 1,
      bgColor: SENA_COLORS.headerDarkGreen,
      textColor: SENA_COLORS.white,
      bold: true,
      fontSize: 9,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    },
    {
      startRow: r4,
      endRow: r4 + 1,
      startCol: 1,
      endCol: 2,
      bgColor: SENA_COLORS.tableHeaderGray,
      textColor: SENA_COLORS.black,
      bold: true,
      fontSize: 10,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    },
    {
      startRow: r4,
      endRow: r4 + 1,
      startCol: 2,
      endCol: 6,
      bgColor: SENA_COLORS.tableHeaderGray,
      textColor: SENA_COLORS.black,
      bold: false,
      fontSize: 10,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    }
  );

  const reqHeight = estimateWrappedRowHeight(profileText, 95, 130, 340);
  const r5 = pushRow(
    [
      'REQUISITOS',
      profileText.trim() || 'Perfil curricular no especificado.',
      '',
      '',
      '',
      modalityBoxText,
    ],
    reqHeight
  );
  merges.push({ startRow: r5, endRow: r5 + 1, startCol: 1, endCol: 5 });
  cellStyles.push(
    {
      startRow: r5,
      endRow: r5 + 1,
      startCol: 0,
      endCol: 1,
      bgColor: SENA_COLORS.headerDarkGreen,
      textColor: SENA_COLORS.white,
      bold: true,
      fontSize: 9,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
    },
    {
      startRow: r5,
      endRow: r5 + 1,
      startCol: 1,
      endCol: 5,
      bgColor: SENA_COLORS.white,
      textColor: SENA_COLORS.black,
      bold: false,
      fontSize: 9,
      hAlign: 'LEFT',
      vAlign: 'MIDDLE',
      wrap: true,
    },
    {
      startRow: r5,
      endRow: r5 + 1,
      startCol: 5,
      endCol: 6,
      bgColor: SENA_COLORS.tableHeaderGray,
      textColor: SENA_COLORS.black,
      bold: true,
      fontSize: 10,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
      wrap: true,
    }
  );
  borderedRanges.push({ startRow: r0, endRow: r5 + 1, startCol: 0, endCol: 6 });

  pushRow(['', '', '', '', '', ''], 12);

  // =========================================================================
  // 2. REQUISITOS ACADEMICOS (+ FORMACION ADICIONAL PREGRADO + TARJETA PROF.)
  // =========================================================================
  const rAcadTitle = pushSectionBanner(
    academicCumple ? 'CUMPLE' : 'NO CUMPLE',
    academicCumple ? 'cumple' : 'no_cumple',
    '2. REQUISITOS ACADEMICOS',
    24
  );
  const rAcadHeader = pushRow(
    ['', 'ENTIDAD', 'TITULO OBTENIDO', 'FECHA GRADO', 'REVISION', 'TIPO FORMACIÓN'],
    22
  );
  cellStyles.push({
    startRow: rAcadHeader,
    endRow: rAcadHeader + 1,
    startCol: 1,
    endCol: 6,
    bgColor: SENA_COLORS.tableHeaderGray,
    textColor: SENA_COLORS.black,
    bold: true,
    fontSize: 9,
    hAlign: 'CENTER',
    vAlign: 'MIDDLE',
  });

  const minPrimaryRows = Math.max(2, primaryFormal.length);
  for (let i = 0; i < minPrimaryRows; i++) {
    const item = primaryFormal[i];
    const rowIdx = pushRow(
      item
        ? [
            '',
            (item.institution || item.issuingEntity || 'SIN ESPECIFICAR').toUpperCase(),
            (item.title || 'SIN TÍTULO').toUpperCase(),
            item.date || '—',
            mapRevisionStatus(item),
            mapEducationTypeLabel(item),
          ]
        : ['', i === 0 ? 'SIN SOPORTES DE PREGRADO / FORMAL DETECTADOS' : '', '', '', '', ''],
      item ? estimateWrappedRowHeight(item.title || '', 32, 24, 68) : 22
    );
    cellStyles.push({
      startRow: rowIdx,
      endRow: rowIdx + 1,
      startCol: 1,
      endCol: 6,
      bgColor: SENA_COLORS.white,
      textColor: SENA_COLORS.black,
      bold: false,
      fontSize: 9,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
      wrap: true,
    });
  }
  borderedRanges.push({
    startRow: rAcadTitle,
    endRow: values.length,
    startCol: 1,
    endCol: 6,
  });

  pushRow(['', '', '', '', '', ''], 10);

  // REQUISITOS ACADEMICOS FORMACION ADICIONAL PREGRADO
  const rAddTitle = pushSectionBanner(
    '',
    'none',
    'REQUISITOS ACADEMICOS FORMACION ADICIONAL PREGRADO',
    22
  );
  const rAddHeader = pushRow(
    ['', 'ENTIDAD', 'TITULO OBTENIDO', 'FECHA GRADO', 'REVISION', 'TIPO FORMACIÓN'],
    22
  );
  cellStyles.push({
    startRow: rAddHeader,
    endRow: rAddHeader + 1,
    startCol: 1,
    endCol: 6,
    bgColor: SENA_COLORS.tableHeaderGray,
    textColor: SENA_COLORS.black,
    bold: true,
    fontSize: 9,
    hAlign: 'CENTER',
    vAlign: 'MIDDLE',
  });

  const minAddRows = Math.max(2, additionalFormation.length);
  for (let i = 0; i < minAddRows; i++) {
    const item = additionalFormation[i];
    const rowIdx = pushRow(
      item
        ? [
            '',
            (item.institution || item.issuingEntity || 'SIN ESPECIFICAR').toUpperCase(),
            `${(item.title || '').toUpperCase()}${item.hoursOrCredits ? ` (${item.hoursOrCredits})` : ''}`,
            item.date || '—',
            mapRevisionStatus(item),
            mapEducationTypeLabel(item),
          ]
        : ['', '', '', '', '', ''],
      item ? estimateWrappedRowHeight(item.title || '', 32, 24, 68) : 22
    );
    cellStyles.push({
      startRow: rowIdx,
      endRow: rowIdx + 1,
      startCol: 1,
      endCol: 6,
      bgColor: SENA_COLORS.white,
      textColor: SENA_COLORS.black,
      bold: false,
      fontSize: 9,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
      wrap: true,
    });
  }
  borderedRanges.push({
    startRow: rAddTitle,
    endRow: values.length,
    startCol: 1,
    endCol: 6,
  });

  pushRow(['', '', '', '', '', ''], 10);

  // TARJETA PROFESIONAL - MATRICULA PROFESIONAL
  const rCardTitle = pushSectionBanner(
    '',
    'none',
    'TARJETA PROFESIONAL - MATRICULA PROFESIONAL',
    22
  );
  const rCardHeader = pushRow(
    ['', 'ENTIDAD', 'NUMERO DE TARJETA', 'FECHA GRADO', 'REVISION', ''],
    22
  );
  merges.push({ startRow: rCardHeader, endRow: rCardHeader + 1, startCol: 4, endCol: 6 });
  cellStyles.push({
    startRow: rCardHeader,
    endRow: rCardHeader + 1,
    startCol: 1,
    endCol: 6,
    bgColor: SENA_COLORS.tableHeaderGray,
    textColor: SENA_COLORS.black,
    bold: true,
    fontSize: 9,
    hAlign: 'CENTER',
    vAlign: 'MIDDLE',
  });

  const minCardRows = Math.max(2, professionalCards.length);
  for (let i = 0; i < minCardRows; i++) {
    const card = professionalCards[i];
    const rowIdx = pushRow(
      card
        ? [
            '',
            (card.institution || card.issuingEntity || 'CONSEJO PROFESIONAL').toUpperCase(),
            (card.title || 'TARJETA PROFESIONAL').toUpperCase(),
            card.date || '—',
            mapRevisionStatus(card),
            '',
          ]
        : ['', i === 0 ? 'NO APLICA / NO APORTADA EN EXPEDIENTE' : '', '', '', '', ''],
      22
    );
    merges.push({ startRow: rowIdx, endRow: rowIdx + 1, startCol: 4, endCol: 6 });
    cellStyles.push({
      startRow: rowIdx,
      endRow: rowIdx + 1,
      startCol: 1,
      endCol: 6,
      bgColor: SENA_COLORS.white,
      textColor: SENA_COLORS.black,
      bold: false,
      fontSize: 9,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
      wrap: true,
    });
  }
  borderedRanges.push({
    startRow: rCardTitle,
    endRow: values.length,
    startCol: 1,
    endCol: 6,
  });

  pushRow(['', '', '', '', '', ''], 12);

  // =========================================================================
  // 2.1 EXPERIENCIA LABORAL EN EL AREA - PROFESIONAL - LABORAL - DOCENTE - INSTRUCTOR SENA (MINIMA REQUERIDA EN EL PERFIL)
  // =========================================================================
  renderTabulatedExperienceBlock({
    statusText: experienceMinCumple ? 'CUMPLE' : 'NO CUMPLE',
    statusTone: experienceMinCumple ? 'cumple' : 'no_cumple',
    bannerTitle:
      '2.1 EXPERIENCIA LABORAL EN EL AREA - PROFESIONAL - LABORAL - DOCENTE - INSTRUCTOR SENA (MINIMA REQUERIDA EN EL PERFIL)',
    bannerHeight: 34,
    colHeaders: [
      'ENTIDAD / EMPRESA',
      'CARGO / ACTIVIDAD / TIPO',
      'FECHA INICIO',
      'FECHA FIN',
      'TIEMPO · REVISIÓN',
    ],
    items: allocation.sec21MinimumRequired,
    emptyMessage:
      allocation.excludedPreGraduation.length > 0 && titleCutoff
        ? `SIN EXPERIENCIA COMPUTABLE POSTERIOR A LA FECHA DE TITULACIÓN (${titleCutoff.formattedDate})`
        : 'SIN SOPORTES DE EXPERIENCIA MÍNIMA DETECTADOS',
    subtotalLabel: titleCutoff
      ? `TOTAL EXPERIENCIA MÍNIMA VERIFICADA DESDE TITULACIÓN (${titleCutoff.formattedDate})`
      : 'TOTAL EXPERIENCIA MÍNIMA VERIFICADA (PERFIL REQUERIDO)',
  });

  pushRow(['', '', '', '', '', ''], 12);

  // =========================================================================
  // 3. PROTECCIÓN CONSTITUCIONAL, SIEMPRE Y CUANDO EXISTA LA NECESIDAD CONTRACTUAL DEFINIDA EN EL RESPECTIVO PLAN DE CONTRATACIÓN
  // =========================================================================
  const rProtStart = pushSectionBanner(
    hasConstProtection ? 'SÍ APLICA (g.1)' : 'NO APLICA',
    hasConstProtection ? 'cumple' : 'neutral',
    '3. PROTECCIÓN CONSTITUCIONAL, SIEMPRE Y CUANDO EXISTA LA NECESIDAD CONTRACTUAL DEFINIDA EN EL RESPECTIVO PLAN DE CONTRATACIÓN',
    36
  );
  const rProtHeader = pushRow(
    [
      '',
      'CONDICIÓN / CAUSAL ACREDITADA',
      'CONTRATADO VIGENCIA 2026',
      'PLAN CONTRATACIÓN 2027',
      'REVISION',
      'OBSERVACIONES (CIRCULAR 246 / 216)',
    ],
    24
  );
  cellStyles.push({
    startRow: rProtHeader,
    endRow: rProtHeader + 1,
    startCol: 1,
    endCol: 6,
    bgColor: SENA_COLORS.tableHeaderGray,
    textColor: SENA_COLORS.black,
    bold: true,
    fontSize: 9,
    hAlign: 'CENTER',
    vAlign: 'MIDDLE',
    wrap: true,
  });

  const protNotes =
    result.preselectionCriteria?.constitutionalProtectionNotes?.trim() ||
    (hasConstProtection
      ? 'Acredita protección constitucional especial; validar plan de contratación y Circular 246 de 2025.'
      : 'No declara ni acredita causal de protección constitucional especial.');
  const rProtData = pushRow(
    [
      '',
      hasConstProtection ? 'PROTECCIÓN CONSTITUCIONAL ESPECIAL' : 'NINGUNA DECLARADA',
      result.preselectionCriteria?.constitutionalProtection2026 ? 'SÍ' : 'NO',
      hasConstProtection ? 'VERIFICAR EN PAA / PLAN 2027' : 'NO APLICA',
      hasConstProtection ? 'VALIDADA / REVISAR' : 'NO APLICA',
      protNotes,
    ],
    estimateWrappedRowHeight(protNotes, 30, 32, 84)
  );
  cellStyles.push({
    startRow: rProtData,
    endRow: rProtData + 1,
    startCol: 1,
    endCol: 6,
    bgColor: SENA_COLORS.white,
    textColor: SENA_COLORS.black,
    bold: false,
    fontSize: 9,
    hAlign: 'CENTER',
    vAlign: 'MIDDLE',
    wrap: true,
  });
  borderedRanges.push({
    startRow: rProtStart,
    endRow: values.length,
    startCol: 1,
    endCol: 6,
  });

  pushRow(['', '', '', '', '', ''], 12);

  // =========================================================================
  // 4. EXPERIENCIA LABORAL EN EL AREA - PROFESIONAL ADICIONAL
  //    (NO REPETIR EXPERIENCIAS REGISTRADAS EN EL PERFIL MÍNIMO REQUERIDO)
  // =========================================================================
  const sec4Sum = sumExpMonthsDays(allocation.sec4AdditionalArea);
  renderTabulatedExperienceBlock({
    statusText:
      allocation.sec4AdditionalArea.length > 0
        ? `${sec4Sum.months}m ${sec4Sum.days}d`
        : 'SIN ADICIONAL',
    statusTone: allocation.sec4AdditionalArea.length > 0 ? 'cumple' : 'neutral',
    bannerTitle:
      '4. EXPERIENCIA LABORAL EN EL AREA - PROFESIONAL ADICIONAL\n(NO REPETIR EXPERIENCIAS REGISTRADAS EN EL PERFIL MÍNIMO REQUERIDO)',
    bannerHeight: 36,
    colHeaders: [
      'ENTIDAD / EMPRESA',
      'CARGO / ACTIVIDAD ADICIONAL',
      'FECHA INICIO',
      'FECHA FIN',
      'TIEMPO · REVISIÓN',
    ],
    items: allocation.sec4AdditionalArea,
    emptyMessage: 'NO REGISTRA EXPERIENCIA ADICIONAL DISTINTA A LA DEL NUMERAL 2.1',
    subtotalLabel: 'TOTAL EXPERIENCIA LABORAL / PROFESIONAL ADICIONAL (SIN REPETIR 2.1)',
  });

  pushRow(['', '', '', '', '', ''], 12);

  // =========================================================================
  // 4.1 EXPERIENCIA DOCENTE HORAS CÁTEDRA
  // =========================================================================
  const sec41Sum = sumExpMonthsDays(allocation.sec41DocenteHorasCatedra);
  renderTabulatedExperienceBlock({
    statusText:
      allocation.sec41DocenteHorasCatedra.length > 0
        ? `${sec41Sum.months}m ${sec41Sum.days}d`
        : 'NO APORTA',
    statusTone:
      allocation.sec41DocenteHorasCatedra.length > 0 ? 'cumple' : 'neutral',
    bannerTitle: '4.1 EXPERIENCIA DOCENTE HORAS CÁTEDRA',
    bannerHeight: 24,
    colHeaders: [
      'INSTITUCIÓN EDUCATIVA / IES',
      'ASIGNATURA / CARGO CÁTEDRA',
      'FECHA INICIO',
      'FECHA FIN',
      'HORAS / TIEMPO · REVISIÓN',
    ],
    items: allocation.sec41DocenteHorasCatedra,
    emptyMessage: 'NO REGISTRA CERTIFICACIONES DE DOCENCIA POR HORAS CÁTEDRA',
    subtotalLabel: 'TOTAL EXPERIENCIA DOCENTE HORAS CÁTEDRA',
  });

  pushRow(['', '', '', '', '', ''], 12);

  // =========================================================================
  // 5. EXPERIENCIA LABORAL EN EL AREA - PROFESIONAL ESPECIFICA CON RESPECTO A CONOCIMIENTOS Y/O HABILIDADES ESPECIFICAS
  //    (NO REPETIR EXPERIENCIAS REGISTRADAS EN EL PERFIL MÍNIMO REQUERIDO O DEL CRITERIO 4)
  // =========================================================================
  const sec5Sum = sumExpMonthsDays(allocation.sec5SpecificSkills);
  renderTabulatedExperienceBlock({
    statusText:
      allocation.sec5SpecificSkills.length > 0
        ? `${sec5Sum.months}m ${sec5Sum.days}d`
        : 'SIN ESPECÍFICA',
    statusTone: allocation.sec5SpecificSkills.length > 0 ? 'cumple' : 'neutral',
    bannerTitle:
      '5. EXPERIENCIA LABORAL EN EL AREA - PROFESIONAL ESPECIFICA CON RESPECTO A CONOCIMIENTOS Y/O HABILIDADES ESPECIFICAS\n(NO REPETIR EXPERIENCIAS REGISTRADAS EN EL PERFIL MÍNIMO REQUERIDO O DEL CRITERIO 4)',
    bannerHeight: 40,
    colHeaders: [
      'ENTIDAD / EMPRESA',
      'CARGO / CONOCIMIENTO ESPECÍFICO',
      'FECHA INICIO',
      'FECHA FIN',
      'TIEMPO · REVISIÓN',
    ],
    items: allocation.sec5SpecificSkills,
    emptyMessage: 'NO REGISTRA EXPERIENCIA ESPECÍFICA ADICIONAL A LOS NUMERALES 2.1 Y 4',
    subtotalLabel:
      'TOTAL EXPERIENCIA ESPECÍFICA EN CONOCIMIENTOS / HABILIDADES (SIN REPETIR 2.1 NI 4)',
  });

  pushRow(['', '', '', '', '', ''], 12);

  // =========================================================================
  // 6. EXPERIENCIA INSTRUCTOR SENA
  //    (NO REPETIR EXPERIENCIAS REGISTRADAS EN EL PERFIL MÍNIMO REQUERIDO)
  // =========================================================================
  const sec6Sum = sumExpMonthsDays(allocation.sec6InstructorSena);
  renderTabulatedExperienceBlock({
    statusText:
      allocation.sec6InstructorSena.length > 0
        ? `${sec6Sum.months}m ${sec6Sum.days}d`
        : hasValidSenaExperience
        ? 'EN NUM. 2.1'
        : 'NO APORTA',
    statusTone:
      allocation.sec6InstructorSena.length > 0 || hasValidSenaExperience
        ? 'cumple'
        : 'neutral',
    bannerTitle:
      '6. EXPERIENCIA INSTRUCTOR SENA\n(NO REPETIR EXPERIENCIAS REGISTRADAS EN EL PERFIL MÍNIMO REQUERIDO)',
    bannerHeight: 34,
    colHeaders: [
      'CENTRO DE FORMACIÓN / REGIONAL SENA',
      'ROL / PROGRAMA ORIENTADO',
      'FECHA INICIO',
      'FECHA FIN',
      'TIEMPO · REVISIÓN',
    ],
    items: allocation.sec6InstructorSena,
    emptyMessage: hasValidSenaExperience
      ? 'EXPERIENCIA SENA YA CONTABILIZADA EN EL PERFIL MÍNIMO (NUMERAL 2.1 — SIN REPETIR)'
      : 'NO REGISTRA EXPERIENCIA COMO INSTRUCTOR SENA',
    subtotalLabel: `TOTAL EXP. INSTRUCTOR SENA ADIC. (CURVA SENA GLOBAL NETA: AÑOS=0 · ${sena.months}m ${sena.days}d)`,
    overrideSubtotalValue: `${sec6Sum.months} meses, ${sec6Sum.days} días`,
  });

  pushRow(['', '', '', '', '', ''], 12);

  // =========================================================================
  // 7. GRADO DE SATISFACCIÓN REPORTADO EN EL INFORME FINAL DE SUPERVISIÓN COMO EXCELENTE O BUENO EN LA EJECUCIÓN CONTRACTUAL DE LA VIGENCIA 2024
  // =========================================================================
  const rSatStart = pushSectionBanner(
    supervision2024.statusLabel,
    supervision2024.isPositive ? 'cumple' : 'neutral',
    '7. GRADO DE SATISFACCIÓN REPORTADO EN EL INFORME FINAL DE SUPERVISIÓN COMO EXCELENTE O BUENO EN LA EJECUCIÓN CONTRACTUAL DE LA VIGENCIA 2024',
    38
  );
  const rSatHeader = pushRow(
    [
      '',
      'CENTRO / ENTIDAD SENA',
      'CONTRATO / VIGENCIA 2024',
      'CALIFICACIÓN REPORTADA',
      'REVISION',
      'OBSERVACIONES DE SUPERVISIÓN',
    ],
    24
  );
  cellStyles.push({
    startRow: rSatHeader,
    endRow: rSatHeader + 1,
    startCol: 1,
    endCol: 6,
    bgColor: SENA_COLORS.tableHeaderGray,
    textColor: SENA_COLORS.black,
    bold: true,
    fontSize: 9,
    hAlign: 'CENTER',
    vAlign: 'MIDDLE',
    wrap: true,
  });

  const rSatData = pushRow(
    [
      '',
      supervision2024.entity,
      supervision2024.contractInfo,
      supervision2024.rating,
      supervision2024.revision,
      supervision2024.notes,
    ],
    estimateWrappedRowHeight(supervision2024.notes, 30, 30, 76)
  );
  cellStyles.push({
    startRow: rSatData,
    endRow: rSatData + 1,
    startCol: 1,
    endCol: 6,
    bgColor: SENA_COLORS.white,
    textColor: SENA_COLORS.black,
    bold: false,
    fontSize: 9,
    hAlign: 'CENTER',
    vAlign: 'MIDDLE',
    wrap: true,
  });
  borderedRanges.push({
    startRow: rSatStart,
    endRow: values.length,
    startCol: 1,
    endCol: 6,
  });

  pushRow(['', '', '', '', '', ''], 12);

  // =========================================================================
  // CERTIFICACIONES DE COMPETENCIA (TIC: IBM, Microsoft, Java, Oracle, HTML, etc.)
  // =========================================================================
  const rCertStart = pushSectionBanner(
    competencyCertifications.length > 0 ? 'CUMPLE' : 'NO APORTA',
    competencyCertifications.length > 0 ? 'cumple' : 'neutral',
    'CERTIFICACIONES DE COMPETENCIA',
    24
  );

  const rCertSub = pushRow(
    [
      '',
      'Certificados emitidos por empresas públicas o particulares a nivel nacional o internacional sobre el uso de tecnologías de información y comunicación (IBM, Microsoft, Java, Oracle, HTML, etc.)',
      '',
      '',
      '',
      '',
    ],
    32
  );
  merges.push({ startRow: rCertSub, endRow: rCertSub + 1, startCol: 1, endCol: 6 });
  cellStyles.push({
    startRow: rCertSub,
    endRow: rCertSub + 1,
    startCol: 1,
    endCol: 6,
    bgColor: SENA_COLORS.subtitleTint,
    textColor: SENA_COLORS.black,
    bold: false,
    fontSize: 9,
    hAlign: 'CENTER',
    vAlign: 'MIDDLE',
    wrap: true,
  });

  const rCertHeader = pushRow(
    [
      '',
      'ENTIDAD EMISORA',
      'CERTIFICACIÓN DE COMPETENCIA / TIC',
      'FECHA EXPEDICIÓN',
      'REVISION',
      'TIPO / HORAS O CRÉDITOS',
    ],
    22
  );
  cellStyles.push({
    startRow: rCertHeader,
    endRow: rCertHeader + 1,
    startCol: 1,
    endCol: 6,
    bgColor: SENA_COLORS.tableHeaderGray,
    textColor: SENA_COLORS.black,
    bold: true,
    fontSize: 9,
    hAlign: 'CENTER',
    vAlign: 'MIDDLE',
  });

  const minCertRows = Math.max(2, competencyCertifications.length);
  for (let i = 0; i < minCertRows; i++) {
    const cert = competencyCertifications[i];
    const rowIdx = pushRow(
      cert
        ? [
            '',
            (cert.institution || cert.issuingEntity || 'ENTIDAD CERTIFICADORA').toUpperCase(),
            (cert.title || 'CERTIFICACIÓN TIC').toUpperCase(),
            cert.date || '—',
            mapRevisionStatus(cert),
            `${mapEducationTypeLabel(cert)}${cert.hoursOrCredits ? ` · ${cert.hoursOrCredits}` : ''}`,
          ]
        : [
            '',
            i === 0 ? 'NO APORTA CERTIFICACIONES TIC / COMPETENCIA EN EXPEDIENTE' : '',
            '',
            '',
            '',
            '',
          ],
      cert ? estimateWrappedRowHeight(cert.title || '', 32, 24, 68) : 22
    );
    cellStyles.push({
      startRow: rowIdx,
      endRow: rowIdx + 1,
      startCol: 1,
      endCol: 6,
      bgColor: SENA_COLORS.white,
      textColor: SENA_COLORS.black,
      bold: false,
      fontSize: 9,
      hAlign: 'CENTER',
      vAlign: 'MIDDLE',
      wrap: true,
    });
  }
  borderedRanges.push({
    startRow: rCertStart,
    endRow: values.length,
    startCol: 1,
    endCol: 6,
  });

  pushRow(['', '', '', '', '', ''], 14);

  // =========================================================================
  // RESUMEN FINAL DE CONCEPTO, PRELACIÓN Y AUDITORÍA (CIRCULAR 3-2026-000216)
  // =========================================================================
  const isFinalCumple = result.concept === 'CUMPLE';
  const rFinalTitle = pushSectionBanner(
    result.concept,
    isFinalCumple ? 'cumple' : 'no_cumple',
    'CONCEPTO FINAL DE VERIFICACIÓN, PRELACIÓN Y TRAZABILIDAD (CIRCULAR 3-2026-000216)',
    26
  );

  const causalText = isFinalCumple
    ? 'NO APLICA — ASPIRANTE CUMPLE CON EL PERFIL REQUERIDO'
    : `${
        result.rejectionCausalCode && result.rejectionCausalCode !== 'NINGUNA'
          ? `[${result.rejectionCausalCode}] `
          : ''
      }${result.rejectionCausal || 'Pendiente detallar causal formal (Lit. f)'}`;

  const tierText =
    PRIORITY_TIER_TEXT[
      result.preselectionCriteria?.priorityTier || 'G3_CRITERIOS_OBJETIVOS'
    ] || 'g.3 Criterios Objetivos';

  const techText = result.technologicalLevelCheck?.applicable
    ? `${result.technologicalLevelCheck.compliant ? 'CUMPLE' : 'NO CUMPLE'} — Título más alto: ${
        result.technologicalLevelCheck.highestTitleDetected || 'No detectado'
      }. ${result.technologicalLevelCheck.explanation || ''}`
    : `NO APLICA (${levelLabel})`;

  const totalsGlobalText = `Laboral neta sin traslapes: ${professionalAudit.months}m ${
    professionalAudit.days
  }d  |  Docente neta sin traslapes: ${teachingAudit.months}m ${
    teachingAudit.days
  }d  |  Curva SENA (Años=0): ${sena.months}m ${sena.days}d (${sena.years} años)${
    titleCutoff ? `  |  Corte título habilitante: ${titleCutoff.formattedDate}` : ''
  }`;

  const alertsParts: string[] = [];
  if (allocation.excludedPreGraduation.length > 0 && titleCutoff) {
    const excludedList = allocation.excludedPreGraduation
      .map(
        (exp) =>
          `${exp.company || exp.issuingEntity || 'Entidad'} (${exp.startDate || '?'} a ${
            exp.endDate || '?'
          } — 0m 0d)`
      )
      .join('; ');
    alertsParts.push(
      `Experiencias excluidas por ser anteriores a la obtención del título habilitante (${titleCutoff.formattedDate} · ${titleCutoff.title}): ${excludedList}`
    );
  }
  if (result.missingRequirements && result.missingRequirements.length > 0) {
    alertsParts.push(`Faltantes: ${result.missingRequirements.join('; ')}`);
  }
  if (result.verificationAudit?.futureOrInvertedDateAlerts?.length) {
    alertsParts.push(
      `Alertas de fechas: ${result.verificationAudit.futureOrInvertedDateAlerts.join('; ')}`
    );
  }
  if (result.manualOverride?.adjusted) {
    alertsParts.push(
      `Ajuste manual supervisado (${result.manualOverride.adjustedBy || evaluatorName}): ${
        result.manualOverride.justificationNote
      }`
    );
  }
  if (corroborationLogs.length > 0) {
    alertsParts.push(
      `Corroboraciones Directiva 022 PGN (${corroborationLogs.length}): ${corroborationLogs
        .slice(0, 4)
        .map((l) => `${l.entityName} [${l.outcome}]`)
        .join(' · ')}`
    );
  }
  const alertsText =
    alertsParts.length > 0
      ? alertsParts.join('\n')
      : 'Sin novedades críticas ni requisitos faltantes detectados.';

  const summaryKVRows: Array<{
    label: string;
    value: string;
    highlightConcept?: boolean;
    tall?: boolean;
  }> = [
    {
      label: 'CONCEPTO FINAL DE IDONEIDAD',
      value: result.concept,
      highlightConcept: true,
    },
    { label: 'CAUSAL OBLIGATORIA NO CUMPLE (LIT. f)', value: causalText },
    { label: 'CRITERIO OBJETIVO / PRELACIÓN (LIT. g)', value: tierText },
    { label: 'TOTALES NETOS DETERMINISTAS', value: totalsGlobalText },
    { label: 'VERIFICACIÓN NIVEL TECNOLÓGICO (LIT. c)', value: techText },
    {
      label: 'DICTAMEN TÉCNICO Y RAZONAMIENTO',
      value: (result.reasoning || '').trim() || 'Sin razonamiento registrado.',
      tall: true,
    },
    {
      label: 'OBSERVACIONES / FALTANTES / DIR. 022 PGN',
      value: alertsText,
      tall: alertsParts.length > 1,
    },
    {
      label: 'EVALUADOR RESPONSABLE Y FECHA',
      value: `${evaluatorName} (${evaluatorRole}) — Fecha: ${dateStr}`,
    },
  ];

  for (const kv of summaryKVRows) {
    const height = kv.tall
      ? estimateWrappedRowHeight(kv.value, 72, 48, 240)
      : estimateWrappedRowHeight(kv.value, 72, 26, 90);
    const rowIdx = pushRow(['', kv.label, '', kv.value, '', ''], height);
    merges.push({ startRow: rowIdx, endRow: rowIdx + 1, startCol: 1, endCol: 3 });
    merges.push({ startRow: rowIdx, endRow: rowIdx + 1, startCol: 3, endCol: 6 });
    cellStyles.push(
      {
        startRow: rowIdx,
        endRow: rowIdx + 1,
        startCol: 1,
        endCol: 3,
        bgColor: SENA_COLORS.tableHeaderGray,
        textColor: SENA_COLORS.black,
        bold: true,
        fontSize: 9,
        hAlign: 'LEFT',
        vAlign: 'MIDDLE',
        wrap: true,
      },
      {
        startRow: rowIdx,
        endRow: rowIdx + 1,
        startCol: 3,
        endCol: 6,
        bgColor: kv.highlightConcept
          ? isFinalCumple
            ? SENA_COLORS.cumpleBg
            : SENA_COLORS.noCumpleBg
          : SENA_COLORS.white,
        textColor: kv.highlightConcept
          ? isFinalCumple
            ? SENA_COLORS.cumpleText
            : SENA_COLORS.noCumpleText
          : SENA_COLORS.black,
        bold: Boolean(kv.highlightConcept),
        fontSize: kv.highlightConcept ? 11 : 9,
        hAlign: kv.highlightConcept ? 'CENTER' : 'LEFT',
        vAlign: 'MIDDLE',
        wrap: true,
      }
    );
  }
  borderedRanges.push({
    startRow: rFinalTitle,
    endRow: values.length,
    startCol: 1,
    endCol: 6,
  });

  const summaryRow = [
    dateStr,
    evaluatorName,
    needCode,
    candidateId,
    candidateName,
    levelLabel,
    modalityInfo?.shortLabel || candidate.contractModality,
    result.concept,
    isFinalCumple ? '' : causalText,
    hasConstProtection ? 'SÍ' : 'NO',
    String(sec4Sum.months),
    String(sec41Sum.months),
    String(sec5Sum.months),
    String(sec6Sum.months),
    `${sena.months}m ${sena.days}d`,
    supervision2024.rating,
    String(competencyCertifications.length),
    tierText,
    resolvedTabTitle || sanitizeTabTitle(candidateName),
  ];

  return {
    values,
    summaryRow,
    summaryHeaders: SUMMARY_TAB_HEADERS,
    allocation,
    competencyCertsCount: competencyCertifications.length,
    merges,
    rowHeights,
    cellStyles,
    borderedRanges,
  };
}

/**
 * Converts our BuiltValidationSheetModel into Google Sheets API v4 batchUpdate requests
 * for the specified numeric sheetId.
 */
export function buildSheetsFormattingRequests(
  sheetId: number,
  model: BuiltValidationSheetModel
): any[] {
  const requests: any[] = [];

  // 1. Exact column widths (Columns A..F) matching the official SENA HV validation form
  const colWidths = [185, 235, 255, 130, 130, 225];
  colWidths.forEach((px, idx) => {
    requests.push({
      updateDimensionProperties: {
        range: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: idx,
          endIndex: idx + 1,
        },
        properties: { pixelSize: px },
        fields: 'pixelSize',
      },
    });
  });

  // 2. Row heights
  for (const rh of model.rowHeights) {
    requests.push({
      updateDimensionProperties: {
        range: {
          sheetId,
          dimension: 'ROWS',
          startIndex: Math.max(0, Math.floor(rh.rowIndex)),
          endIndex: Math.max(0, Math.floor(rh.rowIndex)) + 1,
        },
        properties: { pixelSize: Math.max(14, Math.round(rh.pixelSize)) },
        fields: 'pixelSize',
      },
    });
  }

  // 3. Cell merges
  for (const m of model.merges) {
    requests.push({
      mergeCells: {
        range: {
          sheetId,
          startRowIndex: m.startRow,
          endRowIndex: m.endRow,
          startColumnIndex: m.startCol,
          endColumnIndex: m.endCol,
        },
        mergeType: 'MERGE_ALL',
      },
    });
  }

  // 4. Typography, alignment, wrap, and SENA palette fills
  for (const s of model.cellStyles) {
    const userEnteredFormat: any = {
      horizontalAlignment: s.hAlign || 'LEFT',
      verticalAlignment: s.vAlign || 'MIDDLE',
      wrapStrategy: s.wrap === false ? 'OVERFLOW_CELL' : 'WRAP',
      textFormat: {
        fontFamily: 'Calibri',
        fontSize: Math.max(6, Math.round(s.fontSize || 9)),
        bold: Boolean(s.bold),
        foregroundColor: s.textColor || SENA_COLORS.black,
      },
    };
    if (s.bgColor) {
      userEnteredFormat.backgroundColor = s.bgColor;
    }

    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: s.startRow,
          endRowIndex: s.endRow,
          startColumnIndex: s.startCol,
          endColumnIndex: s.endCol,
        },
        cell: { userEnteredFormat },
        fields:
          'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)',
      },
    });
  }

  // 5. Crisp institutional borders
  const borderSpec = {
    style: 'SOLID',
    width: 1,
    color: SENA_COLORS.borderDark,
  };
  const innerBorderSpec = {
    style: 'SOLID',
    width: 1,
    color: SENA_COLORS.borderLight,
  };
  for (const b of model.borderedRanges) {
    requests.push({
      updateBorders: {
        range: {
          sheetId,
          startRowIndex: b.startRow,
          endRowIndex: b.endRow,
          startColumnIndex: b.startCol,
          endColumnIndex: b.endCol,
        },
        top: borderSpec,
        bottom: borderSpec,
        left: borderSpec,
        right: borderSpec,
        innerHorizontal: innerBorderSpec,
        innerVertical: innerBorderSpec,
      },
    });
  }

  return requests;
}

/**
 * Adds a brand-new formatted candidate tab (named after the candidate) to an EXISTING Google Sheet
 * inside the user's authorized Drive folder — preserving every existing tab untouched.
 */
export async function appendCandidateTabToExistingSpreadsheet(
  accessToken: string,
  spreadsheetId: string,
  input: CandidateValidationSheetInput,
  options?: {
    desiredTabTitle?: string;
    appendToSummaryTabIfPresent?: boolean;
  }
): Promise<CandidateSheetExportResult> {
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const existingTitles = meta.sheets.map((s) => s.title);
  const tabTitle = resolveUniqueTabTitle(
    options?.desiredTabTitle || input.candidate.name,
    existingTitles
  );

  const model = buildCandidateValidationSheetModel(input, tabTitle);
  const rowCountNeeded = Math.max(100, model.values.length + 20);

  // 1. Add the new tab via batchUpdate (addSheet)
  const addRes = await googleApiFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: tabTitle,
                gridProperties: {
                  rowCount: rowCountNeeded,
                  columnCount: 8,
                  hideGridlines: false,
                },
              },
            },
          },
        ],
      }),
    }
  );

  const newSheetId = Number(
    addRes?.replies?.[0]?.addSheet?.properties?.sheetId ?? 0
  );

  // 2. Write all cell values into the new tab
  const writeRange = `${quoteSheetTitle(tabTitle)}!A1`;
  await googleApiFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: writeRange,
        majorDimension: 'ROWS',
        values: model.values,
      }),
    }
  );

  // 3. Apply exact visual formatting
  const formatRequests = buildSheetsFormattingRequests(newSheetId, model);
  await googleApiFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ requests: formatRequests }),
    }
  );

  // 4. Optional: append 1 summary row to "CRITERIOS OBJETIVOS (RESUMEN)" if present
  let summaryAppended = false;
  if (options?.appendToSummaryTabIfPresent !== false) {
    const summaryTab = meta.sheets.find(
      (s) =>
        s.title.trim().toUpperCase().includes('CRITERIOS OBJETIVOS') ||
        s.title.trim().toUpperCase() === 'RESUMEN'
    );
    if (summaryTab) {
      try {
        const appendRange = `${quoteSheetTitle(summaryTab.title)}!A1`;
        await googleApiFetch<any>(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}/values/${encodeURIComponent(
            appendRange
          )}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
          accessToken,
          {
            method: 'POST',
            body: JSON.stringify({
              values: [model.summaryRow],
            }),
          }
        );
        summaryAppended = true;
      } catch {
        // Non-fatal
      }
    }
  }

  return {
    spreadsheetId,
    spreadsheetTitle: meta.title,
    tabTitle,
    sheetId: newSheetId,
    tabUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${newSheetId}`,
    summaryAppended,
  };
}

/**
 * Creates a brand-new Google Spreadsheet with:
 *  - Tab 1: "CRITERIOS OBJETIVOS (RESUMEN)"
 *  - Tab 2: "<Nombre del Aspirante>" (all official tabulated sections 1..7 + Certificaciones de Competencia)
 */
export async function createCandidateValidationSpreadsheet(
  accessToken: string,
  spreadsheetTitle: string,
  input: CandidateValidationSheetInput,
  targetFolderId?: string,
  desiredTabTitle?: string
): Promise<CandidateSheetExportResult> {
  const tabTitle = sanitizeTabTitle(
    desiredTabTitle || input.candidate.name,
    'Aspirante SENA'
  );
  const cleanTitle =
    spreadsheetTitle.trim() || `Formato Validación HV 2027 - ${tabTitle}`;

  const model = buildCandidateValidationSheetModel(input, tabTitle);
  const rowCountNeeded = Math.max(100, model.values.length + 20);

  const created = await googleApiFetch<any>(
    'https://sheets.googleapis.com/v4/spreadsheets',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        properties: {
          title: cleanTitle,
          locale: 'es_CO',
        },
        sheets: [
          {
            properties: {
              title: SUMMARY_TAB_TITLE,
              gridProperties: { frozenRowCount: 1 },
            },
          },
          {
            properties: {
              title: tabTitle,
              gridProperties: { rowCount: rowCountNeeded, columnCount: 8 },
            },
          },
        ],
      }),
    }
  );

  const spreadsheetId = String(created.spreadsheetId);
  const summarySheetId = Number(created?.sheets?.[0]?.properties?.sheetId ?? 0);
  const candidateSheetId = Number(
    created?.sheets?.[1]?.properties?.sheetId ?? 1
  );

  await googleApiFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          {
            range: `${quoteSheetTitle(SUMMARY_TAB_TITLE)}!A1`,
            values: [model.summaryHeaders, model.summaryRow],
          },
          {
            range: `${quoteSheetTitle(tabTitle)}!A1`,
            values: model.values,
          },
        ],
      }),
    }
  );

  const summaryFormatRequests: any[] = [
    {
      repeatCell: {
        range: {
          sheetId: summarySheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: model.summaryHeaders.length,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: SENA_COLORS.headerDarkGreen,
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
            wrapStrategy: 'WRAP',
            textFormat: {
              fontFamily: 'Calibri',
              fontSize: 10,
              bold: true,
              foregroundColor: SENA_COLORS.white,
            },
          },
        },
        fields:
          'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)',
      },
    },
    {
      autoResizeDimensions: {
        dimensions: {
          sheetId: summarySheetId,
          dimension: 'COLUMNS',
          startIndex: 0,
          endIndex: model.summaryHeaders.length,
        },
      },
    },
  ];

  const candidateFormatRequests = buildSheetsFormattingRequests(
    candidateSheetId,
    model
  );

  await googleApiFetch<any>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [...summaryFormatRequests, ...candidateFormatRequests],
      }),
    }
  );

  if (targetFolderId) {
    try {
      await moveFileIntoFolder(accessToken, spreadsheetId, targetFolderId);
    } catch {
      // Non-fatal
    }
  }

  return {
    spreadsheetId,
    spreadsheetTitle: cleanTitle,
    tabTitle,
    sheetId: candidateSheetId,
    tabUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${candidateSheetId}`,
    summaryAppended: true,
  };
}

/**
 * Generates and downloads a local .xlsx copy replicating the exact tabulated
 * "Formato Validación HV" candidate tab + "CRITERIOS OBJETIVOS (RESUMEN)" tab.
 */
export function exportCandidateValidationExcel(
  input: CandidateValidationSheetInput
): void {
  const tabTitle = sanitizeTabTitle(input.candidate.name, 'Aspirante SENA').slice(
    0,
    31
  );
  const model = buildCandidateValidationSheetModel(input, tabTitle);
  const wb = XLSX.utils.book_new();

  const wsSummary = XLSX.utils.aoa_to_sheet([
    model.summaryHeaders,
    model.summaryRow,
  ]);
  wsSummary['!cols'] = model.summaryHeaders.map((h) => ({
    wch: Math.max(16, Math.min(34, h.length + 4)),
  }));
  XLSX.utils.book_append_sheet(wb, wsSummary, 'CRITERIOS OBJETIVOS (RESUMEN)');

  const wsCandidate = XLSX.utils.aoa_to_sheet(model.values);
  wsCandidate['!merges'] = model.merges.map((m) => ({
    s: { r: m.startRow, c: m.startCol },
    e: { r: m.endRow - 1, c: m.endCol - 1 },
  }));
  wsCandidate['!cols'] = [
    { wch: 24 },
    { wch: 32 },
    { wch: 36 },
    { wch: 16 },
    { wch: 18 },
    { wch: 30 },
  ];
  XLSX.utils.book_append_sheet(wb, wsCandidate, tabTitle);

  const safeFile = sanitizeTabTitle(input.candidate.name, 'Aspirante')
    .replace(/\s+/g, '_')
    .slice(0, 42);
  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Validacion_HV_2027_${safeFile}_${dateStamp}.xlsx`);
}
