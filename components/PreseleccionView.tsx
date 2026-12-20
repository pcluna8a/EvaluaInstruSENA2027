import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  CloudUpload,
  Download,
  FileJson,
  FileOutput,
  FileSpreadsheet,
  FolderCheck,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
  Globe,
  RotateCcw,
} from 'lucide-react';
import {
  ACTIVE_STAGE_2027,
  CIES_OPERATIONAL_PROTOCOL_2027,
  CONTRACT_MODALITIES_2027,
  NO_CUMPLE_CAUSALS_CATALOG,
  PROGRAM_LEVEL_LABELS,
  PROGRAM_LEVEL_OPTIONS,
} from '../data/normativa2027';
import {
  compute36HourStatus,
  downloadCommitteeBackupJson,
  parseAndValidateBackupJson,
  sortCandidatesByCircular216,
} from '../utils/committeeStorage';
import { exportCommitteeExcel, exportNeedExcel } from '../utils/excelGenerator';
import { generateCommitteeCandidatePdf } from '../utils/pdfGenerator';
import { ConfirmDialog } from './ConfirmDialog';
import { GoogleSheetsSyncPanel } from './GoogleSheetsSyncPanel';
import type {
  ApeLifecycleStatus,
  CenterMemberSummary,
  CommitteeBackupPayload,
  CommitteeCandidateRecord,
  ContractModality,
  CorroborationLogEntry,
  PriorityTier2027,
  ProgramLevel,
  RejectionCausalCode,
} from '../types';

interface PreseleccionViewProps {
  records: CommitteeCandidateRecord[];
  corroborationLogs: CorroborationLogEntry[];
  cloudUserEmail?: string | null;
  cloudUserName?: string | null;
  cloudConnected?: boolean;
  cloudError?: string | null;
  centerMembers?: CenterMemberSummary[];
  unsyncedLocalCount?: number;
  isSigningIn?: boolean;
  isSyncingLocal?: boolean;
  workspaceAccessToken?: string | null;
  isConnectingSheets?: boolean;
  onConnectGoogleSheets?: () => Promise<void>;
  onWorkspaceTokenExpired?: () => void;
  onSignInCloud?: () => void;
  onSignOutCloud?: () => void;
  onUploadLocalToCloud?: () => void;
  onDismissCloudError?: () => void;
  onUpsertRecord: (
    record: CommitteeCandidateRecord,
    options?: { debounce?: boolean }
  ) => void;
  onDeleteRecord: (id: string) => void;
  onDeleteCorroborationLog: (id: string) => void;
  onImportBackup: (
    records: CommitteeCandidateRecord[],
    logs: CorroborationLogEntry[],
    mode: 'merge' | 'replace'
  ) => void;
  onOpenNormativaMonitor: () => void;
}

const APE_STATUS_OPTIONS: ApeLifecycleStatus[] = [
  'Para verificación HV',
  'CUMPLE',
  'NO CUMPLE',
  'Preseleccionado',
  'Seleccionado',
  'Contratado',
];

const TIER_SHORT: Record<PriorityTier2027, string> = {
  G1_PROTECCION_CONSTITUCIONAL: 'g.1 Protección Const. (2026)',
  G2_CURVA_APRENDIZAJE: 'g.2 Curva >10 años SENA',
  G3_CRITERIOS_OBJETIVOS: 'g.3 Criterios Objetivos DFP',
};

const getSenaMonthsDays = (rec: CommitteeCandidateRecord) => {
  if (
    rec.senaExperienceMonths !== undefined ||
    rec.senaExperienceDays !== undefined
  ) {
    return {
      months: Math.max(0, Math.floor(rec.senaExperienceMonths ?? 0)),
      days: Math.max(0, Math.floor(rec.senaExperienceDays ?? 0)),
    };
  }
  const approxDays = Math.max(
    0,
    Math.round((rec.senaExperienceYears || 0) * 365.25)
  );
  return {
    months: Math.floor(approxDays / 30),
    days: approxDays % 30,
  };
};

export const PreseleccionView: React.FC<PreseleccionViewProps> = ({
  records,
  corroborationLogs,
  cloudUserEmail = null,
  cloudUserName = null,
  cloudConnected = false,
  cloudError = null,
  centerMembers = [],
  unsyncedLocalCount = 0,
  isSigningIn = false,
  isSyncingLocal = false,
  workspaceAccessToken = null,
  isConnectingSheets = false,
  onConnectGoogleSheets,
  onWorkspaceTokenExpired,
  onSignInCloud,
  onSignOutCloud,
  onUploadLocalToCloud,
  onDismissCloudError,
  onUpsertRecord,
  onDeleteRecord,
  onDeleteCorroborationLog,
  onImportBackup,
  onOpenNormativaMonitor,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [selectedNeed, setSelectedNeed] = useState<string>('TODAS');
  const [statusFilter, setStatusFilter] = useState<string>('TODOS');
  const [searchQuery, setSearchQuery] = useState('');
  const [showManualForm, setShowManualForm] = useState(false);
  const [showGoogleSheetsPanel, setShowGoogleSheetsPanel] = useState(true);

  // Backup import & safe deletion dialogs
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingBackup, setPendingBackup] =
    useState<CommitteeBackupPayload | null>(null);
  const [backupBanner, setBackupBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [pendingDeleteRecord, setPendingDeleteRecord] =
    useState<CommitteeCandidateRecord | null>(null);
  const [pendingDeleteLog, setPendingDeleteLog] =
    useState<CorroborationLogEntry | null>(null);
  const [showCiesProtocol, setShowCiesProtocol] = useState(false);
  const [manualFormError, setManualFormError] = useState<string | null>(null);

  // Re-notification reason inline prompt state
  const [reNotifyId, setReNotifyId] = useState<string | null>(null);
  const [reNotifyReason, setReNotifyReason] = useState('');

  const handleSelectBackupFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupBanner(null);
    try {
      const text = await file.text();
      const { payload, error } = parseAndValidateBackupJson(text);
      if (error || !payload) {
        setBackupBanner({
          type: 'error',
          message: error || 'El archivo de respaldo no es válido.',
        });
        return;
      }
      setPendingBackup(payload);
    } catch {
      setBackupBanner({
        type: 'error',
        message: 'No se pudo leer el archivo seleccionado.',
      });
    }
  };

  const handleApplyBackup = (mode: 'merge' | 'replace') => {
    if (!pendingBackup) return;
    onImportBackup(pendingBackup.records, pendingBackup.corroborationLogs, mode);
    setBackupBanner({
      type: 'success',
      message:
        mode === 'merge'
          ? `Respaldo combinado sin duplicar: ${pendingBackup.records.length} aspirante(s) y ${pendingBackup.corroborationLogs.length} registro(s) de bitácora procesados.`
          : `Tablero reemplazado desde respaldo: ${pendingBackup.records.length} aspirante(s) y ${pendingBackup.corroborationLogs.length} registro(s) de bitácora cargados.`,
    });
    setPendingBackup(null);
  };

  // Manual candidate form state
  const [manualForm, setManualForm] = useState({
    needCode: '',
    candidateName: '',
    candidateId: '',
    programLevel: 'tecnologo' as ProgramLevel,
    contractModality: 'periodo_fijo_160' as ContractModality,
    concept: 'CUMPLE' as 'CUMPLE' | 'NO CUMPLE',
    rejectionCausalCode: 'NINGUNA' as RejectionCausalCode,
    rejectionCausal: '',
    priorityTier: 'G3_CRITERIOS_OBJETIVOS' as PriorityTier2027,
    senaExperienceMonths: '0',
    senaExperienceDays: '0',
    totalTeachingMonths: '0',
    totalProfessionalMonths: '0',
    priorityTieBreakNote: '',
  });

  // Update live 36h clocks every 30 seconds
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  // Days remaining in Dec 9–20, 2026 verification window
  const stageDaysInfo = useMemo(() => {
    const endMs = new Date('2026-12-20T23:59:59-05:00').getTime();
    const diffDays = Math.ceil((endMs - nowMs) / (1000 * 60 * 60 * 24));
    if (diffDays < 0) return 'Etapa finalizada (20 dic 2026)';
    if (diffDays === 0) return 'Último día de verificación (20 dic 2026)';
    return `${diffDays} día${diffDays === 1 ? '' : 's'} restante${diffDays === 1 ? '' : 's'} hasta cierre (20 dic 2026)`;
  }, [nowMs]);

  const uniqueNeeds = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => set.add(r.needCode || 'Sin código asignado'));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [records]);

  const metrics = useMemo(() => {
    const cumple = records.filter((r) => r.concept === 'CUMPLE').length;
    const noCumple = records.filter((r) => r.concept === 'NO CUMPLE').length;
    const missingNoCumpleReason = records.filter(
      (r) => r.concept === 'NO CUMPLE' && !r.rejectionCausal?.trim()
    ).length;
    const preselected = records.filter(
      (r) => r.apeStatus === 'Preseleccionado'
    );
    const expired36h = preselected.filter(
      (r) => compute36HourStatus(r.preselectedAt, nowMs)?.expired
    ).length;
    const driveMatrixDone = records.filter((r) => r.driveMatrixLogged).length;
    const driveExcelDone = records.filter((r) => r.driveExcelUploaded).length;
    const drivePdfDone = records.filter((r) => r.drivePdfSignedUploaded).length;
    const evaluatedCount = cumple + noCumple;
    const manuallyAdjustedCount = records.filter(
      (r) => r.concept !== 'PENDIENTE' && r.manuallyAdjusted
    ).length;
    const confirmedWithoutOverrideCount = Math.max(
      0,
      evaluatedCount - manuallyAdjustedCount
    );
    const assertivenessPct =
      evaluatedCount > 0
        ? Math.round((confirmedWithoutOverrideCount / evaluatedCount) * 100)
        : null;
    const highConfCount = records.filter(
      (r) => r.confidenceLevel === 'ALTA'
    ).length;
    const reviewNeededCount = records.filter(
      (r) => r.confidenceLevel === 'MEDIA' || r.confidenceLevel === 'BAJA'
    ).length;
    return {
      total: records.length,
      cumple,
      noCumple,
      missingNoCumpleReason,
      preselectedCount: preselected.length,
      expired36h,
      driveMatrixDone,
      driveExcelDone,
      drivePdfDone,
      evaluatedCount,
      manuallyAdjustedCount,
      confirmedWithoutOverrideCount,
      assertivenessPct,
      highConfCount,
      reviewNeededCount,
    };
  }, [records, nowMs]);

  const groupedRanked = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = records.filter((rec) => {
      const needLabel = rec.needCode || 'Sin código asignado';
      if (selectedNeed !== 'TODAS' && needLabel !== selectedNeed) return false;
      if (statusFilter !== 'TODOS' && rec.apeStatus !== statusFilter)
        return false;
      if (!q) return true;
      return (
        rec.candidateName.toLowerCase().includes(q) ||
        rec.candidateId.toLowerCase().includes(q) ||
        needLabel.toLowerCase().includes(q) ||
        (rec.rejectionCausal || '').toLowerCase().includes(q)
      );
    });

    const groups = new Map<string, CommitteeCandidateRecord[]>();
    filtered.forEach((rec) => {
      const key = rec.needCode || 'Sin código asignado';
      const arr = groups.get(key) || [];
      arr.push(rec);
      groups.set(key, arr);
    });

    return Array.from(groups.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'es'))
      .map(([needCode, list]) => ({
        needCode,
        candidates: sortCandidatesByCircular216(list),
      }));
  }, [records, selectedNeed, statusFilter, searchQuery]);

  const handleStatusChange = (
    rec: CommitteeCandidateRecord,
    nextStatus: ApeLifecycleStatus
  ) => {
    const nowIso = new Date().toISOString();
    const updated: CommitteeCandidateRecord = {
      ...rec,
      apeStatus: nextStatus,
      updatedAt: nowIso,
    };
    if (nextStatus === 'Preseleccionado') {
      updated.preselectedAt = rec.preselectedAt || nowIso;
    } else if (nextStatus === 'CUMPLE' || nextStatus === 'NO CUMPLE') {
      updated.preselectedAt = undefined;
    }
    onUpsertRecord(updated);
  };

  const handleReturnToCumple = (rec: CommitteeCandidateRecord) => {
    onUpsertRecord({
      ...rec,
      apeStatus: 'CUMPLE',
      preselectedAt: undefined,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleConfirmReNotify = (rec: CommitteeCandidateRecord) => {
    const reason =
      reNotifyReason.trim() ||
      'Fuerza mayor o caso fortuito imputable exclusivamente al SENA (Circular 3-2026-000216, Lit. i).';
    onUpsertRecord({
      ...rec,
      apeStatus: 'Preseleccionado',
      preselectedAt: new Date().toISOString(),
      reNotificationCount: (rec.reNotificationCount || 0) + 1,
      reNotificationReason: reason,
      updatedAt: new Date().toISOString(),
    });
    setReNotifyId(null);
    setReNotifyReason('');
  };

  const handleTieBreakNoteChange = (
    rec: CommitteeCandidateRecord,
    note: string
  ) => {
    onUpsertRecord(
      {
        ...rec,
        priorityTieBreakNote: note,
        updatedAt: new Date().toISOString(),
      },
      { debounce: true }
    );
  };

  const handleToggleDriveFlag = (
    rec: CommitteeCandidateRecord,
    field: 'driveMatrixLogged' | 'driveExcelUploaded' | 'drivePdfSignedUploaded'
  ) => {
    onUpsertRecord({
      ...rec,
      [field]: !rec[field],
      updatedAt: new Date().toISOString(),
    });
  };

  const handleInlineRejectionCausalChange = (
    rec: CommitteeCandidateRecord,
    nextCausal: string
  ) => {
    onUpsertRecord(
      {
        ...rec,
        rejectionCausal: nextCausal,
        updatedAt: new Date().toISOString(),
      },
      { debounce: true }
    );
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setManualFormError(null);
    if (!manualForm.candidateName.trim()) return;
    const nowIso = new Date().toISOString();
    const isNoCumple = manualForm.concept === 'NO CUMPLE';
    const selectedCatalog = NO_CUMPLE_CAUSALS_CATALOG.find(
      (c) => c.code === manualForm.rejectionCausalCode
    );
    const resolvedCausal =
      manualForm.rejectionCausal.trim() || selectedCatalog?.formalTemplate || '';
    if (isNoCumple && !resolvedCausal) {
      setManualFormError(
        'Para registros NO CUMPLE es obligatorio diligenciar la causal o razón (regla Matriz CIES y Circular 216 Lit. f).'
      );
      return;
    }

    const senaMonths = Math.max(
      0,
      Math.floor(Number(manualForm.senaExperienceMonths) || 0)
    );
    const senaDays = Math.max(
      0,
      Math.min(29, Math.floor(Number(manualForm.senaExperienceDays) || 0))
    );
    const senaYears =
      Math.round(((senaMonths * 30 + senaDays) / 365.25) * 10) / 10;

    onUpsertRecord({
      id: `manual-${Date.now()}`,
      needCode: manualForm.needCode.trim() || 'NEC-2027-GENERAL',
      candidateName: manualForm.candidateName.trim(),
      candidateId: manualForm.candidateId.trim() || 'Sin ID',
      programLevel: manualForm.programLevel,
      contractModality: manualForm.contractModality,
      apeStatus: isNoCumple ? 'NO CUMPLE' : 'CUMPLE',
      concept: manualForm.concept,
      rejectionCausalCode: isNoCumple
        ? manualForm.rejectionCausalCode === 'NINGUNA'
          ? 'C-01'
          : manualForm.rejectionCausalCode
        : 'NINGUNA',
      rejectionCausal: isNoCumple ? resolvedCausal : '',
      priorityTier: manualForm.priorityTier,
      constitutionalProtection2026:
        manualForm.priorityTier === 'G1_PROTECCION_CONSTITUCIONAL',
      learningCurveOver10Years:
        manualForm.priorityTier === 'G2_CURVA_APRENDIZAJE' || senaYears > 10,
      senaExperienceYears: senaYears,
      senaExperienceMonths: senaMonths,
      senaExperienceDays: senaDays,
      totalTeachingMonths: Number(manualForm.totalTeachingMonths) || 0,
      totalProfessionalMonths: Number(manualForm.totalProfessionalMonths) || 0,
      technologicalCompliant: !isNoCumple,
      priorityTieBreakNote: manualForm.priorityTieBreakNote.trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    setManualForm({
      needCode: manualForm.needCode,
      candidateName: '',
      candidateId: '',
      programLevel: 'tecnologo',
      contractModality: 'periodo_fijo_160',
      concept: 'CUMPLE',
      rejectionCausalCode: 'NINGUNA',
      rejectionCausal: '',
      priorityTier: 'G3_CRITERIOS_OBJETIVOS',
      senaExperienceMonths: '0',
      senaExperienceDays: '0',
      totalTeachingMonths: '0',
      totalProfessionalMonths: '0',
      priorityTieBreakNote: '',
    });
    setShowManualForm(false);
  };

  return (
    <div className="space-y-8">
      {/* Stage Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-slate-200 dark:border-[#1B3447]">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Etapa Activa: {ACTIVE_STAGE_2027.displayRange} · {stageDaysInfo} · SENA Regional Huila
          </p>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
            Tablero de Preselección y Control APE (36 Horas)
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenNormativaMonitor}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Globe size={14} className="text-[#39A900]" />
            Micrositio
          </button>
          <button
            type="button"
            onClick={() => downloadCommitteeBackupJson(records, corroborationLogs)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileJson size={14} className="text-[#00324D] dark:text-[#7DD3FC]" />
            Respaldar (.json)
          </button>
          <button
            type="button"
            onClick={() => backupInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Upload size={14} />
            Restaurar (.json)
          </button>
          <input
            ref={backupInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleSelectBackupFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => setShowManualForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus size={14} />
            Registrar
          </button>
          <button
            type="button"
            onClick={() => setShowGoogleSheetsPanel((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
              showGoogleSheetsPanel
                ? 'border-[#39A900] bg-[#39A900]/10 text-[#1E5C00] dark:text-[#C6F6A6]'
                : 'border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FileSpreadsheet size={14} className="text-[#2D8600] dark:text-[#39A900]" />
            Google Sheets
          </button>
          <button
            type="button"
            onClick={() => exportCommitteeExcel(records, corroborationLogs)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#2D8600] hover:bg-[#39A900] text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download size={15} />
            Exportar Excel (.xlsx)
          </button>
        </div>
      </div>

      {/* Shared Center Cloud Matrix Collaboration Banner */}
      <div
        className={`rounded-xl border p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
          cloudConnected
            ? 'bg-emerald-50/70 dark:bg-[#0D2618]/65 border-emerald-300 dark:border-[#39A900]/45'
            : 'bg-white dark:bg-[#0C1E2B] border-slate-200 dark:border-[#1B3447]'
        }`}
      >
        <div className="flex items-start gap-3">
          <Cloud
            size={20}
            className={
              cloudConnected
                ? 'text-[#2D8600] dark:text-[#39A900] mt-0.5 shrink-0'
                : 'text-slate-400 mt-0.5 shrink-0'
            }
          />
          <div className="space-y-0.5">
            {cloudConnected ? (
              <>
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Matriz Compartida del Centro en Tiempo Real · SENA Regional Huila (CIES)
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Sesión activa: <strong>{cloudUserName || cloudUserEmail}</strong> ·{' '}
                  {centerMembers.length} evaluador{centerMembers.length === 1 ? '' : 'es'} en el espacio compartido
                  {centerMembers.length > 0
                    ? ` (${centerMembers
                        .slice(0, 4)
                        .map((m) => m.displayName.split(' ')[0])
                        .join(', ')}${centerMembers.length > 4 ? ` +${centerMembers.length - 4}` : ''})`
                    : ''}
                  . Todos los cambios y perfiles por Necesidad se sincronizan automáticamente.
                </p>
              </>
            ) : (
              <>
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Trabajando en modo local · Activa la Matriz Compartida en la Nube
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Inicia sesión con tu cuenta de Google para compartir en vivo las evaluaciones por Necesidad y la biblioteca de perfiles con todo el comité del Centro sin unir Excels manualmente.
                </p>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {cloudConnected ? (
            <>
              {unsyncedLocalCount > 0 && onUploadLocalToCloud && (
                <button
                  type="button"
                  onClick={onUploadLocalToCloud}
                  disabled={isSyncingLocal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                >
                  {isSyncingLocal ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <CloudUpload size={14} />
                  )}
                  Subir {unsyncedLocalCount} registro{unsyncedLocalCount === 1 ? '' : 's'} local{unsyncedLocalCount === 1 ? '' : 'es'}
                </button>
              )}
              {onSignOutCloud && (
                <button
                  type="button"
                  onClick={onSignOutCloud}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer"
                >
                  <LogOut size={13} />
                  Cerrar sesión
                </button>
              )}
            </>
          ) : (
            onSignInCloud && (
              <button
                type="button"
                onClick={onSignInCloud}
                disabled={isSigningIn}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {isSigningIn ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <LogIn size={14} />
                )}
                {isSigningIn ? 'Conectando...' : 'Conectar con Google'}
              </button>
            )
          )}
        </div>
      </div>

      {/* Live Google Sheets & Drive Integration Panel */}
      {showGoogleSheetsPanel && onConnectGoogleSheets && onWorkspaceTokenExpired && (
        <GoogleSheetsSyncPanel
          accessToken={workspaceAccessToken}
          isConnecting={isConnectingSheets}
          userEmail={cloudUserEmail}
          records={records}
          corroborationLogs={corroborationLogs}
          onConnectGoogleSheets={onConnectGoogleSheets}
          onTokenExpired={onWorkspaceTokenExpired}
          onImportCandidatesFromSheet={(imported) => {
            onImportBackup(imported, [], 'merge');
          }}
          onClose={() => setShowGoogleSheetsPanel(false)}
        />
      )}

      {cloudError && (
        <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle size={15} className="shrink-0" />
            <span>{cloudError}</span>
          </div>
          {onDismissCloudError && (
            <button
              type="button"
              onClick={onDismissCloudError}
              aria-label="Cerrar aviso de nube"
              className="p-1 hover:opacity-75 cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {backupBanner && (
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 text-xs ${
            backupBanner.type === 'success'
              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
              : 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {backupBanner.type === 'success' ? (
              <CheckCircle2 size={16} className="shrink-0" />
            ) : (
              <AlertTriangle size={16} className="shrink-0" />
            )}
            <span>{backupBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setBackupBanner(null)}
            aria-label="Cerrar notificación de respaldo"
            className="p-0.5 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 4-Column Tabular KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Aspirantes en Comité
          </p>
          <p className="mt-1.5 text-3xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
            {metrics.total}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {cloudConnected ? 'Sincronizado en tiempo real' : 'Guardado local automático'}
          </p>
        </div>

        <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Concepto CUMPLE / NO CUMPLE
          </p>
          <p className="mt-1.5 text-3xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
            <span className="text-emerald-700 dark:text-emerald-400">
              {metrics.cumple}
            </span>
            <span className="text-slate-400 mx-1.5 text-xl">/</span>
            <span className="text-red-700 dark:text-red-400">
              {metrics.noCumple}
            </span>
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Circular 3-2026-000216 Lit. f
          </p>
        </div>

        <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Preseleccionados (Reloj 36 h)
          </p>
          <p className="mt-1.5 text-3xl font-mono tabular-nums font-bold text-[#00324D] dark:text-[#7DD3FC]">
            {metrics.preselectedCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {metrics.expired36h > 0
              ? `${metrics.expired36h} con plazo vencido (revisar)`
              : 'Ventana oficial de aceptación'}
          </p>
        </div>

        <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Gestiones de Corroboración
          </p>
          <p className="mt-1.5 text-3xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
            {corroborationLogs.length}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Llamadas, correos y portales IES
          </p>
        </div>
      </div>

      {/* Real VRM Quality & Human-in-the-Loop Assertiveness Strip */}
      {metrics.evaluatedCount > 0 && (
        <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs">
          <span className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
            <ShieldCheck size={15} className="text-[#39A900]" />
            Indicadores Reales de Calidad VRM del Comité:
          </span>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <span>
              Confirmados sin ajuste manual:{' '}
              <strong className="text-emerald-700 dark:text-emerald-400">
                {metrics.confirmedWithoutOverrideCount}/{metrics.evaluatedCount}
                {metrics.assertivenessPct !== null ? ` (${metrics.assertivenessPct}%)` : ''}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Ajustes supervisados:{' '}
              <strong>{metrics.manuallyAdjustedCount}</strong>
            </span>
            {(metrics.highConfCount > 0 || metrics.reviewNeededCount > 0) && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Certeza registrada:{' '}
                  <strong>{metrics.highConfCount} Alta</strong> /{' '}
                  <strong>{metrics.reviewNeededCount} Media-Baja</strong>
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* CIES 3-Step Drive Delivery Protocol & Guardrail */}
      <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <FolderCheck size={15} className="text-[#39A900]" />
              Control de Entrega CIES (3 Pasos Drive):
            </span>
            <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
              Matriz Protegida:{' '}
              <strong>
                {metrics.driveMatrixDone}/{metrics.total}
              </strong>{' '}
              · Evaluaciones Excel:{' '}
              <strong>
                {metrics.driveExcelDone}/{metrics.total}
              </strong>{' '}
              · Evaluaciones PDF:{' '}
              <strong>
                {metrics.drivePdfDone}/{metrics.total}
              </strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowCiesProtocol((prev) => !prev)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#00324D] dark:text-[#7DD3FC] hover:underline cursor-pointer"
          >
            {showCiesProtocol ? 'Ocultar guía de entrega' : 'Ver reglas CIES y carpetas Drive'}
            {showCiesProtocol ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>

        {metrics.missingNoCumpleReason > 0 && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 flex flex-wrap items-center justify-between gap-2 text-xs text-red-800 dark:text-red-300">
            <span className="flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" />
              <strong>
                Atención: {metrics.missingNoCumpleReason} registro
                {metrics.missingNoCumpleReason === 1 ? '' : 's'} NO CUMPLE sin razón diligenciada.
              </strong>{' '}
              Complete la causal en la fila antes de transferir a la Matriz Protegida.
            </span>
            <button
              type="button"
              onClick={() => setStatusFilter('NO CUMPLE')}
              className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-red-600 hover:bg-red-700 text-white cursor-pointer"
            >
              Filtrar NO CUMPLE
            </button>
          </div>
        )}

        {showCiesProtocol && (
          <div className="pt-3 border-t border-slate-200 dark:border-[#1B3447] grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            {CIES_OPERATIONAL_PROTOCOL_2027.driveDeliverables.map((item) => (
              <div
                key={item.step}
                className="p-3 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-1"
              >
                <p className="font-mono font-semibold text-[#2D8600] dark:text-[#39A900] break-all">
                  {item.step}. {item.folder}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  {item.action}
                </p>
              </div>
            ))}
            <div className="md:col-span-3 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              <strong className="text-slate-700 dark:text-slate-300">
                Regla Matriz SENA:
              </strong>{' '}
              {CIES_OPERATIONAL_PROTOCOL_2027.senaMatrixRuleDetail}
            </div>
          </div>
        )}
      </div>

      {/* Optional Manual Entry Form */}
      {showManualForm && (
        <form
          onSubmit={handleManualSubmit}
          className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Registro Manual de Aspirante en Tablero del Comité
            </h2>
            <button
              type="button"
              onClick={() => setShowManualForm(false)}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <input
              type="text"
              required
              value={manualForm.needCode}
              onChange={(e) =>
                setManualForm({ ...manualForm, needCode: e.target.value })
              }
              placeholder="Código Necesidad (ej. CIES-ADSO-01)"
              className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              required
              value={manualForm.candidateName}
              onChange={(e) =>
                setManualForm({ ...manualForm, candidateName: e.target.value })
              }
              placeholder="Nombre completo del aspirante *"
              className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              value={manualForm.candidateId}
              onChange={(e) =>
                setManualForm({ ...manualForm, candidateId: e.target.value })
              }
              placeholder="Número de documento (CC)"
              className="px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
            />
            <select
              value={manualForm.concept}
              onChange={(e) =>
                setManualForm({
                  ...manualForm,
                  concept: e.target.value as 'CUMPLE' | 'NO CUMPLE',
                })
              }
              className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
            >
              <option value="CUMPLE">Concepto: CUMPLE</option>
              <option value="NO CUMPLE">Concepto: NO CUMPLE</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <select
              value={manualForm.priorityTier}
              onChange={(e) =>
                setManualForm({
                  ...manualForm,
                  priorityTier: e.target.value as PriorityTier2027,
                })
              }
              className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
            >
              <option value="G1_PROTECCION_CONSTITUCIONAL">
                g.1 Protección Constitucional (2026)
              </option>
              <option value="G2_CURVA_APRENDIZAJE">
                g.2 Curva de Aprendizaje (&gt;10 años SENA)
              </option>
              <option value="G3_CRITERIOS_OBJETIVOS">
                g.3 Criterios Objetivos DFP
              </option>
            </select>

            <select
              value={manualForm.programLevel}
              onChange={(e) =>
                setManualForm({
                  ...manualForm,
                  programLevel: e.target.value as ProgramLevel,
                })
              }
              className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
            >
              {PROGRAM_LEVEL_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              value={manualForm.contractModality}
              onChange={(e) =>
                setManualForm({
                  ...manualForm,
                  contractModality: e.target.value as ContractModality,
                })
              }
              className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
            >
              {CONTRACT_MODALITIES_2027.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.shortLabel}
                </option>
              ))}
            </select>

            <div className="grid grid-cols-4 gap-2">
              <input
                type="number"
                min="0"
                value={manualForm.senaExperienceMonths}
                onChange={(e) =>
                  setManualForm({
                    ...manualForm,
                    senaExperienceMonths: e.target.value,
                  })
                }
                title="Meses SENA totales acumulados (Matriz CIES: Años = 0)"
                placeholder="Mes SENA"
                className="px-2 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                min="0"
                max="29"
                value={manualForm.senaExperienceDays}
                onChange={(e) =>
                  setManualForm({
                    ...manualForm,
                    senaExperienceDays: e.target.value,
                  })
                }
                title="Días SENA adicionales (0-29)"
                placeholder="Días SENA"
                className="px-2 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                min="0"
                value={manualForm.totalTeachingMonths}
                onChange={(e) =>
                  setManualForm({
                    ...manualForm,
                    totalTeachingMonths: e.target.value,
                  })
                }
                title="Meses docencia"
                placeholder="Mes Doc"
                className="px-2 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
              />
              <input
                type="number"
                min="0"
                value={manualForm.totalProfessionalMonths}
                onChange={(e) =>
                  setManualForm({
                    ...manualForm,
                    totalProfessionalMonths: e.target.value,
                  })
                }
                title="Meses laboral"
                placeholder="Mes Lab"
                className="px-2 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {manualForm.concept === 'NO CUMPLE' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <select
                value={manualForm.rejectionCausalCode}
                onChange={(e) => {
                  const code = e.target.value as RejectionCausalCode;
                  const found = NO_CUMPLE_CAUSALS_CATALOG.find(
                    (c) => c.code === code
                  );
                  setManualForm({
                    ...manualForm,
                    rejectionCausalCode: code,
                    rejectionCausal: found ? found.formalTemplate : '',
                  });
                }}
                className="md:col-span-4 px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
              >
                <option value="NINGUNA">Seleccionar causal tipificada...</option>
                {NO_CUMPLE_CAUSALS_CATALOG.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} · {c.title}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={manualForm.rejectionCausal}
                onChange={(e) =>
                  setManualForm({
                    ...manualForm,
                    rejectionCausal: e.target.value,
                  })
                }
                placeholder="Detalle formal de la causal para aplicativo APE (Lit. f)..."
                className="md:col-span-8 px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          {manualFormError && (
            <p className="text-xs font-medium text-red-700 dark:text-red-400">
              {manualFormError}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#2D8600] hover:bg-[#39A900] text-white cursor-pointer"
            >
              Guardar en tablero
            </button>
          </div>
        </form>
      )}

      {/* Filter & Comparator Controls */}
      <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Comparador Automático por Necesidad y Orden de Prelación (Literal g)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Ordenamiento normativo: 1.º g.1 Protección Constitucional (2026) · 2.º g.2 Curva &gt;10 años SENA (desempate por experiencia específica) · 3.º g.3 Criterios Objetivos DFP.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedNeed}
              onChange={(e) => setSelectedNeed(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
            >
              <option value="TODAS">Todas las necesidades ({uniqueNeeds.length})</option>
              {uniqueNeeds.map((need) => (
                <option key={need} value={need}>
                  {need}
                </option>
              ))}
            </select>
            <div className="relative w-56">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar aspirante o CC..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        {/* Status Segmented Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-[#07131B] rounded-lg w-fit">
          {(['TODOS', ...APE_STATUS_OPTIONS] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === st
                  ? 'bg-white dark:bg-[#0C1E2B] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {st === 'TODOS' ? 'Todos' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Empty State or Ranked Groups */}
      {groupedRanked.length === 0 ? (
        <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-10 text-center space-y-3">
          <Users className="w-10 h-10 text-slate-400 mx-auto" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Aún no hay aspirantes registrados en el tablero de Preselección
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
            Evalúa aspirantes en las pestañas <strong>Idoneidad</strong> o{' '}
            <strong>Revisión</strong> y pulsa <em>&quot;Guardar en Preselección&quot;</em>, o registra un candidato manualmente para comparar órdenes de prelación g.1/g.2/g.3 y controlar el plazo oficial de 36 horas.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => setShowManualForm(true)}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#2D8600] hover:bg-[#39A900] text-white cursor-pointer"
            >
              Registrar primer aspirante
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {groupedRanked.map(({ needCode, candidates }) => (
            <div
              key={needCode}
              className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl overflow-hidden"
            >
              <div className="px-5 py-3.5 bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Necesidad: {needCode}
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    · {candidates.length} postulado{candidates.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {candidates.filter((c) => c.concept === 'CUMPLE').length} elegibles (CUMPLE)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      exportNeedExcel(needCode, candidates, corroborationLogs)
                    }
                    title="Descargar archivo Excel consolidado de esta Necesidad para la carpeta Drive Evaluaciones Excel"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-slate-300 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B] text-slate-700 dark:text-slate-200 hover:border-[#39A900] hover:text-[#2D8600] dark:hover:text-[#39A900] transition-colors cursor-pointer"
                  >
                    <Download size={12} />
                    Excel Necesidad (.xlsx)
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#1B3447] text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4 font-semibold w-12">Ord.</th>
                      <th className="py-3 px-4 font-semibold min-w-[200px]">Aspirante y Perfil</th>
                      <th className="py-3 px-4 font-semibold min-w-[190px]">Prelación Lit. g / Experiencia</th>
                      <th className="py-3 px-4 font-semibold min-w-[175px]">Estado APE</th>
                      <th className="py-3 px-4 font-semibold min-w-[220px]">Control 36 h / Causal APE</th>
                      <th className="py-3 px-4 font-semibold w-12 text-right">Acc.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                    {candidates.map((rec, idx) => {
                      const timer =
                        rec.apeStatus === 'Preseleccionado'
                          ? compute36HourStatus(rec.preselectedAt, nowMs)
                          : null;
                      return (
                        <tr
                          key={rec.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-[#07131B]/50 align-top"
                        >
                          <td className="py-3.5 px-4 font-mono tabular-nums font-bold text-slate-700 dark:text-slate-300">
                            #{idx + 1}
                          </td>
                          <td className="py-3.5 px-4 space-y-1">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">
                              {rec.candidateName}
                            </p>
                            <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              CC {rec.candidateId} ·{' '}
                              {PROGRAM_LEVEL_LABELS[rec.programLevel] ||
                                rec.programLevel}
                            </p>
                            {rec.revisionCorrectCount !== undefined && (
                              <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                Revisión 27 pts: {rec.revisionCorrectCount} OK ·{' '}
                                {rec.revisionObservationCount ?? 0} Obs ·{' '}
                                {rec.revisionMissingCount ?? 0} Falt
                              </p>
                            )}
                            {(rec.evaluatorName || rec.manuallyAdjusted) && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {rec.evaluatorName
                                  ? `Evaluador: ${rec.evaluatorName}`
                                  : ''}
                                {rec.evaluatorName && rec.manuallyAdjusted
                                  ? ' · '
                                  : ''}
                                {rec.manuallyAdjusted ? (
                                  <span
                                    title={rec.manualOverrideNote || ''}
                                    className="font-semibold text-[#00324D] dark:text-[#7DD3FC]"
                                  >
                                    Ajuste manual supervisado
                                  </span>
                                ) : null}
                              </p>
                            )}
                          </td>

                          <td className="py-3.5 px-4 space-y-1.5">
                            <p className="font-semibold text-slate-800 dark:text-slate-200">
                              {TIER_SHORT[rec.priorityTier]}
                            </p>
                            {(() => {
                              const sena = getSenaMonthsDays(rec);
                              return (
                                <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  SENA (Matriz): 0a · {sena.months}m {sena.days}d · Doc:{' '}
                                  {rec.totalTeachingMonths}m · Lab:{' '}
                                  {rec.totalProfessionalMonths}m
                                </p>
                              );
                            })()}
                            <input
                              type="text"
                              value={rec.priorityTieBreakNote || ''}
                              onChange={(e) =>
                                handleTieBreakNoteChange(rec, e.target.value)
                              }
                              placeholder="Razón de prelación / desempate..."
                              className="w-full px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-[#1B3447] bg-slate-50 dark:bg-[#07131B] text-slate-700 dark:text-slate-300 focus:outline-none focus:border-[#39A900]"
                            />
                            <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={Boolean(rec.driveMatrixLogged)}
                                  onChange={() =>
                                    handleToggleDriveFlag(rec, 'driveMatrixLogged')
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#39A900] focus:ring-[#39A900]"
                                />
                                Matriz
                              </label>
                              <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={Boolean(rec.driveExcelUploaded)}
                                  onChange={() =>
                                    handleToggleDriveFlag(rec, 'driveExcelUploaded')
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#39A900] focus:ring-[#39A900]"
                                />
                                Excel
                              </label>
                              <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={Boolean(rec.drivePdfSignedUploaded)}
                                  onChange={() =>
                                    handleToggleDriveFlag(
                                      rec,
                                      'drivePdfSignedUploaded'
                                    )
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#39A900] focus:ring-[#39A900]"
                                />
                                PDF firmado
                              </label>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 space-y-1.5">
                            <div className="flex items-center gap-1.5">
                              {rec.concept === 'CUMPLE' ? (
                                <CheckCircle2
                                  size={14}
                                  className="text-emerald-600 dark:text-emerald-400 shrink-0"
                                />
                              ) : rec.concept === 'NO CUMPLE' ? (
                                <XCircle
                                  size={14}
                                  className="text-red-600 dark:text-red-400 shrink-0"
                                />
                              ) : (
                                <Clock
                                  size={14}
                                  className="text-amber-600 dark:text-amber-400 shrink-0"
                                />
                              )}
                              <span
                                className={`font-semibold ${
                                  rec.concept === 'CUMPLE'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : rec.concept === 'NO CUMPLE'
                                    ? 'text-red-700 dark:text-red-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {rec.concept}
                              </span>
                            </div>
                            <select
                              value={rec.apeStatus}
                              onChange={(e) =>
                                handleStatusChange(
                                  rec,
                                  e.target.value as ApeLifecycleStatus
                                )
                              }
                              className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                            >
                              {APE_STATUS_OPTIONS.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </td>

                          <td className="py-3.5 px-4 space-y-2">
                            {rec.apeStatus === 'Preseleccionado' && timer ? (
                              <div className="space-y-1.5">
                                <p
                                  className={`font-mono tabular-nums font-bold flex items-center gap-1.5 ${
                                    timer.expired
                                      ? 'text-red-600 dark:text-red-400'
                                      : timer.urgent
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }`}
                                >
                                  <Clock size={13} />
                                  {timer.formattedRemaining}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Límite:{' '}
                                  {new Date(timer.deadlineIso).toLocaleString(
                                    'es-CO'
                                  )}
                                </p>
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleStatusChange(rec, 'Seleccionado')
                                    }
                                    className="px-2 py-1 text-[11px] font-semibold rounded bg-[#2D8600] text-white hover:bg-[#39A900] cursor-pointer"
                                  >
                                    Aceptó
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleReturnToCumple(rec)}
                                    className="px-2 py-1 text-[11px] font-medium rounded border border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    Devolver a Cumple
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReNotifyId(rec.id);
                                      setReNotifyReason('');
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                                  >
                                    <RotateCcw size={11} />
                                    Re-notificar 36h
                                  </button>
                                </div>

                                {reNotifyId === rec.id && (
                                  <div className="mt-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2">
                                    <p className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                                      Constancia fuerza mayor imputable al SENA (Lit. i):
                                    </p>
                                    <input
                                      type="text"
                                      value={reNotifyReason}
                                      onChange={(e) =>
                                        setReNotifyReason(e.target.value)
                                      }
                                      placeholder="Ej. Falla en correo de notificación APE..."
                                      className="w-full px-2 py-1 text-[11px] rounded bg-white dark:bg-[#07131B] border border-amber-300 dark:border-amber-800"
                                    />
                                    <div className="flex gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleConfirmReNotify(rec)
                                        }
                                        className="px-2.5 py-1 text-[11px] font-semibold rounded bg-amber-600 text-white cursor-pointer"
                                      >
                                        Reiniciar 36 h
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setReNotifyId(null)}
                                        className="px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                                      >
                                        Cancelar
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            ) : rec.concept === 'NO CUMPLE' ? (
                              <div className="space-y-1">
                                <p className="font-mono font-semibold text-red-700 dark:text-red-400">
                                  Causal {rec.rejectionCausalCode || 'C-01'}
                                </p>
                                {rec.rejectionCausal?.trim() ? (
                                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug line-clamp-3">
                                    {rec.rejectionCausal}
                                  </p>
                                ) : (
                                  <div className="space-y-1">
                                    <p className="text-[11px] font-semibold text-red-600 dark:text-red-400 flex items-center gap-1">
                                      <AlertTriangle size={11} />
                                      Falta razón NO CUMPLE (obligatoria)
                                    </p>
                                    <input
                                      type="text"
                                      value={rec.rejectionCausal || ''}
                                      onChange={(e) =>
                                        handleInlineRejectionCausalChange(
                                          rec,
                                          e.target.value
                                        )
                                      }
                                      placeholder="Escriba la razón para Matriz CIES..."
                                      className="w-full px-2 py-1 text-[11px] rounded border border-red-400 dark:border-red-700 bg-white dark:bg-[#07131B] text-slate-900 dark:text-slate-100 focus:outline-none"
                                    />
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {rec.apeStatus === 'Seleccionado'
                                  ? 'Aceptación confirmada · Listo para requisitos Lit. j'
                                  : rec.apeStatus === 'Contratado'
                                  ? 'Contrato suscrito Vigencia 2027'
                                  : 'Cambia estado a Preseleccionado para iniciar reloj de 36 h'}
                              </span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  const scopedLogs = corroborationLogs.filter(
                                    (log) =>
                                      (rec.candidateId &&
                                        log.candidateId === rec.candidateId) ||
                                      (rec.candidateName &&
                                        log.candidateName?.toLowerCase() ===
                                          rec.candidateName.toLowerCase())
                                  );
                                  void generateCommitteeCandidatePdf(rec, scopedLogs);
                                }}
                                title="Descargar Acta PDF individual para carpeta Drive Evaluaciones PDF"
                                aria-label={`Descargar PDF individual de ${rec.candidateName}`}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-[#2D8600] dark:text-slate-400 dark:hover:text-[#39A900] cursor-pointer"
                              >
                                <FileOutput size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteRecord(rec)}
                                aria-label={`Eliminar registro de ${rec.candidateName}`}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Corroboration Audit Log Table */}
      <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-[#1B3447] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <ShieldCheck size={16} className="text-[#39A900]" />
              Bitácora Consolidada de Corroboración de Entidades Emisoras
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Registro trazable de llamadas, correos y validaciones en portales oficiales realizadas por el Comité Evaluador.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {corroborationLogs.length} registros
          </span>
        </div>

        {corroborationLogs.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Cuando pulses clic sobre una universidad, empresa o entidad emisora en <strong>Idoneidad</strong> o <strong>Revisión</strong> y registres la corroboración, aparecerá aquí y se incluirá automáticamente en el consolidado Excel y las actas PDF.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-semibold">Fecha</th>
                  <th className="py-2.5 px-4 font-semibold">Entidad Emisora</th>
                  <th className="py-2.5 px-4 font-semibold">Aspirante / Soporte</th>
                  <th className="py-2.5 px-4 font-semibold">Canal y Resultado</th>
                  <th className="py-2.5 px-4 font-semibold">Contacto / Nota</th>
                  <th className="py-2.5 px-4 font-semibold w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                {corroborationLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {new Date(log.loggedAt).toLocaleString('es-CO')}
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                      {log.entityName}
                      <p className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        {log.entityType}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                      {log.candidateName || '—'}
                      {log.documentContext && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                          {log.documentContext}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          log.outcome === 'Confirmado auténtico'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : log.outcome === 'Inconsistencia / Alerta'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {log.outcome}
                      </span>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {log.channel}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                      {[log.contactedPerson, log.notes]
                        .filter(Boolean)
                        .join(' — ') || '—'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setPendingDeleteLog(log)}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        aria-label="Eliminar registro de bitácora"
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirm Restore Backup JSON */}
      <ConfirmDialog
        isOpen={Boolean(pendingBackup)}
        title="Restaurar respaldo JSON del Comité Evaluador"
        description={
          pendingBackup
            ? `El archivo contiene ${pendingBackup.records.length} aspirante(s) y ${pendingBackup.corroborationLogs.length} registro(s) de corroboración (exportado el ${new Date(
                pendingBackup.exportedAt
              ).toLocaleString(
                'es-CO'
              )}). ¿Desea combinarlos sin duplicar con sus datos actuales o reemplazar todo el tablero local?`
            : ''
        }
        confirmLabel="Combinar sin duplicar"
        secondaryLabel="Reemplazar todo"
        cancelLabel="Cancelar"
        variant="primary"
        onConfirm={() => handleApplyBackup('merge')}
        onSecondary={() => handleApplyBackup('replace')}
        onCancel={() => setPendingBackup(null)}
      />

      {/* Confirm Candidate Deletion */}
      <ConfirmDialog
        isOpen={Boolean(pendingDeleteRecord)}
        title="¿Eliminar aspirante del tablero de Preselección?"
        description={
          pendingDeleteRecord
            ? `Se eliminará el registro de ${pendingDeleteRecord.candidateName} (CC ${pendingDeleteRecord.candidateId}) en la necesidad ${pendingDeleteRecord.needCode}. Esta acción no se puede deshacer si no dispone de copia de respaldo (.json).`
            : ''
        }
        confirmLabel="Sí, eliminar aspirante"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={() => {
          if (pendingDeleteRecord) {
            onDeleteRecord(pendingDeleteRecord.id);
          }
          setPendingDeleteRecord(null);
        }}
        onCancel={() => setPendingDeleteRecord(null)}
      />

      {/* Confirm Corroboration Log Deletion */}
      <ConfirmDialog
        isOpen={Boolean(pendingDeleteLog)}
        title="¿Eliminar registro de bitácora de corroboración?"
        description={
          pendingDeleteLog
            ? `Se eliminará la constancia de corroboración con "${pendingDeleteLog.entityName}" (${pendingDeleteLog.outcome}).`
            : ''
        }
        confirmLabel="Sí, eliminar constancia"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={() => {
          if (pendingDeleteLog) {
            onDeleteCorroborationLog(pendingDeleteLog.id);
          }
          setPendingDeleteLog(null);
        }}
        onCancel={() => setPendingDeleteLog(null)}
      />
    </div>
  );
};
