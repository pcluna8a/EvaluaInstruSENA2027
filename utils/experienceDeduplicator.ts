import type { EducationItem, ExperienceItem } from '../types';

export interface DeduplicatedDuplicateDetail {
  entity: string;
  period: string;
  keptFile: string;
  droppedFile: string;
}

export interface DeduplicateExperienceResult {
  teachingExperience: ExperienceItem[];
  professionalExperience: ExperienceItem[];
  duplicatesRemovedCount: number;
  duplicateDetails: DeduplicatedDuplicateDetail[];
}

export interface DeduplicateEducationResult {
  educationAnalysis: EducationItem[];
  duplicatesRemovedCount: number;
  duplicateDetails: DeduplicatedDuplicateDetail[];
}

const ENTITY_STOP_WORDS = new Set([
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'y',
  'e',
  'en',
  'por',
  'para',
  'con',
  'a',
  'al',
  'sas',
  'sa',
  'ltda',
  'eu',
  'cta',
  's',
  'grupo',
  'gestion',
  'talento',
  'humano',
  'regional',
  'centro',
  'direccion',
  'coordinacion',
  'oficina',
  'area',
  'departamento',
  'dependencia',
  'subdireccion',
  'sede',
  'colombia',
  'colombiana',
  'colombiano',
  'nacional',
  'neiva',
  'huila',
  'bogota',
  'dc',
]);

function stripAccents(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function parseCanonicalDateMs(raw?: string): number | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (
    trimmed.includes('actual') ||
    trimmed.includes('vigente') ||
    trimmed.includes('presente')
  ) {
    // Stable sentinel for "current/ongoing" so two "Actual" entries match
    return 8640000000000000;
  }
  const dmy = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    const t = Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    return Number.isNaN(t) ? null : t;
  }
  const ymd = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (ymd) {
    const t = Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

function normalizeFileStem(fileName?: string): string {
  const clean = stripAccents(fileName || '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/\(\s*\d+\s*\)/g, ' ')
    .replace(/[\s_-]+(compressed|copia|copy|signed|firmado|final|nuevo|new|v\d+|ok|pag\d+)$/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return clean;
}

function getCanonicalEntityAlias(rawEntity: string, isSenaFlag?: boolean): string | null {
  const norm = stripAccents(rawEntity).replace(/[^a-z0-9\s]/g, ' ');
  if (
    isSenaFlag ||
    /\bsena\b/.test(norm) ||
    norm.includes('servicio nacional de aprendizaje')
  ) {
    return '__SENA__';
  }
  if (
    /\bicbf\b/.test(norm) ||
    norm.includes('instituto colombiano de bienestar familiar')
  ) {
    return '__ICBF__';
  }
  return null;
}

function extractEntityTokens(rawEntity: string): string[] {
  const cleaned = stripAccents(rawEntity)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !ENTITY_STOP_WORDS.has(t));
  return Array.from(new Set(cleaned));
}

function areEntitiesEquivalent(
  entityA: string,
  entityB: string,
  isSenaA?: boolean,
  isSenaB?: boolean
): boolean {
  const aliasA = getCanonicalEntityAlias(entityA, isSenaA);
  const aliasB = getCanonicalEntityAlias(entityB, isSenaB);
  if (aliasA && aliasB) {
    return aliasA === aliasB;
  }
  if (aliasA || aliasB) {
    // One is definitely SENA/ICBF and the other is not -> different entities
    return false;
  }

  const tokensA = extractEntityTokens(entityA);
  const tokensB = extractEntityTokens(entityB);
  if (tokensA.length === 0 || tokensB.length === 0) {
    const rawA = stripAccents(entityA).replace(/[^a-z0-9]/g, '');
    const rawB = stripAccents(entityB).replace(/[^a-z0-9]/g, '');
    return rawA.length >= 3 && rawA === rawB;
  }

  const joinedA = tokensA.join(' ');
  const joinedB = tokensB.join(' ');
  if (
    joinedA === joinedB ||
    (joinedA.length >= 4 && joinedB.includes(joinedA)) ||
    (joinedB.length >= 4 && joinedA.includes(joinedB))
  ) {
    return true;
  }

  const setB = new Set(tokensB);
  let shared = 0;
  for (const tok of tokensA) {
    if (setB.has(tok)) shared += 1;
  }
  const minLen = Math.min(tokensA.length, tokensB.length);
  return minLen > 0 && shared / minLen >= 0.5;
}

function areSameDatePeriod(a: ExperienceItem, b: ExperienceItem): {
  exact: boolean;
  near: boolean;
} {
  const startA = parseCanonicalDateMs(a.startDate);
  const endA = parseCanonicalDateMs(a.endDate);
  const startB = parseCanonicalDateMs(b.startDate);
  const endB = parseCanonicalDateMs(b.endDate);

  if (startA !== null && endA !== null && startB !== null && endB !== null) {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const exact = startA === startB && endA === endB;
    const near =
      Math.abs(startA - startB) <= DAY_MS && Math.abs(endA - endB) <= DAY_MS;
    return { exact, near };
  }

  // Fallback for unparseable textual dates
  const normStartA = stripAccents(a.startDate || '').trim();
  const normEndA = stripAccents(a.endDate || '').trim();
  const normStartB = stripAccents(b.startDate || '').trim();
  const normEndB = stripAccents(b.endDate || '').trim();
  const sameDuration =
    Math.floor(a.durationMonths || 0) === Math.floor(b.durationMonths || 0) &&
    Math.floor(a.durationDays || 0) === Math.floor(b.durationDays || 0);

  if (
    normStartA &&
    normEndA &&
    normStartA === normStartB &&
    normEndA === normEndB &&
    sameDuration
  ) {
    return { exact: true, near: true };
  }
  return { exact: false, near: false };
}

function isDuplicateExperiencePair(a: ExperienceItem, b: ExperienceItem): boolean {
  const dateCheck = areSameDatePeriod(a, b);
  if (!dateCheck.exact && !dateCheck.near) return false;

  const entityA = `${a.issuingEntity || ''} ${a.company || ''}`.trim();
  const entityB = `${b.issuingEntity || ''} ${b.company || ''}`.trim();

  if (areEntitiesEquivalent(entityA, entityB, a.isSenaExperience, b.isSenaExperience)) {
    return true;
  }

  // Also catch renamed copies of the exact same certificate file (e.g. "CERT SENA.pdf" vs "CERT SENA (2).pdf")
  // when dates and duration are identical
  if (dateCheck.exact) {
    const stemA = normalizeFileStem(a.sourceFileName);
    const stemB = normalizeFileStem(b.sourceFileName);
    const sameDuration =
      Math.floor(a.durationMonths || 0) === Math.floor(b.durationMonths || 0) &&
      Math.floor(a.durationDays || 0) === Math.floor(b.durationDays || 0);
    if (
      sameDuration &&
      stemA.length >= 6 &&
      stemB.length >= 6 &&
      (stemA === stemB || stemA.includes(stemB) || stemB.includes(stemA))
    ) {
      return true;
    }
  }

  return false;
}

function scoreExperienceQuality(item: ExperienceItem): number {
  let score = 0;
  if (item.confidenceLevel === 'ALTA') score += 30;
  else if (item.confidenceLevel === 'MEDIA') score += 15;
  if ((item as any).isRelevant) score += 20;
  if (item.isSenaExperience) score += 10;
  if (item.authenticityStatus === 'VERIFICABLE') score += 8;
  score += Math.min(12, Math.floor((item.role || '').length / 8));
  score += Math.min(12, Math.floor((item.description || '').length / 20));
  score += Math.min(8, Math.floor((item.evidenceQuote || '').length / 20));
  // Prefer canonical filename without "(2)" or "copia" suffix
  const fn = (item.sourceFileName || '').toLowerCase();
  if (fn && !/\(\s*\d+\s*\)|copia|copy|_compressed/.test(fn)) {
    score += 12;
  }
  return score;
}

function mergeTwoExperiences(
  existing: ExperienceItem,
  incoming: ExperienceItem
): { winner: ExperienceItem; droppedFile: string; keptFile: string } {
  const existingScore = scoreExperienceQuality(existing);
  const incomingScore = scoreExperienceQuality(incoming);
  const primary = incomingScore > existingScore ? incoming : existing;
  const secondary = primary === existing ? incoming : existing;

  const keptFile = (primary.sourceFileName || 'Soporte principal').trim();
  const droppedFile = (secondary.sourceFileName || 'Soporte duplicado').trim();

  const noteParts = [primary.authenticityNotes, secondary.authenticityNotes]
    .map((n) => String(n || '').trim())
    .filter(Boolean);

  if (
    droppedFile &&
    droppedFile.toLowerCase() !== keptFile.toLowerCase() &&
    !noteParts.some((p) => p.includes(droppedFile))
  ) {
    noteParts.push(`Duplicado consolidado (omitido para evitar doble conteo): ${droppedFile}`);
  }

  const winner: ExperienceItem = {
    ...primary,
    company: primary.company || secondary.company,
    issuingEntity: primary.issuingEntity || secondary.issuingEntity,
    role:
      (primary.role || '').length >= (secondary.role || '').length
        ? primary.role
        : secondary.role,
    description:
      (primary.description || '').length >= (secondary.description || '').length
        ? primary.description
        : secondary.description,
    evidenceQuote: primary.evidenceQuote || secondary.evidenceQuote,
    isSenaExperience: Boolean(primary.isSenaExperience || secondary.isSenaExperience),
    authenticityNotes: noteParts.length > 0 ? Array.from(new Set(noteParts)).join(' · ') : undefined,
    ...((primary as any).isRelevant !== undefined || (secondary as any).isRelevant !== undefined
      ? { isRelevant: Boolean((primary as any).isRelevant || (secondary as any).isRelevant) }
      : {}),
  };

  return { winner, droppedFile, keptFile };
}

function isTeachingOrientedRole(item: ExperienceItem): boolean {
  const txt = stripAccents(`${item.role || ''} ${item.description || ''}`);
  return /\b(instructor|docente|profesor|catedra|formador|tutor|pedagog)/.test(txt);
}

/**
 * Deterministically removes duplicate employment certificates — even when uploaded
 * under different PDF filenames (e.g., "CERTIFICACION LABORAL SENA.pdf" and
 * "CERTIFICACION LABORAL SENA (2).pdf") or split across teaching vs professional lists.
 */
export function deduplicateExperienceCollections(
  teachingExperience: ExperienceItem[] = [],
  professionalExperience: ExperienceItem[] = []
): DeduplicateExperienceResult {
  const combined: Array<{ bucket: 'teaching' | 'professional'; item: ExperienceItem }> = [
    ...(teachingExperience || []).map((item) => ({
      bucket: 'teaching' as const,
      item: { ...item },
    })),
    ...(professionalExperience || []).map((item) => ({
      bucket: 'professional' as const,
      item: { ...item },
    })),
  ];

  const kept: Array<{ bucket: 'teaching' | 'professional'; item: ExperienceItem }> = [];
  const duplicateDetails: DeduplicatedDuplicateDetail[] = [];

  for (const entry of combined) {
    const matchIdx = kept.findIndex((existing) =>
      isDuplicateExperiencePair(existing.item, entry.item)
    );

    if (matchIdx === -1) {
      kept.push(entry);
      continue;
    }

    const existing = kept[matchIdx];
    const { winner, droppedFile, keptFile } = mergeTwoExperiences(
      existing.item,
      entry.item
    );

    // If one copy was in teaching and the other in professional, pick the most accurate bucket
    const targetBucket: 'teaching' | 'professional' =
      existing.bucket === entry.bucket
        ? existing.bucket
        : isTeachingOrientedRole(winner)
        ? 'teaching'
        : 'professional';

    kept[matchIdx] = { bucket: targetBucket, item: winner };
    duplicateDetails.push({
      entity: winner.issuingEntity || winner.company || 'Entidad certificadora',
      period: `${winner.startDate || '?'} a ${winner.endDate || '?'}`,
      keptFile,
      droppedFile,
    });
  }

  return {
    teachingExperience: kept
      .filter((k) => k.bucket === 'teaching')
      .map((k) => k.item),
    professionalExperience: kept
      .filter((k) => k.bucket === 'professional')
      .map((k) => k.item),
    duplicatesRemovedCount: duplicateDetails.length,
    duplicateDetails,
  };
}

function normalizeTitleTokens(title?: string): string[] {
  const stop = new Set([
    'de',
    'del',
    'en',
    'la',
    'el',
    'los',
    'las',
    'y',
    'e',
    'titulo',
    'acta',
    'grado',
    'diploma',
    'certificado',
    'certificacion',
    'programa',
    'formacion',
  ]);
  return Array.from(
    new Set(
      stripAccents(title || '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 3 && !stop.has(t))
    )
  );
}

function areTitlesEquivalent(a?: string, b?: string): boolean {
  const tokA = normalizeTitleTokens(a);
  const tokB = normalizeTitleTokens(b);
  if (tokA.length === 0 || tokB.length === 0) return false;
  const setB = new Set(tokB);
  let shared = 0;
  for (const t of tokA) {
    if (setB.has(t)) shared += 1;
  }
  const maxLen = Math.max(tokA.length, tokB.length);
  return maxLen > 0 && shared / maxLen >= 0.75;
}

function extractYear(raw?: string): string {
  const m = String(raw || '').match(/(19|20)\d{2}/);
  return m ? m[0] : '';
}

/**
 * Deduplicates identical academic degrees/certifications uploaded twice under
 * different filenames (e.g., "ACTA DE GRADO.pdf" and "ACTA DE GRADO (2).pdf").
 */
export function deduplicateEducationItems(
  educationAnalysis: EducationItem[] = []
): DeduplicateEducationResult {
  const kept: EducationItem[] = [];
  const duplicateDetails: DeduplicatedDuplicateDetail[] = [];

  for (const rawItem of educationAnalysis || []) {
    const item = { ...rawItem };
    const matchIdx = kept.findIndex((existing) => {
      if (!areTitlesEquivalent(existing.title, item.title)) return false;
      const instA = `${existing.institution || ''} ${existing.issuingEntity || ''}`.trim();
      const instB = `${item.institution || ''} ${item.issuingEntity || ''}`.trim();
      if (!areEntitiesEquivalent(instA, instB)) return false;
      const yearA = extractYear(existing.date);
      const yearB = extractYear(item.date);
      if (yearA && yearB && yearA !== yearB) return false;
      // Avoid merging a Professional Card with a Degree
      if ((existing.type === 'Tarjeta') !== (item.type === 'Tarjeta')) return false;
      return true;
    });

    if (matchIdx === -1) {
      kept.push(item);
      continue;
    }

    const existing = kept[matchIdx];
    const scoreOf = (ed: EducationItem) => {
      let s = 0;
      if (ed.confidenceLevel === 'ALTA') s += 20;
      if (ed.meetsProfileRequirement) s += 15;
      if ((ed as any).isRelevant) s += 10;
      if (ed.date && extractYear(ed.date)) s += 8;
      if (ed.sourceFileName && !/\(\s*\d+\s*\)|copia|copy|_compressed/i.test(ed.sourceFileName)) {
        s += 10;
      }
      return s;
    };
    const primary = scoreOf(item) > scoreOf(existing) ? item : existing;
    const secondary = primary === existing ? item : existing;
    const keptFile = (primary.sourceFileName || 'Soporte principal').trim();
    const droppedFile = (secondary.sourceFileName || 'Soporte duplicado').trim();

    const notes = [primary.authenticityNotes, secondary.authenticityNotes]
      .map((n) => String(n || '').trim())
      .filter(Boolean);
    if (
      droppedFile &&
      droppedFile.toLowerCase() !== keptFile.toLowerCase() &&
      !notes.some((n) => n.includes(droppedFile))
    ) {
      notes.push(`Duplicado consolidado: ${droppedFile}`);
    }

    kept[matchIdx] = {
      ...primary,
      meetsProfileRequirement:
        primary.meetsProfileRequirement ?? secondary.meetsProfileRequirement,
      date: primary.date || secondary.date,
      authenticityNotes: notes.length > 0 ? Array.from(new Set(notes)).join(' · ') : undefined,
      ...((primary as any).isRelevant !== undefined || (secondary as any).isRelevant !== undefined
        ? { isRelevant: Boolean((primary as any).isRelevant || (secondary as any).isRelevant) }
        : {}),
    };

    duplicateDetails.push({
      entity: primary.title || 'Título académico',
      period: primary.date || '—',
      keptFile,
      droppedFile,
    });
  }

  return {
    educationAnalysis: kept,
    duplicatesRemovedCount: duplicateDetails.length,
    duplicateDetails,
  };
}
