import { CONTRACT_MODALITIES_2027 } from '../data/normativa2027.ts';
import type {
  ContractModality,
  ExperienceItem,
  ModalityCalculation,
} from '../types.ts';

const MS_PER_DAY = 86_400_000;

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

export interface NetDurationAudit {
  months: number;
  days: number;
  totalDays: number;
  totalYears: number;
  overlapDaysRemoved: number;
  parsedRangeCount: number;
  futureOrInvertedDateAlerts: string[];
}

/**
 * Deterministic SENA experience calculator (non-overlapping interval union):
 * - Computes inclusive calendar days per certificate (end - start + 1).
 * - Merges overlapping or contiguous date ranges so concurrent jobs are never double-counted.
 * - Flags future dates, inverted ranges (start > end), and unreadable dates transparently.
 */
export function calculateNetDuration(
  items: ExperienceItem[],
  groupLabel: string,
  referenceNowMs: number = Date.now()
): NetDurationAudit {
  if (!items || items.length === 0) {
    return {
      months: 0,
      days: 0,
      totalDays: 0,
      totalYears: 0,
      overlapDaysRemoved: 0,
      parsedRangeCount: 0,
      futureOrInvertedDateAlerts: [],
    };
  }

  const nowPlusBufferMs = referenceNowMs + 7 * MS_PER_DAY;
  const ranges: { start: number; end: number }[] = [];
  const futureOrInvertedDateAlerts: string[] = [];
  let rawSumDays = 0;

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
      if (start > end) {
        futureOrInvertedDateAlerts.push(
          `[${groupLabel}] Fechas invertidas (inicio posterior a fin) en ${label}; periodo excluido del cálculo automático.`
        );
        continue;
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
      futureOrInvertedDateAlerts,
    };
  }

  ranges.sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  let current = { ...ranges[0] };
  for (let i = 1; i < ranges.length; i++) {
    const next = ranges[i];
    // Merge overlapping OR directly adjacent day intervals cleanly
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
