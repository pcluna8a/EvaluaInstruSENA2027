import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  FileOutput,
  FileText,
  FileUp,
  Loader2,
  PhoneCall,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  CHECKLIST_27_PROTOCOL_2027,
  CIES_OPERATIONAL_PROTOCOL_2027,
  OFFICIAL_TITLE_VERIFICATION_PORTALS,
} from '../data/normativa2027';
import {
  auditRevisionDocuments2027,
  buildRevisionDossierFingerprint,
  buildStatelessBatches,
  clearBatchCheckpoint,
  estimateBatchCount,
  inspectSavedCheckpoint,
  isAbortError,
  type EvaluationProgressInfo,
} from '../services/geminiService';
import { generateRevisionPdf } from '../utils/pdfGenerator';
import {
  analyzeDossierCapacity,
  getPackageWeightStatus,
  OUT_OF_RANGE_SINGLE_FILE_BYTES,
  validateSelectedFiles,
  type FileQualityWarning,
} from '../utils/fileValidation';
import { optimizeFileLocally } from '../utils/localFileOptimizer';
import { expandZipAndClassifyFiles } from '../utils/zipExtractor';
import { ConfirmDialog } from './ConfirmDialog';
import { DossierCapacityInspector } from './DossierCapacityInspector';
import {
  EvaluationProgressCard,
  type ProgressStage,
} from './EvaluationProgressCard';
import type {
  CorroborationLogEntry,
  EvaluatorIdentity,
  IssuingEntityType,
  RevisionResult,
  UploadedFileItem,
} from '../types';

interface RevisionViewProps {
  evaluatorIdentity: EvaluatorIdentity;
  corroborationLogs: CorroborationLogEntry[];
  onSaveRevisionToPreseleccion: (payload: {
    candidateName: string;
    candidateId: string;
    correctCount: number;
    observationCount: number;
    missingCount: number;
    identityVerified: boolean;
  }) => void;
  onOpenEntityContact: (
    entityName: string,
    entityType?: IssuingEntityType | string,
    documentContext?: string,
    candidateName?: string,
    candidateId?: string
  ) => void;
}

type StatusFilter = 'TODOS' | 'CORRECTO' | 'OBSERVACIÓN' | 'FALTANTE' | 'CON_ENTIDAD';

const formatFileSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const REVISION_PROGRESS_STAGES: ProgressStage[] = [
  {
    label: 'Enviando paquete documental',
    detail: 'Verificando archivos cargados y huella de deduplicación.',
    activatesAtSec: 0,
  },
  {
    label: 'Auditando 27 ítems GTH-F-110',
    detail: 'Comprobando vigencias, firmas, REDAM, examen médico y APE 2027.',
    activatesAtSec: 4,
  },
  {
    label: 'Cruce de identidad y entidades',
    detail: 'Validando encabezados, logos y consistencia de nombre y cédula.',
    activatesAtSec: 11,
  },
];

export const RevisionView: React.FC<RevisionViewProps> = ({
  evaluatorIdentity,
  corroborationLogs,
  onSaveRevisionToPreseleccion,
  onOpenEntityContact,
}) => {
  const [files, setFiles] = useState<UploadedFileItem[]>([]);
  const [rejectedFileNotices, setRejectedFileNotices] = useState<string[]>([]);
  const [fileQualityWarnings, setFileQualityWarnings] = useState<
    FileQualityWarning[]
  >([]);
  const [zipNotices, setZipNotices] = useState<string[]>([]);
  const [isUnpackingZip, setIsUnpackingZip] = useState(false);
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditProgress, setAuditProgress] =
    useState<EvaluationProgressInfo | null>(null);
  const [checkpointRefreshTick, setCheckpointRefreshTick] = useState(0);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [result, setResult] = useState<RevisionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedToBoard, setSavedToBoard] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const auditAbortRef = useRef<AbortController | null>(null);

  const [protocolSearch, setProtocolSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('TODOS');
  const [checklistSearch, setChecklistSearch] = useState('');

  useEffect(() => {
    return () => {
      auditAbortRef.current?.abort();
    };
  }, []);

  const packageWeight = useMemo(() => getPackageWeightStatus(files), [files]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const rawFiles = Array.from(e.target.files) as File[];
    e.target.value = '';
    setError(null);

    const hasZip = rawFiles.some(
      (f) =>
        f.name.toLowerCase().endsWith('.zip') ||
        f.type === 'application/zip' ||
        f.type === 'application/x-zip-compressed'
    );
    if (hasZip) setIsUnpackingZip(true);

    try {
      const expanded = await expandZipAndClassifyFiles(
        rawFiles,
        'revision',
        false
      );
      if (expanded.zipSummaries.length > 0) {
        setZipNotices(expanded.zipSummaries);
      }

      const report = await validateSelectedFiles(
        expanded.items.map((item) => item.file),
        files
      );

      setRejectedFileNotices([...expanded.warnings, ...report.rejectedMessages]);

      if (report.qualityWarnings.length > 0) {
        setFileQualityWarnings((prev) => {
          const existingNames = new Set(prev.map((w) => w.fileName));
          const merged = [...prev];
          for (const warn of report.qualityWarnings) {
            if (!existingNames.has(warn.fileName)) {
              merged.push(warn);
            }
          }
          return merged;
        });
      }

      if (report.acceptedFiles.length > 0) {
        const incoming: UploadedFileItem[] = report.acceptedFiles.map(
          (file, idx) => ({
            id: `${Date.now()}-${idx}-${file.name}`,
            file,
            category: 'revision',
          })
        );
        setFiles((prev) => [...prev, ...incoming]);
      }
    } finally {
      if (hasZip) setIsUnpackingZip(false);
    }
  };

  const handleRemoveFile = (id: string) => {
    setFiles((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        setFileQualityWarnings((warns) =>
          warns.filter((w) => w.fileName !== target.file.name)
        );
      }
      return prev.filter((item) => item.id !== id);
    });
  };

  const handleRemoveOutOfRangeFiles = () => {
    setFiles((prev) => {
      const removedNames = new Set(
        prev
          .filter((item) => item.file.size > OUT_OF_RANGE_SINGLE_FILE_BYTES)
          .map((item) => item.file.name)
      );
      if (removedNames.size > 0) {
        setFileQualityWarnings((warns) =>
          warns.filter((w) => !removedNames.has(w.fileName))
        );
      }
      return prev.filter(
        (item) => item.file.size <= OUT_OF_RANGE_SINGLE_FILE_BYTES
      );
    });
  };

  const handleOptimizeImagesNow = async (): Promise<{
    optimizedCount: number;
    savedBytes: number;
  }> => {
    let optimizedCount = 0;
    let savedBytes = 0;
    const nextItems: UploadedFileItem[] = [];
    for (const item of files) {
      const nextFile = await optimizeFileLocally(item.file);
      if (nextFile !== item.file && nextFile.size < item.file.size) {
        optimizedCount += 1;
        savedBytes += item.file.size - nextFile.size;
        nextItems.push({ ...item, file: nextFile });
      } else {
        nextItems.push(item);
      }
    }
    if (optimizedCount > 0) {
      setFiles(nextItems);
    }
    return { optimizedCount, savedBytes };
  };

  const handleConfirmResetPackage = () => {
    setFiles([]);
    setRejectedFileNotices([]);
    setFileQualityWarnings([]);
    setResult(null);
    setError(null);
    setSavedToBoard(false);
    setConfirmResetOpen(false);
  };

  const handleCancelAudit = () => {
    auditAbortRef.current?.abort();
    auditAbortRef.current = null;
    setIsAuditing(false);
  };

  const handleAudit = async () => {
    if (files.length === 0) {
      setError('Cargue al menos un soporte documental para iniciar la revisión.');
      return;
    }

    auditAbortRef.current?.abort();
    const controller = new AbortController();
    auditAbortRef.current = controller;

    setError(null);
    setSavedToBoard(false);
    setAuditProgress(null);
    setIsAuditing(true);
    try {
      const auditResult = await auditRevisionDocuments2027(files, {
        signal: controller.signal,
        onProgress: (progressInfo) => {
          if (!controller.signal.aborted) {
            setAuditProgress(progressInfo);
          }
        },
      });
      if (!controller.signal.aborted) {
        setResult(auditResult);
      }
    } catch (err: any) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      setError(err?.message || 'Error al ejecutar la revisión documental.');
    } finally {
      if (auditAbortRef.current === controller) {
        auditAbortRef.current = null;
        setIsAuditing(false);
        setAuditProgress(null);
        setCheckpointRefreshTick((t) => t + 1);
      }
    }
  };

  const plannedBatches = useMemo(() => buildStatelessBatches(files), [files]);
  const plannedBatchCount = useMemo(() => estimateBatchCount(files), [files]);
  const capacityReport = useMemo(
    () => analyzeDossierCapacity(files, plannedBatches),
    [files, plannedBatches]
  );

  const savedCheckpoint = useMemo(() => {
    if (files.length === 0) return null;
    const fp = buildRevisionDossierFingerprint(files);
    return inspectSavedCheckpoint(fp);
  }, [files, checkpointRefreshTick]);

  const handleDiscardSavedCheckpoint = () => {
    if (!savedCheckpoint) return;
    clearBatchCheckpoint(savedCheckpoint.fingerprint);
    setCheckpointRefreshTick((t) => t + 1);
  };

  const getRelevantLogs = () => {
    if (!result) return [];
    return corroborationLogs.filter(
      (log) =>
        (result.candidateId && log.candidateId === result.candidateId) ||
        (result.candidateName &&
          log.candidateName?.toLowerCase() === result.candidateName.toLowerCase())
    );
  };

  const handleDownloadPdf = async () => {
    if (!result) return;
    setIsExportingPdf(true);
    try {
      await generateRevisionPdf(result, getRelevantLogs(), evaluatorIdentity);
    } catch {
      setError('Error al generar el Acta de Revisión PDF.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const filteredProtocol = useMemo(() => {
    const q = protocolSearch.trim().toLowerCase();
    if (!q) return CHECKLIST_27_PROTOCOL_2027;
    return CHECKLIST_27_PROTOCOL_2027.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.rule.toLowerCase().includes(q) ||
        String(item.num).includes(q)
    );
  }, [protocolSearch]);

  const counts = useMemo(() => {
    const list = result?.checklist || [];
    return {
      total: list.length,
      correcto: list.filter((i) => i.status === 'CORRECTO').length,
      observacion: list.filter((i) => i.status === 'OBSERVACIÓN').length,
      faltante: list.filter((i) => i.status === 'FALTANTE').length,
      conEntidad: list.filter((i) => Boolean(i.issuingEntity?.trim())).length,
    };
  }, [result]);

  const filteredChecklist = useMemo(() => {
    const list = result?.checklist || [];
    const q = checklistSearch.trim().toLowerCase();
    return list.filter((item) => {
      if (statusFilter === 'CORRECTO' && item.status !== 'CORRECTO') return false;
      if (statusFilter === 'OBSERVACIÓN' && item.status !== 'OBSERVACIÓN')
        return false;
      if (statusFilter === 'FALTANTE' && item.status !== 'FALTANTE') return false;
      if (statusFilter === 'CON_ENTIDAD' && !item.issuingEntity?.trim())
        return false;
      if (!q) return true;
      return (
        item.documentName.toLowerCase().includes(q) ||
        (item.issuingEntity || '').toLowerCase().includes(q) ||
        (item.observation || '').toLowerCase().includes(q)
      );
    });
  }, [result, statusFilter, checklistSearch]);

  const identityOk = Boolean(
    result?.identityVerification?.namesMatch &&
      result?.identityVerification?.idsMatch
  );

  const handleSaveRevision = () => {
    if (!result) return;
    onSaveRevisionToPreseleccion({
      candidateName: result.candidateName || 'Aspirante revisado',
      candidateId: result.candidateId || 'Sin ID',
      correctCount: counts.correcto,
      observationCount: counts.observacion,
      missingCount: counts.faltante,
      identityVerified: identityOk,
    });
    setSavedToBoard(true);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200 dark:border-[#1B3447]">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Lista de Chequeo GTH-F-110 · Verificación de Autenticidad 100% · SENA Regional Huila
          </p>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
            Revisión Documental y Corroboración de Entidades 2027
          </h1>
        </div>
        {(files.length > 0 || result) && (
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="px-3.5 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap self-start md:self-auto cursor-pointer"
          >
            Reiniciar paquete
          </button>
        )}
      </div>

      {/* 3-Step Workflow Progress Bar */}
      <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {[
            {
              num: '01',
              title: 'Carga de soportes',
              done: files.length > 0,
              hint:
                files.length > 0
                  ? `${files.length} archivo${files.length === 1 ? '' : 's'} verificado${files.length === 1 ? '' : 's'}`
                  : 'Cargue el paquete contractual (GTH-F-110)',
            },
            {
              num: '02',
              title: 'Auditoría 27 puntos',
              done: Boolean(result),
              hint: result
                ? `${counts.correcto} OK · ${counts.observacion} Obs · ${counts.faltante} Falt`
                : 'Ejecute validación normativa y de identidad',
            },
            {
              num: '03',
              title: 'Corroboración y vínculo',
              done: savedToBoard || getRelevantLogs().length > 0,
              hint: savedToBoard
                ? 'Vinculado al tablero de Preselección'
                : `${getRelevantLogs().length} corroboraciones registradas`,
            },
          ].map((step) => (
            <div
              key={step.num}
              className={`px-3.5 py-2.5 rounded-lg border flex items-center gap-3 ${
                step.done
                  ? 'border-[#39A900]/40 bg-[#39A900]/5'
                  : 'border-slate-200 dark:border-[#1B3447] bg-slate-50/70 dark:bg-[#07131B]'
              }`}
            >
              <span
                className={`font-mono tabular-nums font-bold text-xs ${
                  step.done
                    ? 'text-[#2D8600] dark:text-[#39A900]'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {step.num}
              </span>
              <div className="min-w-0">
                <p className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {step.title}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {step.hint}
                </p>
              </div>
              {step.done && (
                <CheckCircle2
                  size={15}
                  className="text-[#2D8600] dark:text-[#39A900] ml-auto shrink-0"
                />
              )}
            </div>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-center gap-3 text-red-800 dark:text-red-300">
          <AlertTriangle size={18} className="shrink-0" />
          <p className="text-sm">{error}</p>
        </div>
      )}

      {/* Upload & Protocol Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Protocol 27 Reference */}
        <div className="lg:col-span-5 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Protocolo de 27 Soportes (2027)
            </h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              GTH-F-110
            </span>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mb-4">
            Por mandato de los Términos de Uso (Numerales III, XI y XIII), cada soporte cargado se inspecciona por encabezado y logo para identificar la entidad emisora y habilitar su corroboración telefónica o por correo.
          </p>

          <div className="relative mb-3">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              value={protocolSearch}
              onChange={(e) => setProtocolSearch(e.target.value)}
              placeholder="Filtrar requisito (ej. REDAM, APE 2027, médico)..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900]"
            />
          </div>

          <div className="flex-1 max-h-[370px] overflow-y-auto divide-y divide-slate-200 dark:divide-[#1B3447] pr-1 custom-scrollbar">
            {filteredProtocol.map((item) => (
              <div key={item.num} className="py-2.5">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <span className="font-mono tabular-nums text-[#2D8600] dark:text-[#39A900] mr-1.5">
                    {String(item.num).padStart(2, '0')}.
                  </span>
                  {item.name}
                  <span className="ml-1.5 font-mono text-[11px] font-normal text-slate-400">
                    ({item.code})
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {item.rule}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Multi-document Upload */}
        <div className="lg:col-span-7 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Paquete Documental del Aspirante
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                .ZIP APE · PDF · DOCX · XLSX · Imágenes
              </span>
            </div>

            <div className="space-y-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Validadores directos:
                </span>
                {OFFICIAL_TITLE_VERIFICATION_PORTALS.map((portal) => (
                  <a
                    key={portal.id}
                    href={portal.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#00324D] dark:text-[#7DD3FC] hover:text-[#2D8600] dark:hover:text-[#39A900] hover:underline"
                  >
                    {portal.shortName}
                    <ExternalLink size={11} />
                  </a>
                ))}
              </div>
            </div>

            <label className="flex flex-col items-center justify-center h-48 border-2 border-dashed border-slate-300 dark:border-[#24435A] rounded-xl cursor-pointer hover:border-[#39A900] hover:bg-[#39A900]/5 transition-colors text-center px-6">
              {isUnpackingZip ? (
                <Loader2 size={34} className="animate-spin text-[#39A900] mb-3" />
              ) : (
                <FileUp size={34} className="text-[#00324D] dark:text-[#39A900] mb-3" />
              )}
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {isUnpackingZip
                  ? 'Descomprimiendo soportes del archivo .ZIP...'
                  : 'Arrastre o seleccione el .ZIP de la APE o los 27+ soportes contractuales'}
              </span>
              <span className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Admite archivos .ZIP (descompresión automática), numerados (01_Cedula.pdf...) o sueltos
              </span>
              <input
                type="file"
                multiple
                className="hidden"
                accept=".zip,.pdf,.docx,.xls,.xlsx,.pptx,image/*"
                onChange={handleUpload}
              />
            </label>

            {zipNotices.length > 0 && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200 flex items-start justify-between gap-2">
                <div className="space-y-0.5 text-[11px]">
                  {zipNotices.map((msg, i) => (
                    <p key={i} className="font-medium">
                      {msg}
                    </p>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setZipNotices([])}
                  aria-label="Cerrar aviso de descompresión ZIP"
                  className="p-0.5 text-emerald-700 dark:text-emerald-300 hover:opacity-75 cursor-pointer"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            {rejectedFileNotices.length > 0 && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-300 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle size={14} />
                    Archivos omitidos en verificación previa
                  </span>
                  <button
                    type="button"
                    onClick={() => setRejectedFileNotices([])}
                    aria-label="Cerrar aviso de archivos omitidos"
                    className="p-0.5 hover:text-red-950 dark:hover:text-white cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                  {rejectedFileNotices.map((msg, i) => (
                    <li key={i}>{msg}</li>
                  ))}
                </ul>
              </div>
            )}

            {fileQualityWarnings.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle size={14} />
                  Alerta de legibilidad previa ({fileQualityWarnings.length})
                </p>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                  {fileQualityWarnings.map((w) => (
                    <li key={w.fileName}>
                      <strong>{w.fileName}:</strong> {w.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <DossierCapacityInspector
              report={capacityReport}
              mode="revision"
              onRemoveFile={handleRemoveFile}
              onRemoveOutOfRangeFiles={handleRemoveOutOfRangeFiles}
              onOptimizeImages={handleOptimizeImagesNow}
              disabled={isAuditing}
            />

            <div className="border border-slate-200 dark:border-[#1B3447] rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Archivos listos para auditoría y detección de entidades</span>
                <span className="font-mono tabular-nums">
                  {files.length} archivos
                  {files.length > 0 ? ` · ${formatFileSize(packageWeight.totalBytes)}` : ''}
                </span>
              </div>
              {files.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Cargue la cédula, títulos, certificaciones laborales, antecedentes y demás soportes para validar identidad, cumplimiento GTH-F-110 y entidades emisoras.
                </div>
              ) : (
                <ul className="divide-y divide-slate-200 dark:divide-[#1B3447] max-h-52 overflow-y-auto custom-scrollbar">
                  {files.map((item) => {
                    const weightStatus = capacityReport.fileStatusMap[item.id];
                    const batchNum = capacityReport.fileBatchMap[item.id];
                    return (
                      <li
                        key={item.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 dark:hover:bg-[#07131B]/60"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText size={15} className="text-slate-400 shrink-0" />
                          <div className="min-w-0">
                            <span className="block font-medium text-slate-800 dark:text-slate-200 truncate">
                              {item.file.name.normalize('NFC')}
                            </span>
                            <span className="block text-[11px] font-mono tabular-nums text-slate-400">
                              {formatFileSize(item.file.size)}
                              {plannedBatchCount > 1 && batchNum
                                ? ` · Lote #${batchNum}`
                                : ''}
                              {weightStatus === 'fuera_de_rango' && (
                                <span className="text-red-600 dark:text-red-400 font-semibold">
                                  {' '}· Fuera de rango (&gt;8 MB)
                                </span>
                              )}
                              {weightStatus === 'pesado' && (
                                <span className="text-amber-600 dark:text-amber-400 font-semibold">
                                  {' '}· Pesado (&gt;4 MB)
                                </span>
                              )}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveFile(item.id)}
                          aria-label={`Eliminar ${item.file.name}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors shrink-0 cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {!isAuditing && savedCheckpoint && (
            <div className="rounded-lg border border-emerald-300/80 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/25 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
              <div className="space-y-0.5 min-w-0">
                <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                  Avance guardado automáticamente:{' '}
                  <span className="font-mono tabular-nums">
                    {savedCheckpoint.completedBatches} de {savedCheckpoint.totalBatches}
                  </span>{' '}
                  lotes respaldados en tu equipo
                </p>
                <p className="text-emerald-800/90 dark:text-emerald-300/90">
                  {savedCheckpoint.completedBatches >= savedCheckpoint.totalBatches
                    ? 'Al iniciar se consolidará la lista GTH-F-110 sin volver a cargar los documentos.'
                    : `Al iniciar se retomará automáticamente desde el Lote #${savedCheckpoint.nextBatch}.`}
                </p>
              </div>
              <button
                type="button"
                onClick={handleDiscardSavedCheckpoint}
                className="text-xs font-medium text-emerald-900 dark:text-emerald-200 underline underline-offset-2 hover:opacity-80 self-start sm:self-center whitespace-nowrap shrink-0 cursor-pointer"
              >
                Reiniciar desde Lote #1
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleAudit}
            disabled={isAuditing || files.length === 0}
            className="w-full py-3.5 px-6 rounded-xl bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
          >
            {isAuditing ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <ShieldCheck size={18} />
            )}
            {isAuditing
              ? auditProgress && auditProgress.totalBatches > 0
                ? auditProgress.phase === 'synthesizing'
                  ? `Consolidando lista GTH-F-110 (${auditProgress.percent}%)...`
                  : auditProgress.phase === 'optimizing'
                  ? `Optimizando imágenes localmente (${auditProgress.percent}%)...`
                  : `Auditando Lote #${Math.max(1, auditProgress.currentBatch)} de ${auditProgress.totalBatches} (${auditProgress.percent}%)...`
                : 'Auditando soportes e identificando entidades emisoras...'
              : savedCheckpoint
              ? savedCheckpoint.completedBatches >= savedCheckpoint.totalBatches
                ? 'Finalizar Revisión GTH-F-110 (Lotes ya guardados)'
                : `Reanudar Revisión desde Lote #${savedCheckpoint.nextBatch} de ${savedCheckpoint.totalBatches}`
              : plannedBatchCount > 1
              ? `Iniciar Revisión Normativa y Autenticidad (${plannedBatchCount} lotes automáticos)`
              : 'Iniciar Revisión Normativa y Autenticidad'}
          </button>
        </div>
      </div>

      {/* Live Step-by-Step Progress Card with Batch # Progress Bar & Cancel */}
      {isAuditing && (
        <EvaluationProgressCard
          title="Auditando paquete documental (Lista de Chequeo GTH-F-110)"
          subtitle={
            auditProgress?.message ||
            `${files.length} archivo${files.length === 1 ? '' : 's'} (${formatFileSize(packageWeight.totalBytes)}) · Verificación de autenticidad y entidades`
          }
          stages={REVISION_PROGRESS_STAGES}
          progress={auditProgress}
          onCancel={handleCancelAudit}
        />
      )}

      {/* Results Section */}
      {!isAuditing && result && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
              <div className="flex items-start gap-4">
                <div
                  className={`p-3 rounded-xl shrink-0 ${
                    identityOk
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-400'
                  }`}
                >
                  {identityOk ? <CheckCircle2 size={28} /> : <AlertCircle size={28} />}
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Validación Cruzada de Identidad y Control de Autenticidad
                  </p>
                  <h2 className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">
                    {result.candidateName || 'Aspirante sin nombre detectado'}{' '}
                    <span className="font-mono tabular-nums font-medium text-sm text-slate-500 dark:text-slate-400">
                      · CC {result.candidateId || 'No detectada'}
                    </span>
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    {identityOk
                      ? 'Los nombres y números de identificación coinciden en todos los documentos auditados.'
                      : `Alerta de subsanación: ${result.identityVerification?.mismatchDetails}`}
                  </p>
                  {result.authenticitySummary && (
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      <strong className="text-slate-700 dark:text-slate-200">
                        Control de autenticidad:
                      </strong>{' '}
                      {result.authenticitySummary}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0 self-start">
                <button
                  type="button"
                  onClick={handleSaveRevision}
                  className={`px-4 py-3 rounded-lg font-semibold text-xs flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                    savedToBoard
                      ? 'bg-emerald-700 text-white'
                      : 'border border-slate-300 dark:border-[#1B3447] text-slate-800 dark:text-slate-100 hover:border-[#39A900]'
                  }`}
                >
                  {savedToBoard ? <Check size={15} /> : <Save size={15} />}
                  {savedToBoard
                    ? 'Vinculado en Preselección'
                    : 'Vincular a Preselección'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={isExportingPdf}
                  className="px-5 py-3 rounded-lg bg-[#00324D] hover:bg-[#004569] dark:bg-[#39A900] dark:hover:bg-[#2D8600] text-white font-semibold text-xs flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {isExportingPdf ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <FileOutput size={16} />
                  )}
                  Descargar Acta PDF (Regional Huila)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-slate-200 dark:border-[#1B3447]">
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#07131B]">
                <p className="text-xs text-slate-500 dark:text-slate-400">Correctos</p>
                <p className="mt-1 text-2xl font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                  {counts.correcto}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#07131B]">
                <p className="text-xs text-slate-500 dark:text-slate-400">Con observación</p>
                <p className="mt-1 text-2xl font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400">
                  {counts.observacion}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#07131B]">
                <p className="text-xs text-slate-500 dark:text-slate-400">Faltantes</p>
                <p className="mt-1 text-2xl font-mono tabular-nums font-bold text-red-700 dark:text-red-400">
                  {counts.faltante}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#07131B]">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Entidades identificadas
                </p>
                <p className="mt-1 text-2xl font-mono tabular-nums font-bold text-[#00324D] dark:text-[#7DD3FC]">
                  {counts.conEntidad}
                </p>
              </div>
            </div>

            {result.verificationAudit && (
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <p className="font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <ShieldCheck size={15} className="text-[#2D8600] dark:text-[#39A900]" />
                    Resumen de Calidad y Cita Documental
                  </p>
                  <p className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                    Confianza global:{' '}
                    <strong
                      className={
                        result.verificationAudit.overallConfidence === 'ALTA'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : result.verificationAudit.overallConfidence === 'MEDIA'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-red-700 dark:text-red-400'
                      }
                    >
                      {result.verificationAudit.overallConfidence}
                    </strong>{' '}
                    · Requisitos con cita textual:{' '}
                    <strong>
                      {result.verificationAudit.citedItemsCount}/
                      {result.verificationAudit.totalExtractedItems}
                    </strong>
                  </p>
                </div>
                {result.verificationAudit.lowConfidenceItems.length > 0 && (
                  <div className="p-2.5 rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                    <p className="font-semibold">
                      Soportes con confianza MEDIA/BAJA (verificar lectura original):
                    </p>
                    <ul className="list-disc pl-4 text-[11px] space-y-0.5">
                      {result.verificationAudit.lowConfidenceItems.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Interactive Checklist Table */}
          <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 dark:border-[#1B3447] space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Lista de Chequeo Detallada y Directorio de Corroboración
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Pulse clic sobre el nombre de cualquier entidad emisora para desplegar exclusivamente sus teléfonos, correos y registrar la corroboración en bitácora.
                  </p>
                </div>

                <div className="relative w-full md:w-72">
                  <Search
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="text"
                    value={checklistSearch}
                    onChange={(e) => setChecklistSearch(e.target.value)}
                    placeholder="Buscar documento o entidad emisora..."
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-[#07131B] rounded-lg w-fit">
                {(
                  [
                    { id: 'TODOS', label: `Todos (${counts.total})` },
                    { id: 'CON_ENTIDAD', label: `Con entidad (${counts.conEntidad})` },
                    { id: 'CORRECTO', label: `Correcto (${counts.correcto})` },
                    { id: 'OBSERVACIÓN', label: `Observación (${counts.observacion})` },
                    { id: 'FALTANTE', label: `Faltante (${counts.faltante})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      statusFilter === tab.id
                        ? 'bg-white dark:bg-[#0C1E2B] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold w-10">#</th>
                    <th className="py-3 px-4 font-semibold min-w-[210px]">Requisito</th>
                    <th className="py-3 px-4 font-semibold w-32">Estado</th>
                    <th className="py-3 px-4 font-semibold min-w-[230px]">
                      Entidad Emisora (Clic para datos de contacto)
                    </th>
                    <th className="py-3 px-4 font-semibold min-w-[240px]">
                      Observación y Encabezado / Autenticidad
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                  {filteredChecklist.map((item, idx) => {
                    const num = item.itemNumber ?? idx + 1;
                    const hasEntity = Boolean(item.issuingEntity?.trim());
                    return (
                      <tr
                        key={`${num}-${item.documentName}`}
                        className="hover:bg-slate-50/70 dark:hover:bg-[#07131B]/50 transition-colors align-top"
                      >
                        <td className="py-3.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {String(num).padStart(2, '0')}
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">
                            {item.documentName}
                          </p>
                          {item.matchedFileName && (
                            <p className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-[240px]">
                              {item.matchedFileName}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {item.status === 'CORRECTO' && (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 size={14} /> CORRECTO
                            </span>
                          )}
                          {item.status === 'OBSERVACIÓN' && (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
                              <AlertTriangle size={14} /> OBSERVACIÓN
                            </span>
                          )}
                          {item.status === 'FALTANTE' && (
                            <span className="inline-flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-400">
                              <XCircle size={14} /> FALTANTE
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          {hasEntity ? (
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenEntityContact(
                                    item.issuingEntity!,
                                    item.entityType,
                                    `${item.documentName}${
                                      item.matchedFileName
                                        ? ` (${item.matchedFileName})`
                                        : ''
                                    }`,
                                    result.candidateName,
                                    result.candidateId
                                  )
                                }
                                className="inline-flex items-center gap-1.5 font-semibold text-[#00324D] dark:text-[#7DD3FC] hover:text-[#2D8600] dark:hover:text-[#39A900] underline decoration-dotted underline-offset-4 text-left cursor-pointer"
                              >
                                <PhoneCall size={13} className="shrink-0" />
                                <span>{item.issuingEntity}</span>
                              </button>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {item.entityType || 'Entidad emisora'}
                                {item.authenticityStatus
                                  ? ` · ${item.authenticityStatus.replace(/_/g, ' ')}`
                                  : ''}
                              </p>
                            </div>
                          ) : (
                            <span className="text-slate-400 dark:text-slate-500">
                              Sin soporte / no identificada
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 space-y-1.5">
                          <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                            {item.observation || 'Sin observaciones.'}
                          </p>
                          {(item.headerAndLogoDetails || item.authenticityIndicators) && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                              {item.authenticityStatus === 'ALERTA_AUTENTICIDAD' && (
                                <ShieldAlert
                                  size={12}
                                  className="inline mr-1 text-red-600 dark:text-red-400"
                                />
                              )}
                              {item.headerAndLogoDetails || item.authenticityIndicators}
                            </p>
                          )}
                          {(item.evidenceQuote || item.confidenceLevel) && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                              {item.confidenceLevel && (
                                <span className="font-mono font-semibold text-slate-600 dark:text-slate-300">
                                  Confianza {item.confidenceLevel}
                                </span>
                              )}
                              {item.confidenceLevel && item.evidenceQuote ? ' · ' : ''}
                              {item.evidenceQuote && (
                                <span className="italic">
                                  &ldquo;{item.evidenceQuote}&rdquo;
                                </span>
                              )}
                            </p>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="p-6 bg-slate-50 dark:bg-[#07131B] border-t border-slate-200 dark:border-[#1B3447]">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Resumen Técnico de Auditoría — Vigencia 2027
              </h4>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                {result.technicalSummary}
              </p>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmResetOpen}
        title="¿Reiniciar paquete documental cargado?"
        description="Se quitarán todos los archivos adjuntos y el resultado de auditoría en pantalla. Los registros ya vinculados en Preselección y la bitácora de corroboración se conservarán."
        confirmLabel="Sí, reiniciar paquete"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={handleConfirmResetPackage}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
};
