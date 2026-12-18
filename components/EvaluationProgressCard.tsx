import React, { useEffect, useState } from 'react';
import { CheckCircle2, HardDriveDownload, Loader2, XCircle } from 'lucide-react';
import type { EvaluationProgressInfo } from '../services/geminiService';

export interface ProgressStage {
  label: string;
  detail: string;
  /** Seconds elapsed when this stage becomes active (fallback when no live batch info) */
  activatesAtSec: number;
}

interface EvaluationProgressCardProps {
  title: string;
  subtitle: string;
  stages: ProgressStage[];
  progress?: EvaluationProgressInfo | null;
  onCancel: () => void;
}

const formatElapsed = (seconds: number) => {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const formatSavedBytes = (bytes?: number) => {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export const EvaluationProgressCard: React.FC<EvaluationProgressCardProps> = ({
  title,
  subtitle,
  stages,
  progress,
  onCancel,
}) => {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, []);

  // Derive active stage from real batch phase when available, falling back to elapsed timer
  let activeIndex = 0;
  if (progress) {
    if (progress.phase === 'optimizing') {
      activeIndex = 0;
    } else if (progress.phase === 'batching' || progress.phase === 'direct') {
      activeIndex = Math.min(1, stages.length - 1);
    } else if (progress.phase === 'synthesizing') {
      activeIndex = Math.max(0, stages.length - 1);
    }
  } else {
    for (let i = 0; i < stages.length; i++) {
      if (elapsedSec >= stages[i].activatesAtSec) {
        activeIndex = i;
      }
    }
  }

  const displayPercent = progress
    ? Math.max(4, Math.min(99, progress.percent))
    : Math.min(88, Math.max(8, Math.round((elapsedSec / 35) * 85)));

  const totalBatches = progress?.totalBatches ?? 1;
  const currentBatch = progress?.currentBatch ?? 1;
  const completedBatches = progress?.completedBatches ?? 0;

  const batchHeadline = (() => {
    if (!progress) return 'Preparando envío de documentos';
    if (progress.phase === 'optimizing') {
      return `Optimización local previa · ${totalBatches} ${totalBatches === 1 ? 'lote' : 'lotes'} planificados`;
    }
    if (progress.phase === 'synthesizing') {
      return totalBatches > 1
        ? `Lotes completados (${totalBatches} de ${totalBatches}) · Consolidación final`
        : 'Lote #1 de 1 · Consolidación de dictamen';
    }
    return `Lote #${Math.max(1, currentBatch)} de ${totalBatches}`;
  })();

  const savedWeightLabel = formatSavedBytes(progress?.savedOptimizationBytes);

  return (
    <div className="bg-white dark:bg-[#0C1E2B] border border-[#2D8600]/40 dark:border-[#39A900]/40 rounded-xl p-6 space-y-5">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <Loader2
            size={20}
            className="animate-spin text-[#2D8600] dark:text-[#39A900] mt-0.5 shrink-0"
          />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {title}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 break-words">
              {progress?.message || subtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 self-start sm:self-center shrink-0">
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {formatElapsed(elapsedSec)}
          </span>
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg border border-red-300 dark:border-red-900/70 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <XCircle size={14} />
            Cancelar análisis
          </button>
        </div>
      </div>

      {/* Real Batch Progress Bar + Batch # Indicator */}
      <div className="space-y-2.5 pt-1 border-t border-slate-200/80 dark:border-[#1B3447]">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <span className="text-sm font-bold font-mono tabular-nums text-[#1E5C00] dark:text-[#5CD626]">
              {batchHeadline}
            </span>
            {progress && progress.totalFiles > 0 && (
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                · {progress.processedFiles}/{progress.totalFiles} soportes procesados
              </span>
            )}
          </div>
          <span className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {displayPercent}%
          </span>
        </div>

        {/* Continuous Progress Track */}
        <div
          role="progressbar"
          aria-label={batchHeadline}
          aria-valuenow={displayPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-[#13293A] overflow-hidden"
        >
          <div
            className="h-full rounded-full bg-[#2D8600] dark:bg-[#39A900] transition-all duration-300 ease-out"
            style={{ width: `${displayPercent}%` }}
          />
        </div>

        {/* Per-Batch Segment Map when processing multiple batches */}
        {progress && totalBatches > 1 && (
          <div className="grid gap-1.5 pt-0.5" style={{ gridTemplateColumns: `repeat(${Math.min(totalBatches, 12)}, minmax(0, 1fr))` }}>
            {Array.from({ length: totalBatches }, (_, idx) => {
              const batchNum = idx + 1;
              const isDone =
                progress.phase === 'synthesizing' || batchNum <= completedBatches;
              const isActive =
                progress.phase === 'batching' && batchNum === currentBatch && !isDone;
              return (
                <div key={batchNum} className="space-y-1 min-w-0">
                  <div
                    className={`h-1.5 rounded-full transition-colors ${
                      isDone
                        ? 'bg-[#2D8600] dark:bg-[#39A900]'
                        : isActive
                        ? 'bg-amber-500 dark:bg-amber-400'
                        : 'bg-slate-200 dark:bg-[#1B3447]'
                    }`}
                  />
                  <p
                    className={`text-[10px] font-mono tabular-nums text-center truncate ${
                      isDone
                        ? 'text-[#1E5C00] dark:text-[#5CD626] font-semibold'
                        : isActive
                        ? 'text-amber-700 dark:text-amber-300 font-semibold'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    L{batchNum}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {/* Clean Unboxed Metadata Line for Local Optimization & Checkpoint Protection */}
        {progress && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400 pt-0.5">
            {totalBatches > 1 && (
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                <HardDriveDownload size={12} className="shrink-0" />
                {completedBatches > 0
                  ? `Guardado progresivo activo: ${completedBatches} de ${totalBatches} lotes respaldados en tu equipo`
                  : 'Guardado progresivo automático activado (no pierdes avance si ocurre un corte)'}
              </span>
            )}
            {progress.resumedBatches > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {progress.resumedBatches} recuperados automáticamente
                </span>
              </>
            )}
            {progress.optimizedImagesCount && progress.optimizedImagesCount > 0 ? (
              <>
                {totalBatches > 1 && <span aria-hidden="true">·</span>}
                <span>
                  Optimización local: {progress.optimizedImagesCount}{' '}
                  {progress.optimizedImagesCount === 1 ? 'imagen' : 'imágenes'} reducidas
                  {savedWeightLabel ? ` (−${savedWeightLabel})` : ''}
                </span>
              </>
            ) : null}
          </div>
        )}
      </div>

      {/* 3-Stage Process Milestones */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {stages.map((stage, idx) => {
          const isCompleted = idx < activeIndex;
          const isCurrent = idx === activeIndex;
          return (
            <div
              key={stage.label}
              className={`rounded-lg border px-3.5 py-3 transition-colors ${
                isCurrent
                  ? 'border-[#39A900] bg-[#39A900]/10 dark:bg-[#39A900]/15'
                  : isCompleted
                  ? 'border-emerald-300/70 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/20'
                  : 'border-slate-200 dark:border-[#1B3447] bg-slate-50/60 dark:bg-[#07131B]/60 opacity-70'
              }`}
            >
              <div className="flex items-center gap-2">
                {isCompleted ? (
                  <CheckCircle2
                    size={14}
                    className="text-[#2D8600] dark:text-[#39A900] shrink-0"
                  />
                ) : isCurrent ? (
                  <Loader2
                    size={14}
                    className="animate-spin text-[#2D8600] dark:text-[#39A900] shrink-0"
                  />
                ) : (
                  <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-400">
                    0{idx + 1}
                  </span>
                )}
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {stage.label}
                </p>
              </div>
              <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                {stage.detail}
              </p>
            </div>
          );
        })}
      </div>

      {elapsedSec >= 25 && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Si varios evaluadores están enviando expedientes al mismo tiempo, tu solicitud avanza en turno ordenado para evitar saturación.
        </p>
      )}
    </div>
  );
};
