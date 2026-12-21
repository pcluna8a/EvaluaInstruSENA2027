import type {
  CandidateProfile,
  CurriculumExtractionResult,
  DocumentAnalysisResult,
  DocumentQAMessage,
  EntityContactLookupResult,
  EvaluationResult,
  MicrositeCheckResponse,
  NormativeSearchResponse,
  RevisionResult,
  UploadedFileItem,
} from '../types';
import { auth } from './firebase';
import { optimizeFileLocally } from '../utils/localFileOptimizer';
import {
  isPdfFile,
  rasterizePdfToCleanImages,
} from '../utils/pdfRescueRenderer';

const STAGED_UPLOAD_THRESHOLD_BYTES = 20 * 1024 * 1024; // Only stage if a single request would exceed 20 MB (Cloud Run ceiling is 32 MiB)
const STAGE_CONCURRENCY = 2;

// Stateless size-aware Map-Reduce batching for multi-file dossiers (5–100+ files from APE .ZIP):
// Each batch is <=4 files AND <=4.5 MB, sent directly without in-memory server staging (100% Cloud Run multi-instance safe),
// processed sequentially (concurrency 1) with automatic binary-split fallback if any heavy batch times out.
const BATCH_MODE_FILE_THRESHOLD = 4;
const BATCH_MODE_TOTAL_BYTES_THRESHOLD = Math.round(4.5 * 1024 * 1024); // 4.5 MB
const BATCH_MAX_FILES = 4;
const BATCH_MAX_BYTES = Math.round(4.5 * 1024 * 1024); // 4.5 MB per batch (solo file if a single file > 4.5 MB)

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === 'AbortError' ||
    String(e.message || '').toLowerCase().includes('aborted')
  );
}

const isTransientNetworkError = (err: unknown): boolean => {
  if (isAbortError(err)) return false;
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    err instanceof TypeError ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed')
  );
};

async function getEvaluatorBearerToken(forceRefresh = false): Promise<string> {
  if (typeof (auth as any).authStateReady === 'function') {
    try {
      await (auth as any).authStateReady();
    } catch {
      // Continue and check auth.currentUser below
    }
  }
  const user = auth.currentUser;
  if (!user) {
    const authErr: any = new Error(
      'Inicia sesión con tu cuenta de Google en el botón «Conectar Nube» (esquina superior derecha) para ejecutar evaluaciones con IA y proteger la cuota institucional.'
    );
    authErr.status = 401;
    authErr.code = 'AUTH_REQUIRED';
    throw authErr;
  }
  return await user.getIdToken(forceRefresh);
}

async function resilientFetch(
  url: string,
  buildInit: () => RequestInit,
  options?: { signal?: AbortSignal; retries?: number; retryOn500?: boolean }
): Promise<Response> {
  const maxRetries = options?.retries ?? 3;
  const retryOn500 = options?.retryOn500 ?? false;
  let lastErr: unknown = null;
  let forceRefreshToken = false;
  let didRefreshAfter401 = false;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const init = buildInit();
      const headers = new Headers(init.headers || undefined);
      if (url.startsWith('/api/') && !headers.has('Authorization')) {
        const idToken = await getEvaluatorBearerToken(forceRefreshToken);
        headers.set('Authorization', `Bearer ${idToken}`);
      }
      const response = await fetch(url, {
        ...init,
        headers,
        signal: options?.signal,
      });

      // Automatically refresh Firebase ID token once if a long evaluation hit the 60-min token expiry
      if (response.status === 401 && url.startsWith('/api/') && !didRefreshAfter401 && auth.currentUser) {
        didRefreshAfter401 = true;
        forceRefreshToken = true;
        continue;
      }

      const retryableStatus =
        response.status === 429 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504 ||
        (retryOn500 && response.status === 500);
      if (retryableStatus && attempt < maxRetries) {
        const waitMs = response.status === 429 ? 3500 * (attempt + 1) : 2000 * (attempt + 1);
        await sleep(waitMs, options?.signal);
        continue;
      }
      return response;
    } catch (err) {
      if (isAbortError(err)) throw err;
      if ((err as any)?.status === 401 || (err as any)?.code === 'AUTH_REQUIRED') {
        throw err;
      }
      lastErr = err;
      if (isTransientNetworkError(err) && attempt < maxRetries) {
        await sleep(2000 * (attempt + 1), options?.signal);
        continue;
      }
      break;
    }
  }

  if (isTransientNetworkError(lastErr)) {
    throw new Error(
      'No se pudo establecer conexión estable con el servidor de evaluación (posible reconexión temporal de red o reinicio del servicio). Espera unos segundos e intenta ejecutar nuevamente.'
    );
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('Error de red al comunicarse con el servidor.');
}

const isConnectionOrServerTransientError = (err: unknown): boolean => {
  if (isAbortError(err)) return false;
  if (isTransientNetworkError(err)) return true;
  if ((err as any)?.isTransientConnection) return true;
  const status = Number((err as any)?.status ?? 0);
  if (status === 502 || status === 503 || status === 504) return true;
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('conexión estable') ||
    msg.includes('conexion estable') ||
    msg.includes('reinicio del servicio') ||
    msg.includes('se interrumpió antes de recibir') ||
    msg.includes('temporalmente congestionado') ||
    msg.includes('tiempo de respuesta') ||
    msg.includes('deadline_exceeded') ||
    msg.includes('econnreset')
  );
};

async function handleApiResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  const trimmed = text.trim();
  let data: any = null;
  try {
    data = trimmed ? JSON.parse(trimmed) : null;
  } catch {
    data = null;
  }

  if (data && typeof data === 'object' && data.__streamError) {
    const streamStatus = Number(data.status || 500);
    const apiErr: any = new Error(
      data.error || `Error del servidor (${streamStatus}). Intente nuevamente.`
    );
    apiErr.status = streamStatus;
    if (data.code) apiErr.code = data.code;
    if (data.retryWithImages) apiErr.retryWithImages = true;
    if (data.detail) apiErr.detail = data.detail;
    apiErr.isStreamError = true;
    throw apiErr;
  }

  if (!response.ok) {
    let message =
      data?.error ||
      `Error del servidor (${response.status}). Intente nuevamente.`;
    if (response.status === 413) {
      message =
        data?.error ||
        'El paquete de documentos excede el límite permitido por solicitud. Reduce el peso de los PDFs más pesados e intenta nuevamente.';
    }
    const apiErr: any = new Error(message);
    apiErr.status = response.status;
    if (data?.code) apiErr.code = data.code;
    if (data?.retryWithImages) apiErr.retryWithImages = true;
    if (data?.detail) apiErr.detail = data.detail;
    throw apiErr;
  }

  if (data === null) {
    const emptyErr: any = new Error(
      'No se pudo establecer conexión estable con el servidor de evaluación (respuesta interrumpida por la red).'
    );
    emptyErr.isTransientConnection = true;
    throw emptyErr;
  }

  return data as T;
}

/**
 * Combines resilientFetch + handleApiResponse and also retries retryable
 * keep-alive stream errors (e.g. HTTP 200 with { __streamError: true, status: 503/504/429 })
 * or truncated keep-alive bodies caused by proxy resets.
 */
async function resilientJsonRequest<T>(
  url: string,
  buildInit: () => RequestInit,
  options?: { signal?: AbortSignal; retries?: number; retryOn500?: boolean }
): Promise<T> {
  const maxRetries = options?.retries ?? 3;
  const retryOn500 = options?.retryOn500 ?? false;
  let lastErr: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options?.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const response = await resilientFetch(url, buildInit, {
        signal: options?.signal,
        retries: 1,
        retryOn500,
      });
      return await handleApiResponse<T>(response);
    } catch (err: any) {
      if (isAbortError(err)) throw err;
      lastErr = err;
      const status = Number(err?.status ?? 0);
      const canRetryStreamOrNet =
        !err?.retryWithImages &&
        (isTransientNetworkError(err) ||
          Boolean(err?.isTransientConnection) ||
          status === 429 ||
          status === 502 ||
          status === 503 ||
          status === 504 ||
          (retryOn500 && status === 500));
      if (canRetryStreamOrNet && attempt < maxRetries) {
        const waitMs = status === 429 ? 4000 * (attempt + 1) : 2500 * (attempt + 1);
        await sleep(waitMs, options?.signal);
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('Error de red al comunicarse con el servidor.');
}

async function stageSingleFile(
  file: File,
  signal?: AbortSignal
): Promise<string> {
  const response = await resilientFetch(
    '/api/uploads/stage',
    () => {
      const fd = new FormData();
      fd.append('file', file, file.name);
      return { method: 'POST', body: fd };
    },
    { signal, retries: 3, retryOn500: true }
  );
  const data = await handleApiResponse<{ id: string }>(response);
  return data.id;
}

async function stageFilesIfNeeded(
  files: UploadedFileItem[],
  signal?: AbortSignal
): Promise<string[] | null> {
  const totalBytes = files.reduce((sum, item) => sum + item.file.size, 0);
  if (totalBytes < STAGED_UPLOAD_THRESHOLD_BYTES) return null;

  const stagedIds: string[] = new Array(files.length);
  let cursor = 0;

  const worker = async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= files.length) return;
      stagedIds[idx] = await stageSingleFile(files[idx].file, signal);
    }
  };

  const workers = Array.from(
    { length: Math.min(STAGE_CONCURRENCY, files.length) },
    () => worker()
  );
  await Promise.all(workers);
  return stagedIds;
}

export interface EvaluationProgressInfo {
  phase: 'optimizing' | 'batching' | 'synthesizing' | 'direct';
  message: string;
  currentBatch: number;
  totalBatches: number;
  completedBatches: number;
  resumedBatches: number;
  processedFiles: number;
  totalFiles: number;
  percent: number;
  optimizedImagesCount?: number;
  savedOptimizationBytes?: number;
  checkpointSaved?: boolean;
}

export interface BatchCheckpointSummary {
  fingerprint: string;
  completedBatches: number;
  totalBatches: number;
  nextBatch: number;
  savedAt: number;
}

const formatCompactMb = (bytes: number): string => {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

async function optimizeUploadedItemsLocally(
  files: UploadedFileItem[],
  signal?: AbortSignal,
  onProgress?: (info: EvaluationProgressInfo) => void
): Promise<{
  files: UploadedFileItem[];
  optimizedCount: number;
  savedBytes: number;
}> {
  const imageCandidates = files.filter(
    (item) =>
      item.file.type.startsWith('image/') && item.file.size >= 450 * 1024
  );
  if (imageCandidates.length === 0) {
    return { files, optimizedCount: 0, savedBytes: 0 };
  }

  let optimizedCount = 0;
  let savedBytes = 0;
  let checkedImages = 0;
  const estimatedBatches = Math.max(1, buildStatelessBatches(files).length);

  onProgress?.({
    phase: 'optimizing',
    message: `Optimizando ${imageCandidates.length} imagen${imageCandidates.length === 1 ? '' : 'es'} localmente en tu equipo antes de enviar...`,
    currentBatch: 0,
    totalBatches: estimatedBatches,
    completedBatches: 0,
    resumedBatches: 0,
    processedFiles: 0,
    totalFiles: files.length,
    percent: 4,
    optimizedImagesCount: 0,
    savedOptimizationBytes: 0,
  });

  const optimized: UploadedFileItem[] = [];
  for (const item of files) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const isCandidate =
      item.file.type.startsWith('image/') && item.file.size >= 450 * 1024;
    const nextFile = await optimizeFileLocally(item.file);
    if (nextFile !== item.file && nextFile.size < item.file.size) {
      optimizedCount += 1;
      savedBytes += item.file.size - nextFile.size;
    }
    if (isCandidate) {
      checkedImages += 1;
      const optPct = Math.min(
        10,
        4 + Math.round((checkedImages / imageCandidates.length) * 6)
      );
      onProgress?.({
        phase: 'optimizing',
        message: `Optimización local: ${checkedImages}/${imageCandidates.length} imágenes procesadas${savedBytes > 0 ? ` (${formatCompactMb(savedBytes)} ahorrados)` : ''}...`,
        currentBatch: 0,
        totalBatches: estimatedBatches,
        completedBatches: 0,
        resumedBatches: 0,
        processedFiles: 0,
        totalFiles: files.length,
        percent: optPct,
        optimizedImagesCount: optimizedCount,
        savedOptimizationBytes: savedBytes,
      });
    }
    optimized.push(nextFile === item.file ? item : { ...item, file: nextFile });
  }
  return { files: optimized, optimizedCount, savedBytes };
}

/**
 * Packs files into small stateless batches (<=6 files AND <=6 MB each).
 * A single file larger than 6 MB is sent alone in its own batch so every request
 * stays lightweight, fast, and 100% stateless across Cloud Run instances.
 */
export function buildStatelessBatches(files: UploadedFileItem[]): UploadedFileItem[][] {
  const batches: UploadedFileItem[][] = [];
  let current: UploadedFileItem[] = [];
  let currentBytes = 0;

  for (const item of files) {
    const fileSize = item.file.size;
    if (
      current.length > 0 &&
      (current.length >= BATCH_MAX_FILES || currentBytes + fileSize > BATCH_MAX_BYTES)
    ) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(item);
    currentBytes += fileSize;
    if (currentBytes >= BATCH_MAX_BYTES) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

export function estimateBatchCount(files: UploadedFileItem[]): number {
  if (files.length === 0) return 0;
  const totalBytes = files.reduce((sum, item) => sum + item.file.size, 0);
  if (
    files.length <= BATCH_MODE_FILE_THRESHOLD &&
    totalBytes <= BATCH_MODE_TOTAL_BYTES_THRESHOLD
  ) {
    return 1;
  }
  return Math.max(1, buildStatelessBatches(files).length);
}

const BATCH_CHECKPOINT_KEY = 'instrusena_batch_checkpoints_v2';
const LEGACY_BATCH_CHECKPOINT_KEY = 'instrusena_batch_checkpoint_v1';
const BATCH_CHECKPOINT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_STORED_CHECKPOINTS = 4;

interface StoredBatchCheckpoint {
  fingerprint: string;
  totalBatches: number;
  extracts: Record<number, any>;
  updatedAt: number;
}

function hashQuickString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function buildIdoneidadDossierFingerprint(
  candidate: Pick<CandidateProfile, 'name' | 'documentId' | 'programLevel'>,
  profileText: string,
  originalFiles: UploadedFileItem[]
): string {
  return buildDossierFingerprint(
    'idoneidad',
    `${candidate.name}|${candidate.documentId}|${candidate.programLevel}|${profileText.slice(0, 300)}`,
    originalFiles
  );
}

export function buildRevisionDossierFingerprint(
  originalFiles: UploadedFileItem[]
): string {
  return buildDossierFingerprint('revision', 'gth-f-110-2027', originalFiles);
}

function buildDossierFingerprint(
  mode: 'idoneidad' | 'revision',
  contextKey: string,
  originalFiles: UploadedFileItem[]
): string {
  const fileSig = originalFiles
    .map(
      (item) =>
        `${item.category}:${item.file.name}:${item.file.size}:${item.file.lastModified}`
    )
    .join('|');
  return `${mode}:${hashQuickString(contextKey)}:${originalFiles.length}:${hashQuickString(fileSig)}`;
}

const NETWORK_OR_TIMEOUT_REASON_RE =
  /conexi[oó]n estable|failed to fetch|networkerror|error de red|reinicio del servicio|tiempo de respuesta|congestionado|deadline_exceeded|interrumpi[oó]|gateway|\b(502|503|504)\b/i;

const isBatchPoisonedByNetworkError = (extract: any): boolean => {
  if (!extract || typeof extract !== 'object') return false;
  const unreadable = Array.isArray(extract.unreadableFiles)
    ? extract.unreadableFiles
    : [];
  return unreadable.some((u: any) =>
    NETWORK_OR_TIMEOUT_REASON_RE.test(String(u?.reason || ''))
  );
};

function sanitizeCheckpointExtracts(
  extracts: Record<number, any>
): { cleaned: Record<number, any>; removedCount: number } {
  const cleaned: Record<number, any> = {};
  let removedCount = 0;
  for (const [k, value] of Object.entries(extracts || {})) {
    const idx = Number(k);
    if (!Number.isInteger(idx) || idx < 0) continue;
    if (isBatchPoisonedByNetworkError(value)) {
      removedCount += 1;
      continue;
    }
    cleaned[idx] = value;
  }
  return { cleaned, removedCount };
}

function readAllCheckpoints(): Record<string, StoredBatchCheckpoint> {
  if (typeof window === 'undefined') return {};
  const now = Date.now();
  const map: Record<string, StoredBatchCheckpoint> = {};
  let needsRewrite = false;
  try {
    const raw = window.localStorage.getItem(BATCH_CHECKPOINT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, StoredBatchCheckpoint>;
      if (parsed && typeof parsed === 'object') {
        for (const [fp, entry] of Object.entries(parsed)) {
          if (
            entry &&
            entry.fingerprint === fp &&
            typeof entry.totalBatches === 'number' &&
            now - entry.updatedAt <= BATCH_CHECKPOINT_TTL_MS &&
            entry.extracts &&
            typeof entry.extracts === 'object'
          ) {
            const { cleaned, removedCount } = sanitizeCheckpointExtracts(entry.extracts);
            if (removedCount > 0) needsRewrite = true;
            if (Object.keys(cleaned).length > 0) {
              map[fp] = { ...entry, extracts: cleaned };
            } else {
              needsRewrite = true;
            }
          }
        }
      }
    }
    // Migrate legacy single-entry checkpoint seamlessly if still valid
    const legacyRaw = window.localStorage.getItem(LEGACY_BATCH_CHECKPOINT_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as StoredBatchCheckpoint;
      if (
        legacy &&
        legacy.fingerprint &&
        now - legacy.updatedAt <= BATCH_CHECKPOINT_TTL_MS &&
        !map[legacy.fingerprint]
      ) {
        const { cleaned } = sanitizeCheckpointExtracts(legacy.extracts || {});
        if (Object.keys(cleaned).length > 0) {
          map[legacy.fingerprint] = { ...legacy, extracts: cleaned };
          needsRewrite = true;
        }
      }
    }
    if (needsRewrite) {
      writeAllCheckpoints(map);
    }
  } catch {
    return {};
  }
  return map;
}

function writeAllCheckpoints(map: Record<string, StoredBatchCheckpoint>) {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.values(map)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_STORED_CHECKPOINTS);
    const trimmed: Record<string, StoredBatchCheckpoint> = {};
    for (const entry of entries) {
      trimmed[entry.fingerprint] = entry;
    }
    window.localStorage.setItem(BATCH_CHECKPOINT_KEY, JSON.stringify(trimmed));
    window.localStorage.removeItem(LEGACY_BATCH_CHECKPOINT_KEY);
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadBatchCheckpoint(
  fingerprint: string,
  totalBatches: number
): Record<number, any> {
  const map = readAllCheckpoints();
  const entry = map[fingerprint];
  if (!entry || entry.totalBatches !== totalBatches) return {};
  return { ...entry.extracts };
}

export function saveBatchCheckpoint(
  fingerprint: string,
  totalBatches: number,
  extracts: Record<number, any>
) {
  const map = readAllCheckpoints();
  map[fingerprint] = {
    fingerprint,
    totalBatches,
    extracts,
    updatedAt: Date.now(),
  };
  writeAllCheckpoints(map);
}

export function clearBatchCheckpoint(fingerprint?: string) {
  if (typeof window === 'undefined') return;
  try {
    if (!fingerprint) {
      window.localStorage.removeItem(BATCH_CHECKPOINT_KEY);
      window.localStorage.removeItem(LEGACY_BATCH_CHECKPOINT_KEY);
      return;
    }
    const map = readAllCheckpoints();
    if (map[fingerprint]) {
      delete map[fingerprint];
      writeAllCheckpoints(map);
    }
  } catch {
    // Ignore
  }
}

export function inspectSavedCheckpoint(
  fingerprint: string
): BatchCheckpointSummary | null {
  const map = readAllCheckpoints();
  const entry = map[fingerprint];
  if (!entry) return null;
  const completedKeys = Object.keys(entry.extracts || {})
    .map((k) => Number(k))
    .filter((n) => Number.isInteger(n) && n >= 0 && n < entry.totalBatches);
  if (completedKeys.length === 0) return null;

  let nextIdx = entry.totalBatches;
  for (let i = 0; i < entry.totalBatches; i++) {
    if (!entry.extracts[i]) {
      nextIdx = i;
      break;
    }
  }
  return {
    fingerprint: entry.fingerprint,
    completedBatches: completedKeys.length,
    totalBatches: entry.totalBatches,
    nextBatch: Math.min(entry.totalBatches, nextIdx + 1),
    savedAt: entry.updatedAt,
  };
}

function mergeIdoneidadBatchExtracts(a: any, b: any, batchIndex: number): any {
  const joinText = (x?: string, y?: string) =>
    [x, y].map((v) => String(v || '').trim()).filter(Boolean).join(' | ');
  return {
    batchIndex,
    fileCount: Number(a?.fileCount || 0) + Number(b?.fileCount || 0),
    fileNames: [
      ...(Array.isArray(a?.fileNames) ? a.fileNames : []),
      ...(Array.isArray(b?.fileNames) ? b.fileNames : []),
    ],
    educationAnalysis: [
      ...(Array.isArray(a?.educationAnalysis) ? a.educationAnalysis : []),
      ...(Array.isArray(b?.educationAnalysis) ? b.educationAnalysis : []),
    ],
    teachingExperience: [
      ...(Array.isArray(a?.teachingExperience) ? a.teachingExperience : []),
      ...(Array.isArray(b?.teachingExperience) ? b.teachingExperience : []),
    ],
    professionalExperience: [
      ...(Array.isArray(a?.professionalExperience) ? a.professionalExperience : []),
      ...(Array.isArray(b?.professionalExperience) ? b.professionalExperience : []),
    ],
    apeDeclaredSnippets: [
      ...(Array.isArray(a?.apeDeclaredSnippets) ? a.apeDeclaredSnippets : []),
      ...(Array.isArray(b?.apeDeclaredSnippets) ? b.apeDeclaredSnippets : []),
    ],
    specialProtectionDetected: Boolean(
      a?.specialProtectionDetected || b?.specialProtectionDetected
    ),
    specialProtectionEvidence: joinText(
      a?.specialProtectionEvidence,
      b?.specialProtectionEvidence
    ),
    professionalCardDetected: joinText(
      a?.professionalCardDetected,
      b?.professionalCardDetected
    ),
    unreadableFiles: [
      ...(Array.isArray(a?.unreadableFiles) ? a.unreadableFiles : []),
      ...(Array.isArray(b?.unreadableFiles) ? b.unreadableFiles : []),
    ],
    rescuedByImageFiles: Array.from(
      new Set([
        ...(Array.isArray(a?.rescuedByImageFiles) ? a.rescuedByImageFiles : []),
        ...(Array.isArray(b?.rescuedByImageFiles) ? b.rescuedByImageFiles : []),
      ])
    ),
    batchNotes: joinText(a?.batchNotes, b?.batchNotes),
  };
}

function mergeRevisionBatchExtracts(a: any, b: any, batchIndex: number): any {
  const uniq = (arr: any[]) =>
    Array.from(new Set(arr.map((v) => String(v || '').trim()).filter(Boolean)));
  return {
    batchIndex,
    fileCount: Number(a?.fileCount || 0) + Number(b?.fileCount || 0),
    detectedNames: uniq([
      ...(Array.isArray(a?.detectedNames) ? a.detectedNames : []),
      ...(Array.isArray(b?.detectedNames) ? b.detectedNames : []),
    ]),
    detectedIds: uniq([
      ...(Array.isArray(a?.detectedIds) ? a.detectedIds : []),
      ...(Array.isArray(b?.detectedIds) ? b.detectedIds : []),
    ]),
    observedItems: [
      ...(Array.isArray(a?.observedItems) ? a.observedItems : []),
      ...(Array.isArray(b?.observedItems) ? b.observedItems : []),
    ],
    unreadableFiles: [
      ...(Array.isArray(a?.unreadableFiles) ? a.unreadableFiles : []),
      ...(Array.isArray(b?.unreadableFiles) ? b.unreadableFiles : []),
    ],
    rescuedByImageFiles: uniq([
      ...(Array.isArray(a?.rescuedByImageFiles) ? a.rescuedByImageFiles : []),
      ...(Array.isArray(b?.rescuedByImageFiles) ? b.rescuedByImageFiles : []),
    ]),
  };
}

/**
 * Only true global blockers (user cancel, invalid/missing API key, or global quota
 * exhaustion after server model cascade) should halt a multi-file dossier.
 * Any single-file PDF/compression/server/timeout issue is handled via split +
 * PDF-to-image rescue + graceful per-file flagging so the other 40+ files finish!
 */
const isGlobalFatalBatchError = (err: unknown): boolean => {
  if (isAbortError(err)) return true;
  const status = Number((err as any)?.status ?? 0);
  const code = String((err as any)?.code || '').toUpperCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  if (
    status === 401 ||
    code === 'AUTH_REQUIRED' ||
    code === 'AUTH_INVALID' ||
    code === 'RATE_LIMITED'
  ) {
    return true;
  }
  if (
    status === 403 ||
    msg.includes('api key') ||
    msg.includes('gemini_api_key') ||
    msg.includes('permission_denied') ||
    msg.includes('no tiene permisos o no es válida')
  ) {
    return true;
  }
  if (
    status === 429 ||
    msg.includes('resource_exhausted') ||
    msg.includes('límite de cuota') ||
    msg.includes('límite temporal de solicitudes')
  ) {
    return true;
  }
  return false;
};

const summarizeFileFailureReason = (err: unknown, fallbackReason?: string): string => {
  if (fallbackReason && fallbackReason.trim()) return fallbackReason.trim();
  const detail = String((err as any)?.detail || '').trim();
  const msg = String((err as any)?.message || err || '').trim();
  const combined = `${msg} ${detail}`.toLowerCase();
  if (combined.includes('password') || combined.includes('encrypted') || combined.includes('contraseña')) {
    return 'PDF protegido con contraseña o cifrado.';
  }
  if (combined.includes('no pages') || combined.includes('vacío') || combined.includes('0 bytes')) {
    return 'El archivo está vacío o no contiene páginas legibles.';
  }
  if (combined.includes('unable to process') || combined.includes('compresión') || combined.includes('decode') || combined.includes('corrupt')) {
    return 'Compresión o estructura interna del PDF incompatible con lectura automática.';
  }
  if (combined.includes('timeout') || combined.includes('deadline') || combined.includes('504')) {
    return 'Tiempo de respuesta agotado al procesar este soporte.';
  }
  return msg.slice(0, 180) || 'No fue posible extraer el contenido automáticamente.';
};

const remapIdoneidadSourceFileName = (extract: any, originalName: string) => {
  const cleanName = originalName.normalize('NFC');
  const remapList = (arr: any) =>
    Array.isArray(arr)
      ? arr.map((item: any) => ({
          ...item,
          sourceFileName: cleanName,
        }))
      : [];
  return {
    ...extract,
    fileCount: 1,
    fileNames: [cleanName],
    educationAnalysis: remapList(extract?.educationAnalysis),
    teachingExperience: remapList(extract?.teachingExperience),
    professionalExperience: remapList(extract?.professionalExperience),
    rescuedByImageFiles: Array.from(
      new Set([
        ...(Array.isArray(extract?.rescuedByImageFiles) ? extract.rescuedByImageFiles : []),
        cleanName,
      ])
    ),
    batchNotes: [
      `[RECUPERADO POR IMAGEN] "${cleanName}" leído exitosamente mediante renderizado visual automático.`,
      extract?.batchNotes,
    ]
      .filter(Boolean)
      .join(' | '),
  };
};

const remapRevisionSourceFileName = (extract: any, originalName: string) => {
  const cleanName = originalName.normalize('NFC');
  return {
    ...extract,
    fileCount: 1,
    observedItems: Array.isArray(extract?.observedItems)
      ? extract.observedItems.map((item: any) => ({
          ...item,
          matchedFileName: cleanName,
        }))
      : [],
    rescuedByImageFiles: Array.from(
      new Set([
        ...(Array.isArray(extract?.rescuedByImageFiles) ? extract.rescuedByImageFiles : []),
        cleanName,
      ])
    ),
  };
};

const buildUnreadableIdoneidadPlaceholder = (
  file: File,
  batchIndex: number,
  reason: string
) => {
  const cleanName = file.name.normalize('NFC');
  return {
    batchIndex,
    fileCount: 1,
    fileNames: [cleanName],
    educationAnalysis: [],
    teachingExperience: [],
    professionalExperience: [],
    apeDeclaredSnippets: [],
    specialProtectionDetected: false,
    specialProtectionEvidence: '',
    professionalCardDetected: '',
    unreadableFiles: [
      {
        fileName: cleanName,
        sizeBytes: file.size,
        reason,
      },
    ],
    rescuedByImageFiles: [],
    batchNotes: `[REVISIÓN MANUAL REQUERIDA] El archivo "${cleanName}" (${formatCompactMb(file.size)}) no pudo procesarse automáticamente (${reason}). El resto de los soportes continuaron auditándose con normalidad.`,
  };
};

const buildUnreadableRevisionPlaceholder = (
  file: File,
  batchIndex: number,
  reason: string
) => {
  const cleanName = file.name.normalize('NFC');
  return {
    batchIndex,
    fileCount: 1,
    detectedNames: [],
    detectedIds: [],
    observedItems: [],
    unreadableFiles: [
      {
        fileName: cleanName,
        sizeBytes: file.size,
        reason,
      },
    ],
    rescuedByImageFiles: [],
  };
};

async function sendIdoneidadBatchRequest(
  batchItems: UploadedFileItem[],
  batchIndex: number,
  totalBatches: number,
  candidate: CandidateProfile,
  profileText: string,
  signal?: AbortSignal,
  retries = 2
): Promise<any> {
  return await resilientJsonRequest<any>(
    '/api/idoneidad/extract-batch',
    () => {
      const fd = new FormData();
      fd.append('candidateName', candidate.name);
      fd.append('candidateId', candidate.documentId);
      fd.append('profileText', profileText);
      fd.append(
        'categories',
        JSON.stringify(batchItems.map((i) => i.category))
      );
      fd.append('batchIndex', String(batchIndex));
      fd.append('totalBatches', String(totalBatches));
      for (const item of batchItems) {
        fd.append('files', item.file, item.file.name);
      }
      return { method: 'POST', body: fd };
    },
    { signal, retries, retryOn500: true }
  );
}

async function sendRevisionBatchRequest(
  batchItems: UploadedFileItem[],
  batchIndex: number,
  totalBatches: number,
  signal?: AbortSignal,
  retries = 2
): Promise<any> {
  return await resilientJsonRequest<any>(
    '/api/revision/extract-batch',
    () => {
      const fd = new FormData();
      fd.append('batchIndex', String(batchIndex));
      fd.append('totalBatches', String(totalBatches));
      for (const item of batchItems) {
        fd.append('files', item.file, item.file.name);
      }
      return { method: 'POST', body: fd };
    },
    { signal, retries, retryOn500: true }
  );
}

/**
 * Sends a single stateless batch directly to /api/idoneidad/extract-batch with:
 * 1) Automatic binary-split isolation when a multi-file batch hits a document or timeout error
 * 2) Automatic browser PDF-to-JPEG rasterization rescue ONLY for document/format failures
 * 3) Strict separation between network/proxy drops and corrupt files:
 *    - A temporary network/server disconnect NEVER marks a valid PDF as "revisión manual".
 *    - Only genuinely unreadable/encrypted/corrupt single files are flagged for manual review.
 */
async function executeIdoneidadBatch(
  batchItems: UploadedFileItem[],
  batchIndex: number,
  totalBatches: number,
  candidate: CandidateProfile,
  profileText: string,
  signal?: AbortSignal,
  onSubBatchNote?: (note: string) => void
): Promise<any> {
  try {
    return await sendIdoneidadBatchRequest(
      batchItems,
      batchIndex,
      totalBatches,
      candidate,
      profileText,
      signal,
      batchItems.length > 1 ? 2 : 3
    );
  } catch (err: any) {
    if (isGlobalFatalBatchError(err)) throw err;

    // Layer 1: Isolate any failing multi-file batch via binary split so smaller payloads
    // finish faster and valid files don't suffer from one stubborn PDF.
    if (batchItems.length > 1) {
      const mid = Math.ceil(batchItems.length / 2);
      const left = batchItems.slice(0, mid);
      const right = batchItems.slice(mid);
      onSubBatchNote?.(
        `Lote #${batchIndex + 1} con alta carga o soporte complejo · dividiendo automáticamente en sublotes (${left.length} + ${right.length} archivos)...`
      );
      const leftRes = await executeIdoneidadBatch(
        left,
        batchIndex,
        totalBatches,
        candidate,
        profileText,
        signal,
        onSubBatchNote
      );
      const rightRes = await executeIdoneidadBatch(
        right,
        batchIndex,
        totalBatches,
        candidate,
        profileText,
        signal,
        onSubBatchNote
      );
      return mergeIdoneidadBatchExtracts(leftRes, rightRes, batchIndex);
    }

    const culpritItem = batchItems[0];
    const culprit = culpritItem.file;
    const cleanName = culprit.name.normalize('NFC');

    // CRITICAL: If a single file failed due to a transient network/proxy/server drop
    // (NOT a document-specific 422/400 decoding error), retry cleanly after cooldown and
    // NEVER misclassify a valid PDF as "revisión manual"!
    if (!err?.retryWithImages && isConnectionOrServerTransientError(err)) {
      onSubBatchNote?.(
        `Reconexión temporal al leer "${cleanName}" · reintentando automáticamente sin descartar el soporte...`
      );
      await sleep(3500, signal);
      try {
        return await sendIdoneidadBatchRequest(
          batchItems,
          batchIndex,
          totalBatches,
          candidate,
          profileText,
          signal,
          2
        );
      } catch (retryErr: any) {
        if (
          isGlobalFatalBatchError(retryErr) ||
          (!retryErr?.retryWithImages && isConnectionOrServerTransientError(retryErr))
        ) {
          throw retryErr;
        }
        err = retryErr;
      }
    }

    // Layer 2: Single file has a genuine document/format error -> if it's a PDF,
    // render pages to clean JPEGs locally and re-submit!
    let rescueReason: string | undefined;

    if (isPdfFile(culprit)) {
      onSubBatchNote?.(
        `Recuperando automáticamente "${cleanName}" (${formatCompactMb(culprit.size)}) convirtiendo páginas a imagen limpia...`
      );
      const raster = await rasterizePdfToCleanImages(culprit, {
        maxPages: 8,
        maxSidePx: 1650,
        jpegQuality: 0.84,
        signal,
      });

      if (raster.images.length > 0) {
        try {
          // Send rescued JPEG pages in lightweight chunks (<=4 pages per request)
          const pageItems: UploadedFileItem[] = raster.images.map((img, pIdx) => ({
            id: `${culpritItem.id}-rescue-${pIdx}`,
            file: img,
            category: culpritItem.category,
          }));

          let mergedRescued: any = null;
          for (let start = 0; start < pageItems.length; start += 4) {
            const chunk = pageItems.slice(start, start + 4);
            const chunkExtract = await sendIdoneidadBatchRequest(
              chunk,
              batchIndex,
              totalBatches,
              candidate,
              profileText,
              signal,
              2
            );
            mergedRescued = mergedRescued
              ? mergeIdoneidadBatchExtracts(mergedRescued, chunkExtract, batchIndex)
              : chunkExtract;
          }
          if (mergedRescued) {
            onSubBatchNote?.(
              `Soporte "${cleanName}" recuperado exitosamente (${raster.renderedPages} pág. renderizada${raster.renderedPages === 1 ? '' : 's'}) · continuando expediente...`
            );
            return remapIdoneidadSourceFileName(mergedRescued, cleanName);
          }
        } catch (rescueErr: any) {
          // Never mark a valid PDF as manual review if the rescue call dropped due to network!
          if (
            isGlobalFatalBatchError(rescueErr) ||
            isConnectionOrServerTransientError(rescueErr)
          ) {
            throw rescueErr;
          }
          rescueReason = summarizeFileFailureReason(rescueErr);
        }
      } else {
        rescueReason = raster.errorReason;
      }
    }

    // Layer 3: Genuine unreadable/encrypted/corrupt single file -> transparent manual review flag
    const finalReason = summarizeFileFailureReason(err, rescueReason);
    onSubBatchNote?.(
      `Aviso: "${cleanName}" se marcó para revisión manual (${finalReason}) · continuando con el resto de soportes...`
    );
    return buildUnreadableIdoneidadPlaceholder(culprit, batchIndex, finalReason);
  }
}

async function executeRevisionBatch(
  batchItems: UploadedFileItem[],
  batchIndex: number,
  totalBatches: number,
  signal?: AbortSignal,
  onSubBatchNote?: (note: string) => void
): Promise<any> {
  try {
    return await sendRevisionBatchRequest(
      batchItems,
      batchIndex,
      totalBatches,
      signal,
      batchItems.length > 1 ? 2 : 3
    );
  } catch (err: any) {
    if (isGlobalFatalBatchError(err)) throw err;

    if (batchItems.length > 1) {
      const mid = Math.ceil(batchItems.length / 2);
      const left = batchItems.slice(0, mid);
      const right = batchItems.slice(mid);
      onSubBatchNote?.(
        `Lote #${batchIndex + 1} con alta carga o documento complejo · dividiendo automáticamente en sublotes (${left.length} + ${right.length} documentos)...`
      );
      const leftRes = await executeRevisionBatch(
        left,
        batchIndex,
        totalBatches,
        signal,
        onSubBatchNote
      );
      const rightRes = await executeRevisionBatch(
        right,
        batchIndex,
        totalBatches,
        signal,
        onSubBatchNote
      );
      return mergeRevisionBatchExtracts(leftRes, rightRes, batchIndex);
    }

    const culpritItem = batchItems[0];
    const culprit = culpritItem.file;
    const cleanName = culprit.name.normalize('NFC');

    if (!err?.retryWithImages && isConnectionOrServerTransientError(err)) {
      onSubBatchNote?.(
        `Reconexión temporal al auditar "${cleanName}" · reintentando automáticamente sin descartar el documento...`
      );
      await sleep(3500, signal);
      try {
        return await sendRevisionBatchRequest(
          batchItems,
          batchIndex,
          totalBatches,
          signal,
          2
        );
      } catch (retryErr: any) {
        if (
          isGlobalFatalBatchError(retryErr) ||
          (!retryErr?.retryWithImages && isConnectionOrServerTransientError(retryErr))
        ) {
          throw retryErr;
        }
        err = retryErr;
      }
    }

    let rescueReason: string | undefined;

    if (isPdfFile(culprit)) {
      onSubBatchNote?.(
        `Recuperando automáticamente "${cleanName}" (${formatCompactMb(culprit.size)}) convirtiendo páginas a imagen limpia...`
      );
      const raster = await rasterizePdfToCleanImages(culprit, {
        maxPages: 8,
        maxSidePx: 1650,
        jpegQuality: 0.84,
        signal,
      });

      if (raster.images.length > 0) {
        try {
          const pageItems: UploadedFileItem[] = raster.images.map((img, pIdx) => ({
            id: `${culpritItem.id}-rescue-${pIdx}`,
            file: img,
            category: culpritItem.category,
          }));
          let mergedRescued: any = null;
          for (let start = 0; start < pageItems.length; start += 4) {
            const chunk = pageItems.slice(start, start + 4);
            const chunkExtract = await sendRevisionBatchRequest(
              chunk,
              batchIndex,
              totalBatches,
              signal,
              2
            );
            mergedRescued = mergedRescued
              ? mergeRevisionBatchExtracts(mergedRescued, chunkExtract, batchIndex)
              : chunkExtract;
          }
          if (mergedRescued) {
            onSubBatchNote?.(
              `Documento "${cleanName}" recuperado exitosamente (${raster.renderedPages} pág.) · continuando auditoría...`
            );
            return remapRevisionSourceFileName(mergedRescued, cleanName);
          }
        } catch (rescueErr: any) {
          if (
            isGlobalFatalBatchError(rescueErr) ||
            isConnectionOrServerTransientError(rescueErr)
          ) {
            throw rescueErr;
          }
          rescueReason = summarizeFileFailureReason(rescueErr);
        }
      } else {
        rescueReason = raster.errorReason;
      }
    }

    const finalReason = summarizeFileFailureReason(err, rescueReason);
    onSubBatchNote?.(
      `Aviso: "${cleanName}" se marcó para revisión manual (${finalReason}) · continuando con el resto de documentos...`
    );
    return buildUnreadableRevisionPlaceholder(culprit, batchIndex, finalReason);
  }
}

const computeBatchProgressPercent = (
  completedBatches: number,
  totalBatches: number,
  inFlightFraction = 0
): number => {
  if (totalBatches <= 0) return 15;
  // Reserve 10% for optimization/init, 78% for batch extraction, 12% for final synthesis
  const batchRatio = Math.min(1, (completedBatches + inFlightFraction) / totalBatches);
  return Math.min(92, Math.max(10, Math.round(10 + batchRatio * 78)));
};

export async function evaluateCandidate2027(
  candidate: CandidateProfile,
  profileText: string,
  files: UploadedFileItem[],
  options?: {
    signal?: AbortSignal;
    forceRefresh?: boolean;
    apeDeclaredSummary?: string;
    onProgress?: (progress: EvaluationProgressInfo) => void;
  }
): Promise<EvaluationResult> {
  const {
    files: optimizedFiles,
    optimizedCount,
    savedBytes,
  } = await optimizeUploadedItemsLocally(
    files,
    options?.signal,
    options?.onProgress
  );
  const totalBytes = optimizedFiles.reduce((sum, item) => sum + item.file.size, 0);
  const useChunkedBatchMode =
    optimizedFiles.length > BATCH_MODE_FILE_THRESHOLD ||
    totalBytes > BATCH_MODE_TOTAL_BYTES_THRESHOLD;

  if (useChunkedBatchMode) {
    const batches = buildStatelessBatches(optimizedFiles);
    const totalBatches = batches.length;
    const fingerprint = buildIdoneidadDossierFingerprint(
      candidate,
      profileText,
      files
    );

    if (options?.forceRefresh) {
      clearBatchCheckpoint(fingerprint);
    }

    const savedMap = options?.forceRefresh
      ? {}
      : loadBatchCheckpoint(fingerprint, totalBatches);
    const resumedCount = Object.keys(savedMap).length;

    let completedBatches = resumedCount;
    let processedFiles = 0;
    for (let i = 0; i < totalBatches; i++) {
      if (savedMap[i]) processedFiles += batches[i].length;
    }

    if (resumedCount > 0 && resumedCount < totalBatches) {
      const nextBatchNum =
        Array.from({ length: totalBatches }, (_, i) => i).find((i) => !savedMap[i]) ??
        resumedCount;
      options?.onProgress?.({
        phase: 'batching',
        message: `Avance recuperado automáticamente: ${resumedCount} de ${totalBatches} lotes ya estaban guardados · reanudando en Lote #${nextBatchNum + 1}...`,
        currentBatch: nextBatchNum + 1,
        totalBatches,
        completedBatches,
        resumedBatches: resumedCount,
        processedFiles,
        totalFiles: optimizedFiles.length,
        percent: computeBatchProgressPercent(completedBatches, totalBatches, 0.15),
        optimizedImagesCount: optimizedCount,
        savedOptimizationBytes: savedBytes,
        checkpointSaved: true,
      });
    } else if (resumedCount === totalBatches) {
      options?.onProgress?.({
        phase: 'synthesizing',
        message: `Los ${totalBatches} lotes ya estaban respaldados en tu equipo · ejecutando consolidación final...`,
        currentBatch: totalBatches,
        totalBatches,
        completedBatches: totalBatches,
        resumedBatches: resumedCount,
        processedFiles: optimizedFiles.length,
        totalFiles: optimizedFiles.length,
        percent: 90,
        optimizedImagesCount: optimizedCount,
        savedOptimizationBytes: savedBytes,
        checkpointSaved: true,
      });
    } else {
      options?.onProgress?.({
        phase: 'batching',
        message: `Iniciando carga en ${totalBatches} lotes ligeros con guardado progresivo (${optimizedFiles.length} soportes)...`,
        currentBatch: 1,
        totalBatches,
        completedBatches: 0,
        resumedBatches: 0,
        processedFiles: 0,
        totalFiles: optimizedFiles.length,
        percent: 12,
        optimizedImagesCount: optimizedCount,
        savedOptimizationBytes: savedBytes,
      });
    }

    // Sequential steady execution (1 batch at a time) with local checkpointing after each batch
    for (let idx = 0; idx < totalBatches; idx++) {
      if (options?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (savedMap[idx]) {
        continue;
      }

      options?.onProgress?.({
        phase: 'batching',
        message: `Procesando Lote #${idx + 1} de ${totalBatches} (${batches[idx].length} soporte${batches[idx].length === 1 ? '' : 's'} en este lote)...`,
        currentBatch: idx + 1,
        totalBatches,
        completedBatches,
        resumedBatches: resumedCount,
        processedFiles,
        totalFiles: optimizedFiles.length,
        percent: computeBatchProgressPercent(completedBatches, totalBatches, 0.35),
        optimizedImagesCount: optimizedCount,
        savedOptimizationBytes: savedBytes,
        checkpointSaved: completedBatches > 0,
      });

      try {
        const extract = await executeIdoneidadBatch(
          batches[idx],
          idx,
          totalBatches,
          candidate,
          profileText,
          options?.signal,
          (subNote) => {
            options?.onProgress?.({
              phase: 'batching',
              message: subNote,
              currentBatch: idx + 1,
              totalBatches,
              completedBatches,
              resumedBatches: resumedCount,
              processedFiles,
              totalFiles: optimizedFiles.length,
              percent: computeBatchProgressPercent(
                completedBatches,
                totalBatches,
                0.55
              ),
              optimizedImagesCount: optimizedCount,
              savedOptimizationBytes: savedBytes,
              checkpointSaved: completedBatches > 0,
            });
          }
        );
        savedMap[idx] = extract;
        completedBatches += 1;
        processedFiles += batches[idx].length;
        saveBatchCheckpoint(fingerprint, totalBatches, savedMap);

        options?.onProgress?.({
          phase: 'batching',
          message: `Lote #${idx + 1} de ${totalBatches} completado y guardado en tu equipo (${processedFiles}/${optimizedFiles.length} soportes)...`,
          currentBatch: idx + 1,
          totalBatches,
          completedBatches,
          resumedBatches: resumedCount,
          processedFiles,
          totalFiles: optimizedFiles.length,
          percent: computeBatchProgressPercent(completedBatches, totalBatches, 0),
          optimizedImagesCount: optimizedCount,
          savedOptimizationBytes: savedBytes,
          checkpointSaved: true,
        });
      } catch (err: any) {
        if (isAbortError(err)) throw err;
        const doneCount = Object.keys(savedMap).length;
        if (doneCount > 0) {
          throw new Error(
            `${err?.message || 'Se interrumpió el lote.'} Avance protegido: quedaron guardados ${doneCount} de ${totalBatches} lotes en tu equipo. Pulsa "Validar Idoneidad Técnica 2027" nuevamente para continuar directamente desde el Lote #${idx + 1}.`
          );
        }
        throw err;
      }
    }

    const batchExtracts = Array.from({ length: totalBatches }, (_, i) => savedMap[i]);

    options?.onProgress?.({
      phase: 'synthesizing',
      message: `Consolidando dictamen técnico final (${optimizedFiles.length} soportes) y cálculo determinista sin traslapes...`,
      currentBatch: totalBatches,
      totalBatches,
      completedBatches: totalBatches,
      resumedBatches: resumedCount,
      processedFiles: optimizedFiles.length,
      totalFiles: optimizedFiles.length,
      percent: 93,
      optimizedImagesCount: optimizedCount,
      savedOptimizationBytes: savedBytes,
      checkpointSaved: true,
    });

    try {
      const finalResult = await resilientJsonRequest<EvaluationResult>(
        '/api/idoneidad/synthesize',
        () => ({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidateName: candidate.name,
            candidateId: candidate.documentId,
            profileText,
            programLevel: candidate.programLevel,
            contractModality: candidate.contractModality,
            baseRate: candidate.baseRate || '',
            specialProtectionClaimed: candidate.specialProtectionClaimed,
            apeDeclaredSummary: options?.apeDeclaredSummary?.trim() || '',
            totalFileCount: optimizedFiles.length,
            batchExtracts,
          }),
        }),
        { signal: options?.signal, retries: 3, retryOn500: true }
      );
      clearBatchCheckpoint(fingerprint);
      return finalResult;
    } catch (err: any) {
      if (isAbortError(err)) throw err;
      throw new Error(
        `${err?.message || 'Error al consolidar el dictamen final.'} Avance protegido: los ${totalBatches} lotes ya quedaron guardados en tu equipo. Pulsa "Validar Idoneidad Técnica 2027" nuevamente para finalizar sin volver a cargar los archivos.`
      );
    }
  }

  // Fast direct path for small dossiers (<=6 files & <=6 MB) — shown as Lote #1 de 1
  options?.onProgress?.({
    phase: 'direct',
    message: `Enviando Lote #1 de 1 (${optimizedFiles.length} soporte${optimizedFiles.length === 1 ? '' : 's'}) para validación directa...`,
    currentBatch: 1,
    totalBatches: 1,
    completedBatches: 0,
    resumedBatches: 0,
    processedFiles: 0,
    totalFiles: optimizedFiles.length,
    percent: optimizedCount > 0 ? 35 : 25,
    optimizedImagesCount: optimizedCount,
    savedOptimizationBytes: savedBytes,
  });

  const stagedIds = await stageFilesIfNeeded(optimizedFiles, options?.signal);

  const buildPayload = () => {
    const formData = new FormData();
    formData.append('candidateName', candidate.name);
    formData.append('candidateId', candidate.documentId);
    formData.append('profileText', profileText);
    formData.append('programLevel', candidate.programLevel);
    formData.append('contractModality', candidate.contractModality);
    formData.append('baseRate', candidate.baseRate || '');
    formData.append(
      'specialProtectionClaimed',
      String(candidate.specialProtectionClaimed)
    );
    formData.append(
      'categories',
      JSON.stringify(optimizedFiles.map((item) => item.category))
    );
    if (options?.apeDeclaredSummary?.trim()) {
      formData.append('apeDeclaredSummary', options.apeDeclaredSummary.trim());
    }
    if (options?.forceRefresh) {
      formData.append('forceRefresh', 'true');
    }
    if (stagedIds) {
      formData.append('stagedFileIds', JSON.stringify(stagedIds));
    } else {
      for (const item of optimizedFiles) {
        formData.append('files', item.file, item.file.name);
      }
    }
    return { method: 'POST', body: formData };
  };

  options?.onProgress?.({
    phase: 'synthesizing',
    message: `Analizando Lote #1 de 1 (${optimizedFiles.length} soporte${optimizedFiles.length === 1 ? '' : 's'}) y generando dictamen técnico...`,
    currentBatch: 1,
    totalBatches: 1,
    completedBatches: 0,
    resumedBatches: 0,
    processedFiles: 0,
    totalFiles: optimizedFiles.length,
    percent: 62,
    optimizedImagesCount: optimizedCount,
    savedOptimizationBytes: savedBytes,
  });

  try {
    const response = await resilientFetch('/api/idoneidad/evaluate', buildPayload, {
      signal: options?.signal,
      retries: stagedIds ? 0 : 1,
      retryOn500: !stagedIds,
    });
    return await handleApiResponse<EvaluationResult>(response);
  } catch (directErr: any) {
    if (isGlobalFatalBatchError(directErr)) throw directErr;

    // Auto-fallback: if a small dossier (1-4 files) has a compressed/stubborn PDF,
    // immediately recover via batch isolation + PDF-to-JPEG rescue + synthesis!
    options?.onProgress?.({
      phase: 'batching',
      message:
        'Detectado soporte con formato complejo · activando recuperación automática por archivo...',
      currentBatch: 1,
      totalBatches: 1,
      completedBatches: 0,
      resumedBatches: 0,
      processedFiles: 0,
      totalFiles: optimizedFiles.length,
      percent: 45,
      optimizedImagesCount: optimizedCount,
      savedOptimizationBytes: savedBytes,
    });

    const rescuedExtract = await executeIdoneidadBatch(
      optimizedFiles,
      0,
      1,
      candidate,
      profileText,
      options?.signal,
      (subNote) => {
        options?.onProgress?.({
          phase: 'batching',
          message: subNote,
          currentBatch: 1,
          totalBatches: 1,
          completedBatches: 0,
          resumedBatches: 0,
          processedFiles: 0,
          totalFiles: optimizedFiles.length,
          percent: 68,
          optimizedImagesCount: optimizedCount,
          savedOptimizationBytes: savedBytes,
        });
      }
    );

    return await resilientJsonRequest<EvaluationResult>(
      '/api/idoneidad/synthesize',
      () => ({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidateName: candidate.name,
          candidateId: candidate.documentId,
          profileText,
          programLevel: candidate.programLevel,
          contractModality: candidate.contractModality,
          baseRate: candidate.baseRate || '',
          specialProtectionClaimed: candidate.specialProtectionClaimed,
          apeDeclaredSummary: options?.apeDeclaredSummary?.trim() || '',
          totalFileCount: optimizedFiles.length,
          batchExtracts: [rescuedExtract],
        }),
      }),
      { signal: options?.signal, retries: 3, retryOn500: true }
    );
  }
}

export async function auditRevisionDocuments2027(
  files: UploadedFileItem[],
  options?: {
    signal?: AbortSignal;
    forceRefresh?: boolean;
    onProgress?: (progress: EvaluationProgressInfo) => void;
  }
): Promise<RevisionResult> {
  const {
    files: optimizedFiles,
    optimizedCount,
    savedBytes,
  } = await optimizeUploadedItemsLocally(
    files,
    options?.signal,
    options?.onProgress
  );
  const totalBytes = optimizedFiles.reduce((sum, item) => sum + item.file.size, 0);
  const useChunkedBatchMode =
    optimizedFiles.length > BATCH_MODE_FILE_THRESHOLD ||
    totalBytes > BATCH_MODE_TOTAL_BYTES_THRESHOLD;

  if (useChunkedBatchMode) {
    const batches = buildStatelessBatches(optimizedFiles);
    const totalBatches = batches.length;
    const fingerprint = buildRevisionDossierFingerprint(files);

    if (options?.forceRefresh) {
      clearBatchCheckpoint(fingerprint);
    }

    const savedMap = options?.forceRefresh
      ? {}
      : loadBatchCheckpoint(fingerprint, totalBatches);
    const resumedCount = Object.keys(savedMap).length;

    let completedBatches = resumedCount;
    let processedFiles = 0;
    for (let i = 0; i < totalBatches; i++) {
      if (savedMap[i]) processedFiles += batches[i].length;
    }

    if (resumedCount > 0 && resumedCount < totalBatches) {
      const nextBatchNum =
        Array.from({ length: totalBatches }, (_, i) => i).find((i) => !savedMap[i]) ??
        resumedCount;
      options?.onProgress?.({
        phase: 'batching',
        message: `Avance recuperado automáticamente: ${resumedCount} de ${totalBatches} lotes ya revisados · reanudando en Lote #${nextBatchNum + 1}...`,
        currentBatch: nextBatchNum + 1,
        totalBatches,
        completedBatches,
        resumedBatches: resumedCount,
        processedFiles,
        totalFiles: optimizedFiles.length,
        percent: computeBatchProgressPercent(completedBatches, totalBatches, 0.15),
        optimizedImagesCount: optimizedCount,
        savedOptimizationBytes: savedBytes,
        checkpointSaved: true,
      });
    } else if (resumedCount === totalBatches) {
      options?.onProgress?.({
        phase: 'synthesizing',
        message: `Los ${totalBatches} lotes ya estaban revisados · consolidando lista GTH-F-110...`,
        currentBatch: totalBatches,
        totalBatches,
        completedBatches: totalBatches,
        resumedBatches: resumedCount,
        processedFiles: optimizedFiles.length,
        totalFiles: optimizedFiles.length,
        percent: 90,
        optimizedImagesCount: optimizedCount,
        savedOptimizationBytes: savedBytes,
        checkpointSaved: true,
      });
    } else {
      options?.onProgress?.({
        phase: 'batching',
        message: `Auditando ${optimizedFiles.length} documentos en ${totalBatches} lotes ligeros con guardado progresivo...`,
        currentBatch: 1,
        totalBatches,
        completedBatches: 0,
        resumedBatches: 0,
        processedFiles: 0,
        totalFiles: optimizedFiles.length,
        percent: 12,
        optimizedImagesCount: optimizedCount,
        savedOptimizationBytes: savedBytes,
      });
    }

    for (let idx = 0; idx < totalBatches; idx++) {
      if (options?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (savedMap[idx]) {
        continue;
      }

      options?.onProgress?.({
        phase: 'batching',
        message: `Auditando Lote #${idx + 1} de ${totalBatches} (${batches[idx].length} documento${batches[idx].length === 1 ? '' : 's'} en este lote)...`,
        currentBatch: idx + 1,
        totalBatches,
        completedBatches,
        resumedBatches: resumedCount,
        processedFiles,
        totalFiles: optimizedFiles.length,
        percent: computeBatchProgressPercent(completedBatches, totalBatches, 0.35),
        optimizedImagesCount: optimizedCount,
        savedOptimizationBytes: savedBytes,
        checkpointSaved: completedBatches > 0,
      });

      try {
        const extract = await executeRevisionBatch(
          batches[idx],
          idx,
          totalBatches,
          options?.signal,
          (subNote) => {
            options?.onProgress?.({
              phase: 'batching',
              message: subNote,
              currentBatch: idx + 1,
              totalBatches,
              completedBatches,
              resumedBatches: resumedCount,
              processedFiles,
              totalFiles: optimizedFiles.length,
              percent: computeBatchProgressPercent(
                completedBatches,
                totalBatches,
                0.55
              ),
              optimizedImagesCount: optimizedCount,
              savedOptimizationBytes: savedBytes,
              checkpointSaved: completedBatches > 0,
            });
          }
        );
        savedMap[idx] = extract;
        completedBatches += 1;
        processedFiles += batches[idx].length;
        saveBatchCheckpoint(fingerprint, totalBatches, savedMap);

        options?.onProgress?.({
          phase: 'batching',
          message: `Lote #${idx + 1} de ${totalBatches} auditado y guardado en tu equipo (${processedFiles}/${optimizedFiles.length} documentos)...`,
          currentBatch: idx + 1,
          totalBatches,
          completedBatches,
          resumedBatches: resumedCount,
          processedFiles,
          totalFiles: optimizedFiles.length,
          percent: computeBatchProgressPercent(completedBatches, totalBatches, 0),
          optimizedImagesCount: optimizedCount,
          savedOptimizationBytes: savedBytes,
          checkpointSaved: true,
        });
      } catch (err: any) {
        if (isAbortError(err)) throw err;
        const doneCount = Object.keys(savedMap).length;
        if (doneCount > 0) {
          throw new Error(
            `${err?.message || 'Se interrumpió el lote.'} Avance protegido: quedaron guardados ${doneCount} de ${totalBatches} lotes en tu equipo. Pulsa "Iniciar Revisión Normativa y Autenticidad" nuevamente para continuar desde el Lote #${idx + 1}.`
          );
        }
        throw err;
      }
    }

    const batchExtracts = Array.from({ length: totalBatches }, (_, i) => savedMap[i]);

    options?.onProgress?.({
      phase: 'synthesizing',
      message: `Consolidando lista de chequeo GTH-F-110 (27 ítems) y cruce de identidad...`,
      currentBatch: totalBatches,
      totalBatches,
      completedBatches: totalBatches,
      resumedBatches: resumedCount,
      processedFiles: optimizedFiles.length,
      totalFiles: optimizedFiles.length,
      percent: 93,
      optimizedImagesCount: optimizedCount,
      savedOptimizationBytes: savedBytes,
      checkpointSaved: true,
    });

    try {
      const finalResult = await resilientJsonRequest<RevisionResult>(
        '/api/revision/synthesize',
        () => ({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            totalFileCount: optimizedFiles.length,
            batchExtracts,
          }),
        }),
        { signal: options?.signal, retries: 3, retryOn500: true }
      );
      clearBatchCheckpoint(fingerprint);
      return finalResult;
    } catch (err: any) {
      if (isAbortError(err)) throw err;
      throw new Error(
        `${err?.message || 'Error al consolidar la revisión documental.'} Avance protegido: los ${totalBatches} lotes ya quedaron guardados en tu equipo. Pulsa nuevamente para consolidar sin volver a subir archivos.`
      );
    }
  }

  options?.onProgress?.({
    phase: 'direct',
    message: `Enviando Lote #1 de 1 (${optimizedFiles.length} documento${optimizedFiles.length === 1 ? '' : 's'}) para auditoría directa...`,
    currentBatch: 1,
    totalBatches: 1,
    completedBatches: 0,
    resumedBatches: 0,
    processedFiles: 0,
    totalFiles: optimizedFiles.length,
    percent: optimizedCount > 0 ? 35 : 25,
    optimizedImagesCount: optimizedCount,
    savedOptimizationBytes: savedBytes,
  });

  const stagedIds = await stageFilesIfNeeded(optimizedFiles, options?.signal);

  const buildPayload = () => {
    const formData = new FormData();
    if (options?.forceRefresh) {
      formData.append('forceRefresh', 'true');
    }
    if (stagedIds) {
      formData.append('stagedFileIds', JSON.stringify(stagedIds));
    } else {
      for (const item of optimizedFiles) {
        formData.append('files', item.file, item.file.name);
      }
    }
    return { method: 'POST', body: formData };
  };

  options?.onProgress?.({
    phase: 'synthesizing',
    message: `Auditando Lote #1 de 1 (${optimizedFiles.length} documento${optimizedFiles.length === 1 ? '' : 's'}) contra lista GTH-F-110...`,
    currentBatch: 1,
    totalBatches: 1,
    completedBatches: 0,
    resumedBatches: 0,
    processedFiles: 0,
    totalFiles: optimizedFiles.length,
    percent: 62,
    optimizedImagesCount: optimizedCount,
    savedOptimizationBytes: savedBytes,
  });

  try {
    const response = await resilientFetch('/api/revision/audit', buildPayload, {
      signal: options?.signal,
      retries: stagedIds ? 0 : 1,
      retryOn500: !stagedIds,
    });
    return await handleApiResponse<RevisionResult>(response);
  } catch (directErr: any) {
    if (isGlobalFatalBatchError(directErr)) throw directErr;

    options?.onProgress?.({
      phase: 'batching',
      message:
        'Detectado documento con formato complejo · activando recuperación automática por archivo...',
      currentBatch: 1,
      totalBatches: 1,
      completedBatches: 0,
      resumedBatches: 0,
      processedFiles: 0,
      totalFiles: optimizedFiles.length,
      percent: 45,
      optimizedImagesCount: optimizedCount,
      savedOptimizationBytes: savedBytes,
    });

    const rescuedExtract = await executeRevisionBatch(
      optimizedFiles,
      0,
      1,
      options?.signal,
      (subNote) => {
        options?.onProgress?.({
          phase: 'batching',
          message: subNote,
          currentBatch: 1,
          totalBatches: 1,
          completedBatches: 0,
          resumedBatches: 0,
          processedFiles: 0,
          totalFiles: optimizedFiles.length,
          percent: 68,
          optimizedImagesCount: optimizedCount,
          savedOptimizationBytes: savedBytes,
        });
      }
    );

    return await resilientJsonRequest<RevisionResult>(
      '/api/revision/synthesize',
      () => ({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          totalFileCount: optimizedFiles.length,
          batchExtracts: [rescuedExtract],
        }),
      }),
      { signal: options?.signal, retries: 3, retryOn500: true }
    );
  }
}

export async function lookupIssuingEntityContact(params: {
  entityName: string;
  entityType?: string;
  documentContext?: string;
}): Promise<EntityContactLookupResult> {
  const response = await resilientFetch(
    '/api/entities/contact-lookup',
    () => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),
    { retryOn500: true }
  );

  return handleApiResponse<EntityContactLookupResult>(response);
}

export async function searchNormativa2027(
  query: string
): Promise<NormativeSearchResponse> {
  const response = await resilientFetch(
    '/api/normativa/search',
    () => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    }),
    { retryOn500: true }
  );

  return handleApiResponse<NormativeSearchResponse>(response);
}

export async function checkSenaMicrosite2027(): Promise<MicrositeCheckResponse> {
  const response = await resilientFetch(
    '/api/normativa/microsite-check',
    () => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }),
    { retryOn500: true }
  );

  return handleApiResponse<MicrositeCheckResponse>(response);
}

export async function analyzeUploadedDocument(
  file: File
): Promise<DocumentAnalysisResult> {
  const optimized = await optimizeFileLocally(file);
  const response = await resilientFetch(
    '/api/documents/analyze',
    () => {
      const formData = new FormData();
      formData.append('file', optimized, optimized.name);
      formData.append('mode', 'summary');
      return { method: 'POST', body: formData };
    },
    { retryOn500: true }
  );

  return handleApiResponse<DocumentAnalysisResult>(response);
}

export async function askUploadedDocumentQuestion(
  file: File,
  question: string,
  history: DocumentQAMessage[]
): Promise<{ answer: string }> {
  const optimized = await optimizeFileLocally(file);
  const response = await resilientFetch(
    '/api/documents/analyze',
    () => {
      const formData = new FormData();
      formData.append('file', optimized, optimized.name);
      formData.append('mode', 'qa');
      formData.append('question', question);
      formData.append('history', JSON.stringify(history));
      return { method: 'POST', body: formData };
    },
    { retryOn500: true }
  );

  return handleApiResponse<{ answer: string }>(response);
}

export async function extractCurriculumProfilePdf(
  file: File,
  options?: { signal?: AbortSignal }
): Promise<CurriculumExtractionResult> {
  const response = await resilientFetch(
    '/api/profiles/extract-curriculum',
    () => {
      const formData = new FormData();
      formData.append('file', file, file.name);
      return { method: 'POST', body: formData };
    },
    { signal: options?.signal, retries: 2, retryOn500: true }
  );

  return handleApiResponse<CurriculumExtractionResult>(response);
}
