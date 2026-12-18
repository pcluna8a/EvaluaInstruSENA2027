import type {
  CandidateProfile,
  CommitteeBackupPayload,
  CommitteeCandidateRecord,
  CorroborationLogEntry,
  EvaluatorIdentity,
  NeedProfileTemplate,
  PriorityTier2027,
} from '../types';

const CANDIDATES_STORAGE_KEY = 'instrusena-2027-committee-records-v1';
const CORROBORATION_STORAGE_KEY = 'instrusena-2027-corroboration-logs-v1';
const EVALUATOR_STORAGE_KEY = 'instrusena-2027-evaluator-identity-v1';
const IDONEIDAD_DRAFT_STORAGE_KEY = 'instrusena-2027-idoneidad-draft-v1';
const NEED_PROFILES_STORAGE_KEY = 'instrusena-2027-need-profiles-v1';

export interface IdoneidadDraft {
  candidate: CandidateProfile;
  profileText: string;
  savedAt: string;
}

export const loadCommitteeRecords = (): CommitteeCandidateRecord[] => {
  try {
    const raw = localStorage.getItem(CANDIDATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const saveCommitteeRecords = (records: CommitteeCandidateRecord[]) => {
  try {
    localStorage.setItem(CANDIDATES_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors
  }
};

export const loadCorroborationLogs = (): CorroborationLogEntry[] => {
  try {
    const raw = localStorage.getItem(CORROBORATION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const saveCorroborationLogs = (logs: CorroborationLogEntry[]) => {
  try {
    localStorage.setItem(CORROBORATION_STORAGE_KEY, JSON.stringify(logs));
  } catch {
    // Ignore storage quota errors
  }
};

export const loadEvaluatorIdentity = (): EvaluatorIdentity => {
  try {
    const raw = localStorage.getItem(EVALUATOR_STORAGE_KEY);
    if (!raw) return { name: '', role: 'Evaluador designado' };
    const parsed = JSON.parse(raw);
    return {
      name: typeof parsed?.name === 'string' ? parsed.name : '',
      role:
        typeof parsed?.role === 'string' && parsed.role.trim()
          ? parsed.role
          : 'Evaluador designado',
    };
  } catch {
    return { name: '', role: 'Evaluador designado' };
  }
};

export const saveEvaluatorIdentity = (identity: EvaluatorIdentity) => {
  try {
    localStorage.setItem(EVALUATOR_STORAGE_KEY, JSON.stringify(identity));
  } catch {
    // Ignore storage errors
  }
};

export const loadIdoneidadDraft = (): IdoneidadDraft | null => {
  try {
    const raw = localStorage.getItem(IDONEIDAD_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.candidate) return null;
    return parsed as IdoneidadDraft;
  } catch {
    return null;
  }
};

export const saveIdoneidadDraft = (draft: IdoneidadDraft) => {
  try {
    localStorage.setItem(IDONEIDAD_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage errors
  }
};

export const clearIdoneidadDraft = () => {
  try {
    localStorage.removeItem(IDONEIDAD_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
};

export const loadNeedProfiles = (): NeedProfileTemplate[] => {
  try {
    const raw = localStorage.getItem(NEED_PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const saveNeedProfiles = (profiles: NeedProfileTemplate[]) => {
  try {
    localStorage.setItem(NEED_PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // Ignore storage errors
  }
};

export const mergeNeedProfiles = (
  existing: NeedProfileTemplate[],
  incoming: NeedProfileTemplate[]
): NeedProfileTemplate[] => {
  const map = new Map<string, NeedProfileTemplate>();
  for (const item of existing) {
    map.set(item.id, item);
  }
  for (const inc of incoming) {
    const prev = map.get(inc.id);
    if (!prev || new Date(inc.updatedAt || 0).getTime() >= new Date(prev.updatedAt || 0).getTime()) {
      map.set(inc.id, inc);
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    a.needCode.localeCompare(b.needCode, 'es')
  );
};

export const buildCommitteeBackup = (
  records: CommitteeCandidateRecord[],
  corroborationLogs: CorroborationLogEntry[]
): CommitteeBackupPayload => ({
  version: '2027.1',
  exportedAt: new Date().toISOString(),
  regional: 'SENA Regional Huila',
  records,
  corroborationLogs,
});

export const downloadCommitteeBackupJson = (
  records: CommitteeCandidateRecord[],
  corroborationLogs: CorroborationLogEntry[]
) => {
  const payload = buildCommitteeBackup(records, corroborationLogs);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `Respaldo_Comite_InstruSENA_2027_${dateStamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

export const parseAndValidateBackupJson = (
  rawText: string
): { payload: CommitteeBackupPayload | null; error: string | null } => {
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') {
      return {
        payload: null,
        error: 'El archivo JSON no tiene una estructura válida de respaldo.',
      };
    }

    const rawRecords = Array.isArray(parsed.records) ? parsed.records : null;
    const rawLogs = Array.isArray(parsed.corroborationLogs)
      ? parsed.corroborationLogs
      : [];

    if (!rawRecords) {
      return {
        payload: null,
        error:
          'El archivo no contiene el arreglo "records" de aspirantes de InstruSENA 2027.',
      };
    }

    const validRecords: CommitteeCandidateRecord[] = rawRecords.filter(
      (r: any) =>
        r &&
        typeof r === 'object' &&
        typeof r.id === 'string' &&
        typeof r.candidateName === 'string' &&
        typeof r.apeStatus === 'string'
    );

    const validLogs: CorroborationLogEntry[] = rawLogs.filter(
      (l: any) =>
        l &&
        typeof l === 'object' &&
        typeof l.id === 'string' &&
        typeof l.entityName === 'string'
    );

    if (rawRecords.length > 0 && validRecords.length === 0) {
      return {
        payload: null,
        error:
          'Ninguno de los registros en el archivo coincide con el formato oficial de InstruSENA 2027.',
      };
    }

    return {
      payload: {
        version: '2027.1',
        exportedAt:
          typeof parsed.exportedAt === 'string'
            ? parsed.exportedAt
            : new Date().toISOString(),
        regional:
          typeof parsed.regional === 'string'
            ? parsed.regional
            : 'SENA Regional Huila',
        records: validRecords,
        corroborationLogs: validLogs,
      },
      error: null,
    };
  } catch {
    return {
      payload: null,
      error:
        'No se pudo leer el archivo JSON. Verifica que sea un respaldo exportado desde InstruSENA 2027.',
    };
  }
};

const norm = (val?: string) => (val || '').trim().toLowerCase();

export const mergeCommitteeRecords = (
  existing: CommitteeCandidateRecord[],
  incoming: CommitteeCandidateRecord[]
): CommitteeCandidateRecord[] => {
  const result = [...existing];
  for (const inc of incoming) {
    const idxById = result.findIndex((r) => r.id === inc.id);
    if (idxById >= 0) {
      const prevTs = new Date(result[idxById].updatedAt || 0).getTime();
      const incTs = new Date(inc.updatedAt || 0).getTime();
      if (incTs >= prevTs) {
        result[idxById] = inc;
      }
      continue;
    }

    const normDoc = norm(inc.candidateId);
    const normNeed = norm(inc.needCode);
    const idxByDoc = normDoc
      ? result.findIndex(
          (r) =>
            norm(r.candidateId) === normDoc &&
            norm(r.needCode) === normNeed
        )
      : -1;

    if (idxByDoc >= 0) {
      const prevTs = new Date(result[idxByDoc].updatedAt || 0).getTime();
      const incTs = new Date(inc.updatedAt || 0).getTime();
      if (incTs >= prevTs) {
        result[idxByDoc] = { ...result[idxByDoc], ...inc, id: result[idxByDoc].id };
      }
      continue;
    }

    result.unshift(inc);
  }
  return result;
};

export const mergeCorroborationLogs = (
  existing: CorroborationLogEntry[],
  incoming: CorroborationLogEntry[]
): CorroborationLogEntry[] => {
  const seen = new Set(existing.map((l) => l.id));
  const merged = [...existing];
  for (const log of incoming) {
    if (!seen.has(log.id)) {
      seen.add(log.id);
      merged.push(log);
    }
  }
  return merged.sort(
    (a, b) =>
      new Date(b.loggedAt || 0).getTime() - new Date(a.loggedAt || 0).getTime()
  );
};

const TIER_WEIGHT: Record<PriorityTier2027, number> = {
  G1_PROTECCION_CONSTITUCIONAL: 1,
  G2_CURVA_APRENDIZAJE: 2,
  G3_CRITERIOS_OBJETIVOS: 3,
};

const CONCEPT_WEIGHT: Record<CommitteeCandidateRecord['concept'], number> = {
  CUMPLE: 1,
  PENDIENTE: 2,
  'NO CUMPLE': 3,
};

/**
 * Ranks candidates following Circular 3-2026-000216 Literal g:
 * 1. CUMPLE precedes PENDIENTE and NO CUMPLE.
 * 2. Priority tier: g.1 Protección Constitucional (2026) -> g.2 Curva >10 años SENA -> g.3 Criterios Objetivos DFP.
 * 3. Tie-breaker inside g.2 & g.3: higher SENA experience years, then higher combined teaching + professional months.
 */
export const sortCandidatesByCircular216 = (
  records: CommitteeCandidateRecord[]
): CommitteeCandidateRecord[] => {
  return [...records].sort((a, b) => {
    const cDiff = CONCEPT_WEIGHT[a.concept] - CONCEPT_WEIGHT[b.concept];
    if (cDiff !== 0) return cDiff;

    const tDiff = TIER_WEIGHT[a.priorityTier] - TIER_WEIGHT[b.priorityTier];
    if (tDiff !== 0) return tDiff;

    if (a.priorityTier === 'G2_CURVA_APRENDIZAJE') {
      const senaDiff = (b.senaExperienceYears || 0) - (a.senaExperienceYears || 0);
      if (senaDiff !== 0) return senaDiff;
    }

    const totalExpA =
      (a.totalTeachingMonths || 0) + (a.totalProfessionalMonths || 0);
    const totalExpB =
      (b.totalTeachingMonths || 0) + (b.totalProfessionalMonths || 0);
    if (totalExpB !== totalExpA) return totalExpB - totalExpA;

    return a.candidateName.localeCompare(b.candidateName, 'es');
  });
};

export interface Window36HoursStatus {
  active: boolean;
  expired: boolean;
  urgent: boolean;
  remainingMs: number;
  formattedRemaining: string;
  deadlineIso: string;
}

const HOURS_36_MS = 36 * 60 * 60 * 1000;

export const compute36HourStatus = (
  preselectedAt?: string,
  nowMs: number = Date.now()
): Window36HoursStatus | null => {
  if (!preselectedAt) return null;
  const startMs = new Date(preselectedAt).getTime();
  if (Number.isNaN(startMs)) return null;

  const deadlineMs = startMs + HOURS_36_MS;
  const remainingMs = deadlineMs - nowMs;

  if (remainingMs <= 0) {
    return {
      active: true,
      expired: true,
      urgent: true,
      remainingMs: 0,
      formattedRemaining: '00h 00m (Vencido)',
      deadlineIso: new Date(deadlineMs).toISOString(),
    };
  }

  const totalMinutes = Math.floor(remainingMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  return {
    active: true,
    expired: false,
    urgent: hours < 6,
    remainingMs,
    formattedRemaining: `${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m`,
    deadlineIso: new Date(deadlineMs).toISOString(),
  };
};
