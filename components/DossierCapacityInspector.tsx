import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  FileText,
  Gauge,
  Loader2,
  Minimize2,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type {
  DossierCapacityReport,
  FileCapacityDiagnostic,
} from '../utils/fileValidation';

interface DossierCapacityInspectorProps {
  report: DossierCapacityReport;
  mode: 'idoneidad' | 'revision';
  onRemoveFile: (id: string) => void;
  onRemoveOutOfRangeFiles?: () => void;
  onOptimizeImages?: () => Promise<{ optimizedCount: number; savedBytes: number }>;
  disabled?: boolean;
}

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatCompactMb = (bytes: number): string => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export const DossierCapacityInspector: React.FC<DossierCapacityInspectorProps> = ({
  report,
  mode,
  onRemoveFile,
  onRemoveOutOfRangeFiles,
  onOptimizeImages,
  disabled = false,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [showAllFiles, setShowAllFiles] = useState(false);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [optimizeNotice, setOptimizeNotice] = useState<string | null>(null);

  // Auto-expand when out-of-range files are detected so the user sees exact culprits immediately
  useEffect(() => {
    if (report.status === 'fuera_de_rango' || report.outOfRangeFiles.length > 0) {
      setExpanded(true);
    }
  }, [report.status, report.outOfRangeFiles.length]);

  if (report.fileCount === 0) return null;

  const isOutOfRange = report.status === 'fuera_de_rango';
  const isCaution = report.status === 'precaucion';

  const containerStyle = isOutOfRange
    ? 'border-red-300 dark:border-red-900/75 bg-red-50/75 dark:bg-red-950/25'
    : isCaution
    ? 'border-amber-300 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/25'
    : 'border-emerald-300/80 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/20';

  const titleColor = isOutOfRange
    ? 'text-red-900 dark:text-red-200'
    : isCaution
    ? 'text-amber-900 dark:text-amber-200'
    : 'text-emerald-900 dark:text-emerald-200';

  const statusLabel = isOutOfRange
    ? 'Fuera de rango recomendado'
    : isCaution
    ? 'Carga alta · Precaución'
    : 'En rango óptimo';

  const weightBarColor =
    report.totalBytes > 30 * 1024 * 1024
      ? 'bg-red-600 dark:bg-red-500'
      : report.totalBytes > 15 * 1024 * 1024
      ? 'bg-amber-500'
      : 'bg-[#39A900]';

  const countBarColor =
    report.fileCount > 45
      ? 'bg-red-600 dark:bg-red-500'
      : report.fileCount > 25
      ? 'bg-amber-500'
      : 'bg-[#39A900]';

  const heaviestBytes = report.heaviestFile?.size || 0;
  const heaviestPercent = Math.min(100, Math.round((heaviestBytes / (8 * 1024 * 1024)) * 100));
  const heaviestBarColor =
    heaviestBytes > 8 * 1024 * 1024
      ? 'bg-red-600 dark:bg-red-500'
      : heaviestBytes > 4 * 1024 * 1024
      ? 'bg-amber-500'
      : 'bg-[#39A900]';

  const flaggedFiles = report.fileDiagnostics.filter((f) => f.status !== 'optimo');
  const displayedFiles: FileCapacityDiagnostic[] =
    showAllFiles || flaggedFiles.length === 0
      ? report.fileDiagnostics.slice(0, 12)
      : flaggedFiles;

  const handleRunOptimize = async () => {
    if (!onOptimizeImages || isOptimizing || disabled) return;
    setIsOptimizing(true);
    setOptimizeNotice(null);
    try {
      const { optimizedCount, savedBytes } = await onOptimizeImages();
      if (optimizedCount > 0 && savedBytes > 0) {
        setOptimizeNotice(
          `Se optimizaron ${optimizedCount} imagen${optimizedCount === 1 ? '' : 'es'} localmente (${formatCompactMb(savedBytes)} reducidos).`
        );
      } else {
        setOptimizeNotice(
          'Las imágenes cargadas ya se encontraban en tamaño compacto.'
        );
      }
    } finally {
      setIsOptimizing(false);
    }
  };

  return (
    <div
      className={`rounded-xl border p-3.5 space-y-3 transition-colors ${containerStyle}`}
    >
      {/* Top Status Row */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          {isOutOfRange ? (
            <ShieldAlert size={16} className="text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          ) : isCaution ? (
            <AlertTriangle size={16} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 size={16} className="text-[#2D8600] dark:text-[#39A900] shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <p className={`text-xs font-semibold ${titleColor}`}>
                Semáforo de Capacidad: {statusLabel}
              </p>
              <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {report.fileCount} arch. · {formatCompactMb(report.totalBytes)} ·{' '}
                {report.batchCount} lote{report.batchCount === 1 ? '' : 's'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
              Rango estable: hasta <strong>30 MB</strong> totales, <strong>45 archivos</strong> y{' '}
              <strong>8 MB</strong> por archivo (óptimo ≤ 4 MB c/u).
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:underline shrink-0 cursor-pointer"
        >
          <Gauge size={13} />
          {expanded ? 'Ocultar detalle' : 'Inspeccionar peso'}
          <ChevronDown
            size={13}
            className={`transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </button>
      </div>

      {/* 3 Range Meters */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
        <div className="bg-white/80 dark:bg-[#07131B]/75 border border-slate-200/80 dark:border-[#1B3447] rounded-lg px-2.5 py-2 space-y-1">
          <div className="flex items-center justify-between gap-1">
            <span className="text-slate-600 dark:text-slate-400">Peso total</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {formatCompactMb(report.totalBytes)} / 30 MB
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#13293A] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${weightBarColor}`}
              style={{ width: `${Math.min(100, Math.max(4, report.totalBytesPercent))}%` }}
            />
          </div>
        </div>

        <div className="bg-white/80 dark:bg-[#07131B]/75 border border-slate-200/80 dark:border-[#1B3447] rounded-lg px-2.5 py-2 space-y-1">
          <div className="flex items-center justify-between gap-1">
            <span className="text-slate-600 dark:text-slate-400">Archivos</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {report.fileCount} / 45 máx.
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#13293A] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${countBarColor}`}
              style={{ width: `${Math.min(100, Math.max(4, report.fileCountPercent))}%` }}
            />
          </div>
        </div>

        <div className="bg-white/80 dark:bg-[#07131B]/75 border border-slate-200/80 dark:border-[#1B3447] rounded-lg px-2.5 py-2 space-y-1">
          <div className="flex items-center justify-between gap-1">
            <span className="text-slate-600 dark:text-slate-400">Más pesado</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {formatCompactMb(heaviestBytes)} / 8 MB
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#13293A] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${heaviestBarColor}`}
              style={{ width: `${Math.min(100, Math.max(4, heaviestPercent))}%` }}
            />
          </div>
        </div>
      </div>

      {/* Reasons & Quick Actions when Precaución / Fuera de Rango */}
      {(report.reasons.length > 0 || report.optimizableImageCount > 0) && (
        <div className="space-y-2">
          {report.reasons.length > 0 && (
            <ul className={`list-disc pl-4 space-y-0.5 text-[11px] leading-snug ${titleColor}`}>
              {report.reasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {report.optimizableImageCount > 0 && onOptimizeImages && (
              <button
                type="button"
                disabled={disabled || isOptimizing}
                onClick={handleRunOptimize}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white text-[11px] font-semibold cursor-pointer transition-colors"
              >
                {isOptimizing ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Minimize2 size={12} />
                )}
                Optimizar {report.optimizableImageCount} imagen
                {report.optimizableImageCount === 1 ? '' : 'es'} ahora
              </button>
            )}

            {report.outOfRangeFiles.length > 0 && onRemoveOutOfRangeFiles && (
              <button
                type="button"
                disabled={disabled}
                onClick={onRemoveOutOfRangeFiles}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-red-400 dark:border-red-800 bg-white dark:bg-[#07131B] text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 text-[11px] font-semibold cursor-pointer transition-colors"
              >
                <Trash2 size={12} />
                Retirar {report.outOfRangeFiles.length} archivo
                {report.outOfRangeFiles.length === 1 ? '' : 's'} &gt; 8 MB
              </button>
            )}
          </div>

          {optimizeNotice && (
            <p className="text-[11px] font-medium text-[#1E5C00] dark:text-[#C6F6A6]">
              {optimizeNotice}
            </p>
          )}
        </div>
      )}

      {/* Expandable File-by-File Weight Inspector */}
      {expanded && (
        <div className="pt-2.5 border-t border-slate-200/80 dark:border-[#1B3447] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              {flaggedFiles.length > 0 && !showAllFiles
                ? `Archivos pesados o fuera de rango (${flaggedFiles.length})`
                : `Top archivos más pesados del expediente (${displayedFiles.length} de ${report.fileCount})`}
            </span>
            {flaggedFiles.length > 0 && report.fileCount > flaggedFiles.length && (
              <button
                type="button"
                onClick={() => setShowAllFiles((prev) => !prev)}
                className="text-[11px] font-medium text-[#00324D] dark:text-[#7DD3FC] hover:underline cursor-pointer"
              >
                {showAllFiles
                  ? `Ver solo pesados (${flaggedFiles.length})`
                  : `Ver top 12 más pesados`}
              </button>
            )}
          </div>

          <div className="rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] divide-y divide-slate-200 dark:divide-[#1B3447] max-h-48 overflow-y-auto custom-scrollbar">
            {displayedFiles.map((file) => {
              const statusText =
                file.status === 'fuera_de_rango'
                  ? 'Fuera de rango (> 8 MB)'
                  : file.status === 'pesado'
                  ? 'Pesado (> 4 MB)'
                  : 'En rango';
              const statusColor =
                file.status === 'fuera_de_rango'
                  ? 'text-red-700 dark:text-red-400 font-semibold'
                  : file.status === 'pesado'
                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                  : 'text-[#2D8600] dark:text-[#39A900]';
              return (
                <div
                  key={file.id}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText size={13} className="text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 dark:text-slate-100 truncate">
                        {file.name}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {formatBytes(file.size)} · Lote #{file.batchNumber} ·{' '}
                        <span className={statusColor}>{statusText}</span>
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRemoveFile(file.id)}
                    title={`Retirar "${file.name}" para aligerar el expediente`}
                    aria-label={`Retirar ${file.name}`}
                    className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40 transition-colors shrink-0 cursor-pointer"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>

          <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
            {mode === 'idoneidad'
              ? 'Sugerencia práctica: para expedientes grandes de la APE, retira documentos que no sean títulos, tarjeta profesional ni certificaciones laborales (ej. cédula, RUT o antecedentes) y comprime a 150 DPI cualquier PDF mayor a 4 MB.'
              : 'Sugerencia práctica: si algún soporte GTH-F-110 supera 4–8 MB (escaneado a alta resolución), comprímelo a 150 DPI o divídelo antes de iniciar la auditoría de los 27 puntos.'}
          </p>
        </div>
      )}
    </div>
  );
};
