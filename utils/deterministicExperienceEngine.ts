import { CONTRACT_MODALITIES_2027 } from '../data/normativa2027.ts';
import type {
  ContractModality,
  EducationItem,
  ExperienceItem,
  ModalityCalculation,
} from '../types.ts';

const MS_PER_DAY = 86_400_000;

/**
 * Formats a UTC millisecond timestamp as DD/MM/YYYY.
 */
export const formatUtcDateDmy = (utcMs: number): string => {
  const d = new Date(utcMs);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
};

/**
 * Parses Colombian (DD/MM/YYYY, DD-MM-YYYY) and ISO (YYYY-MM-DD, YYYY/MM/DD) dates
 * into UTC midnight timestamps so calculations are 100% immune to server timezone / DST drift.
 * Rejects impossible calendar dates such as 31/02/2024 instead of silently rolling them over.
 */
export const parseFlexibleDate = (
  raw: string,
  referenceNowMs: number = Date.now()
): number | null => {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  if (
    trimmed.includes('actual') ||
    trimmed.includes('vigente') ||
    trimmed.includes('presente')
  ) {
    const ref = new Date(referenceNowMs);
    return Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate());
  }

  const buildValidatedUtc = (year: number, month: number, day: number): number | null => {
    if (year < 1950 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const utcMs = Date.UTC(year, month - 1, day);
    const check = new Date(utcMs);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
    return utcMs;
  };

  const dmy = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    return buildValidatedUtc(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  }

  const ymd = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (ymd) {
    return buildValidatedUtc(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  }

  return null;
};

export interface QualifyingTitleCutoff {
  cutoffMs: number;
  formattedDate: string;
  title: string;
  institution: string;
  academicLevel: string;
}

const isInformalOrNonDegreeEducation = (edu: EducationItem): boolean => {
  if (edu.type === 'Tarjeta' || edu.type === 'Certificacion') return true;
  if (edu.educationCategory === 'Educación Informal') return true;
  const text = `${edu.academicLevel || ''} ${edu.title || ''}`.toLowerCase();
  if (
    /\b(curso|diplomado|seminario|taller|congreso|ruta\s+formativa|capacitaci[oó]n|bachiller|secundaria)\b/i.test(
      text
    )
  ) {
    return true;
  }
  return false;
};

/**
 * Resolves the graduation date of the EARLIEST qualifying formal academic title that
 * satisfies the profile requirement.
 *
 * Under Colombian / SENA hiring norms (Decreto 1083/2015 & Circular 3-2026-000216),
 * qualifying professional/related experience is counted strictly FROM the date the
 * candidate obtained the academic title that makes them eligible for the profile.
 *
 * Examples:
 * - Candidate has Bachelor's (09/12/2004, meetsProfileRequirement: true) + Specialization (22/03/2013):
 *   returns 09/12/2004 (earliest qualifying title).
 * - Candidate has ONLY Technologist (10/03/2026, meetsProfileRequirement: true):
 *   returns 10/03/2026 -> any work experience prior to 10/03/2026 yields 0m 0d.
 */
export function resolveQualifyingTitleCutoff(
  educationAnalysis: EducationItem[] | undefined | null
): QualifyingTitleCutoff | null {
  if (!Array.isArray(educationAnalysis) || educationAnalysis.length === 0) {
    return null;
  }

  const withValidDate = educationAnalysis
    .filter((edu) => !isInformalOrNonDegreeEducation(edu))
    .map((edu) => ({
      edu,
      dateMs: parseFlexibleDate(edu.date),
    }))
    .filter((entry): entry is { edu: EducationItem; dateMs: number } => entry.dateMs !== null);

  if (withValidDate.length === 0) return null;

  // Priority 1: Formal titles explicitly verified as meeting the profile requirement
  const explicitlyQualifying = withValidDate.filter(
    (entry) =>
      entry.edu.meetsProfileRequirement === true &&
      entry.edu.educationCategory !== 'Educación Informal'
  );

  let candidates = explicitlyQualifying;

  // Priority 2: If meetsProfileRequirement wasn't explicitly set to true on any item,
  // consider formal university/technological/technical degrees (hierarchyLevel >= 2)
  // that were NOT explicitly rejected (meetsProfileRequirement !== false).
  if (candidates.length === 0) {
    const nonRejectedFormal = withValidDate.filter(
      (entry) =>
        entry.edu.meetsProfileRequirement !== false &&
        (entry.edu.educationCategory === 'Educación Formal' ||
          entry.edu.type === 'Diploma' ||
          entry.edu.type === 'Acta') &&
        Number(entry.edu.hierarchyLevel || 0) >= 2
    );
    // Prefer Tecnólogo/Profesional (hierarchy >= 3) over lower non-qualifying degrees if present
    const higherFormal = nonRejectedFormal.filter(
      (entry) => Number(entry.edu.hierarchyLevel || 0) >= 3
    );
    candidates = higherFormal.length > 0 ? higherFormal : nonRejectedFormal;
  }

  if (candidates.length === 0) return null;

  // Choose the EARLIEST qualifying title date so postgrads never invalidate valid post-undergrad experience
  candidates.sort((a, b) => a.dateMs - b.dateMs);
  const chosen = candidates[0];

  return {
    cutoffMs: chosen.dateMs,
    formattedDate: formatUtcDateDmy(chosen.dateMs),
    title: chosen.edu.title || 'Título habilitante',
    institution: chosen.edu.institution || chosen.edu.issuingEntity || '',
    academicLevel: chosen.edu.academicLevel || chosen.edu.type || 'Formación Formal',
  };
}

export interface CalculateNetDurationOptions {
  referenceNowMs?: number;
  minQualifyingDateMs?: number | null;
  qualifyingTitleDateLabel?: string;
  qualifyingTitleName?: string;
}

export interface NetDurationAudit {
  months: number;
  days: number;
  totalDays: number;
  totalYears: number;
  overlapDaysRemoved: number;
  parsedRangeCount: number;
  preGraduationDaysExcluded: number;
  preGraduationExcludedCount: number;
  preGraduationAlerts: string[];
  futureOrInvertedDateAlerts: string[];
}

/**
 * Deterministic SENA experience calculator (non-overlapping interval union + post-graduation cutoff):
 * - Computes inclusive calendar days per certificate (end - start + 1).
 * - Enforces post-graduation cutoff when a qualifying title graduation date is provided:
 *   - Periods ending strictly before graduation yield 0m 0d and are flagged preGraduationExcluded.
 *   - Periods straddling graduation are clipped to start on the graduation date.
 * - Merges overlapping or contiguous date ranges so concurrent jobs are never double-counted.
 * - Flags future dates, inverted ranges (start > end), and unreadable dates transparently.
 */
export function calculateNetDuration(
  items: ExperienceItem[],
  groupLabel: string,
  referenceOrOptions?: number | CalculateNetDurationOptions
): NetDurationAudit {
  const opts: CalculateNetDurationOptions =
    typeof referenceOrOptions === 'number'
      ? { referenceNowMs: referenceOrOptions }
      : referenceOrOptions || {};
  const referenceNowMs = opts.referenceNowMs ?? Date.now();
  const minQualifyingDateMs =
    typeof opts.minQualifyingDateMs === 'number' ? opts.minQualifyingDateMs : null;
  const cutoffLabel =
    opts.qualifyingTitleDateLabel ||
    (minQualifyingDateMs !== null ? formatUtcDateDmy(minQualifyingDateMs) : '');

  if (!items || items.length === 0) {
    return {
      months: 0,
      days: 0,
      totalDays: 0,
      totalYears: 0,
      overlapDaysRemoved: 0,
      parsedRangeCount: 0,
      preGraduationDaysExcluded: 0,
      preGraduationExcludedCount: 0,
      preGraduationAlerts: [],
      futureOrInvertedDateAlerts: [],
    };
  }

  const nowPlusBufferMs = referenceNowMs + 7 * MS_PER_DAY;
  const ranges: { start: number; end: number }[] = [];
  const preGraduationAlerts: string[] = [];
  const futureOrInvertedDateAlerts: string[] = [];
  let rawSumDays = 0;
  let preGraduationDaysExcluded = 0;
  let preGraduationExcludedCount = 0;
  let sawAnyValidParsedDate = false;

  for (const item of items) {
    const start = parseFlexibleDate(item.startDate, referenceNowMs);
    const end = parseFlexibleDate(item.endDate, referenceNowMs);
    const label = `${item.company || 'Certificación'} (${item.startDate || '?'} a ${item.endDate || '?'})`;

    if (start !== null && start > nowPlusBufferMs) {
      futureOrInvertedDateAlerts.push(
        `[${groupLabel}] Fecha de inicio futura detectada en ${label}.`
      );
    }
    if (end !== null && end > nowPlusBufferMs) {
      futureOrInvertedDateAlerts.push(
        `[${groupLabel}] Fecha de finalización futura detectada en ${label}.`
      );
    }

    if (start !== null && end !== null) {
      sawAnyValidParsedDate = true;
      if (start > end) {
        futureOrInvertedDateAlerts.push(
          `[${groupLabel}] Fechas invertidas (inicio posterior a fin) en ${label}; periodo excluido del cálculo automático.`
        );
        continue;
      }

      if (minQualifyingDateMs !== null) {
        // Case A: Experience ended strictly BEFORE qualifying degree graduation date -> 0m 0d
        if (end < minQualifyingDateMs) {
          const excludedDays = Math.round((end - start) / MS_PER_DAY) + 1;
          preGraduationDaysExcluded += excludedDays;
          preGraduationExcludedCount += 1;
          item.durationMonths = 0;
          item.durationDays = 0;
          item.preGraduationExcluded = true;
          item.preGraduationDaysDiscounted = excludedDays;
          item.effectiveStartDate = undefined;
          item.qualifyingTitleDateUsed = cutoffLabel;
          preGraduationAlerts.push(
            `[${groupLabel}] Excluida por ser anterior a la obtención del título habilitante (${cutoffLabel}): ${label} (${excludedDays} días previos no computables).`
          );
          continue;
        }

        // Case B: Experience started before graduation and continued on/after graduation -> clip start
        if (start < minQualifyingDateMs) {
          const discountedDays = Math.round((minQualifyingDateMs - start) / MS_PER_DAY);
          const effectiveStart = minQualifyingDateMs;
          const itemDays = Math.round((end - effectiveStart) / MS_PER_DAY) + 1;
          preGraduationDaysExcluded += discountedDays;
          item.durationMonths = Math.floor(itemDays / 30);
          item.durationDays = itemDays % 30;
          item.preGraduationExcluded = false;
          item.preGraduationDaysDiscounted = discountedDays;
          item.effectiveStartDate = cutoffLabel;
          item.qualifyingTitleDateUsed = cutoffLabel;
          rawSumDays += itemDays;
          ranges.push({ start: effectiveStart, end });
          preGraduationAlerts.push(
            `[${groupLabel}] Recortada a fecha de titulación habilitante (${cutoffLabel}): ${label} (${discountedDays} días previos descontados; ${itemDays} días computados).`
          );
          continue;
        }

        // Case C: Experience entirely on or after graduation date
        item.preGraduationExcluded = false;
        item.preGraduationDaysDiscounted = 0;
        item.effectiveStartDate = undefined;
        item.qualifyingTitleDateUsed = cutoffLabel;
      }

      const itemDays = Math.round((end - start) / MS_PER_DAY) + 1;
      item.durationMonths = Math.floor(itemDays / 30);
      item.durationDays = itemDays % 30;
      rawSumDays += itemDays;
      ranges.push({ start, end });
    } else {
      futureOrInvertedDateAlerts.push(
        `[${groupLabel}] Fechas no legibles o incompletas en ${label}; requiere revisión manual del soporte.`
      );
    }
  }

  if (ranges.length === 0) {
    // If valid dates WERE parsed but all were excluded (e.g., pre-graduation or inverted), total MUST be 0!
    if (sawAnyValidParsedDate) {
      return {
        months: 0,
        days: 0,
        totalDays: 0,
        totalYears: 0,
        overlapDaysRemoved: 0,
        parsedRangeCount: 0,
        preGraduationDaysExcluded,
        preGraduationExcludedCount,
        preGraduationAlerts,
        futureOrInvertedDateAlerts,
      };
    }

    const fallbackDays = items.reduce(
      (acc, it) =>
        acc + (Number(it.durationMonths) || 0) * 30 + (Number(it.durationDays) || 0),
      0
    );
    return {
      months: Math.floor(fallbackDays / 30),
      days: fallbackDays % 30,
      totalDays: fallbackDays,
      totalYears: Number((fallbackDays / 365).toFixed(2)),
      overlapDaysRemoved: 0,
      parsedRangeCount: 0,
      preGraduationDaysExcluded,
      preGraduationExcludedCount,
      preGraduationAlerts,
      futureOrInvertedDateAlerts,
    };
  }

  ranges.sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  let current = { ...ranges[0] };
  for (let i = 1; i < ranges.length; i++) {
    const next = ranges[i];
    if (next.start <= current.end) {
      current.end = Math.max(current.end, next.end);
    } else {
      merged.push(current);
      current = { ...next };
    }
  }
  merged.push(current);

  let totalDays = 0;
  for (const range of merged) {
    totalDays += Math.round((range.end - range.start) / MS_PER_DAY) + 1;
  }

  const overlapDaysRemoved = Math.max(0, rawSumDays - totalDays);

  return {
    months: Math.floor(totalDays / 30),
    days: totalDays % 30,
    totalDays,
    totalYears: Number((totalDays / 365).toFixed(2)),
    overlapDaysRemoved,
    parsedRangeCount: ranges.length,
    preGraduationDaysExcluded,
    preGraduationExcludedCount,
    preGraduationAlerts,
    futureOrInvertedDateAlerts,
  };
}

export function buildModalityCalculation(
  modality: ContractModality,
  baseRateRaw?: string
): ModalityCalculation {
  const info =
    CONTRACT_MODALITIES_2027.find((m) => m.id === modality) ||
    CONTRACT_MODALITIES_2027[0];
  const parsedRate = baseRateRaw
    ? Number(String(baseRateRaw).replace(/[^\d.]/g, ''))
    : NaN;
  const validRate = Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : null;

  let estimatedFee: number | null = null;
  if (validRate !== null) {
    if (info.percentage !== null) {
      estimatedFee = Math.round((validRate * info.percentage) / 100);
    } else {
      estimatedFee = validRate;
    }
  }

  return {
    modality: info.id,
    label: info.label,
    monthlyHours: info.hours,
    feePercentage: info.percentage,
    estimatedFee,
    normativeReference:
      'Circular 3-2026-000216, Numeral 5 (Lineamientos complementarios — Vigencia 2027)',
  };
}
