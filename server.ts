import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import XLSXModule from 'xlsx';
import JSZip from 'jszip';
import {
  CONTRACT_MODALITIES_2027,
  NORMATIVE_CORE_CONTEXT_2027,
} from './data/normativa2027.ts';
import type {
  ContractModality,
  EvaluationResult,
  ExperienceItem,
  GroundingSource,
  ModalityCalculation,
  ProgramLevel,
} from './types.ts';
import {
  deduplicateEducationItems,
  deduplicateExperienceCollections,
} from './utils/experienceDeduplicator.ts';
import {
  buildModalityCalculation,
  calculateNetDuration,
  resolveQualifyingTitleCutoff,
} from './utils/deterministicExperienceEngine.ts';
import {
  applySecurityHeaders,
  createFirebaseAuthMiddleware,
  createRateLimiterMiddleware,
  resolveFirebaseProjectId,
  type AuthenticatedRequest,
} from './utils/serverSecurity.ts';

const XLSX: typeof XLSXModule =
  (XLSXModule as any)?.read ? XLSXModule : (XLSXModule as any)?.default ?? XLSXModule;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MODEL_NAME = 'gemini-4-hydrogen';
const FALLBACK_MID_MODEL = 'gemini-helium';
const FALLBACK_LITE_MODEL = 'gemini-3.5-flash-lite';
const MODEL_CASCADE = [MODEL_NAME, FALLBACK_MID_MODEL, FALLBACK_LITE_MODEL] as const;
const GEMINI_CALL_TIMEOUT_MS = 65 * 1000;
const INLINE_SINGLE_FILE_MAX_BYTES = 3 * 1024 * 1024; // 3 MB per file -> use Files API above this
const INLINE_TOTAL_MAX_BYTES = 6 * 1024 * 1024; // 6 MB cumulative inline ceiling (low RAM footprint on Cloud Run)
const STAGED_UPLOAD_TTL_MS = 20 * 60 * 1000; // 20 minutes
const MICROSITE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const EVALUATION_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const PUBLIC_LOOKUP_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CONCURRENT_AI_JOBS = 6;
const MAX_QUEUED_AI_JOBS = 30;
const STALE_TMP_FILE_AGE_MS = 30 * 60 * 1000; // 30 minutes

// Isolated temporary directory for disk-backed uploads (reduces Node RAM spikes)
const UPLOAD_TMP_DIR = path.resolve(os.tmpdir(), 'instrusena-uploads');
fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true });

const isInsideUploadTmpDir = (targetPath: string): boolean => {
  const resolved = path.resolve(targetPath);
  return resolved.startsWith(UPLOAD_TMP_DIR + path.sep);
};

const safeUnlinkTempFiles = async (files?: Express.Multer.File[]) => {
  if (!files || files.length === 0) return;
  await Promise.all(
    files.map(async (f) => {
      if (!f?.path || !isInsideUploadTmpDir(f.path)) return;
      try {
        await fs.promises.unlink(f.path);
      } catch {
        // Already removed or unavailable
      }
    })
  );
};

const reapStaleTempFiles = async () => {
  try {
    const entries = await fs.promises.readdir(UPLOAD_TMP_DIR);
    const cutoff = Date.now() - STALE_TMP_FILE_AGE_MS;
    await Promise.all(
      entries.map(async (entry) => {
        const fullPath = path.resolve(UPLOAD_TMP_DIR, entry);
        if (!isInsideUploadTmpDir(fullPath)) return;
        try {
          const stat = await fs.promises.stat(fullPath);
          if (stat.isFile() && stat.mtimeMs < cutoff) {
            await fs.promises.unlink(fullPath);
          }
        } catch {
          // Ignore races
        }
      })
    );
  } catch {
    // Ignore directory read errors
  }
};

// Reap orphaned temp files on startup and periodically
void reapStaleTempFiles();
const staleReaperInterval = setInterval(() => {
  void reapStaleTempFiles();
}, 15 * 60 * 1000);
staleReaperInterval.unref?.();

// Bounded LRU + TTL cache to avoid unbounded memory growth
class TtlLruCache<T> {
  private store = new Map<string, { expiresAt: number; value: T }>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;

  constructor(maxEntries: number, defaultTtlMs: number) {
    this.maxEntries = maxEntries;
    this.defaultTtlMs = defaultTtlMs;
  }

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    // Refresh recency
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs = this.defaultTtlMs) {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { expiresAt: Date.now() + ttlMs, value });
  }
}

const idoneidadCache = new TtlLruCache<EvaluationResult>(60, EVALUATION_CACHE_TTL_MS);
const revisionCache = new TtlLruCache<any>(60, EVALUATION_CACHE_TTL_MS);
const entityContactCache = new TtlLruCache<any>(300, PUBLIC_LOOKUP_CACHE_TTL_MS);
const normativaSearchCache = new TtlLruCache<any>(200, PUBLIC_LOOKUP_CACHE_TTL_MS);
let micrositeCache: { expiresAt: number; payload: any } | null = null;

// Concurrency semaphore queue with cancellation support for heavy AI jobs
class RequestCancelledError extends Error {
  constructor() {
    super('Solicitud cancelada por el usuario.');
    this.name = 'RequestCancelledError';
  }
}

class QueueOverloadedError extends Error {
  status = 503;
  constructor() {
    super(
      'El sistema tiene alta demanda simultánea en este momento. Espere unos segundos e intente nuevamente.'
    );
    this.name = 'QueueOverloadedError';
  }
}

class AiConcurrencyQueue {
  private activeCount = 0;
  private readonly maxConcurrent: number;
  private readonly maxQueued: number;
  private waitQueue: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
    signal?: AbortSignal;
    onAbort?: () => void;
  }> = [];

  constructor(maxConcurrent: number, maxQueued: number) {
    this.maxConcurrent = maxConcurrent;
    this.maxQueued = maxQueued;
  }

  private acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(new RequestCancelledError());
    }
    if (this.activeCount < this.maxConcurrent) {
      this.activeCount += 1;
      return Promise.resolve();
    }
    if (this.waitQueue.length >= this.maxQueued) {
      return Promise.reject(new QueueOverloadedError());
    }

    return new Promise<void>((resolve, reject) => {
      const item: (typeof this.waitQueue)[number] = {
        resolve,
        reject,
        signal,
      };
      if (signal) {
        const onAbort = () => {
          const idx = this.waitQueue.indexOf(item);
          if (idx !== -1) {
            this.waitQueue.splice(idx, 1);
            reject(new RequestCancelledError());
          }
        };
        item.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.waitQueue.push(item);
    });
  }

  private release() {
    this.activeCount = Math.max(0, this.activeCount - 1);
    while (this.activeCount < this.maxConcurrent && this.waitQueue.length > 0) {
      const next = this.waitQueue.shift()!;
      if (next.signal && next.onAbort) {
        next.signal.removeEventListener('abort', next.onAbort);
      }
      if (next.signal?.aborted) {
        next.reject(new RequestCancelledError());
        continue;
      }
      this.activeCount += 1;
      next.resolve();
    }
  }

  async run<T>(signal: AbortSignal | undefined, task: () => Promise<T>): Promise<T> {
    await this.acquire(signal);
    try {
      if (signal?.aborted) {
        throw new RequestCancelledError();
      }
      return await task();
    } finally {
      this.release();
    }
  }
}

const aiQueue = new AiConcurrencyQueue(MAX_CONCURRENT_AI_JOBS, MAX_QUEUED_AI_JOBS);

const createRequestAbortController = (res: express.Response) => {
  const controller = new AbortController();
  const handleClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', handleClose);
  return {
    signal: controller.signal,
    cleanup: () => res.off('close', handleClose),
  };
};

const hashFileFromDisk = (filePath: string): Promise<string> => {
  const resolved = path.resolve(filePath);
  if (!isInsideUploadTmpDir(resolved)) {
    return Promise.reject(new Error('Ruta de archivo temporal no permitida.'));
  }
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(resolved);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
};

const readConfinedFileBuffer = async (file: Express.Multer.File): Promise<Buffer> => {
  if (file.path) {
    const resolved = path.resolve(file.path);
    if (!isInsideUploadTmpDir(resolved)) {
      throw new Error('Ruta de archivo temporal no permitida.');
    }
    return fs.promises.readFile(resolved);
  }
  if (file.buffer) {
    return file.buffer;
  }
  throw new Error(`No se pudo leer el contenido de "${file.originalname}".`);
};

const normalizeCacheText = (value: string) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');

const app = express();
app.set('trust proxy', 1);
app.use(applySecurityHeaders);
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Health check for Cloud Run readiness (public)
app.get('/api/health', (_req, res) => {
  res.status(200).json({ status: 'ok', service: 'instrusena-2027' });
});

// Enforce Firebase Auth ID Token verification on all other /api/* routes
const FIREBASE_PROJECT_ID = resolveFirebaseProjectId(__dirname);
const requireAuthenticatedEvaluator = createFirebaseAuthMiddleware(FIREBASE_PROJECT_ID);

const heavyAiRateLimiter = createRateLimiterMiddleware({
  bucketName: 'ai-heavy',
  windowMs: 5 * 60 * 1000,
  maxRequests: 30,
});

const batchUploadRateLimiter = createRateLimiterMiddleware({
  bucketName: 'ai-batch',
  windowMs: 5 * 60 * 1000,
  maxRequests: 120,
});

const lookupRateLimiter = createRateLimiterMiddleware({
  bucketName: 'ai-lookup',
  windowMs: 5 * 60 * 1000,
  maxRequests: 45,
});

app.use('/api', (req, res, next) => {
  if (req.path === '/health') return next();
  return requireAuthenticatedEvaluator(req, res, next);
});

app.use(
  [
    '/api/idoneidad/evaluate',
    '/api/idoneidad/synthesize',
    '/api/revision/audit',
    '/api/revision/synthesize',
    '/api/documents/analyze',
    '/api/profiles/extract-curriculum',
  ],
  heavyAiRateLimiter
);

app.use(
  [
    '/api/idoneidad/extract-batch',
    '/api/revision/extract-batch',
    '/api/uploads/stage',
  ],
  batchUploadRateLimiter
);

app.use(
  [
    '/api/entities/contact-lookup',
    '/api/normativa/search',
    '/api/normativa/microsite-check',
  ],
  lookupRateLimiter
);

// Serve official PDF attachments and public assets
app.use('/assets', express.static(path.resolve(__dirname, 'public/assets')));

const decodeMulterFilename = (rawName: string): string => {
  if (!rawName) return rawName;
  let result = rawName;
  if (/[ÃÂâ]/.test(rawName)) {
    try {
      const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
      if (decoded && !decoded.includes('\uFFFD')) {
        result = decoded;
      }
    } catch {
      // Keep original if decoding fails
    }
  }
  return result.normalize('NFC');
};

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_TMP_DIR);
  },
  filename: (_req, file, cb) => {
    file.originalname = decodeMulterFilename(file.originalname);
    // Strictly random server-side filename (never uses untrusted client name on disk)
    const uniqueName = `${Date.now()}-${crypto.randomBytes(12).toString('hex')}.tmp`;
    cb(null, uniqueName);
  },
});

const upload = multer({
  storage: diskStorage,
  limits: {
    fileSize: 45 * 1024 * 1024, // 45 MB per file
    files: 100,
  },
});

// Temporary staged upload store bound to authenticated user uid
const stagedUploads = new Map<
  string,
  { file: Express.Multer.File; ownerUid: string; expiresAt: number }
>();

const reapExpiredStagedUploads = async () => {
  const now = Date.now();
  const expiredFiles: Express.Multer.File[] = [];
  for (const [id, entry] of stagedUploads.entries()) {
    if (now >= entry.expiresAt) {
      stagedUploads.delete(id);
      expiredFiles.push(entry.file);
    }
  }
  if (expiredFiles.length > 0) {
    await safeUnlinkTempFiles(expiredFiles);
  }
};

const stagedReaperInterval = setInterval(() => {
  void reapExpiredStagedUploads();
}, 5 * 60 * 1000);
stagedReaperInterval.unref?.();

app.post('/api/uploads/stage', upload.single('file'), (req, res) => {
  const file = req.file;
  if (!file) {
    return res
      .status(400)
      .json({ error: 'No se recibió ningún archivo para carga temporal.' });
  }
  const ownerUid = (req as AuthenticatedRequest).evaluatorAuth?.uid || '';
  const id = crypto.randomBytes(16).toString('hex');
  stagedUploads.set(id, {
    file,
    ownerUid,
    expiresAt: Date.now() + STAGED_UPLOAD_TTL_MS,
  });
  return res.status(201).json({
    id,
    originalname: file.originalname,
    size: file.size,
    mimetype: file.mimetype,
  });
});

const consumeStagedUploadIds = (
  rawIds: unknown,
  requesterUid: string
): Express.Multer.File[] => {
  if (!rawIds) return [];
  let parsedIds: unknown = rawIds;
  if (typeof rawIds === 'string') {
    try {
      parsedIds = JSON.parse(rawIds);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsedIds)) return [];

  const resolved: Express.Multer.File[] = [];
  for (const rawId of parsedIds) {
    if (typeof rawId !== 'string') continue;
    const entry = stagedUploads.get(rawId);
    if (!entry) continue;
    // Enforce strict owner isolation so staged uploads cannot be read cross-user
    if (entry.ownerUid && entry.ownerUid !== requesterUid) continue;
    stagedUploads.delete(rawId);
    if (Date.now() < entry.expiresAt) {
      resolved.push(entry.file);
    } else {
      void safeUnlinkTempFiles([entry.file]);
    }
  }
  return resolved;
};

const getAiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'No se encontró la clave GEMINI_API_KEY en el servidor. Verifique la configuración en Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const isQuotaError = (error: any): boolean => {
  const status = error?.status ?? error?.code;
  const msg = String(error?.message ?? '');
  return (
    status === 429 ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('exceeded your current quota')
  );
};

const buildGeminiApiErrorPayload = (
  error: any,
  fallbackMessage: string
): {
  status: number;
  error: string;
  code?: string;
  retryWithImages?: boolean;
  detail?: string;
} => {
  const status = Number(error?.status ?? error?.code ?? 0);
  const rawMsg = String(error?.message ?? '');

  if (isQuotaError(error)) {
    return {
      status: 429,
      error:
        'Se alcanzó temporalmente el límite de cuota o velocidad del servicio de IA (429). Espere unos segundos e intente nuevamente, o verifique su clave con facturación habilitada en Settings > Secrets para ampliar la cuota.',
    };
  }

  if (
    status === 403 ||
    rawMsg.includes('PERMISSION_DENIED') ||
    rawMsg.includes('API_KEY_INVALID')
  ) {
    return {
      status: 403,
      error:
        'La clave de API configurada no tiene permisos o no es válida. Verifique su configuración en Settings > Secrets.',
    };
  }

  if (
    status === 503 ||
    status === 504 ||
    rawMsg.includes('UNAVAILABLE') ||
    rawMsg.includes('overloaded') ||
    rawMsg.includes('DEADLINE_EXCEEDED')
  ) {
    return {
      status: 503,
      error:
        'El servicio de análisis se encuentra temporalmente congestionado (503). Intente nuevamente en unos instantes.',
    };
  }

  const isDocumentInputError =
    status === 400 &&
    /unable to process|no pages|invalid argument|pdf|image|corrupt|encrypted|password|unsupported|decode/i.test(
      rawMsg
    );

  if (isDocumentInputError || error?.code === 'DOCUMENT_UNREADABLE_NEEDS_RASTER') {
    return {
      status: 422,
      error:
        'El archivo presenta compresión o estructura PDF incompatible con lectura directa. Se intentará recuperación automática por imagen.',
      code: 'DOCUMENT_UNREADABLE_NEEDS_RASTER',
      retryWithImages: true,
      detail: rawMsg.slice(0, 260),
    };
  }

  const cleanMsg =
    rawMsg && !rawMsg.trim().startsWith('{') ? rawMsg : fallbackMessage;
  return { status: 500, error: cleanMsg };
};

const sendGeminiApiError = (
  res: express.Response,
  error: any,
  fallbackMessage: string
) => {
  const payload = buildGeminiApiErrorPayload(error, fallbackMessage);
  const { status, ...body } = payload;
  return res.status(status).json(body);
};

/**
 * Prevents Cloud Run / reverse-proxy ~60s idle connection drops during long multimodal
 * extractions or 40+ file syntheses by emitting valid RFC 8259 leading JSON whitespace
 * every 10s whenever a call runs past 10s.
 */
const createJsonKeepAlive = (res: express.Response, intervalMs = 10_000) => {
  let started = false;
  let stopped = false;

  const ping = () => {
    if (stopped || res.writableEnded) return;
    if (!started) {
      started = true;
      if (!res.headersSent) {
        res.status(200);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
      }
    }
    try {
      res.write(' ');
    } catch {
      // Client closed socket
    }
  };

  const timer = setInterval(ping, intervalMs);
  timer.unref?.();

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
  };

  const sendJson = (payload: unknown) => {
    stop();
    if (res.writableEnded) return;
    if (started || res.headersSent) {
      res.end(JSON.stringify(payload));
    } else {
      res.json(payload);
    }
  };

  const sendError = (error: any, fallbackMessage: string) => {
    stop();
    if (res.writableEnded) return;
    if (!started && !res.headersSent) {
      return sendGeminiApiError(res, error, fallbackMessage);
    }
    const payload = buildGeminiApiErrorPayload(error, fallbackMessage);
    res.end(JSON.stringify({ __streamError: true, ...payload }));
  };

  return { stop, sendJson, sendError };
};

const withTimeoutPromise = async <T,>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> => {
  if (signal?.aborted) throw new RequestCancelledError();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onAbort: (() => void) | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr: any = new Error(
            `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s) al procesar con IA (DEADLINE_EXCEEDED).`
          );
          timeoutErr.status = 504;
          reject(timeoutErr);
        }, timeoutMs);
        if (signal) {
          onAbort = () => reject(new RequestCancelledError());
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
};

const callGeminiWithRetry = async (
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  retries = 2,
  signal?: AbortSignal,
  timeoutMs = GEMINI_CALL_TIMEOUT_MS
) => {
  let attempt = 0;
  const initialModel = String(params.model || MODEL_NAME);
  let cascadeIdx = Math.max(
    0,
    MODEL_CASCADE.findIndex((m) => m === initialModel)
  );
  let activeParams = { ...params, model: initialModel };

  const advanceFallbackModel = (): boolean => {
    if (cascadeIdx + 1 < MODEL_CASCADE.length) {
      cascadeIdx += 1;
      activeParams = { ...activeParams, model: MODEL_CASCADE[cascadeIdx] };
      attempt = 0;
      return true;
    }
    return false;
  };

  while (true) {
    if (signal?.aborted) throw new RequestCancelledError();
    try {
      return await withTimeoutPromise(
        ai.models.generateContent(activeParams),
        timeoutMs,
        signal
      );
    } catch (error: any) {
      if (error instanceof RequestCancelledError || signal?.aborted) {
        throw new RequestCancelledError();
      }
      const status = Number(error?.status ?? error?.code ?? 0);
      const msg = String(error?.message ?? '');

      // On 429 quota/rate limit, immediately rotate to next model in cascade
      if (isQuotaError(error)) {
        if (advanceFallbackModel()) {
          await delay(750);
          continue;
        }
        throw error;
      }

      // 400 invalid document/PDF input will not succeed by blindly retrying same payload
      if (
        status === 400 &&
        /unable to process|no pages|invalid argument|corrupt|encrypted|password|unsupported|decode/i.test(
          msg
        )
      ) {
        throw error;
      }

      const transientRetryable =
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        msg.includes('INTERNAL') ||
        msg.includes('DEADLINE_EXCEEDED') ||
        msg.includes('overloaded') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('fetch failed') ||
        msg.includes('ECONNRESET');

      if (attempt < retries && transientRetryable) {
        attempt += 1;
        await delay(1100 * Math.pow(2, attempt - 1));
        continue;
      }

      // If current model still fails with transient 500/503/504 after retries, rotate through cascade
      if (transientRetryable && advanceFallbackModel()) {
        await delay(800);
        continue;
      }
      throw error;
    }
  }
};

const inferMimeType = (file: Express.Multer.File): string => {
  const ext = path.extname(file.originalname).toLowerCase();
  const map: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.docx':
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx':
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.pptx':
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.txt': 'text/plain',
    '.csv': 'text/csv',
  };
  if (map[ext]) return map[ext];
  if (file.mimetype && file.mimetype !== 'application/octet-stream') {
    return file.mimetype;
  }
  return 'application/pdf';
};

const isOfficeMime = (mimeType: string) =>
  mimeType.includes('wordprocessingml') ||
  mimeType.includes('spreadsheetml') ||
  mimeType.includes('ms-excel') ||
  mimeType.includes('presentationml');

const extractOfficeFallbackText = async (
  buffer: Buffer,
  mimeType: string,
  fileName: string
): Promise<string> => {
  try {
    const lowerName = fileName.toLowerCase();
    if (
      mimeType.includes('spreadsheetml') ||
      mimeType.includes('ms-excel') ||
      lowerName.endsWith('.xlsx') ||
      lowerName.endsWith('.xls')
    ) {
      // Guard against oversized/hostile spreadsheets (ReDoS / memory exhaustion mitigation)
      if (buffer.length > 15 * 1024 * 1024) {
        return '[Hoja de cálculo omitida por exceder 15 MB para extracción rápida de texto.]';
      }
      const workbook = XLSX.read(buffer, {
        type: 'buffer',
        sheetRows: 1500,
        cellFormula: false,
        cellHTML: false,
        cellStyles: false,
        cellNF: false,
        WTF: false,
      });
      const safeSheets = workbook.SheetNames.filter(
        (name) => name !== '__proto__' && name !== 'constructor' && name !== 'prototype'
      ).slice(0, 12);
      const sheetsText = safeSheets
        .map((sheetName) => {
          const sheet = workbook.Sheets[sheetName];
          if (!sheet) return '';
          const csv = XLSX.utils.sheet_to_csv(sheet);
          return `--- HOJA: ${sheetName} ---\n${csv}`;
        })
        .filter(Boolean)
        .join('\n\n');
      return sheetsText.slice(0, 120000);
    }

    const zip = await JSZip.loadAsync(buffer);
    const extractedChunks: string[] = [];

    if (mimeType.includes('wordprocessingml') || fileName.toLowerCase().endsWith('.docx')) {
      const docXml = zip.file('word/document.xml');
      if (docXml) {
        const xmlText = await docXml.async('string');
        const cleaned = xmlText
          .replace(/<\/w:p>/g, '\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/[ \t]+/g, ' ')
          .trim();
        extractedChunks.push(cleaned);
      }
      // Also inspect headers/footers to preserve issuing entity letterhead info
      const headerFiles = Object.keys(zip.files).filter((k) =>
        /^word\/(header|footer)\d*\.xml$/.test(k)
      );
      for (const hf of headerFiles) {
        const xml = await zip.files[hf].async('string');
        const cleaned = xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (cleaned) extractedChunks.unshift(`[ENCABEZADO/PIE ${hf}]: ${cleaned}`);
      }
    } else if (
      mimeType.includes('presentationml') ||
      fileName.toLowerCase().endsWith('.pptx')
    ) {
      const slideFiles = Object.keys(zip.files)
        .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
        .sort((a, b) => {
          const na = parseInt(a.match(/\d+/)?.[0] || '0', 10);
          const nb = parseInt(b.match(/\d+/)?.[0] || '0', 10);
          return na - nb;
        });
      for (const sf of slideFiles) {
        const xml = await zip.files[sf].async('string');
        const cleaned = xml
          .replace(/<\/a:p>/g, '\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/[ \t]+/g, ' ')
          .trim();
        if (cleaned) extractedChunks.push(`--- ${sf} ---\n${cleaned}`);
      }
    }

    return extractedChunks.join('\n\n').slice(0, 120000);
  } catch (err) {
    console.warn(`Fallback text extraction failed for ${fileName}:`, err);
    return '';
  }
};

interface UnreadableFileReport {
  fileName: string;
  sizeBytes: number;
  reason: string;
}

interface PreparedPartsResult {
  parts: any[];
  uploadedFileNames: string[];
  unreadableFiles: UnreadableFileReport[];
  hasReadableBinary: boolean;
}

/**
 * Inspects actual file magic bytes so renamed JPEGs/PNGs pretending to be .pdf
 * are self-healed automatically, and truly empty or corrupt headers are caught
 * cleanly without poisoning the rest of a multi-file batch.
 */
const inspectFileBufferIntegrity = (
  buffer: Buffer,
  claimedMime: string,
  fileName: string
): {
  effectiveMime: string;
  unreadableReason?: string;
  isEncryptedPdf?: boolean;
} => {
  if (!buffer || buffer.length === 0) {
    return {
      effectiveMime: claimedMime,
      unreadableReason: 'Archivo vacío (0 bytes).',
    };
  }

  // Detect real image magic bytes (common when applicants rename JPG/PNG to .pdf)
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { effectiveMime: 'image/jpeg' };
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { effectiveMime: 'image/png' };
  }
  if (
    buffer.length >= 12 &&
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { effectiveMime: 'image/webp' };
  }

  if (claimedMime === 'application/pdf') {
    const headAscii = buffer.slice(0, Math.min(buffer.length, 2048)).toString('latin1');
    if (!headAscii.includes('%PDF-')) {
      const trimmedHead = headAscii.trimStart().toLowerCase();
      if (trimmedHead.startsWith('<html') || trimmedHead.startsWith('<!doctype html')) {
        return {
          effectiveMime: claimedMime,
          unreadableReason:
            'El archivo guardado como .pdf contiene una página HTML en lugar de un documento PDF válido.',
        };
      }
      if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03) {
        return {
          effectiveMime:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        };
      }
      return {
        effectiveMime: claimedMime,
        unreadableReason: `Encabezado PDF inválido o archivo dañado (${fileName}).`,
      };
    }

    // Check tail/head for encryption dictionary marker (password-protected PDFs)
    const sample =
      buffer.length <= 256 * 1024
        ? buffer.toString('latin1')
        : buffer.slice(0, 65536).toString('latin1') +
          buffer.slice(Math.max(0, buffer.length - 65536)).toString('latin1');
    const isEncryptedPdf = /\/Encrypt\s+(\d+\s+\d+\s+R|<<)/.test(sample);
    return { effectiveMime: 'application/pdf', isEncryptedPdf };
  }

  return { effectiveMime: claimedMime };
};

const waitForUploadedFileActive = async (
  ai: GoogleGenAI,
  uploaded: any,
  signal?: AbortSignal
) => {
  if (!uploaded?.name || uploaded.state !== 'PROCESSING') return uploaded;
  for (let i = 0; i < 6; i++) {
    if (signal?.aborted) throw new RequestCancelledError();
    await delay(1000);
    try {
      const current = await ai.files.get({ name: uploaded.name });
      if (current.state !== 'PROCESSING') return current;
    } catch {
      return uploaded;
    }
  }
  return uploaded;
};

const buildFileParts = async (
  ai: GoogleGenAI,
  files: Express.Multer.File[],
  labelBuilder: (file: Express.Multer.File, idx: number) => string,
  useOfficeTextFallback = false,
  signal?: AbortSignal,
  forceFilesApi = false
): Promise<PreparedPartsResult> => {
  // Pre-assign inline vs Files API budget deterministically so uploads can run in parallel
  let plannedInlineBytes = 0;
  const plans = files.map((file, idx) => {
    const mimeType = inferMimeType(file);
    const isOfficeFallback = useOfficeTextFallback && isOfficeMime(mimeType);
    const exceedsInlineBudget =
      !isOfficeFallback &&
      (forceFilesApi ||
        file.size > INLINE_SINGLE_FILE_MAX_BYTES ||
        plannedInlineBytes + file.size > INLINE_TOTAL_MAX_BYTES);
    if (!isOfficeFallback && !exceedsInlineBudget) {
      plannedInlineBytes += file.size;
    }
    return { file, idx, mimeType, isOfficeFallback, exceedsInlineBudget };
  });

  const resolvedSlots: Array<{
    labelPart: any;
    contentPart: any;
    uploadedName?: string;
    unreadable?: UnreadableFileReport;
    isBinary?: boolean;
  }> = new Array(plans.length);
  const UPLOAD_CONCURRENCY = 2;
  let cursor = 0;

  const processOne = async (plan: (typeof plans)[number]) => {
    if (signal?.aborted) {
      throw new RequestCancelledError();
    }
    const { file, idx, mimeType, isOfficeFallback, exceedsInlineBudget } = plan;
    const labelPart = { text: labelBuilder(file, idx) };
    const fileBuffer = await readConfinedFileBuffer(file);
    const integrity = inspectFileBufferIntegrity(fileBuffer, mimeType, file.originalname);
    const effectiveMime = integrity.effectiveMime;

    if (integrity.unreadableReason) {
      resolvedSlots[idx] = {
        labelPart,
        unreadable: {
          fileName: file.originalname,
          sizeBytes: file.size,
          reason: integrity.unreadableReason,
        },
        contentPart: {
          text: `[AVISO TÉCNICO: El archivo "${file.originalname}" no pudo decodificarse (${integrity.unreadableReason}). NO inventes datos de este soporte; regístralo solo en batchNotes como pendiente de revisión manual.]`,
        },
      };
      return;
    }

    if (isOfficeFallback || (useOfficeTextFallback && isOfficeMime(effectiveMime))) {
      const extracted = await extractOfficeFallbackText(
        fileBuffer,
        effectiveMime,
        file.originalname
      );
      resolvedSlots[idx] = {
        labelPart,
        isBinary: Boolean(extracted),
        contentPart: {
          text: extracted
            ? `CONTENIDO EXTRAÍDO DE ${file.originalname}:\n${extracted}`
            : `[Archivo ${file.originalname} sin texto legible extraído]`,
        },
      };
      return;
    }

    if (exceedsInlineBudget) {
      const uploadSource: string | Blob =
        effectiveMime === mimeType && file.path && isInsideUploadTmpDir(file.path)
          ? path.resolve(file.path)
          : new Blob([new Uint8Array(fileBuffer)], {
              type: effectiveMime,
            });
      const uploadedRaw = await ai.files.upload({
        file: uploadSource,
        config: {
          mimeType: effectiveMime,
          displayName: file.originalname,
        },
      });
      const uploaded = await waitForUploadedFileActive(ai, uploadedRaw, signal);
      resolvedSlots[idx] = {
        labelPart,
        isBinary: true,
        uploadedName: uploaded.name,
        contentPart: {
          fileData: {
            fileUri: uploaded.uri,
            mimeType: uploaded.mimeType || effectiveMime,
          },
        },
      };
      return;
    }

    resolvedSlots[idx] = {
      labelPart,
      isBinary: true,
      contentPart: {
        inlineData: {
          mimeType: effectiveMime,
          data: fileBuffer.toString('base64'),
        },
      },
    };
  };

  const worker = async () => {
    while (true) {
      const i = cursor;
      cursor += 1;
      if (i >= plans.length) return;
      await processOne(plans[i]);
    }
  };

  const workers = Array.from(
    { length: Math.min(UPLOAD_CONCURRENCY, Math.max(1, plans.length)) },
    () => worker()
  );
  await Promise.all(workers);

  const parts: any[] = [];
  const uploadedFileNames: string[] = [];
  const unreadableFiles: UnreadableFileReport[] = [];
  let hasReadableBinary = false;
  for (const slot of resolvedSlots) {
    if (!slot) continue;
    parts.push(slot.labelPart, slot.contentPart);
    if (slot.uploadedName) uploadedFileNames.push(slot.uploadedName);
    if (slot.unreadable) unreadableFiles.push(slot.unreadable);
    if (slot.isBinary) hasReadableBinary = true;
  }

  return { parts, uploadedFileNames, unreadableFiles, hasReadableBinary };
};

const cleanupUploadedFiles = async (ai: GoogleGenAI, names: string[]) => {
  for (const name of names) {
    try {
      await ai.files.delete({ name });
    } catch {
      // Ignore cleanup errors
    }
  }
};

const generateWithOfficeResilience = async (
  ai: GoogleGenAI,
  files: Express.Multer.File[],
  basePromptParts: any[],
  labelBuilder: (file: Express.Multer.File, idx: number) => string,
  config: any,
  signal?: AbortSignal,
  unreadableCollector?: UnreadableFileReport[]
) => {
  let prepared = await buildFileParts(ai, files, labelBuilder, false, signal, false);
  if (unreadableCollector && prepared.unreadableFiles.length > 0) {
    unreadableCollector.push(...prepared.unreadableFiles);
  }
  try {
    if (signal?.aborted) throw new RequestCancelledError();
    return await callGeminiWithRetry(
      ai,
      {
        model: MODEL_NAME,
        contents: { parts: [...basePromptParts, ...prepared.parts] },
        config,
      },
      2,
      signal
    );
  } catch (err: any) {
    if (err instanceof RequestCancelledError || signal?.aborted) {
      throw new RequestCancelledError();
    }
    const status = Number(err?.status ?? err?.code ?? 0);
    const msg = String(err?.message ?? '');
    const hasOffice = files.some((f) => isOfficeMime(inferMimeType(f)));
    if (
      hasOffice &&
      (status === 400 ||
        msg.includes('MIME') ||
        msg.includes('mime') ||
        msg.includes('Unsupported'))
    ) {
      await cleanupUploadedFiles(ai, prepared.uploadedFileNames);
      prepared = await buildFileParts(ai, files, labelBuilder, true, signal, false);
      if (signal?.aborted) throw new RequestCancelledError();
      return await callGeminiWithRetry(
        ai,
        {
          model: MODEL_NAME,
          contents: { parts: [...basePromptParts, ...prepared.parts] },
          config,
        },
        2,
        signal
      );
    }

    // PDF Resilience Strategy: re-compressed PDFs (_compressed.pdf) that fail inline base64
    // often succeed cleanly when uploaded via Files API + alternate Gemini model!
    const hasPdf = files.some((f) => inferMimeType(f) === 'application/pdf');
    const isPdfIngestionFailure =
      hasPdf &&
      !isQuotaError(err) &&
      status !== 403 &&
      (status === 400 ||
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        /unable to process|no pages|invalid argument|internal|deadline|timeout|decode|pdf/i.test(
          msg
        ));

    if (isPdfIngestionFailure) {
      try {
        await cleanupUploadedFiles(ai, prepared.uploadedFileNames);
        prepared = await buildFileParts(ai, files, labelBuilder, false, signal, true);
        if (signal?.aborted) throw new RequestCancelledError();
        return await callGeminiWithRetry(
          ai,
          {
            model: FALLBACK_MID_MODEL,
            contents: { parts: [...basePromptParts, ...prepared.parts] },
            config,
          },
          1,
          signal
        );
      } catch (rescueErr: any) {
        if (rescueErr instanceof RequestCancelledError || signal?.aborted) {
          throw new RequestCancelledError();
        }
        // Tag single-PDF failures cleanly so client triggers automatic browser PDF-to-JPEG rescue
        if (files.length === 1 && !isQuotaError(rescueErr) && Number(rescueErr?.status) !== 403) {
          const tagged: any = new Error(
            String(rescueErr?.message || err?.message || 'PDF incompatible con lectura directa.')
          );
          tagged.status = 422;
          tagged.code = 'DOCUMENT_UNREADABLE_NEEDS_RASTER';
          throw tagged;
        }
        throw rescueErr;
      }
    }

    throw err;
  } finally {
    await cleanupUploadedFiles(ai, prepared.uploadedFileNames);
  }
};

// Deterministic experience & modality calculations live in utils/deterministicExperienceEngine.ts

const extractGroundingSources = (response: any): GroundingSource[] => {
  const chunks =
    response?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const seen = new Set<string>();
  const sources: GroundingSource[] = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title || uri;
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      sources.push({ title, uri });
    }
  }
  return sources;
};

const safeParseJsonFromText = <T,>(rawText: string): T | null => {
  if (!rawText) return null;
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  const tryParse = (str: string): T | null => {
    try {
      return JSON.parse(str) as T;
    } catch {
      try {
        // Strip trailing commas before } or ]
        const noTrailing = str.replace(/,\s*([}\]])/g, '$1');
        return JSON.parse(noTrailing) as T;
      } catch {
        return null;
      }
    }
  };

  const direct = tryParse(candidate);
  if (direct) return direct;

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const sliced = tryParse(candidate.slice(firstBrace, lastBrace + 1));
    if (sliced) return sliced;
  }
  return null;
};

// ============================================================================
// 1. POST /api/idoneidad/evaluate — Evaluación de Idoneidad Circular 2027
// ============================================================================
app.post('/api/idoneidad/evaluate', upload.array('files', 100), async (req, res) => {
  const directFiles = (req.files as Express.Multer.File[]) || [];
  const requesterUid = (req as AuthenticatedRequest).evaluatorAuth?.uid || '';
  const stagedFiles = consumeStagedUploadIds(req.body?.stagedFileIds, requesterUid);
  const files = [...stagedFiles, ...directFiles];
  const abortCtx = createRequestAbortController(res);
  try {
    const ai = getAiClient();
    const {
      candidateName = '',
      candidateId = '',
      profileText = '',
      programLevel = 'tecnico',
      contractModality = 'periodo_fijo_160',
      baseRate = '',
      specialProtectionClaimed = 'false',
      categories = '[]',
      apeDeclaredSummary = '',
      forceRefresh = 'false',
    } = req.body;

    if (!profileText.trim() || !candidateName.trim() || files.length === 0) {
      return res.status(400).json({
        error:
          'Debe diligenciar el nombre del aspirante, el perfil requerido y adjuntar al menos un soporte.',
      });
    }

    let categoryList: string[] = [];
    try {
      categoryList = JSON.parse(categories);
    } catch {
      categoryList = [];
    }

    // Build deterministic SHA-256 fingerprint across files + evaluation parameters
    const fileDigests = await Promise.all(
      files.map(async (file, idx) => {
        const digest = file.path
          ? await hashFileFromDisk(file.path)
          : crypto.createHash('sha256').update(file.buffer || Buffer.alloc(0)).digest('hex');
        return `${digest}:${String(categoryList[idx] || 'general').toLowerCase()}`;
      })
    );
    fileDigests.sort();
    const cacheKey = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          v: 4,
          candidateName: normalizeCacheText(candidateName),
          candidateId: normalizeCacheText(candidateId),
          programLevel,
          contractModality,
          baseRate: String(baseRate || '').trim(),
          specialProtectionClaimed: String(specialProtectionClaimed) === 'true',
          profileText: normalizeCacheText(profileText),
          apeDeclaredSummary: normalizeCacheText(apeDeclaredSummary),
          fileDigests,
        })
      )
      .digest('hex');

    if (String(forceRefresh) !== 'true') {
      const cached = idoneidadCache.get(cacheKey);
      if (cached) {
        res.setHeader('X-InstruSENA-Cache', 'HIT');
        return res.json(cached);
      }
    }

    const levelLabels: Record<ProgramLevel, string> = {
      formacion_complementaria:
        'Formación Complementaria / Cursos Cortos (Validar contra sección 5. PERFIL TÉCNICO DEL INSTRUCTOR del diseño curricular y sus Alternativas 1 / 2)',
      auxiliar_operario: 'Auxiliar / Operario',
      tecnico: 'Técnico Laboral / Profesional',
      tecnologo: 'Tecnólogo (OBLIGATORIO título superior al nivel tecnológico)',
      especializacion_tecnologica: 'Especialización Tecnológica',
    };

    const promptText = `
ROL: Auditor Senior de Idoneidad Técnica del SENA Regional Huila para la Vigencia 2027.
NORMATIVA APLICABLE OBLIGATORIA:
${NORMATIVE_CORE_CONTEXT_2027}

DATOS DEL ASPIRANTE A EVALUAR:
- Nombre: ${candidateName}
- Identificación: ${candidateId || 'No informada'}
- Nivel formativo del programa a orientar: ${levelLabels[programLevel as ProgramLevel] || programLevel}
- Modalidad contractual prevista: ${contractModality}
- ¿Aspirante reporta protección constitucional especial (contratado 2026)?: ${
      specialProtectionClaimed === 'true' ? 'SÍ (verificar soportes adjuntos)' : 'NO reportado manualmente (revisar si aparece evidencia en soportes)'
    }

PERFIL DEL DISEÑO CURRICULAR / ESTUDIO PREVIO A VALIDAR:
"""
${profileText}
"""

INSTRUCCIONES CRÍTICAS DE AUDITORÍA VIGENCIA 2027:
1. VALIDACIÓN DE NIVEL TECNOLÓGICO Y FORMACIÓN COMPLEMENTARIA (Circular 3-2026-000216, Literal c):
   - Si el nivel formativo es "tecnologo", verifica estrictamente que el aspirante acredite un título SUPERIOR al nivel tecnológico (Profesional Universitario, Especialización, Maestría o Doctorado). Si solo acredita título de Tecnólogo o Técnico, marca technologicalLevelCheck.compliant = false y concept = "NO CUMPLE".
   - Si el nivel formativo es "formacion_complementaria" (Formación Complementaria / Cursos Cortos), la regla de título superior para nivel tecnológico NO aplica (marca technologicalLevelCheck.applicable = false y technologicalLevelCheck.compliant = true). Evalúa estrictamente la idoneidad contra la sección "5. PERFIL TÉCNICO DEL INSTRUCTOR" del diseño curricular aportado: verifica si el aspirante cumple íntegramente alguna de las alternativas definidas (Alternativa 1 o Alternativa 2) en "Requisitos Académicos" (Núcleos Básicos de Conocimiento - NBC y tarjeta profesional si la profesión está reglamentada), "Competencias mínimas" y "Experiencia laboral y/o especialización" correspondiente a la alternativa cumplida (meses de experiencia relacionada y meses de experiencia docente certificada). Indica explícitamente en el razonamiento cuál alternativa cumple o por qué no cumple ninguna.
2. CAUSAL OBLIGATORIA Y TIPIFICADA DE RECHAZO (Circular 3-2026-000216, Literal f):
   - Si concept es "NO CUMPLE", debes asignar "rejectionCausalCode" con uno de estos códigos oficiales:
     * "C-01": Soportes faltantes, incompletos o ilegibles
     * "C-02": Nivel académico inferior / incumple título superior para Tecnólogo
     * "C-03": Experiencia laboral o docente insuficiente o no relacionada
     * "C-04": Inconsistencia documental, fechas futuras o alerta de autenticidad
     * "C-05": Sin inscripción válida en nuevo aplicativo 2027 o postulación múltiple
     * "C-06": Tarjeta profesional o habilitación legal ausente o vencida
   - Redacta "rejectionCausalCategory" con el título corto y "rejectionCausal" en formato formal listo para registrar en el aplicativo APE 2027. Si es "CUMPLE", devuelve rejectionCausalCode = "NINGUNA", rejectionCausalCategory = "", rejectionCausal = "".
3. CRITERIOS OBJETIVOS DE PRESELECCIÓN (Circular 3-2026-000216, Literal g) Y REGLA MATRIZ CIES:
   - Evalúa g.1: Protección constitucional especial de quienes venían contratados en 2026 (Circular 246/2025).
   - Evalúa g.2: Curvas de aprendizaje — marca isSenaExperience = true en TODA certificación de experiencia como instructor/formador del SENA (tanto la que cubre el perfil mínimo como la adicional SENA, sumadas en su totalidad, nunca divididas). Marca learningCurveOver10Years = true si supera 10 años (> 120 meses).
   - Clasifica priorityTier en: G1_PROTECCION_CONSTITUCIONAL, G2_CURVA_APRENDIZAJE o G3_CRITERIOS_OBJETIVOS.
4. VERIFICACIÓN DE AUTENTICIDAD, CITA DOCUMENTAL Y PROHIBICIÓN DE INVENTAR DATOS (VERACIDAD 100%):
   - En cada título académico y cada certificación laboral/docente, DEBES reportar:
     * "sourceFileName": nombre EXACTO del archivo adjunto ("SOPORTE #N") donde se leyó el dato.
     * "evidenceQuote": cita textual corta (máximo 140 caracteres) con el título, cargo, entidad o fechas leídas literalmente del documento.
     * "confidenceLevel": "ALTA" si el soporte es nítido e inequívoco; "MEDIA" si algún dato secundario tiene ambigüedad; "BAJA" si el escaneo es borroso, cortado o ilegible.
   - REGLA ANTI-ALUCINACIÓN ESTRICTA: Si una fecha, título, nombre o entidad NO es legible en los documentos adjuntos, NO lo inventes ni lo supongas; escribe "NO_LEGIBLE" y marca confidenceLevel = "BAJA" indicando exactamente qué debe verificar manualmente el evaluador.
   - Identifica por encabezado, membrete, logo o firma la entidad emisora exacta ("issuingEntity") y su tipo ("entityType"), junto con "authenticityStatus" (VERIFICABLE | REQUIERE_CORROBORACIÓN | ALERTA_AUTENTICIDAD).
5. FORMATO DE FECHAS Y REGLA OBLIGATORIA DE CORTE DESDE FECHA DE TITULACIÓN HABILITANTE:
   - Usa estrictamente formato DD-MM-AAAA (o "Actual" si sigue vigente) en startDate, endDate y date (fecha de grado del título) para cálculo determinista exacto sin traslapes.
   - REGLA CRÍTICA DE CÓMPUTO POST-TITULACIÓN (Decreto 1083/2015 y Circular SENA 3-2026-000216): Cuando el aspirante cumple el requisito académico con un título formal habilitante (Tecnólogo, Profesional Universitario o Técnico requerido por el diseño curricular), la experiencia laboral/profesional/docente válida para el cargo SE CONTABILIZA ESTRICTAMENTE A PARTIR DE LA FECHA DE OBTENCIÓN (GRADO) DE DICHO TÍTULO HABILITANTE. Las actividades o contratos ejecutados ANTES de esa fecha de titulación NO se contabilizan para acreditar el mínimo exigido (si un contrato inicia antes y termina después del grado, solo se computa desde la fecha de grado en adelante). Registra igualmente las certificaciones encontradas en teachingExperience / professionalExperience con sus fechas exactas para trazabilidad, pero NUNCA las sumes como cumplimiento si son anteriores al título habilitante y adviértelo expresamente en "reasoning" y en la causal si deriva en NO CUMPLE (C-03).
6. DOCTRINA TÉCNICA COMPLEMENTARIA CNSC (https://www.cnsc.gov.co/node/66445 — subordinada a Circular SENA 3-2026-000216):
   - Títulos obtenidos en el exterior: Si detectas un título expedido fuera de Colombia, verifica si aporta apostilla/legalización, traducción oficial al español y/o Resolución de Convalidación del Ministerio de Educación Nacional; si falta alguno, repórtalo en authenticityNotes y missingRequirements.
   - Contratos de Prestación de Servicios (CPS): Valida que se acredite mediante certificación de ejecución o acta de liquidación/terminación expedida por autoridad competente con objeto/obligaciones y fechas exactas; si solo aporta el texto del contrato sin certificación de ejecución, adviértelo expresamente y no lo sumes como experiencia confirmada sin verificación.
   - Funciones implícitas: Cuando una certificación laboral/contractual no desglose funciones una a una, evalúa si estas se desprenden de manera implícita e inequívoca del cargo, la ley o el manual de funciones, dejándolo motivado en "reasoning".
   - Firmas digitales y electrónicas: Acepta certificaciones públicas o privadas con firma manuscrita, digital o electrónica válida (Ley 527 de 1999 y Decreto 1074 de 2015); marca REQUIERE_CORROBORACIÓN si el soporte carece totalmente de firma.
   - Psicólogos: En perfiles de Ciencias Sociales y Humanas cuenta experiencia profesional desde terminación y aprobación de materias (si aporta certificado) o grado; en perfiles del Área de la Salud (Ley 58/1983) desde expedición de tarjeta profesional o registro competente.
   - Experiencia simultánea: Los periodos traslapados en el tiempo se cuentan por una sola vez.
7. MODELO VRM (VERIFICACIÓN DE REQUISITOS MÍNIMOS — BUENAS PRÁCTICAS CNSC / SERVINFORMACIÓN):
   - CLASIFICACIÓN ESTRICTA EDUCACIÓN FORMAL vs. ETDH vs. INFORMAL: En cada ítem de "educationAnalysis" clasifica obligatoriamente "educationCategory" en:
     * "Educación Formal" (títulos conducentes a grado reconocidos en SNIES: Técnico Profesional, Tecnólogo, Profesional Universitario, Especialización, Maestría, Doctorado; hierarchyLevel: 1=Auxiliar/Técnico, 2=Tecnólogo, 4=Profesional Universitario, 5=Especialización, 6=Maestría, 7=Doctorado).
     * "Educación para el Trabajo (ETDH)" (Técnico Laboral por Competencias / programas ≥160h con registro de Secretaría de Educación; hierarchyLevel = 1).
     * "Educación Informal" (cursos cortos, diplomados, seminarios, formación complementaria SENA, talleres <160h; hierarchyLevel = 0). NUNCA equipares un curso o diplomado informal a un título de Educación Formal ni al requisito de título superior para Nivel Tecnólogo.
     * Diligencia también "academicLevel" (ej. "Profesional Universitario", "Tecnólogo", "Diplomado / Curso"), "hoursOrCredits" (si el soporte menciona horas/créditos, o "") y "meetsProfileRequirement" (true/false).
   - MATRIZ VRM REQUISITO-A-EVIDENCIA ("vrmRequirementsMatrix"): Desglosa cada requisito del diseño curricular aportado (Educación Formal, Educación Informal / ETDH si aplica, Tarjeta Profesional / Habilitación si aplica, Experiencia Laboral Relacionada, Experiencia Docente, Competencias / Alternativa Curricular) en filas independientes indicando exactamente qué exige el perfil ("requiredCriteria"), qué metadato/soporte exacto lo acredita ("matchedEvidence"), el archivo fuente ("sourceFileName"), el estado ("CUMPLE" | "PARCIAL" | "NO_CUMPLE" | "VERIFICAR") y nivel de confianza ("ALTA" | "MEDIA" | "BAJA").
   - CONVALIDACIÓN CRUZADA HV APE vs. SOPORTES ("apeCrossValidation"): ${
     apeDeclaredSummary.trim()
       ? `El evaluador aportó el siguiente resumen declarado por el aspirante en la plataforma APE:\n"""\n${apeDeclaredSummary.trim().slice(0, 6000)}\n"""\nContrasta CADA estudio y experiencia declarada contra los soportes físicos cargados.`
       : `Si entre los soportes cargados identificas una Hoja de Vida APE / Resumen de Postulación (o ficha de datos del aspirante), contrasta automáticamente lo que el aspirante declaró en su HV contra los diplomas y certificaciones físicas adjuntas.`
   } Reporta en "apeCrossValidation" los hallazgos relevantes con estado:
     * "CONVALIDADO" (coincide entre HV APE y soporte adjunto),
     * "DISCREPANCIA" (fechas, duración, cargo, título o entidad difieren entre lo declarado y el soporte),
     * "SIN_SOPORTE" (declarado en HV APE pero sin certificado/diploma adjunto),
     * "SOPORTE_ADICIONAL" (soporte adjunto válido no listado en la HV).
     Si no hay HV APE ni texto declarado en plataforma, devuelve un arreglo vacío [].
8. DIRECTIVA N.º 022 DEL 09 DE DICIEMBRE DE 2026 — PROCURADURÍA GENERAL DE LA NACIÓN (AUTENTICIDAD DE TÍTULOS Y EXPERIENCIA):
   - Fuentes oficiales obligatorias de verificación de títulos (Numeral Cuarto): Para cada título formal evaluado, señala en "authenticityNotes" qué fuente(s) oficial(es) deben corroborarse según el perfil: IES emisora, SNIES (reconocimiento y registro calificado), ICFES (presentación de Saber Pro o Saber TyT cuando sea requisito de grado), Consejo Profesional o ReTHUS (si corresponde a profesión regulada o área de la salud), o Resolución de Convalidación del MEN (títulos obtenidos en el exterior — Decreto 1083/2015 art. 2.2.2.3.4 y Res. 10687/2019).
   - Priorización por riesgo (Numeral Tercero): Eleva a "REQUIERE_CORROBORACIÓN" los soportes de perfiles con tarjeta/matrícula profesional obligatoria, áreas de salud, infraestructura, recursos públicos, control o asuntos jurídicos, o cuando haya diferencias de denominación, fechas o funciones.
   - Cumplimiento real (Numeral Sexto): Verifica simultáneamente autenticidad aparente Y pertinencia/suficiencia real frente al diseño curricular.
   - Debido Proceso y Presunción de Buena Fe (Numeral Noveno, Arts. 29 y 83 C.P.): Cuando marques "ALERTA_AUTENTICIDAD", NUNCA afirmes ni declares falsedad comprobada; redáctalo estrictamente como "inconsistencia documental que exige solicitud de aclaración a la institución/empleador emisor y oportunidad de pronunciamiento al aspirante conforme al Numeral Noveno de la Directiva 022 de 2026 (PGN)".
   - Lineamientos Metodológicos de Selección 1-1010 (GD-F-011 V.010 — Dirección General SENA): Esta evaluación corresponde a la Primera Etapa (Centro de Formación) y será auditada por el Comité Regional (Segunda Etapa, que puede devolver el caso si hay inconsistencias) y por Delegados de Dirección General (Tercera Etapa, control aleatorio y alertas). Por ello, cada conclusión CUMPLE o NO CUMPLE debe quedar plenamente trazada a la evidencia, con causal obligatoria y verificación de títulos/certificaciones para sustentar el acta del Centro.
9. FORMATO DE REDACCIÓN DEL DICTAMEN ("reasoning"):
   - Redacta en español institucional formal, claro y conciso. NUNCA incluyas nombres internos de campos técnicos ni expresiones de código (prohibido escribir cosas como "technologicalLevelCheck.applicable = false", "meetsProfileRequirement", "vrmRequirementsMatrix", etc.); exprésalo siempre en lenguaje administrativo colombiano natural.
   - Estructura "reasoning" obligatoriamente con saltos de línea reales (\\n) y viñetas (• ) para cada aspecto evaluado, siguiendo exactamente esta estructura:
     1) Primera línea: breve contexto normativo y nivel formativo verificado (1 a 2 frases cortas).
     2) Una viñeta en línea independiente por cada aspecto evaluado, iniciando con "• Título del aspecto: detalle concreto":
        • Educación Formal y Pertinencia: [títulos verificados, NBC / alternativa curricular y tarjeta profesional si aplica]
        • Experiencia Laboral Relacionada: [soportes, fechas, meses acumulados y cumplimiento del requisito]
        • Experiencia Docente / Ruta SENA: [certificaciones docentes o ruta formativa de 14 cursos y cumplimiento]
        • Autenticidad y Soportes: [estado documental, alertas de corroboración o directiva PGN 022/2026 si aplica]
     3) Última línea independiente con el cierre conclusivo: "Por lo anterior, el concepto técnico es CUMPLE." o "Por lo anterior, el concepto técnico es NO CUMPLE."
`;

    const schema = {
      type: Type.OBJECT,
      properties: {
        concept: { type: Type.STRING, enum: ['CUMPLE', 'NO CUMPLE'] },
        rejectionCausalCode: {
          type: Type.STRING,
          enum: ['NINGUNA', 'C-01', 'C-02', 'C-03', 'C-04', 'C-05', 'C-06'],
        },
        rejectionCausalCategory: { type: Type.STRING },
        rejectionCausal: { type: Type.STRING },
        reasoning: { type: Type.STRING },
        technologicalLevelCheck: {
          type: Type.OBJECT,
          properties: {
            applicable: { type: Type.BOOLEAN },
            compliant: { type: Type.BOOLEAN },
            highestTitleDetected: { type: Type.STRING },
            explanation: { type: Type.STRING },
          },
          required: ['applicable', 'compliant', 'highestTitleDetected', 'explanation'],
        },
        preselectionCriteria: {
          type: Type.OBJECT,
          properties: {
            constitutionalProtection2026: { type: Type.BOOLEAN },
            constitutionalProtectionNotes: { type: Type.STRING },
            learningCurveOver10Years: { type: Type.BOOLEAN },
            senaExperienceYears: { type: Type.NUMBER },
            learningCurveNotes: { type: Type.STRING },
            priorityTier: {
              type: Type.STRING,
              enum: [
                'G1_PROTECCION_CONSTITUCIONAL',
                'G2_CURVA_APRENDIZAJE',
                'G3_CRITERIOS_OBJETIVOS',
              ],
            },
            prioritySummary: { type: Type.STRING },
          },
          required: [
            'constitutionalProtection2026',
            'constitutionalProtectionNotes',
            'learningCurveOver10Years',
            'senaExperienceYears',
            'learningCurveNotes',
            'priorityTier',
            'prioritySummary',
          ],
        },
        educationAnalysis: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              type: {
                type: Type.STRING,
                enum: ['Diploma', 'Acta', 'Tarjeta', 'Certificacion', 'Otro'],
              },
              educationCategory: {
                type: Type.STRING,
                enum: [
                  'Educación Formal',
                  'Educación para el Trabajo (ETDH)',
                  'Educación Informal',
                ],
              },
              academicLevel: { type: Type.STRING },
              hoursOrCredits: { type: Type.STRING },
              meetsProfileRequirement: { type: Type.BOOLEAN },
              title: { type: Type.STRING },
              institution: { type: Type.STRING },
              issuingEntity: { type: Type.STRING },
              entityType: {
                type: Type.STRING,
                enum: [
                  'Universidad / IES',
                  'Empresa',
                  'Entidad Pública',
                  'Consejo Profesional',
                  'Entidad Financiera / Salud',
                  'Otro',
                ],
              },
              date: { type: Type.STRING },
              hierarchyLevel: { type: Type.NUMBER },
              authenticityStatus: {
                type: Type.STRING,
                enum: ['VERIFICABLE', 'REQUIERE_CORROBORACIÓN', 'ALERTA_AUTENTICIDAD'],
              },
              authenticityNotes: { type: Type.STRING },
              sourceFileName: { type: Type.STRING },
              evidenceQuote: { type: Type.STRING },
              confidenceLevel: {
                type: Type.STRING,
                enum: ['ALTA', 'MEDIA', 'BAJA'],
              },
            },
            required: [
              'type',
              'educationCategory',
              'academicLevel',
              'title',
              'institution',
              'date',
              'sourceFileName',
              'confidenceLevel',
            ],
          },
        },
        teachingExperience: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              company: { type: Type.STRING },
              issuingEntity: { type: Type.STRING },
              entityType: {
                type: Type.STRING,
                enum: [
                  'Universidad / IES',
                  'Empresa',
                  'Entidad Pública',
                  'Consejo Profesional',
                  'Entidad Financiera / Salud',
                  'Otro',
                ],
              },
              role: { type: Type.STRING },
              startDate: { type: Type.STRING },
              endDate: { type: Type.STRING },
              durationMonths: { type: Type.NUMBER },
              durationDays: { type: Type.NUMBER },
              category: { type: Type.STRING, enum: ['Docente', 'Laboral'] },
              isSenaExperience: { type: Type.BOOLEAN },
              description: { type: Type.STRING },
              authenticityStatus: {
                type: Type.STRING,
                enum: ['VERIFICABLE', 'REQUIERE_CORROBORACIÓN', 'ALERTA_AUTENTICIDAD'],
              },
              authenticityNotes: { type: Type.STRING },
              sourceFileName: { type: Type.STRING },
              evidenceQuote: { type: Type.STRING },
              confidenceLevel: {
                type: Type.STRING,
                enum: ['ALTA', 'MEDIA', 'BAJA'],
              },
            },
            required: ['company', 'role', 'startDate', 'endDate', 'sourceFileName', 'confidenceLevel'],
          },
        },
        professionalExperience: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              company: { type: Type.STRING },
              issuingEntity: { type: Type.STRING },
              entityType: {
                type: Type.STRING,
                enum: [
                  'Universidad / IES',
                  'Empresa',
                  'Entidad Pública',
                  'Consejo Profesional',
                  'Entidad Financiera / Salud',
                  'Otro',
                ],
              },
              role: { type: Type.STRING },
              startDate: { type: Type.STRING },
              endDate: { type: Type.STRING },
              durationMonths: { type: Type.NUMBER },
              durationDays: { type: Type.NUMBER },
              category: { type: Type.STRING, enum: ['Docente', 'Laboral'] },
              isSenaExperience: { type: Type.BOOLEAN },
              description: { type: Type.STRING },
              authenticityStatus: {
                type: Type.STRING,
                enum: ['VERIFICABLE', 'REQUIERE_CORROBORACIÓN', 'ALERTA_AUTENTICIDAD'],
              },
              authenticityNotes: { type: Type.STRING },
              sourceFileName: { type: Type.STRING },
              evidenceQuote: { type: Type.STRING },
              confidenceLevel: {
                type: Type.STRING,
                enum: ['ALTA', 'MEDIA', 'BAJA'],
              },
            },
            required: ['company', 'role', 'startDate', 'endDate', 'sourceFileName', 'confidenceLevel'],
          },
        },
        missingRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
        hasSenaExperience: { type: Type.BOOLEAN },
        vrmRequirementsMatrix: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              criterionArea: {
                type: Type.STRING,
                enum: [
                  'Educación Formal',
                  'Educación Informal / ETDH',
                  'Tarjeta Profesional / Habilitación',
                  'Experiencia Laboral Relacionada',
                  'Experiencia Docente',
                  'Competencias / Alternativa Curricular',
                ],
              },
              requiredCriteria: { type: Type.STRING },
              matchedEvidence: { type: Type.STRING },
              sourceFileName: { type: Type.STRING },
              status: {
                type: Type.STRING,
                enum: ['CUMPLE', 'PARCIAL', 'NO_CUMPLE', 'VERIFICAR'],
              },
              confidenceLevel: {
                type: Type.STRING,
                enum: ['ALTA', 'MEDIA', 'BAJA'],
              },
              notes: { type: Type.STRING },
            },
            required: [
              'criterionArea',
              'requiredCriteria',
              'matchedEvidence',
              'status',
              'confidenceLevel',
            ],
          },
        },
        apeCrossValidation: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              dimension: {
                type: Type.STRING,
                enum: [
                  'Identidad',
                  'Educación Formal',
                  'Educación Informal / ETDH',
                  'Experiencia Laboral',
                  'Experiencia Docente',
                ],
              },
              declaredInApe: { type: Type.STRING },
              foundInSupport: { type: Type.STRING },
              sourceFileName: { type: Type.STRING },
              status: {
                type: Type.STRING,
                enum: [
                  'CONVALIDADO',
                  'DISCREPANCIA',
                  'SIN_SOPORTE',
                  'SOPORTE_ADICIONAL',
                ],
              },
              impactNote: { type: Type.STRING },
            },
            required: [
              'dimension',
              'declaredInApe',
              'foundInSupport',
              'status',
              'impactNote',
            ],
          },
        },
      },
      required: [
        'concept',
        'rejectionCausal',
        'reasoning',
        'technologicalLevelCheck',
        'preselectionCriteria',
        'educationAnalysis',
        'teachingExperience',
        'professionalExperience',
        'missingRequirements',
        'hasSenaExperience',
        'vrmRequirementsMatrix',
        'apeCrossValidation',
      ],
    };

    const response = await aiQueue.run(abortCtx.signal, () =>
      generateWithOfficeResilience(
        ai,
        files,
        [{ text: promptText }],
        (file, idx) =>
          `\n>>> SOPORTE #${idx + 1}: "${file.originalname}" [CATEGORÍA: ${(
            categoryList[idx] || 'general'
          ).toUpperCase()}] <<<\n`,
        {
          responseMimeType: 'application/json',
          responseSchema: schema,
        },
        abortCtx.signal
      )
    );

    const parsed = safeParseJsonFromText<EvaluationResult>(response.text || '');
    if (!parsed) {
      throw new Error(
        'La respuesta estructurada del motor de evaluación llegó incompleta. Intenta nuevamente.'
      );
    }

    // Deduplicate identical certificates/degrees uploaded under different PDF filenames before calculating durations
    const dedupEduDirect = deduplicateEducationItems(parsed.educationAnalysis || []);
    const dedupExpDirect = deduplicateExperienceCollections(
      parsed.teachingExperience || [],
      parsed.professionalExperience || []
    );
    parsed.educationAnalysis = dedupEduDirect.educationAnalysis;
    parsed.teachingExperience = dedupExpDirect.teachingExperience;
    parsed.professionalExperience = dedupExpDirect.professionalExperience;

    // Resolve earliest qualifying formal academic title graduation date for post-graduation cutoff
    const titleCutoffDirect = resolveQualifyingTitleCutoff(parsed.educationAnalysis || []);
    const cutoffOptionsDirect = titleCutoffDirect
      ? {
          minQualifyingDateMs: titleCutoffDirect.cutoffMs,
          qualifyingTitleDateLabel: titleCutoffDirect.formattedDate,
          qualifyingTitleName: titleCutoffDirect.title,
        }
      : undefined;

    const teaching = calculateNetDuration(
      parsed.teachingExperience || [],
      'Experiencia Docente',
      cutoffOptionsDirect
    );
    const professional = calculateNetDuration(
      parsed.professionalExperience || [],
      'Experiencia Laboral',
      cutoffOptionsDirect
    );

    // Deterministic SENA net years across teaching & professional without trusting LLM inflation
    const senaItems = [
      ...(parsed.teachingExperience || []),
      ...(parsed.professionalExperience || []),
    ].filter(
      (item) =>
        item.isSenaExperience ||
        /sena|servicio nacional de aprendizaje/i.test(item.company || '')
    );
    const senaNet = calculateNetDuration(senaItems, 'Experiencia SENA', cutoffOptionsDirect);

    parsed.totalTeachingMonths = teaching.months;
    parsed.totalTeachingDays = teaching.days;
    parsed.totalProfessionalMonths = professional.months;
    parsed.totalProfessionalDays = professional.days;
    parsed.hasSenaExperience =
      senaNet.totalDays > 0 || (senaItems.length > 0 && senaNet.preGraduationExcludedCount < senaItems.length);

    const preGraduationDaysExcludedDirect =
      teaching.preGraduationDaysExcluded + professional.preGraduationDaysExcluded;

    const deterministicChecks: string[] = [
      `Cálculo matemático neto sin traslapes${
        titleCutoffDirect ? ` (desde título habilitante ${titleCutoffDirect.formattedDate})` : ''
      }: Docente ${teaching.months}m ${teaching.days}d (${teaching.overlapDaysRemoved}d traslapados descontados) · Laboral ${professional.months}m ${professional.days}d (${professional.overlapDaysRemoved}d traslapados descontados).`,
    ];
    if (titleCutoffDirect) {
      deterministicChecks.push(
        `Corte normativo por fecha de titulación: ${titleCutoffDirect.formattedDate} (${titleCutoffDirect.title}${
          titleCutoffDirect.institution ? ` — ${titleCutoffDirect.institution}` : ''
        }).${
          preGraduationDaysExcludedDirect > 0
            ? ` Se excluyeron ${preGraduationDaysExcludedDirect} días de certificaciones ejecutadas antes de la obtención del título.`
            : ' Todas las experiencias válidas son posteriores a la fecha de grado.'
        }`
      );
      for (const alert of [...teaching.preGraduationAlerts, ...professional.preGraduationAlerts]) {
        deterministicChecks.push(alert);
      }
    }
    if (dedupExpDirect.duplicatesRemovedCount > 0 || dedupEduDirect.duplicatesRemovedCount > 0) {
      deterministicChecks.push(
        `Depuración automática de soportes duplicados (distinto nombre de archivo): ${dedupExpDirect.duplicatesRemovedCount} certificación(es) laboral/docente y ${dedupEduDirect.duplicatesRemovedCount} soporte(s) académico(s) consolidados en un solo registro para evitar doble contabilización.`
      );
    }

    if (parsed.preselectionCriteria) {
      if (senaNet.parsedRangeCount > 0) {
        parsed.preselectionCriteria.senaExperienceYears = senaNet.totalYears;
        parsed.preselectionCriteria.senaExperienceMonths = senaNet.months;
        parsed.preselectionCriteria.senaExperienceDays = senaNet.days;
        deterministicChecks.push(
          `Matriz CIES (Curva SENA acumulada sin traslapes): Años = 0 · ${senaNet.months} meses · ${senaNet.days} días (equiv. ${senaNet.totalYears} años).`
        );
      } else if (senaItems.length === 0 || senaNet.preGraduationExcludedCount > 0) {
        parsed.preselectionCriteria.senaExperienceYears = 0;
        parsed.preselectionCriteria.senaExperienceMonths = 0;
        parsed.preselectionCriteria.senaExperienceDays = 0;
      } else {
        const fallbackYears = Number(parsed.preselectionCriteria.senaExperienceYears) || 0;
        const approxDays = Math.round(fallbackYears * 365.25);
        parsed.preselectionCriteria.senaExperienceMonths = Math.floor(approxDays / 30);
        parsed.preselectionCriteria.senaExperienceDays = approxDays % 30;
      }

      const isOver10 = (parsed.preselectionCriteria.senaExperienceYears || 0) > 10;
      parsed.preselectionCriteria.learningCurveOver10Years = isOver10;
      if (parsed.preselectionCriteria.constitutionalProtection2026) {
        parsed.preselectionCriteria.priorityTier = 'G1_PROTECCION_CONSTITUCIONAL';
      } else if (isOver10) {
        parsed.preselectionCriteria.priorityTier = 'G2_CURVA_APRENDIZAJE';
      } else {
        parsed.preselectionCriteria.priorityTier = 'G3_CRITERIOS_OBJETIVOS';
      }
    }

    // Collect citations & low-confidence items deterministically
    const allExtracted = [
      ...(parsed.educationAnalysis || []).map((e) => ({
        label: `Formación: ${e.title}`,
        source: e.sourceFileName,
        conf: e.confidenceLevel,
        auth: e.authenticityStatus,
      })),
      ...(parsed.teachingExperience || []).map((e) => ({
        label: `Docencia: ${e.company} (${e.startDate} - ${e.endDate})`,
        source: e.sourceFileName,
        conf: e.confidenceLevel,
        auth: e.authenticityStatus,
      })),
      ...(parsed.professionalExperience || []).map((e) => ({
        label: `Laboral: ${e.company} (${e.startDate} - ${e.endDate})`,
        source: e.sourceFileName,
        conf: e.confidenceLevel,
        auth: e.authenticityStatus,
      })),
    ];

    const citedItemsCount = allExtracted.filter(
      (x) => x.source && x.source.trim().length > 0 && !/no_?encontrado/i.test(x.source)
    ).length;

    const lowConfidenceItems = allExtracted
      .filter((x) => x.conf === 'BAJA' || x.auth === 'ALERTA_AUTENTICIDAD')
      .map((x) =>
        x.auth === 'ALERTA_AUTENTICIDAD'
          ? `${x.label} (Alerta de autenticidad)`
          : `${x.label} (Baja nitidez / verificar manualmente)`
      );

    const futureOrInvertedDateAlerts = Array.from(
      new Set([
        ...teaching.futureOrInvertedDateAlerts,
        ...professional.futureOrInvertedDateAlerts,
      ])
    );

    const eduList = Array.isArray(parsed.educationAnalysis)
      ? parsed.educationAnalysis
      : [];
    const formalEducationCount = eduList.filter(
      (e) => e.educationCategory === 'Educación Formal'
    ).length;
    const informalEducationCount = eduList.filter(
      (e) =>
        e.educationCategory === 'Educación Informal' ||
        e.educationCategory === 'Educación para el Trabajo (ETDH)'
    ).length;

    const crossList = Array.isArray(parsed.apeCrossValidation)
      ? parsed.apeCrossValidation
      : [];
    const crossValidationDiscrepancies = crossList.filter(
      (item) =>
        item.status === 'DISCREPANCIA' || item.status === 'SIN_SOPORTE'
    ).length;

    const vrmList = Array.isArray(parsed.vrmRequirementsMatrix)
      ? parsed.vrmRequirementsMatrix
      : [];
    const vrmVerifyCount = vrmList.filter(
      (row) => row.status === 'VERIFICAR' || row.confidenceLevel === 'BAJA'
    ).length;

    deterministicChecks.push(
      `Taxonomía VRM de formación: ${formalEducationCount} soporte(s) de Educación Formal · ${informalEducationCount} de ETDH / Educación Informal.`
    );
    if (crossList.length > 0) {
      deterministicChecks.push(
        `Convalidación cruzada HV APE vs. Soportes: ${crossList.length} elemento(s) contrastados · ${crossValidationDiscrepancies} discrepancia(s) o sin soporte.`
      );
    }

    const overallConfidence: 'ALTA' | 'MEDIA' | 'BAJA' =
      lowConfidenceItems.length > 0 ||
      futureOrInvertedDateAlerts.length > 0 ||
      crossValidationDiscrepancies > 0
        ? lowConfidenceItems.length >= 2 ||
          futureOrInvertedDateAlerts.length >= 2 ||
          crossValidationDiscrepancies >= 2
          ? 'BAJA'
          : 'MEDIA'
        : 'ALTA';

    const hasAuthenticityAlert = allExtracted.some(
      (x) => x.auth === 'ALERTA_AUTENTICIDAD'
    );
    const vrmRoutingStatus:
      | 'APROBACION_DIRECTA'
      | 'REVISION_DIRIGIDA'
      | 'AUDITORIA_HUMANA_OBLIGATORIA' =
      overallConfidence === 'BAJA' ||
      hasAuthenticityAlert ||
      futureOrInvertedDateAlerts.length > 0 ||
      crossValidationDiscrepancies >= 2
        ? 'AUDITORIA_HUMANA_OBLIGATORIA'
        : overallConfidence === 'MEDIA' ||
          crossValidationDiscrepancies > 0 ||
          vrmVerifyCount > 0
        ? 'REVISION_DIRIGIDA'
        : 'APROBACION_DIRECTA';

    const vrmRoutingReason =
      vrmRoutingStatus === 'AUDITORIA_HUMANA_OBLIGATORIA'
        ? 'Se detectaron alertas de autenticidad, fechas inconsistentes, baja nitidez o discrepancias múltiples entre HV APE y soportes. Requiere validación manual del evaluador antes de cerrar.'
        : vrmRoutingStatus === 'REVISION_DIRIGIDA'
        ? 'Expediente consistente en su mayoría, con puntos puntuales por confirmar (discrepancia menor, requisito en estado VERIFICAR o soporte de nitidez media).'
        : 'Todos los soportes clave cuentan con cita documental, coherencia cronológica y alta confianza. Listo para validación final del evaluador.';

    parsed.verificationAudit = {
      overallConfidence,
      vrmRoutingStatus,
      vrmRoutingReason,
      formalEducationCount,
      informalEducationCount,
      crossValidationDiscrepancies,
      overlapDaysRemovedTeaching: teaching.overlapDaysRemoved,
      overlapDaysRemovedProfessional: professional.overlapDaysRemoved,
      qualifyingTitleDate: titleCutoffDirect?.formattedDate,
      qualifyingTitleLabel: titleCutoffDirect?.title,
      preGraduationDaysExcluded: preGraduationDaysExcludedDirect,
      futureOrInvertedDateAlerts,
      lowConfidenceItems,
      citedItemsCount,
      totalExtractedItems: allExtracted.length,
      deterministicChecks,
    };

    parsed.modalityCalculation = buildModalityCalculation(
      contractModality as ContractModality,
      baseRate
    );

    idoneidadCache.set(cacheKey, parsed);
    res.setHeader('X-InstruSENA-Cache', 'MISS');
    return res.json(parsed);
  } catch (error: any) {
    if (error instanceof RequestCancelledError || abortCtx.signal.aborted) {
      if (!res.headersSent) {
        return res.status(499).json({ error: 'Análisis cancelado por el usuario.' });
      }
      return;
    }
    console.error('Error in /api/idoneidad/evaluate:', error?.message || error);
    return sendGeminiApiError(
      res,
      error,
      'Error al evaluar la idoneidad técnica.'
    );
  } finally {
    abortCtx.cleanup();
    await safeUnlinkTempFiles(files);
  }
});

// ============================================================================
// 2. POST /api/revision/audit — Auditoría 27 Soportes + Autenticidad & Entidades
// ============================================================================
app.post('/api/revision/audit', upload.array('files', 100), async (req, res) => {
  const directFiles = (req.files as Express.Multer.File[]) || [];
  const requesterUid = (req as AuthenticatedRequest).evaluatorAuth?.uid || '';
  const stagedFiles = consumeStagedUploadIds(req.body?.stagedFileIds, requesterUid);
  const files = [...stagedFiles, ...directFiles];
  const abortCtx = createRequestAbortController(res);
  try {
    const ai = getAiClient();
    const forceRefresh = String(req.body?.forceRefresh || 'false') === 'true';

    if (files.length === 0) {
      return res
        .status(400)
        .json({ error: 'Debe cargar al menos un documento soporte para auditar.' });
    }

    const fileDigests = await Promise.all(
      files.map(async (file) =>
        file.path
          ? hashFileFromDisk(file.path)
          : crypto.createHash('sha256').update(file.buffer || Buffer.alloc(0)).digest('hex')
      )
    );
    fileDigests.sort();
    const cacheKey = crypto
      .createHash('sha256')
      .update(JSON.stringify({ v: 2, fileDigests }))
      .digest('hex');

    if (!forceRefresh) {
      const cached = revisionCache.get(cacheKey);
      if (cached) {
        res.setHeader('X-InstruSENA-Cache', 'HIT');
        return res.json(cached);
      }
    }

    const systemPrompt = `
ROL: Auditor Senior de Contratación y Verificación de Autenticidad Documental — SENA Regional Huila (Vigencia 2027).
OBJETIVO: Auditar los documentos aportados por el aspirante/contratista frente a la Lista de Chequeo GTH-F-110 actualizada a la Vigencia 2027 (Circular 3-2026-000216 y Términos y Condiciones del Banco de Instructores 2027).

INSTRUCCIÓN CRÍTICA 1 — EMPAREJAMIENTO DE ARCHIVOS:
- Si los nombres de archivo inician con prefijo numérico (ej. "01_Cedula.pdf", "06_Examen.pdf", "19_Oferta.pdf"), emparéjalos con el ítem correspondiente. Si no tienen prefijo numérico, clasifícalos por su contenido real.
- NO evalúes documentos internos de la entidad (CDP, Estudios Previos, PAA). Evalúa exclusivamente los soportes del aspirante.

INSTRUCCIÓN CRÍTICA 2 — VERIFICACIÓN DE AUTENTICIDAD 100% E IDENTIFICACIÓN DE ENTIDAD EMISORA (OBLIGATORIO EN TODO DOCUMENTO PRESENTADO):
- Por mandato de los Términos y Condiciones (Numerales III, IV, XI y XIII), TODO documento presentado debe revisarse minuciosamente en su encabezado, membrete, logo institucional, firmas, sellos, códigos QR/verificación y coherencia cronológica para detectar posibles inconsistencias o adulteraciones.
- Para CADA documento existente (donde status sea CORRECTO u OBSERVACIÓN), identifica exactamente la ENTIDAD EMISORA según el encabezado y logo del documento (Universidad, Institución de Educación Superior, Empresa, Entidad Pública, EPS, AFP, Banco, Consejo Profesional, Policía Nacional, DIAN, DAFP, SENA, etc.) en el campo "issuingEntity" y su tipo en "entityType".
- Registra en "headerAndLogoDetails" lo observado en el encabezado, membrete, logo, firmas o código de verificación.
- Registra en "authenticityStatus":
  * "VERIFICABLE": Membrete, logo, firmas/códigos coherentes y entidad emisora claramente identificable para corroboración.
  * "REQUIERE_CORROBORACIÓN": Documento sin código digital/QR, escaneado con baja nitidez o que amerita consulta ante la entidad emisora, SNIES, ICFES (Saber Pro/TyT), ReTHUS, Consejo Profesional o MEN (Directiva 022 del 09/12/2026 PGN, Num. 4).
  * "ALERTA_AUTENTICIDAD": Inconsistencias en fechas, tipografía alterada, firmas inconsistentes, fechas futuras o contradicciones entre encabezado y cuerpo. IMPORTANTE (Directiva 022/2026 PGN, Num. 9): nunca declares falsedad anticipada; indica que requiere aclaración ante el emisor y garantía de debido proceso al aspirante.
- REGLA ANTI-ALUCINACIÓN Y CITA LITERAL: Para cada documento presente (CORRECTO u OBSERVACIÓN), diligencia "evidenceQuote" con el dato literal leído (fecha de expedición, número, concepto APTO o frase clave) y "confidenceLevel" ("ALTA", "MEDIA" o "BAJA"). Si un documento está borroso o ilegible, NO inventes fechas ni conceptos: marca status = "OBSERVACIÓN" y confidenceLevel = "BAJA".
- Si el documento está FALTANTE, deja issuingEntity = "", evidenceQuote = "", confidenceLevel = "ALTA" y authenticityStatus = "REQUIERE_CORROBORACIÓN".

LISTA DE CHEQUEO (27 ÍTEMS — VIGENCIA 2027):
1. CÉDULA DE CIUDADANÍA (**01): Legible ambas caras. Cruzar fecha de expedición con GTH-F-231.
2. LIBRETA MILITAR (**02): Hombres menores de 50 años.
3. HOJA DE VIDA FUNCIÓN PÚBLICA (**03): Descargada de SIGEP II, validada, firmada, con ciudad y fecha; verificar marcación de inhabilidades. REGLA DIRECTIVA 022/2026 PGN (Num. 8): contrastar lo registrado en SIGEP II contra los soportes físicos del expediente; el registro en SIGEP II NO constituye prueba de autenticidad ni sustituye la verificación documental.
4. RUT (**04): Fecha de generación (pie de página) < 30 días. Actividad económica actualizada.
5. CERTIFICACIÓN BANCARIA (**05): Fecha < 30 días. Banco con sede física.
6. EXAMEN MÉDICO PRE-OCUPACIONAL (**06): Debe certificar explícitamente: (1) Énfasis Psicosocial, (2) Énfasis Musculoesquelético/Osteomuscular, (3) Visiometría, (4) Glicemia. Concepto "APTO". Vigencia máxima 3 años.
7. INHABILIDADES DELITOS SEXUALES (**07): Formato GTH-F-231 diligenciado y firmado.
8. CONSULTA INHABILIDADES DELITOS SEXUALES (**08): Resultado oficial consulta página Policía Nacional.
9. REDAM (**09): Texto exacto: "NO SE ENCUENTRA INSCRITO EN EL REGISTRO DE DEUDORES ALIMENTARIOS MOROSOS".
10. TARJETA PROFESIONAL (**10): Vigente y verificable ante el Consejo Profesional respectivo o ReTHUS para área de la salud (Directiva 022/2026 PGN, Num. 3 y 4 — prioridad alta de riesgo).
11. CÉDULA DE EXTRANJERÍA / VISA DE TRABAJO (**11): Si aplica.
12. CERTIFICADO EXISTENCIA Y REP. LEGAL / EXCLUSIVIDAD (**12): Si aplica.
13. RIT / IMPUESTOS MUNICIPALES (**13): Del lugar de ejecución, fecha < 30 días.
14. BIENES Y RENTAS (**14): Formato Único de Bienes y Rentas SIGEP (NO declaración DIAN).
15. ANTECEDENTES PROCURADURÍA (**15): Vigencia < 30 días.
16. SALUD INDEPENDIENTE (**16): Certificado Estado ACTIVO / COTIZANTE. Fecha < 30 días.
17. PENSIÓN INDEPENDIENTE (**17): Certificado de Afiliación. Fecha < 30 días.
18. ANTECEDENTES CONTRALORÍA (**18): Vigencia < 30 días.
19. OFERTA GTH-F-109 (**19): Firmada, dirigida al ordenador del gasto, radicada.
20. DOCUMENTOS ACADÉMICOS (**20): Títulos en orden cronológico, sin fechas futuras. Identificar IES emisora para verificación ante IES, SNIES e ICFES (Saber Pro / Saber TyT cuando sea requisito de grado — Directiva 022/2026 PGN, Num. 4). Si hay título obtenido en el exterior, verificar apostilla/legalización, traducción oficial y Resolución de Convalidación MinEducación (Res. 10687/2019 y Doctrina CNSC node/66445).
21. ANTECEDENTES JUDICIALES POLICÍA (**21): Vigencia < 30 días.
22. CERTIFICACIONES DE EXPERIENCIA LABORAL (**22): Coherencia de fechas (Inicio < Fin), no expedidos antes de finalizar contrato, sin fechas futuras. Comprobar existencia del emisor, cargos, períodos y funciones (Directiva 022/2026 PGN, Num. 5 — 10 días hábiles entidades públicas). Aceptar firmas manuscritas, digitales o electrónicas válidas (Ley 527/1999); en Contratos de Prestación de Servicios verificar certificado de ejecución o acta de liquidación/terminación (Doctrina CNSC node/66445). Identificar empresa/entidad emisora principal.
23. INSCRIPCIÓN AGENCIA PÚBLICA DE EMPLEO — BANCO DE INSTRUCTORES 2027 (**23): Registro actualizado en el nuevo Banco 2027 (Circular 3-2026-000216, sin migración de años anteriores).
24. ANTECEDENTES CONSEJO PROFESIONAL (**24): Vigencia < 30 días.
25. CURSO DE INTEGRIDAD (**25): Certificado DAFP, fecha < 30 días.
26. MEDIDAS CORRECTIVAS RNMC (**26): Consulta Policía Nacional sin novedades.
27. SOPORTES ADICIONALES / SECOP II / BILINGÜISMO (**27): Según aplique al perfil 2027.

Genera un arreglo "checklist" con exactamente los 27 ítems numerados del 1 al 27.
`;

    const schema = {
      type: Type.OBJECT,
      properties: {
        candidateName: { type: Type.STRING },
        candidateId: { type: Type.STRING },
        overallStatus: { type: Type.STRING },
        authenticitySummary: { type: Type.STRING },
        identityVerification: {
          type: Type.OBJECT,
          properties: {
            namesMatch: { type: Type.BOOLEAN },
            idsMatch: { type: Type.BOOLEAN },
            detectedName: { type: Type.STRING },
            detectedId: { type: Type.STRING },
            mismatchDetails: { type: Type.STRING },
          },
          required: ['namesMatch', 'idsMatch', 'mismatchDetails'],
        },
        checklist: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              itemNumber: { type: Type.INTEGER },
              documentName: { type: Type.STRING },
              matchedFileName: { type: Type.STRING },
              status: {
                type: Type.STRING,
                enum: ['CORRECTO', 'OBSERVACIÓN', 'FALTANTE'],
              },
              observation: { type: Type.STRING },
              issuingEntity: { type: Type.STRING },
              entityType: {
                type: Type.STRING,
                enum: [
                  'Universidad / IES',
                  'Empresa',
                  'Entidad Pública',
                  'Consejo Profesional',
                  'Entidad Financiera / Salud',
                  'Otro',
                ],
              },
              authenticityStatus: {
                type: Type.STRING,
                enum: ['VERIFICABLE', 'REQUIERE_CORROBORACIÓN', 'ALERTA_AUTENTICIDAD'],
              },
              authenticityIndicators: { type: Type.STRING },
              headerAndLogoDetails: { type: Type.STRING },
              evidenceQuote: { type: Type.STRING },
              confidenceLevel: {
                type: Type.STRING,
                enum: ['ALTA', 'MEDIA', 'BAJA'],
              },
            },
            required: ['documentName', 'status', 'observation', 'confidenceLevel'],
          },
        },
        technicalSummary: { type: Type.STRING },
      },
      required: [
        'candidateName',
        'candidateId',
        'overallStatus',
        'authenticitySummary',
        'identityVerification',
        'checklist',
        'technicalSummary',
      ],
    };

    const response = await aiQueue.run(abortCtx.signal, () =>
      generateWithOfficeResilience(
        ai,
        files,
        [{ text: systemPrompt }],
        (file, idx) => `\n>>> DOCUMENTO #${idx + 1}: "${file.originalname}" <<<\n`,
        {
          responseMimeType: 'application/json',
          responseSchema: schema,
        },
        abortCtx.signal
      )
    );

    const parsed = safeParseJsonFromText<any>(response.text || '');
    if (!parsed) {
      throw new Error(
        'La respuesta de auditoría documental llegó incompleta. Intenta nuevamente.'
      );
    }
    const checklist = Array.isArray(parsed.checklist) ? parsed.checklist : [];
    const presentItems = checklist.filter((c: any) => c.status !== 'FALTANTE');
    const citedItemsCount = presentItems.filter(
      (c: any) => c.matchedFileName && String(c.matchedFileName).trim().length > 0
    ).length;
    const lowConfidenceItems = presentItems
      .filter(
        (c: any) =>
          c.confidenceLevel === 'BAJA' ||
          c.authenticityStatus === 'ALERTA_AUTENTICIDAD'
      )
      .map(
        (c: any) =>
          `${c.documentName} (${
            c.authenticityStatus === 'ALERTA_AUTENTICIDAD'
              ? 'Alerta de autenticidad'
              : 'Baja nitidez — revisar soporte'
          })`
      );

    const identityAlerts: string[] = [];
    if (parsed.identityVerification && !parsed.identityVerification.namesMatch) {
      identityAlerts.push('Discrepancia detectada en nombres entre documentos.');
    }
    if (parsed.identityVerification && !parsed.identityVerification.idsMatch) {
      identityAlerts.push('Discrepancia detectada en número de documento.');
    }

    parsed.verificationAudit = {
      overallConfidence:
        lowConfidenceItems.length > 0 || identityAlerts.length > 0
          ? lowConfidenceItems.length >= 2 || identityAlerts.length > 0
            ? 'BAJA'
            : 'MEDIA'
          : 'ALTA',
      overlapDaysRemovedTeaching: 0,
      overlapDaysRemovedProfessional: 0,
      futureOrInvertedDateAlerts: identityAlerts,
      lowConfidenceItems,
      citedItemsCount,
      totalExtractedItems: presentItems.length,
      deterministicChecks: [
        `Documentos presentes con archivo citado: ${citedItemsCount} de ${presentItems.length}.`,
        `Cruce de identidad: ${
          identityAlerts.length === 0
            ? 'Consistente en los soportes revisados.'
            : identityAlerts.join(' ')
        }`,
      ],
    };

    revisionCache.set(cacheKey, parsed);
    res.setHeader('X-InstruSENA-Cache', 'MISS');
    return res.json(parsed);
  } catch (error: any) {
    if (error instanceof RequestCancelledError || abortCtx.signal.aborted) {
      if (!res.headersSent) {
        return res.status(499).json({ error: 'Auditoría cancelada por el usuario.' });
      }
      return;
    }
    console.error('Error in /api/revision/audit:', error?.message || error);
    return sendGeminiApiError(
      res,
      error,
      'Error al ejecutar la auditoría documental.'
    );
  } finally {
    abortCtx.cleanup();
    await safeUnlinkTempFiles(files);
  }
});

// ============================================================================
// 2B. CHUNKED MAP-REDUCE PIPELINE PARA EXPEDIENTES MASIVOS (>10 ARCHIVOS / ZIP APE)
//     Evita timeouts HTTP 500/504 y sobrecarga multimodal en paquetes de 20–100+ archivos
// ============================================================================

app.post('/api/idoneidad/extract-batch', upload.array('files', 25), async (req, res) => {
  const directFiles = (req.files as Express.Multer.File[]) || [];
  const requesterUid = (req as AuthenticatedRequest).evaluatorAuth?.uid || '';
  const stagedFiles = consumeStagedUploadIds(req.body?.stagedFileIds, requesterUid);
  const files = [...stagedFiles, ...directFiles];
  const abortCtx = createRequestAbortController(res);
  const keepAlive = createJsonKeepAlive(res);
  try {
    const ai = getAiClient();
    const {
      candidateName = '',
      candidateId = '',
      profileText = '',
      categories = '[]',
      batchIndex = '0',
      totalBatches = '1',
    } = req.body || {};

    if (files.length === 0) {
      return res.status(400).json({ error: 'Lote vacío sin archivos para extraer.' });
    }

    let categoryList: string[] = [];
    try {
      categoryList = JSON.parse(categories);
    } catch {
      categoryList = [];
    }

    const extractPrompt = `
ROL: Extractor Documental Senior de Idoneidad Técnica SENA (Vigencia 2027) — Lote ${Number(batchIndex) + 1} de ${totalBatches}.
ASPIRANTE: ${candidateName} (ID: ${candidateId || 'No informada'}).
PERFIL DE REFERENCIA:
"""
${String(profileText || '').slice(0, 3500)}
"""

OBJETIVO DEL LOTE:
Lee EXCLUSIVAMENTE los ${files.length} archivos adjuntos de este lote y extrae de forma fiel y estructurada TODA evidencia académica, de experiencia docente, de experiencia laboral/profesional, tarjeta profesional, ruta formativa SENA, protección constitucional especial (contratado 2026) o resumen de Hoja de Vida APE presente en este lote.

REGLAS ESTRICTAS DE VERACIDAD (CERO ALUCINACIONES):
1. En cada título o experiencia, cita obligatoriamente "sourceFileName" (nombre EXACTO del archivo adjunto), "evidenceQuote" (cita literal corta <=130 caracteres), "confidenceLevel" (ALTA | MEDIA | BAJA), "issuingEntity", "entityType" y "authenticityStatus" (VERIFICABLE | REQUIERE_CORROBORACIÓN | ALERTA_AUTENTICIDAD).
2. Clasifica CADA estudio estrictamente en "educationCategory":
   - "Educación Formal" (Técnico Profesional, Tecnólogo, Profesional Universitario, Especialización, Maestría, Doctorado; hierarchyLevel: 1..7)
   - "Educación para el Trabajo (ETDH)" (Técnico Laboral >=160h; hierarchyLevel: 1)
   - "Educación Informal" (cursos cortos, diplomados, seminarios, formación complementaria SENA; hierarchyLevel: 0)
3. Fechas en experiencia estrictamente en formato DD-MM-AAAA (o "Actual"). Si falta fecha o es ilegible escribe "NO_LEGIBLE" y marca confidenceLevel = "BAJA".
4. Marca isSenaExperience = true en toda certificación de instructor/formador del SENA.
5. En Contratos de Prestación de Servicios (CPS) indica si es certificación de ejecución / acta de liquidación o únicamente minuta de contrato sin ejecución confirmada.
6. Si un archivo de este lote corresponde a cédula, RUT, antecedentes u otro soporte meramente administrativo sin formación ni experiencia, omítelo de las listas académicas/laborales y menciónalo brevemente en "batchNotes".
7. Si un archivo es Hoja de Vida APE / SIGEP, resume sus estudios y experiencias declaradas en "apeDeclaredSnippets".
`;

    const batchSchema = {
      type: Type.OBJECT,
      properties: {
        educationAnalysis: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              type: { type: Type.STRING },
              educationCategory: {
                type: Type.STRING,
                enum: [
                  'Educación Formal',
                  'Educación para el Trabajo (ETDH)',
                  'Educación Informal',
                ],
              },
              academicLevel: { type: Type.STRING },
              hierarchyLevel: { type: Type.INTEGER },
              hoursOrCredits: { type: Type.STRING },
              meetsProfileRequirement: { type: Type.BOOLEAN },
              title: { type: Type.STRING },
              institution: { type: Type.STRING },
              date: { type: Type.STRING },
              isRelevant: { type: Type.BOOLEAN },
              sourceFileName: { type: Type.STRING },
              evidenceQuote: { type: Type.STRING },
              confidenceLevel: { type: Type.STRING, enum: ['ALTA', 'MEDIA', 'BAJA'] },
              issuingEntity: { type: Type.STRING },
              entityType: {
                type: Type.STRING,
                enum: [
                  'Universidad / IES',
                  'Empresa',
                  'Entidad Pública',
                  'Consejo Profesional',
                  'Otro',
                ],
              },
              authenticityStatus: {
                type: Type.STRING,
                enum: ['VERIFICABLE', 'REQUIERE_CORROBORACIÓN', 'ALERTA_AUTENTICIDAD'],
              },
              authenticityNotes: { type: Type.STRING },
            },
            required: [
              'type',
              'educationCategory',
              'title',
              'institution',
              'date',
              'isRelevant',
              'sourceFileName',
              'confidenceLevel',
            ],
          },
        },
        teachingExperience: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              company: { type: Type.STRING },
              role: { type: Type.STRING },
              startDate: { type: Type.STRING },
              endDate: { type: Type.STRING },
              durationMonths: { type: Type.NUMBER },
              durationDays: { type: Type.NUMBER },
              isRelevant: { type: Type.BOOLEAN },
              isSenaExperience: { type: Type.BOOLEAN },
              sourceFileName: { type: Type.STRING },
              evidenceQuote: { type: Type.STRING },
              confidenceLevel: { type: Type.STRING, enum: ['ALTA', 'MEDIA', 'BAJA'] },
              issuingEntity: { type: Type.STRING },
              entityType: {
                type: Type.STRING,
                enum: [
                  'Universidad / IES',
                  'Empresa',
                  'Entidad Pública',
                  'Consejo Profesional',
                  'Otro',
                ],
              },
              authenticityStatus: {
                type: Type.STRING,
                enum: ['VERIFICABLE', 'REQUIERE_CORROBORACIÓN', 'ALERTA_AUTENTICIDAD'],
              },
              authenticityNotes: { type: Type.STRING },
            },
            required: [
              'company',
              'role',
              'startDate',
              'endDate',
              'isRelevant',
              'sourceFileName',
              'confidenceLevel',
            ],
          },
        },
        professionalExperience: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              company: { type: Type.STRING },
              role: { type: Type.STRING },
              startDate: { type: Type.STRING },
              endDate: { type: Type.STRING },
              durationMonths: { type: Type.NUMBER },
              durationDays: { type: Type.NUMBER },
              isRelevant: { type: Type.BOOLEAN },
              isSenaExperience: { type: Type.BOOLEAN },
              sourceFileName: { type: Type.STRING },
              evidenceQuote: { type: Type.STRING },
              confidenceLevel: { type: Type.STRING, enum: ['ALTA', 'MEDIA', 'BAJA'] },
              issuingEntity: { type: Type.STRING },
              entityType: {
                type: Type.STRING,
                enum: [
                  'Universidad / IES',
                  'Empresa',
                  'Entidad Pública',
                  'Consejo Profesional',
                  'Otro',
                ],
              },
              authenticityStatus: {
                type: Type.STRING,
                enum: ['VERIFICABLE', 'REQUIERE_CORROBORACIÓN', 'ALERTA_AUTENTICIDAD'],
              },
              authenticityNotes: { type: Type.STRING },
            },
            required: [
              'company',
              'role',
              'startDate',
              'endDate',
              'isRelevant',
              'sourceFileName',
              'confidenceLevel',
            ],
          },
        },
        apeDeclaredSnippets: { type: Type.ARRAY, items: { type: Type.STRING } },
        specialProtectionDetected: { type: Type.BOOLEAN },
        specialProtectionEvidence: { type: Type.STRING },
        professionalCardDetected: { type: Type.STRING },
        batchNotes: { type: Type.STRING },
      },
      required: [
        'educationAnalysis',
        'teachingExperience',
        'professionalExperience',
        'apeDeclaredSnippets',
        'specialProtectionDetected',
        'batchNotes',
      ],
    };

    const unreadableFiles: UnreadableFileReport[] = [];
    const response = await aiQueue.run(abortCtx.signal, () =>
      generateWithOfficeResilience(
        ai,
        files,
        [{ text: extractPrompt }],
        (file, idx) =>
          `\n>>> LOTE ${Number(batchIndex) + 1} · SOPORTE #${idx + 1}: "${file.originalname}" [CATEGORÍA: ${(
            categoryList[idx] || 'general'
          ).toUpperCase()}] <<<\n`,
        {
          responseMimeType: 'application/json',
          responseSchema: batchSchema,
        },
        abortCtx.signal,
        unreadableFiles
      )
    );

    let parsed = safeParseJsonFromText<any>(response.text || '');
    if (!parsed) {
      // Retry structured extraction once via Files API + FALLBACK_MID_MODEL before giving up
      const retryPrepared = await buildFileParts(
        ai,
        files,
        (file, idx) =>
          `\n>>> LOTE ${Number(batchIndex) + 1} · SOPORTE #${idx + 1}: "${file.originalname}" [CATEGORÍA: ${(
            categoryList[idx] || 'general'
          ).toUpperCase()}] <<<\n`,
        false,
        abortCtx.signal,
        true
      );
      try {
        const retryResponse = await callGeminiWithRetry(
          ai,
          {
            model: FALLBACK_MID_MODEL,
            contents: { parts: [{ text: extractPrompt }, ...retryPrepared.parts] },
            config: {
              responseMimeType: 'application/json',
              responseSchema: batchSchema,
            },
          },
          1,
          abortCtx.signal
        );
        parsed = safeParseJsonFromText<any>(retryResponse.text || '');
      } finally {
        await cleanupUploadedFiles(ai, retryPrepared.uploadedFileNames);
      }
    }

    if (!parsed) {
      const parseErr: any = new Error(
        `No se pudo estructurar la extracción del lote ${Number(batchIndex) + 1}.`
      );
      if (files.length === 1 && inferMimeType(files[0]) === 'application/pdf') {
        parseErr.status = 422;
        parseErr.code = 'DOCUMENT_UNREADABLE_NEEDS_RASTER';
      }
      throw parseErr;
    }

    return keepAlive.sendJson({
      batchIndex: Number(batchIndex),
      fileCount: files.length,
      fileNames: files.map((f) => f.originalname),
      unreadableFiles,
      ...parsed,
    });
  } catch (error: any) {
    keepAlive.stop();
    if (error instanceof RequestCancelledError || abortCtx.signal.aborted) {
      if (!res.headersSent) {
        return res.status(499).json({ error: 'Análisis cancelado por el usuario.' });
      }
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }
    console.error('Error in /api/idoneidad/extract-batch:', error?.message || error);
    return keepAlive.sendError(
      error,
      'Error al extraer evidencias de un lote documental.'
    );
  } finally {
    keepAlive.stop();
    abortCtx.cleanup();
    await safeUnlinkTempFiles(files);
  }
});

app.post('/api/idoneidad/synthesize', async (req, res) => {
  const abortCtx = createRequestAbortController(res);
  const keepAlive = createJsonKeepAlive(res);
  try {
    const ai = getAiClient();
    const {
      candidateName = '',
      candidateId = '',
      profileText = '',
      programLevel = 'tecnico',
      contractModality = 'periodo_fijo_160',
      baseRate = '',
      specialProtectionClaimed = false,
      apeDeclaredSummary = '',
      totalFileCount = 0,
      batchExtracts = [],
    } = req.body || {};

    if (!profileText.trim() || !candidateName.trim() || !Array.isArray(batchExtracts) || batchExtracts.length === 0) {
      return res.status(400).json({
        error: 'Datos insuficientes para sintetizar el dictamen técnico.',
      });
    }

    // Merge and deterministically deduplicate extracted items across all batches
    // (prevents double-counting when the same certificate is uploaded under two different PDF names)
    const rawMergedEducation = batchExtracts.flatMap((b: any) =>
      Array.isArray(b?.educationAnalysis) ? b.educationAnalysis : []
    );
    const rawMergedTeaching = batchExtracts.flatMap((b: any) =>
      Array.isArray(b?.teachingExperience) ? b.teachingExperience : []
    );
    const rawMergedProfessional = batchExtracts.flatMap((b: any) =>
      Array.isArray(b?.professionalExperience) ? b.professionalExperience : []
    );
    const dedupEduBatch = deduplicateEducationItems(rawMergedEducation);
    const dedupExpBatch = deduplicateExperienceCollections(
      rawMergedTeaching,
      rawMergedProfessional
    );
    const mergedEducation = dedupEduBatch.educationAnalysis;
    const mergedTeaching = dedupExpBatch.teachingExperience;
    const mergedProfessional = dedupExpBatch.professionalExperience;
    const mergedApeSnippets = batchExtracts.flatMap((b: any) =>
      Array.isArray(b?.apeDeclaredSnippets) ? b.apeDeclaredSnippets : []
    );
    const mergedSpecialEvidence = batchExtracts
      .filter((b: any) => b?.specialProtectionDetected || b?.specialProtectionEvidence)
      .map((b: any) => b?.specialProtectionEvidence || 'Evidencia de protección detectada')
      .join(' | ');
    const mergedCards = batchExtracts
      .map((b: any) => String(b?.professionalCardDetected || '').trim())
      .filter(Boolean);
    const mergedBatchNotes = batchExtracts
      .map((b: any, i: number) => `Lote ${i + 1}: ${b?.batchNotes || 'OK'}`)
      .join('\n');
    const mergedUnreadableFiles: UnreadableFileReport[] = batchExtracts.flatMap((b: any) =>
      Array.isArray(b?.unreadableFiles) ? b.unreadableFiles : []
    );
    const mergedRescuedByImage: string[] = Array.from(
      new Set(
        batchExtracts.flatMap((b: any) =>
          Array.isArray(b?.rescuedByImageFiles) ? b.rescuedByImageFiles : []
        )
      )
    );

    // Resolve earliest qualifying formal degree graduation date BEFORE computing net durations
    const titleCutoffBatch = resolveQualifyingTitleCutoff(mergedEducation);
    const cutoffOptionsBatch = titleCutoffBatch
      ? {
          minQualifyingDateMs: titleCutoffBatch.cutoffMs,
          qualifyingTitleDateLabel: titleCutoffBatch.formattedDate,
          qualifyingTitleName: titleCutoffBatch.title,
        }
      : undefined;

    // Compute exact deterministic net durations BEFORE final synthesis so Gemini knows exact post-graduation non-overlapping totals!
    const preTeaching = calculateNetDuration(
      mergedTeaching,
      'Experiencia Docente',
      cutoffOptionsBatch
    );
    const preProfessional = calculateNetDuration(
      mergedProfessional,
      'Experiencia Laboral',
      cutoffOptionsBatch
    );
    const preSenaItems = [...mergedTeaching, ...mergedProfessional].filter(
      (item: any) =>
        item.isSenaExperience ||
        /sena|servicio nacional de aprendizaje/i.test(item.company || '')
    );
    const preSena = calculateNetDuration(preSenaItems, 'Experiencia SENA', cutoffOptionsBatch);
    const preGraduationDaysExcludedBatch =
      preTeaching.preGraduationDaysExcluded + preProfessional.preGraduationDaysExcluded;

    const levelLabels: Record<ProgramLevel, string> = {
      formacion_complementaria:
        'Formación Complementaria / Cursos Cortos (Validar contra sección 5. PERFIL TÉCNICO DEL INSTRUCTOR del diseño curricular y sus Alternativas 1 / 2)',
      auxiliar_operario: 'Auxiliar / Operario',
      tecnico: 'Técnico Laboral / Profesional',
      tecnologo: 'Tecnólogo (OBLIGATORIO título superior al nivel tecnológico)',
      especializacion_tecnologica: 'Especialización Tecnológica',
    };

    // Compact minified evidence JSON (eliminates ~60% whitespace token overhead for fast synthesis)
    const trimQuote = (q?: string) => String(q || '').slice(0, 110);
    const compactEducation = mergedEducation.map((e: any) => ({
      cat: e.educationCategory,
      lvl: e.academicLevel || e.type,
      title: e.title,
      inst: e.institution || e.issuingEntity,
      date: e.date,
      rel: e.isRelevant,
      meets: e.meetsProfileRequirement,
      src: e.sourceFileName,
      conf: e.confidenceLevel,
      auth: e.authenticityStatus,
      q: trimQuote(e.evidenceQuote),
    }));
    const compactExp = (arr: any[]) =>
      arr.map((e: any) => ({
        co: e.company || e.issuingEntity,
        role: e.role,
        ini: e.startDate,
        fin: e.endDate,
        dur: `${e.durationMonths || 0}m ${e.durationDays || 0}d`,
        ...(e.preGraduationExcluded ? { preGradExcl: true } : {}),
        ...(e.preGraduationDaysDiscounted ? { preGradDiscDays: e.preGraduationDaysDiscounted } : {}),
        ...(e.effectiveStartDate ? { effIni: e.effectiveStartDate } : {}),
        sena: Boolean(e.isSenaExperience),
        rel: e.isRelevant,
        src: e.sourceFileName,
        conf: e.confidenceLevel,
        auth: e.authenticityStatus,
        q: trimQuote(e.evidenceQuote),
      }));

    const compactEvidenceJson = JSON.stringify({
      totalFilesAudited: totalFileCount,
      qualifyingTitleCutoff: titleCutoffBatch
        ? {
            date: titleCutoffBatch.formattedDate,
            title: titleCutoffBatch.title,
            institution: titleCutoffBatch.institution,
            preGraduationDaysExcluded: preGraduationDaysExcludedBatch,
          }
        : null,
      deterministicNetDurations: {
        teaching: `${preTeaching.months} meses, ${preTeaching.days} días (traslapes descontados: ${preTeaching.overlapDaysRemoved}d)`,
        professional: `${preProfessional.months} meses, ${preProfessional.days} días (traslapes descontados: ${preProfessional.overlapDaysRemoved}d)`,
        senaCurve: `${preSena.months} meses, ${preSena.days} días (${preSena.totalYears} años)`,
      },
      professionalCards: mergedCards,
      specialProtectionEvidence: mergedSpecialEvidence || 'Ninguna detectada',
      educationAnalysis: compactEducation,
      teachingExperience: compactExp(mergedTeaching),
      professionalExperience: compactExp(mergedProfessional),
      apeDeclaredFromDocuments: mergedApeSnippets.slice(0, 40),
      unreadableFilesRequiringManualCheck: mergedUnreadableFiles,
      batchNotes: mergedBatchNotes.slice(0, 3500),
    }).slice(0, 75000);

    const synthesisPrompt = `
ROL: Auditor Senior de Idoneidad Técnica del SENA Regional Huila para la Vigencia 2027.
NORMATIVA APLICABLE OBLIGATORIA:
${NORMATIVE_CORE_CONTEXT_2027}

DATOS DEL ASPIRANTE A EVALUAR:
- Nombre: ${candidateName}
- Identificación: ${candidateId || 'No informada'}
- Nivel formativo del programa a orientar: ${levelLabels[programLevel as ProgramLevel] || programLevel}
- Modalidad contractual prevista: ${contractModality}
- Total soportes procesados por lotes: ${totalFileCount} archivos
- ¿Aspirante reporta protección constitucional especial (contratado 2026)?: ${
      specialProtectionClaimed ? 'SÍ' : 'NO reportado manualmente'
    }

PERFIL DEL DISEÑO CURRICULAR / ESTUDIO PREVIO A VALIDAR:
"""
${profileText}
"""

${
  apeDeclaredSummary.trim()
    ? `RESUMEN DECLARADO EN PLATAFORMA APE:\n"""\n${apeDeclaredSummary.trim().slice(0, 6000)}\n"""\n`
    : ''
}

EVIDENCIAS EXTRAÍDAS Y CONSOLIDADAS DE TODOS LOS LOTES DOCUMENTALES:
${compactEvidenceJson}

INSTRUCCIONES DE SÍNTESIS FINAL (CIRCULAR 3-2026-000216 + LINEAMIENTOS 1-1010 + DOCTRINA CNSC + DIRECTIVA 022/2026 PGN):
1. Usa ESTRICTAMENTE los tiempos netos ya calculados sin traslapes y con corte desde la fecha del título habilitante${
      titleCutoffBatch ? ` (${titleCutoffBatch.formattedDate} — ${titleCutoffBatch.title})` : ''
    }: ${preTeaching.months}m ${preTeaching.days}d docente; ${preProfessional.months}m ${preProfessional.days}d laboral; ${preSena.months}m ${preSena.days}d curva SENA. Toda experiencia marcada con "preGradExcl: true" fue ejecutada ANTES de la fecha de obtención del título habilitante y cuenta como 0m 0d; NUNCA la sumes como experiencia válida y explica expresamente su exclusión por fecha de grado en "reasoning" y en la causal si deriva en NO CUMPLE (C-03).
2. Si nivel es "tecnologo", exige título SUPERIOR al nivel tecnológico. Si es "formacion_complementaria", technologicalLevelCheck.applicable = false y evalúa estrictamente contra la sección 5 del diseño curricular.
3. Si concept es "NO CUMPLE", asigna "rejectionCausalCode" (C-01 a C-06), "rejectionCausalCategory" y "rejectionCausal" formal lista para aplicativo APE 2027 y acta del Centro (Lineamientos 1-1010, Etapa 1). Si es "CUMPLE", rejectionCausalCode = "NINGUNA", rejectionCausalCategory = "", rejectionCausal = "".
4. Genera "vrmRequirementsMatrix" desglosando cada requisito del perfil vs. la evidencia exacta y su archivo fuente para revisión del Comité Regional (Etapa 2) y control aleatorio de Delegados DG (Etapa 3).
5. Genera "apeCrossValidation" si hubo HV APE declarada o extraída; de lo contrario [].
6. Directiva 022/2026 PGN (Numeral Noveno, Arts. 29 y 83 C.P.): NUNCA declares falsedad comprobada; ante inconsistencias indica que exige solicitud de aclaración al emisor y oportunidad de pronunciamiento del aspirante.
7. FORMATO DE REDACCIÓN DEL DICTAMEN ("reasoning"):
   - Redacta en español institucional formal, claro y conciso. NUNCA incluyas nombres internos de campos técnicos ni expresiones de código (prohibido escribir "technologicalLevelCheck.applicable = false", etc.).
   - Usa obligatoriamente saltos de línea reales (\\n) y viñetas (• ) para cada aspecto evaluado:
     1) Breve línea introductoria con contexto normativo y total de soportes auditados (${totalFileCount}).
     2) Viñetas en líneas independientes:
        • Educación Formal y Pertinencia: ...
        • Experiencia Laboral Relacionada: ...
        • Experiencia Docente / Ruta SENA: ...
        • Autenticidad y Soportes: ...
     3) Línea final conclusiva: "Por lo anterior, el concepto técnico es CUMPLE." o "Por lo anterior, el concepto técnico es NO CUMPLE."
`;

    const synthesisSchema = {
      type: Type.OBJECT,
      properties: {
        concept: { type: Type.STRING, enum: ['CUMPLE', 'NO CUMPLE'] },
        rejectionCausalCode: {
          type: Type.STRING,
          enum: ['NINGUNA', 'C-01', 'C-02', 'C-03', 'C-04', 'C-05', 'C-06'],
        },
        rejectionCausalCategory: { type: Type.STRING },
        rejectionCausal: { type: Type.STRING },
        reasoning: { type: Type.STRING },
        technologicalLevelCheck: {
          type: Type.OBJECT,
          properties: {
            applicable: { type: Type.BOOLEAN },
            compliant: { type: Type.BOOLEAN },
            highestDegreeDetected: { type: Type.STRING },
            explanation: { type: Type.STRING },
          },
          required: ['applicable', 'compliant', 'highestDegreeDetected', 'explanation'],
        },
        preselectionCriteria: {
          type: Type.OBJECT,
          properties: {
            constitutionalProtection2026: { type: Type.BOOLEAN },
            constitutionalProtectionDetail: { type: Type.STRING },
            learningCurveOver10Years: { type: Type.BOOLEAN },
            senaExperienceYears: { type: Type.NUMBER },
            priorityTier: {
              type: Type.STRING,
              enum: [
                'G1_PROTECCION_CONSTITUCIONAL',
                'G2_CURVA_APRENDIZAJE',
                'G3_CRITERIOS_OBJETIVOS',
              ],
            },
            prioritySummary: { type: Type.STRING },
          },
          required: [
            'constitutionalProtection2026',
            'learningCurveOver10Years',
            'senaExperienceYears',
            'priorityTier',
            'prioritySummary',
          ],
        },
        missingRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
        hasSenaExperience: { type: Type.BOOLEAN },
        vrmRequirementsMatrix: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              criterionArea: { type: Type.STRING },
              requiredCriteria: { type: Type.STRING },
              matchedEvidence: { type: Type.STRING },
              sourceFileName: { type: Type.STRING },
              status: {
                type: Type.STRING,
                enum: ['CUMPLE', 'PARCIAL', 'NO_CUMPLE', 'VERIFICAR'],
              },
              confidenceLevel: { type: Type.STRING, enum: ['ALTA', 'MEDIA', 'BAJA'] },
            },
            required: [
              'criterionArea',
              'requiredCriteria',
              'matchedEvidence',
              'status',
              'confidenceLevel',
            ],
          },
        },
        apeCrossValidation: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              dimension: { type: Type.STRING },
              declaredInApe: { type: Type.STRING },
              foundInSupport: { type: Type.STRING },
              sourceFileName: { type: Type.STRING },
              status: {
                type: Type.STRING,
                enum: ['CONVALIDADO', 'DISCREPANCIA', 'SIN_SOPORTE', 'SOPORTE_ADICIONAL'],
              },
              impactNote: { type: Type.STRING },
            },
            required: [
              'dimension',
              'declaredInApe',
              'foundInSupport',
              'status',
              'impactNote',
            ],
          },
        },
      },
      required: [
        'concept',
        'rejectionCausal',
        'reasoning',
        'technologicalLevelCheck',
        'preselectionCriteria',
        'missingRequirements',
        'hasSenaExperience',
        'vrmRequirementsMatrix',
        'apeCrossValidation',
      ],
    };

    const response = await aiQueue.run(abortCtx.signal, () =>
      callGeminiWithRetry(
        ai,
        {
          model: MODEL_NAME,
          contents: { parts: [{ text: synthesisPrompt }] },
          config: {
            responseMimeType: 'application/json',
            responseSchema: synthesisSchema,
          },
        },
        2,
        abortCtx.signal
      )
    );

    const synthesized = safeParseJsonFromText<EvaluationResult>(response.text || '');
    if (!synthesized) {
      throw new Error('La síntesis final del dictamen llegó incompleta. Intenta nuevamente.');
    }

    const parsed: EvaluationResult = {
      ...synthesized,
      educationAnalysis: mergedEducation,
      teachingExperience: mergedTeaching,
      professionalExperience: mergedProfessional,
      totalTeachingMonths: preTeaching.months,
      totalTeachingDays: preTeaching.days,
      totalProfessionalMonths: preProfessional.months,
      totalProfessionalDays: preProfessional.days,
      hasSenaExperience: Boolean(
        preSena.totalDays > 0 ||
          (preSenaItems.length > 0 && preSena.preGraduationExcludedCount < preSenaItems.length)
      ),
    };

    const deterministicChecks: string[] = [
      `Auditoría procesada en ${batchExtracts.length} lotes paralelos (${totalFileCount} soportes verificados sin límite de saturación).`,
      `Cálculo matemático neto sin traslapes${
        titleCutoffBatch ? ` (desde título habilitante ${titleCutoffBatch.formattedDate})` : ''
      }: Docente ${preTeaching.months}m ${preTeaching.days}d (${preTeaching.overlapDaysRemoved}d traslapados descontados) · Laboral ${preProfessional.months}m ${preProfessional.days}d (${preProfessional.overlapDaysRemoved}d traslapados descontados).`,
    ];
    if (titleCutoffBatch) {
      deterministicChecks.push(
        `Corte normativo por fecha de titulación: ${titleCutoffBatch.formattedDate} (${titleCutoffBatch.title}${
          titleCutoffBatch.institution ? ` — ${titleCutoffBatch.institution}` : ''
        }).${
          preGraduationDaysExcludedBatch > 0
            ? ` Se excluyeron ${preGraduationDaysExcludedBatch} días de certificaciones ejecutadas antes de la obtención del título.`
            : ' Todas las experiencias válidas son posteriores a la fecha de grado.'
        }`
      );
      for (const alert of [...preTeaching.preGraduationAlerts, ...preProfessional.preGraduationAlerts]) {
        deterministicChecks.push(alert);
      }
    }
    if (dedupExpBatch.duplicatesRemovedCount > 0 || dedupEduBatch.duplicatesRemovedCount > 0) {
      deterministicChecks.push(
        `Depuración automática de soportes duplicados (archivos con distinto nombre pero mismo período/entidad): ${dedupExpBatch.duplicatesRemovedCount} certificación(es) laboral/docente y ${dedupEduBatch.duplicatesRemovedCount} soporte(s) académico(s) consolidados en un único registro sin doble contabilización.`
      );
    }

    if (parsed.preselectionCriteria) {
      if (preSena.parsedRangeCount > 0) {
        parsed.preselectionCriteria.senaExperienceYears = preSena.totalYears;
        parsed.preselectionCriteria.senaExperienceMonths = preSena.months;
        parsed.preselectionCriteria.senaExperienceDays = preSena.days;
        deterministicChecks.push(
          `Matriz CIES (Curva SENA acumulada sin traslapes): Años = 0 · ${preSena.months} meses · ${preSena.days} días (equiv. ${preSena.totalYears} años).`
        );
      } else if (preSenaItems.length === 0 || preSena.preGraduationExcludedCount > 0) {
        parsed.preselectionCriteria.senaExperienceYears = 0;
        parsed.preselectionCriteria.senaExperienceMonths = 0;
        parsed.preselectionCriteria.senaExperienceDays = 0;
      } else {
        const fallbackYears = Number(parsed.preselectionCriteria.senaExperienceYears) || 0;
        const approxDays = Math.round(fallbackYears * 365.25);
        parsed.preselectionCriteria.senaExperienceMonths = Math.floor(approxDays / 30);
        parsed.preselectionCriteria.senaExperienceDays = approxDays % 30;
      }

      const isOver10 = (parsed.preselectionCriteria.senaExperienceYears || 0) > 10;
      parsed.preselectionCriteria.learningCurveOver10Years = isOver10;
      if (parsed.preselectionCriteria.constitutionalProtection2026) {
        parsed.preselectionCriteria.priorityTier = 'G1_PROTECCION_CONSTITUCIONAL';
      } else if (isOver10) {
        parsed.preselectionCriteria.priorityTier = 'G2_CURVA_APRENDIZAJE';
      } else {
        parsed.preselectionCriteria.priorityTier = 'G3_CRITERIOS_OBJETIVOS';
      }
    }

    const allExtracted = [
      ...mergedEducation.map((e: any) => ({
        label: `Título: ${e.title}`,
        source: e.sourceFileName,
        conf: e.confidenceLevel,
        auth: e.authenticityStatus,
      })),
      ...mergedTeaching.map((e: any) => ({
        label: `Docente: ${e.company} (${e.startDate} - ${e.endDate})`,
        source: e.sourceFileName,
        conf: e.confidenceLevel,
        auth: e.authenticityStatus,
      })),
      ...mergedProfessional.map((e: any) => ({
        label: `Laboral: ${e.company} (${e.startDate} - ${e.endDate})`,
        source: e.sourceFileName,
        conf: e.confidenceLevel,
        auth: e.authenticityStatus,
      })),
    ];

    const citedItemsCount = allExtracted.filter(
      (x) => x.source && String(x.source).trim().length > 0 && !/no_?encontrado/i.test(x.source)
    ).length;
    const lowConfidenceItems = [
      ...allExtracted
        .filter((x) => x.conf === 'BAJA' || x.auth === 'ALERTA_AUTENTICIDAD')
        .map((x) =>
          x.auth === 'ALERTA_AUTENTICIDAD'
            ? `${x.label} (Alerta de autenticidad)`
            : `${x.label} (Baja nitidez / verificar manualmente)`
        ),
      ...mergedUnreadableFiles.map(
        (u) =>
          `Soporte no legible automáticamente: "${u.fileName}" — requiere apertura manual directa (${u.reason})`
      ),
    ];
    const futureOrInvertedDateAlerts = Array.from(
      new Set([
        ...preTeaching.futureOrInvertedDateAlerts,
        ...preProfessional.futureOrInvertedDateAlerts,
      ])
    );

    if (mergedRescuedByImage.length > 0) {
      deterministicChecks.push(
        `Recuperación automática por renderizado visual (PDF→Imagen limpia) exitosa en ${mergedRescuedByImage.length} soporte(s): ${mergedRescuedByImage.join(', ')}.`
      );
    }
    if (mergedUnreadableFiles.length > 0) {
      deterministicChecks.push(
        `Tolerancia sin interrupción: ${mergedUnreadableFiles.length} archivo(s) no legible(s) automáticamente fueron marcados para revisión manual directa sin detener los demás soportes.`
      );
    }

    const formalEducationCount = mergedEducation.filter(
      (e: any) => e.educationCategory === 'Educación Formal'
    ).length;
    const informalEducationCount = mergedEducation.filter(
      (e: any) =>
        e.educationCategory === 'Educación Informal' ||
        e.educationCategory === 'Educación para el Trabajo (ETDH)'
    ).length;
    const crossList = Array.isArray(parsed.apeCrossValidation) ? parsed.apeCrossValidation : [];
    const crossValidationDiscrepancies = crossList.filter(
      (item) => item.status === 'DISCREPANCIA' || item.status === 'SIN_SOPORTE'
    ).length;
    const vrmList = Array.isArray(parsed.vrmRequirementsMatrix) ? parsed.vrmRequirementsMatrix : [];
    const vrmVerifyCount = vrmList.filter(
      (row) => row.status === 'VERIFICAR' || row.confidenceLevel === 'BAJA'
    ).length;

    deterministicChecks.push(
      `Taxonomía VRM de formación: ${formalEducationCount} soporte(s) de Educación Formal · ${informalEducationCount} de ETDH / Educación Informal.`
    );

    const overallConfidence: 'ALTA' | 'MEDIA' | 'BAJA' =
      lowConfidenceItems.length > 0 ||
      futureOrInvertedDateAlerts.length > 0 ||
      crossValidationDiscrepancies > 0
        ? lowConfidenceItems.length >= 2 ||
          futureOrInvertedDateAlerts.length >= 2 ||
          crossValidationDiscrepancies >= 2
          ? 'BAJA'
          : 'MEDIA'
        : 'ALTA';

    const hasAuthenticityAlert = allExtracted.some(
      (x) => x.auth === 'ALERTA_AUTENTICIDAD'
    );
    const vrmRoutingStatus:
      | 'APROBACION_DIRECTA'
      | 'REVISION_DIRIGIDA'
      | 'AUDITORIA_HUMANA_OBLIGATORIA' =
      overallConfidence === 'BAJA' ||
      hasAuthenticityAlert ||
      futureOrInvertedDateAlerts.length > 0 ||
      crossValidationDiscrepancies >= 2
        ? 'AUDITORIA_HUMANA_OBLIGATORIA'
        : overallConfidence === 'MEDIA' ||
          mergedUnreadableFiles.length > 0 ||
          crossValidationDiscrepancies > 0 ||
          vrmVerifyCount > 0
        ? 'REVISION_DIRIGIDA'
        : 'APROBACION_DIRECTA';

    const vrmRoutingReason =
      vrmRoutingStatus === 'AUDITORIA_HUMANA_OBLIGATORIA'
        ? 'Se detectaron alertas de autenticidad, fechas inconsistentes, archivos por revisión manual o discrepancias múltiples entre HV APE y soportes. Requiere validación manual del evaluador antes de cerrar.'
        : vrmRoutingStatus === 'REVISION_DIRIGIDA'
        ? mergedUnreadableFiles.length > 0
          ? `Expediente auditado por completo con ${mergedUnreadableFiles.length} archivo(s) marcado(s) para apertura manual directa por formato/cifrado incompatible.`
          : 'Expediente consistente en su mayoría, con puntos puntuales por confirmar (discrepancia menor, requisito en estado VERIFICAR o soporte de nitidez media).'
        : 'Todos los soportes clave cuentan con cita documental, coherencia cronológica y alta confianza. Listo para validación final del evaluador.';

    parsed.verificationAudit = {
      overallConfidence,
      vrmRoutingStatus,
      vrmRoutingReason,
      formalEducationCount,
      informalEducationCount,
      crossValidationDiscrepancies,
      overlapDaysRemovedTeaching: preTeaching.overlapDaysRemoved,
      overlapDaysRemovedProfessional: preProfessional.overlapDaysRemoved,
      qualifyingTitleDate: titleCutoffBatch?.formattedDate,
      qualifyingTitleLabel: titleCutoffBatch?.title,
      preGraduationDaysExcluded: preGraduationDaysExcludedBatch,
      futureOrInvertedDateAlerts,
      lowConfidenceItems,
      citedItemsCount,
      totalExtractedItems: allExtracted.length,
      deterministicChecks,
    };

    parsed.modalityCalculation = buildModalityCalculation(
      contractModality as ContractModality,
      baseRate
    );

    return keepAlive.sendJson(parsed);
  } catch (error: any) {
    keepAlive.stop();
    if (error instanceof RequestCancelledError || abortCtx.signal.aborted) {
      if (!res.headersSent) {
        return res.status(499).json({ error: 'Análisis cancelado por el usuario.' });
      }
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }
    console.error('Error in /api/idoneidad/synthesize:', error?.message || error);
    return keepAlive.sendError(
      error,
      'Error al consolidar el dictamen técnico final.'
    );
  } finally {
    keepAlive.stop();
    abortCtx.cleanup();
  }
});

app.post('/api/revision/extract-batch', upload.array('files', 25), async (req, res) => {
  const directFiles = (req.files as Express.Multer.File[]) || [];
  const requesterUid = (req as AuthenticatedRequest).evaluatorAuth?.uid || '';
  const stagedFiles = consumeStagedUploadIds(req.body?.stagedFileIds, requesterUid);
  const files = [...stagedFiles, ...directFiles];
  const abortCtx = createRequestAbortController(res);
  const keepAlive = createJsonKeepAlive(res);
  try {
    const ai = getAiClient();
    const { batchIndex = '0', totalBatches = '1' } = req.body || {};
    if (files.length === 0) {
      return res.status(400).json({ error: 'Lote vacío sin documentos para revisar.' });
    }

    const extractPrompt = `
ROL: Auditor Documental GTH-F-110 (SENA Regional Huila — Vigencia 2027) — Lote ${Number(batchIndex) + 1} de ${totalBatches}.
Analiza EXCLUSIVAMENTE los ${files.length} documentos adjuntos en este lote y registra cada documento detectado mapeándolo a su ítem oficial (1 al 27) de la lista de chequeo GTH-F-110:
1:Cédula, 2:Libreta Militar, 3:HV Función Pública SIGEP II, 4:RUT (<30d), 5:Cert. Bancaria (<30d), 6:Examen Médico Pre-ocupacional (4 énfasis + APTO), 7:Inhabilidades Delitos Sexuales GTH-F-231, 8:Consulta Policía Delitos Sexuales, 9:REDAM, 10:Tarjeta Profesional/ReTHUS, 11:Cédula Extranjería/Visa, 12:Existencia/Rep. Legal, 13:RIT (<30d), 14:Bienes y Rentas SIGEP, 15:Procuraduría (<30d), 16:Salud (<30d ACTIVO), 17:Pensión (<30d), 18:Contraloría (<30d), 19:Oferta GTH-F-109, 20:Documentos Académicos, 21:Antecedentes Policía (<30d), 22:Certificaciones Experiencia Laboral, 23:Inscripción APE Banco 2027, 24:Antecedentes Consejo Prof. (<30d), 25:Curso Integridad DAFP (<30d), 26:Medidas Correctivas RNMC, 27:Soportes Adicionales/SECOP II/Bilingüismo.

Para cada archivo del lote extrae: ítem GTH-F-110 (1..27), nombre/cédula del titular si aparece, estado (CORRECTO u OBSERVACIÓN), observación concreta, entidad emisora, tipo de entidad, detalles de membrete/logo/firma, estado de autenticidad (VERIFICABLE | REQUIERE_CORROBORACIÓN | ALERTA_AUTENTICIDAD), cita literal corta y nivel de confianza (ALTA | MEDIA | BAJA).
`;

    const batchSchema = {
      type: Type.OBJECT,
      properties: {
        detectedNames: { type: Type.ARRAY, items: { type: Type.STRING } },
        detectedIds: { type: Type.ARRAY, items: { type: Type.STRING } },
        observedItems: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              itemNumber: { type: Type.INTEGER },
              documentName: { type: Type.STRING },
              matchedFileName: { type: Type.STRING },
              status: { type: Type.STRING, enum: ['CORRECTO', 'OBSERVACIÓN'] },
              observation: { type: Type.STRING },
              issuingEntity: { type: Type.STRING },
              entityType: {
                type: Type.STRING,
                enum: [
                  'Universidad / IES',
                  'Empresa',
                  'Entidad Pública',
                  'Consejo Profesional',
                  'Entidad Financiera / Salud',
                  'Otro',
                ],
              },
              authenticityStatus: {
                type: Type.STRING,
                enum: ['VERIFICABLE', 'REQUIERE_CORROBORACIÓN', 'ALERTA_AUTENTICIDAD'],
              },
              authenticityIndicators: { type: Type.STRING },
              headerAndLogoDetails: { type: Type.STRING },
              evidenceQuote: { type: Type.STRING },
              confidenceLevel: { type: Type.STRING, enum: ['ALTA', 'MEDIA', 'BAJA'] },
            },
            required: ['itemNumber', 'matchedFileName', 'status', 'observation', 'confidenceLevel'],
          },
        },
      },
      required: ['detectedNames', 'detectedIds', 'observedItems'],
    };

    const unreadableFiles: UnreadableFileReport[] = [];
    const response = await aiQueue.run(abortCtx.signal, () =>
      generateWithOfficeResilience(
        ai,
        files,
        [{ text: extractPrompt }],
        (file, idx) => `\n>>> LOTE ${Number(batchIndex) + 1} · DOCUMENTO #${idx + 1}: "${file.originalname}" <<<\n`,
        {
          responseMimeType: 'application/json',
          responseSchema: batchSchema,
        },
        abortCtx.signal,
        unreadableFiles
      )
    );

    let parsed = safeParseJsonFromText<any>(response.text || '');
    if (!parsed) {
      const retryPrepared = await buildFileParts(
        ai,
        files,
        (file, idx) => `\n>>> LOTE ${Number(batchIndex) + 1} · DOCUMENTO #${idx + 1}: "${file.originalname}" <<<\n`,
        false,
        abortCtx.signal,
        true
      );
      try {
        const retryResponse = await callGeminiWithRetry(
          ai,
          {
            model: FALLBACK_MID_MODEL,
            contents: { parts: [{ text: extractPrompt }, ...retryPrepared.parts] },
            config: {
              responseMimeType: 'application/json',
              responseSchema: batchSchema,
            },
          },
          1,
          abortCtx.signal
        );
        parsed = safeParseJsonFromText<any>(retryResponse.text || '');
      } finally {
        await cleanupUploadedFiles(ai, retryPrepared.uploadedFileNames);
      }
    }

    if (!parsed) {
      const parseErr: any = new Error(
        `No se pudo leer el lote documental ${Number(batchIndex) + 1}.`
      );
      if (files.length === 1 && inferMimeType(files[0]) === 'application/pdf') {
        parseErr.status = 422;
        parseErr.code = 'DOCUMENT_UNREADABLE_NEEDS_RASTER';
      }
      throw parseErr;
    }

    return keepAlive.sendJson({
      batchIndex: Number(batchIndex),
      fileCount: files.length,
      unreadableFiles,
      ...parsed,
    });
  } catch (error: any) {
    keepAlive.stop();
    if (error instanceof RequestCancelledError || abortCtx.signal.aborted) {
      if (!res.headersSent) {
        return res.status(499).json({ error: 'Auditoría cancelada por el usuario.' });
      }
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }
    console.error('Error in /api/revision/extract-batch:', error?.message || error);
    return keepAlive.sendError(
      error,
      'Error al extraer un lote de revisión documental.'
    );
  } finally {
    keepAlive.stop();
    abortCtx.cleanup();
    await safeUnlinkTempFiles(files);
  }
});

app.post('/api/revision/synthesize', async (req, res) => {
  const abortCtx = createRequestAbortController(res);
  const keepAlive = createJsonKeepAlive(res);
  try {
    const ai = getAiClient();
    const { totalFileCount = 0, batchExtracts = [] } = req.body || {};
    if (!Array.isArray(batchExtracts) || batchExtracts.length === 0) {
      return res.status(400).json({ error: 'No hay lotes extraídos para consolidar.' });
    }

    const synthPrompt = `
ROL: Auditor Senior de Contratación y Verificación de Autenticidad Documental — SENA Regional Huila (Vigencia 2027).
Consolida los hallazgos extraídos de ${batchExtracts.length} lotes (${totalFileCount} archivos en total) en el dictamen oficial de la Lista de Chequeo GTH-F-110 (exactamente los 27 ítems numerados del 1 al 27).
- Los ítems que NO aparezcan en ningún lote márcalos con status = "FALTANTE", issuingEntity = "", evidenceQuote = "", confidenceLevel = "ALTA", authenticityStatus = "REQUIERE_CORROBORACIÓN".
- Si un mismo ítem (ej. 20 Documentos Académicos o 22 Experiencia Laboral) tuvo varios archivos en distintos lotes, consolídalos en su ítem citando los archivos relevantes y reflejando cualquier alerta de autenticidad o baja nitidez.
- Cruza los nombres e identificaciones detectadas en todos los lotes en "identityVerification".
- Directiva 022/2026 PGN (Num. 9): nunca declares falsedad anticipada; ante inconsistencias indica aclaración al emisor y debido proceso.

HALLAZGOS EXTRAÍDOS DE LOS LOTES:
${JSON.stringify(batchExtracts, null, 2).slice(0, 140000)}
`;

    const schema = {
      type: Type.OBJECT,
      properties: {
        candidateName: { type: Type.STRING },
        candidateId: { type: Type.STRING },
        overallStatus: { type: Type.STRING },
        authenticitySummary: { type: Type.STRING },
        identityVerification: {
          type: Type.OBJECT,
          properties: {
            namesMatch: { type: Type.BOOLEAN },
            idsMatch: { type: Type.BOOLEAN },
            detectedName: { type: Type.STRING },
            detectedId: { type: Type.STRING },
            mismatchDetails: { type: Type.STRING },
          },
          required: ['namesMatch', 'idsMatch', 'mismatchDetails'],
        },
        checklist: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              itemNumber: { type: Type.INTEGER },
              documentName: { type: Type.STRING },
              matchedFileName: { type: Type.STRING },
              status: { type: Type.STRING, enum: ['CORRECTO', 'OBSERVACIÓN', 'FALTANTE'] },
              observation: { type: Type.STRING },
              issuingEntity: { type: Type.STRING },
              entityType: {
                type: Type.STRING,
                enum: [
                  'Universidad / IES',
                  'Empresa',
                  'Entidad Pública',
                  'Consejo Profesional',
                  'Entidad Financiera / Salud',
                  'Otro',
                ],
              },
              authenticityStatus: {
                type: Type.STRING,
                enum: ['VERIFICABLE', 'REQUIERE_CORROBORACIÓN', 'ALERTA_AUTENTICIDAD'],
              },
              authenticityIndicators: { type: Type.STRING },
              headerAndLogoDetails: { type: Type.STRING },
              evidenceQuote: { type: Type.STRING },
              confidenceLevel: { type: Type.STRING, enum: ['ALTA', 'MEDIA', 'BAJA'] },
            },
            required: ['documentName', 'status', 'observation', 'confidenceLevel'],
          },
        },
        technicalSummary: { type: Type.STRING },
      },
      required: [
        'candidateName',
        'candidateId',
        'overallStatus',
        'authenticitySummary',
        'identityVerification',
        'checklist',
        'technicalSummary',
      ],
    };

    const response = await aiQueue.run(abortCtx.signal, () =>
      callGeminiWithRetry(ai, {
        model: MODEL_NAME,
        contents: { parts: [{ text: synthPrompt }] },
        config: {
          responseMimeType: 'application/json',
          responseSchema: schema,
        },
      })
    );

    const parsed = safeParseJsonFromText<any>(response.text || '');
    if (!parsed) {
      throw new Error('La consolidación final de la revisión documental llegó incompleta.');
    }

    const checklist = Array.isArray(parsed.checklist) ? parsed.checklist : [];
    const presentItems = checklist.filter((c: any) => c.status !== 'FALTANTE');
    const citedItemsCount = presentItems.filter(
      (c: any) => c.matchedFileName && String(c.matchedFileName).trim().length > 0
    ).length;
    const revisionUnreadableFiles: UnreadableFileReport[] = batchExtracts.flatMap((b: any) =>
      Array.isArray(b?.unreadableFiles) ? b.unreadableFiles : []
    );
    const revisionRescuedByImage: string[] = Array.from(
      new Set(
        batchExtracts.flatMap((b: any) =>
          Array.isArray(b?.rescuedByImageFiles) ? b.rescuedByImageFiles : []
        )
      )
    );

    const lowConfidenceItems = [
      ...presentItems
        .filter(
          (c: any) =>
            c.confidenceLevel === 'BAJA' ||
            c.authenticityStatus === 'ALERTA_AUTENTICIDAD'
        )
        .map(
          (c: any) =>
            `${c.documentName} (${
              c.authenticityStatus === 'ALERTA_AUTENTICIDAD'
                ? 'Alerta de autenticidad'
                : 'Baja nitidez — revisar soporte'
            })`
        ),
      ...revisionUnreadableFiles.map(
        (u) =>
          `Documento no legible automáticamente: "${u.fileName}" — requiere apertura manual (${u.reason})`
      ),
    ];

    const identityAlerts: string[] = [];
    if (parsed.identityVerification && !parsed.identityVerification.namesMatch) {
      identityAlerts.push('Discrepancia detectada en nombres entre documentos.');
    }
    if (parsed.identityVerification && !parsed.identityVerification.idsMatch) {
      identityAlerts.push('Discrepancia detectada en número de documento.');
    }

    const revisionChecks = [
      `Auditoría consolidada en ${batchExtracts.length} lotes paralelos (${totalFileCount} archivos procesados).`,
      `Documentos presentes con archivo citado: ${citedItemsCount} de ${presentItems.length}.`,
      `Cruce de identidad: ${
        identityAlerts.length === 0
          ? 'Consistente en los soportes revisados.'
          : identityAlerts.join(' ')
      }`,
    ];
    if (revisionRescuedByImage.length > 0) {
      revisionChecks.push(
        `Recuperación automática por renderizado visual (PDF→Imagen) exitosa en ${revisionRescuedByImage.length} documento(s): ${revisionRescuedByImage.join(', ')}.`
      );
    }
    if (revisionUnreadableFiles.length > 0) {
      revisionChecks.push(
        `Tolerancia sin interrupción: ${revisionUnreadableFiles.length} archivo(s) no legible(s) fueron señalados para revisión manual sin detener el expediente.`
      );
    }

    parsed.verificationAudit = {
      overallConfidence:
        lowConfidenceItems.length > 0 || identityAlerts.length > 0
          ? lowConfidenceItems.length >= 2 || identityAlerts.length > 0
            ? 'BAJA'
            : 'MEDIA'
          : 'ALTA',
      overlapDaysRemovedTeaching: 0,
      overlapDaysRemovedProfessional: 0,
      futureOrInvertedDateAlerts: identityAlerts,
      lowConfidenceItems,
      citedItemsCount,
      totalExtractedItems: presentItems.length,
      deterministicChecks: revisionChecks,
    };

    return keepAlive.sendJson(parsed);
  } catch (error: any) {
    keepAlive.stop();
    if (error instanceof RequestCancelledError || abortCtx.signal.aborted) {
      if (!res.headersSent) {
        return res.status(499).json({ error: 'Auditoría cancelada por el usuario.' });
      }
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }
    console.error('Error in /api/revision/synthesize:', error?.message || error);
    return keepAlive.sendError(
      error,
      'Error al consolidar la auditoría documental.'
    );
  } finally {
    keepAlive.stop();
    abortCtx.cleanup();
  }
});

// ============================================================================
// 3. POST /api/entities/contact-lookup — Búsqueda exhaustiva de contacto por entidad
// ============================================================================
app.post('/api/entities/contact-lookup', async (req, res) => {
  const abortCtx = createRequestAbortController(res);
  try {
    const ai = getAiClient();
    const {
      entityName = '',
      entityType = '',
      documentContext = '',
      forceRefresh = false,
    } = req.body;

    if (!String(entityName).trim()) {
      return res
        .status(400)
        .json({ error: 'Debe indicar el nombre de la entidad emisora.' });
    }

    const cacheKey = `${normalizeCacheText(entityName)}::${normalizeCacheText(entityType)}`;
    if (!forceRefresh) {
      const cached = entityContactCache.get(cacheKey);
      if (cached) {
        res.setHeader('X-InstruSENA-Cache', 'HIT');
        return res.json(cached);
      }
    }

    const prompt = `
Eres un investigador de verificación documental para el Comité Evaluador del SENA Regional Huila (Colombia).
Realiza una búsqueda exhaustiva en la web (Google Search) de los DATOS OFICIALES DE CONTACTO de la siguiente entidad emisora para que el Evaluador del Comité pueda llamar o enviar un correo electrónico y corroborar la autenticidad del documento:

- Entidad emisora identificada: "${entityName}"
- Tipo de entidad: "${entityType || 'No especificado'}"
- Contexto del documento: "${documentContext || 'Certificado o título aportado en proceso contractual SENA'}"

Prioriza canales oficiales en Colombia (PBX, teléfonos fijos/líneas de atención, oficina de Registro y Control Académico o Secretaría General si es Universidad/IES, Talento Humano / Gestión Humana si es Empresa o Entidad Pública, correo institucional oficial, portal web de verificación de títulos o certificados, NIT, ciudad y dirección principal).

IMPORTANTE: Devuelve EXCLUSIVAMENTE un objeto JSON válido (sin texto adicional fuera del JSON) con esta estructura exacta:
{
  "entityName": "Nombre consultado",
  "officialFullName": "Razón social o nombre oficial completo verificado",
  "entityType": "Universidad / IES | Empresa | Entidad Pública | Consejo Profesional | Entidad Financiera / Salud | Otro",
  "nit": "NIT si se encontró o 'No reportado'",
  "city": "Ciudad y departamento",
  "address": "Dirección principal oficial o 'No reportada'",
  "phones": [
    { "label": "Ej. PBX / Registro y Control / Talento Humano", "number": "+57 ..." }
  ],
  "emails": [
    { "label": "Ej. Verificación de títulos / Atención al ciudadano / Gestión Humana", "email": "correo@entidad.edu.co" }
  ],
  "website": "https://...",
  "verificationPortalUrl": "URL directa de validación de diplomas/certificados si existe o ''",
  "verificationGuidance": "Recomendación práctica de 1-2 frases para que el evaluador corrobore la autenticidad del documento con esta entidad."
}

No inventes números telefónicos ni correos que no estén respaldados en los resultados de búsqueda. Si algún dato no aparece en fuentes oficiales, deja la lista vacía o indica 'No reportado'.
`;

    const response = await aiQueue.run(abortCtx.signal, () =>
      callGeminiWithRetry(ai, {
        model: MODEL_NAME,
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      })
    );

    const sources = extractGroundingSources(response);
    const parsed = safeParseJsonFromText<any>(response.text || '');

    const payload = parsed
      ? {
          entityName: parsed.entityName || entityName,
          officialFullName: parsed.officialFullName || entityName,
          entityType: parsed.entityType || entityType || 'Entidad',
          nit: parsed.nit || 'No reportado',
          city: parsed.city || 'Colombia',
          address: parsed.address || 'No reportada',
          phones: Array.isArray(parsed.phones) ? parsed.phones : [],
          emails: Array.isArray(parsed.emails) ? parsed.emails : [],
          website: parsed.website || '',
          verificationPortalUrl: parsed.verificationPortalUrl || '',
          verificationGuidance:
            parsed.verificationGuidance ||
            'Solicite confirmación escrita de expedición indicando número de documento, fechas y código de verificación.',
          sources,
          searchedAt: new Date().toISOString(),
        }
      : {
          entityName,
          officialFullName: entityName,
          entityType: entityType || 'Entidad',
          nit: 'No reportado',
          city: 'Colombia',
          address: 'No reportada',
          phones: [],
          emails: [],
          website: sources[0]?.uri || '',
          verificationPortalUrl: '',
          verificationGuidance:
            (response.text || '').slice(0, 500) ||
            'Consulte los enlaces oficiales encontrados para validar el documento.',
          sources,
          searchedAt: new Date().toISOString(),
        };

    entityContactCache.set(cacheKey, payload);
    res.setHeader('X-InstruSENA-Cache', 'MISS');
    return res.json(payload);
  } catch (error: any) {
    if (error instanceof RequestCancelledError || abortCtx.signal.aborted) {
      if (!res.headersSent) {
        return res.status(499).json({ error: 'Consulta cancelada por el usuario.' });
      }
      return;
    }
    console.error('Error in /api/entities/contact-lookup:', error?.message || error);
    return sendGeminiApiError(
      res,
      error,
      'No se pudieron consultar los datos de contacto de la entidad emisora.'
    );
  } finally {
    abortCtx.cleanup();
  }
});

// ============================================================================
// 4. POST /api/normativa/search — Consultor Normativo 2027 con Google Search
// ============================================================================
app.post('/api/normativa/search', async (req, res) => {
  const abortCtx = createRequestAbortController(res);
  try {
    const ai = getAiClient();
    const { query = '', forceRefresh = false } = req.body;

    if (!String(query).trim()) {
      return res.status(400).json({ error: 'Ingrese una consulta normativa.' });
    }

    const cacheKey = normalizeCacheText(query);
    if (!forceRefresh) {
      const cached = normativaSearchCache.get(cacheKey);
      if (cached) {
        res.setHeader('X-InstruSENA-Cache', 'HIT');
        return res.json(cached);
      }
    }

    const response = await aiQueue.run(abortCtx.signal, () =>
      callGeminiWithRetry(ai, {
        model: MODEL_NAME,
        contents: `Consulta del evaluador SENA Regional Huila sobre Banco de Instructores 2027: "${query}". Busca también información actualizada en sena.edu.co/micrositios/banco-intructores-2027, canales oficiales del SENA y los Criterios Unificados de la CNSC (https://www.cnsc.gov.co/node/66445) cuando la consulta involucre verificación de requisitos mínimos, títulos del exterior, experiencia, certificaciones CPS, firmas electrónicas, funciones implícitas o Ley 2418 de 2024.`,
        config: {
          systemInstruction: `Eres el Asesor Normativo Oficial para Evaluadores del SENA (Vigencia 2027). Responde en español claro, preciso, estructurado y orientado a la toma de decisiones contractuales, citando literales exactos de la Circular 3-2026-000216, los Lineamientos Metodológicos 1-1010 (GD-F-011 V.010), los Términos y Condiciones del Banco de Instructores 2027, la Directiva 022/2026 PGN, la doctrina complementaria de los Criterios Unificados CNSC (cnsc.gov.co/node/66445) y los resultados verificados de Google Search.\n\nBASE OFICIAL INTEGRADA:\n${NORMATIVE_CORE_CONTEXT_2027}`,
          tools: [{ googleSearch: {} }],
        },
      })
    );

    const payload = {
      answer: response.text || 'No se obtuvo respuesta para la consulta.',
      sources: extractGroundingSources(response),
      searchedAt: new Date().toISOString(),
    };

    normativaSearchCache.set(cacheKey, payload);
    res.setHeader('X-InstruSENA-Cache', 'MISS');
    return res.json(payload);
  } catch (error: any) {
    if (error instanceof RequestCancelledError || abortCtx.signal.aborted) {
      if (!res.headersSent) {
        return res.status(499).json({ error: 'Consulta cancelada por el usuario.' });
      }
      return;
    }
    console.error('Error in /api/normativa/search:', error?.message || error);
    return sendGeminiApiError(
      res,
      error,
      'Error al ejecutar la consulta normativa en vivo con Google Search.'
    );
  } finally {
    abortCtx.cleanup();
  }
});

// ============================================================================
// 4B. POST /api/normativa/microsite-check — Monitor en vivo del Micrositio SENA 2027
// ============================================================================
app.post('/api/normativa/microsite-check', async (req, res) => {
  try {
    const forceRefresh = Boolean(req.body?.forceRefresh);
    if (!forceRefresh && micrositeCache && Date.now() < micrositeCache.expiresAt) {
      res.setHeader('X-InstruSENA-Cache', 'HIT');
      return res.json(micrositeCache.payload);
    }

    const ai = getAiClient();
    const micrositeUrl =
      'https://www.sena.edu.co/micrositios/banco-intructores-2027';
    const todayIso = new Date().toISOString().slice(0, 10);

    const prompt = `
Hoy es ${todayIso}. Estamos en la etapa final de Verificación de Requisitos y Preselección (09 al 20 de diciembre de 2026) del Banco de Instructores SENA 2027.
Consulta la página oficial ${micrositeUrl} y realiza una búsqueda web en canales oficiales del SENA (sena.edu.co, bancodeinstructores.sena.edu.co, Dirección de Formación Profesional) para detectar CUALQUIER novedad, adenda, ampliación de fechas, lineamiento técnico de preselección, instructivo APE o aviso reciente sobre la convocatoria 2027.

Devuelve EXCLUSIVAMENTE un objeto JSON válido (sin texto adicional fuera del JSON) con esta estructura:
{
  "currentStage": "Nombre exacto de la etapa vigente según cronograma oficial",
  "stageWindow": "Rango de fechas oficial vigente (ej. 09 al 20 de diciembre de 2026)",
  "headlineSummary": "Resumen ejecutivo de 2-3 frases sobre el estado actual del micrositio y si existen adendas o cambios recientes.",
  "updatesDetected": [
    {
      "title": "Título corto de la novedad o confirmación vigente",
      "detail": "Descripción precisa de lo verificado en el micrositio o fuentes oficiales SENA.",
      "impact": "CRÍTICO | OPERATIVO | INFORMATIVO"
    }
  ],
  "criticalAlerts": [
    "Recordatorio o alerta operativa clave para el Comité Evaluador del 9 al 20 de diciembre."
  ]
}
`;

    // Single grounded call (avoids doubling quota usage on 429 errors)
    const response = await callGeminiWithRetry(ai, {
      model: MODEL_NAME,
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
      },
    });

    const sources = extractGroundingSources(response);
    const parsed = safeParseJsonFromText<any>(response.text || '');

    const payload = parsed
      ? {
          checkedAt: new Date().toISOString(),
          micrositeUrl,
          currentStage:
            parsed.currentStage || 'Verificación de Requisitos y Preselección',
          stageWindow: parsed.stageWindow || '09 al 20 de diciembre de 2026',
          headlineSummary:
            parsed.headlineSummary ||
            'El cronograma oficial confirma el cierre de postulaciones el 7 de diciembre y la etapa activa de verificación y preselección del 9 al 20 de diciembre de 2026.',
          updatesDetected: Array.isArray(parsed.updatesDetected)
            ? parsed.updatesDetected
            : [],
          criticalAlerts: Array.isArray(parsed.criticalAlerts)
            ? parsed.criticalAlerts
            : [],
          sources,
        }
      : {
          checkedAt: new Date().toISOString(),
          micrositeUrl,
          currentStage: 'Verificación de Requisitos y Preselección',
          stageWindow: '09 al 20 de diciembre de 2026',
          headlineSummary: (response.text || '').slice(0, 600),
          updatesDetected: [],
          criticalAlerts: [],
          sources,
        };

    micrositeCache = {
      expiresAt: Date.now() + MICROSITE_CACHE_TTL_MS,
      payload,
    };

    return res.json(payload);
  } catch (error: any) {
    console.error(
      'Error in /api/normativa/microsite-check:',
      error?.message || error
    );
    return sendGeminiApiError(
      res,
      error,
      'No se pudo consultar en vivo el micrositio del Banco de Instructores 2027.'
    );
  }
});

// ============================================================================
// 5. POST /api/documents/analyze — Analizador Multiformato (PDF/DOCX/XLSX/PPTX)
// ============================================================================
app.post('/api/documents/analyze', upload.single('file'), async (req, res) => {
  const file = req.file;
  const abortCtx = createRequestAbortController(res);
  try {
    const ai = getAiClient();
    const mode = req.body.mode || 'summary';
    const question = req.body.question || '';
    const historyRaw = req.body.history || '[]';

    if (!file) {
      return res
        .status(400)
        .json({ error: 'Debe cargar un archivo (.pdf, .docx, .xls, .xlsx o .pptx).' });
    }

    const mimeType = inferMimeType(file);

    if (mode === 'qa') {
      if (!String(question).trim()) {
        return res.status(400).json({ error: 'Escriba una pregunta sobre el documento.' });
      }
      let historyText = '';
      try {
        const history = JSON.parse(historyRaw);
        if (Array.isArray(history) && history.length > 0) {
          historyText =
            '\nHISTORIAL PREVIO DE LA CONVERSACIÓN:\n' +
            history
              .slice(-6)
              .map((m: any) => `${m.role === 'user' ? 'Evaluador' : 'Analista'}: ${m.content}`)
              .join('\n');
        }
      } catch {
        historyText = '';
      }

      const qaPrompt = `
Eres un Analista Documental Senior del SENA Regional Huila (Vigencia 2027).
Responde la pregunta del evaluador basándote EXCLUSIVAMENTE en el documento adjunto ("${file.originalname}").
Cita secciones, páginas, hojas o tablas exactas del archivo. Si el dato no está en el archivo, indícalo con claridad.
${historyText}

PREGUNTA ACTUAL DEL EVALUADOR:
"${question}"
`;

      const response = await aiQueue.run(abortCtx.signal, () =>
        generateWithOfficeResilience(
          ai,
          [file],
          [{ text: qaPrompt }],
          (f) => `\n>>> ARCHIVO ANALIZADO: "${f.originalname}" (${mimeType}) <<<\n`,
          {},
          abortCtx.signal
        )
      );

      return res.json({
        answer: response.text || 'No se pudo generar respuesta con el archivo.',
      });
    }

    const summaryPrompt = `
Eres un Analista Documental Senior del SENA Regional Huila (Vigencia 2027).
Analiza integralmente el documento adjunto ("${file.originalname}", tipo ${mimeType}) y extrae:
1. Tipo de documento (ej. Estudio Previo, Circular SENA, Matriz de Perfiles Excel, Hoja de Vida, Certificado Académico/Laboral, Presentación Institucional, etc.).
2. Resumen ejecutivo claro y preciso (3 a 5 líneas).
3. Puntos clave accionables (entre 4 y 8 puntos).
4. Datos estructurados clave extraídos del archivo (fechas, montos, radicado, cargos, perfiles, vigencia, horas, requisitos, totales).
5. Alertas, inconsistencias o riesgos de autenticidad/cumplimiento detectados (si existen).
6. Entidad emisora principal identificada en el encabezado, membrete o logo del archivo ("detectedIssuingEntity" y "detectedEntityType").
7. Tres preguntas sugeridas útiles que un evaluador SENA podría hacer sobre este documento.
`;

    const schema = {
      type: Type.OBJECT,
      properties: {
        documentType: { type: Type.STRING },
        executiveSummary: { type: Type.STRING },
        keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
        structuredData: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              value: { type: Type.STRING },
            },
            required: ['label', 'value'],
          },
        },
        alertsAndRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
        detectedIssuingEntity: { type: Type.STRING },
        detectedEntityType: {
          type: Type.STRING,
          enum: [
            'Universidad / IES',
            'Empresa',
            'Entidad Pública',
            'Consejo Profesional',
            'Entidad Financiera / Salud',
            'Otro',
          ],
        },
        suggestedQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'documentType',
        'executiveSummary',
        'keyPoints',
        'structuredData',
        'alertsAndRisks',
        'suggestedQuestions',
      ],
    };

    const response = await aiQueue.run(abortCtx.signal, () =>
      generateWithOfficeResilience(
        ai,
        [file],
        [{ text: summaryPrompt }],
        (f) => `\n>>> ARCHIVO PARA ANÁLISIS: "${f.originalname}" (${mimeType}) <<<\n`,
        {
          responseMimeType: 'application/json',
          responseSchema: schema,
        },
        abortCtx.signal
      )
    );

    const parsed = JSON.parse(response.text || '{}');
    return res.json({
      fileName: file.originalname,
      mimeType,
      fileSizeBytes: file.size,
      ...parsed,
    });
  } catch (error: any) {
    if (error instanceof RequestCancelledError || abortCtx.signal.aborted) {
      if (!res.headersSent) {
        return res.status(499).json({ error: 'Análisis cancelado por el usuario.' });
      }
      return;
    }
    console.error('Error in /api/documents/analyze:', error?.message || error);
    return sendGeminiApiError(
      res,
      error,
      'Error al analizar el archivo cargado.'
    );
  } finally {
    abortCtx.cleanup();
    await safeUnlinkTempFiles(file ? [file] : []);
  }
});

// ============================================================================
// 5.6 SENA Estructura Curricular PDF Extractor for Quick Profile Library
// ============================================================================
app.post(
  '/api/profiles/extract-curriculum',
  upload.single('file'),
  async (req, res) => {
    const file = req.file;
    const abortCtx = createRequestAbortController(res);
    try {
      if (!file) {
        return res.status(400).json({
          error:
            'Adjunta el documento PDF de la Estructura Curricular SENA del Programa de Formación.',
        });
      }

      const ai = getAiClient();
      const mimeType = inferMimeType(file);
      const validLevels: ProgramLevel[] = [
        'formacion_complementaria',
        'auxiliar_operario',
        'tecnico',
        'tecnologo',
        'especializacion_tecnologica',
      ];

      const PROGRAM_LEVEL_DISPLAY_ES: Record<ProgramLevel, string> = {
        formacion_complementaria: 'Formación Complementaria / Curso Corto',
        auxiliar_operario: 'Auxiliar / Operario',
        tecnico: 'Técnico Laboral / Profesional',
        tecnologo: 'Tecnólogo',
        especializacion_tecnologica: 'Especialización Tecnológica',
      };

      const inferProgramLevelFromItem17 = (
        labelRaw: string,
        fallbackLevel: ProgramLevel
      ): ProgramLevel => {
        const norm = (labelRaw || '')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .trim();
        if (!norm) return fallbackLevel;
        if (/complementaria|curso\s+corto/.test(norm)) {
          return 'formacion_complementaria';
        }
        if (/especializacion\s+tecnologica/.test(norm)) {
          return 'especializacion_tecnologica';
        }
        if (/tecnologo|tecnologico/.test(norm)) {
          return 'tecnologo';
        }
        if (/tecnico/.test(norm)) {
          return 'tecnico';
        }
        if (/auxiliar|operario/.test(norm)) {
          return 'auxiliar_operario';
        }
        return fallbackLevel;
      };

      const extractionPrompt = `
Eres un Especialista Senior en Diseños y Estructuras Curriculares del SENA (SOFIA Plus, Colombia) para el Banco de Instructores Vigencia 2027 (Circular 3-2026-000216).

Analiza el documento PDF adjunto ("${file.originalname}") correspondiente al Diseño / Estructura Curricular de un Programa de Formación SENA. Debes discriminar con RIGOR ABSOLUTO dos conceptos completamente distintos:

===============================================================================
REGLA CRÍTICA DE DISCRIMINACIÓN (NO CONFUNDIR JAMÁS)
===============================================================================
1. NIVEL FORMATIVO DEL PROGRAMA A ORIENTAR (Sección 1 — "1. INFORMACIÓN BÁSICA", ítem "1.7 Título o certificado que obtendrá"):
   - Es el nivel de la formación que el futuro instructor va a IMPARTIR a los aprendices SENA (por ejemplo: "TÉCNICO", "TECNÓLOGO", "AUXILIAR", "OPERARIO", "ESPECIALIZACIÓN TECNOLÓGICA" o "FORMACIÓN COMPLEMENTARIA").
   - "programLevelLabel": Copia textualmente el valor del ítem 1.7 (ej. "TÉCNICO", "TECNÓLOGO", etc.).
   - "programLevel": Mapea EXCLUSIVAMENTE con base en el ítem 1.7 (y 1.6 Tipo de programa):
     * "TÉCNICO" -> "tecnico"
     * "TECNÓLOGO" -> "tecnologo"
     * "AUXILIAR" o "OPERARIO" -> "auxiliar_operario"
     * "ESPECIALIZACIÓN TECNOLÓGICA" -> "especializacion_tecnologica"
     * "COMPLEMENTARIA" / "CURSO CORTO" -> "formacion_complementaria"
   - PROHIBIDO clasificar "programLevel" como "especializacion_tecnologica" o "tecnologo" porque en la sección 4.8 aparezcan las palabras "Experiencia laboral y/o especialización", "con especialización tecnológica" o "Título de Tecnólogo". Esos términos en el ítem 4.8 son requisitos del ASPIRANTE a instructor, NO el nivel del programa a orientar.

2. PERFIL DEL INSTRUCTOR (Sección "4.8 PERFIL DEL INSTRUCTOR"):
   - Los diseños curriculares SENA contienen varios bloques "4.8 PERFIL DEL INSTRUCTOR" (uno por cada competencia del programa: competencias técnicas medulares, técnicas complementarias y transversales como SST, Comunicación, Derechos Fundamentales, Ética, Emprendimiento, Cultura Física/Hábitos Saludables, Inglés, Matemáticas, TIC).
   - Agrupa en "instructorProfiles" los bloques 4.8 que compartan los mismos requisitos académicos y de experiencia (por ejemplo, si 3 competencias técnicas principales comparten el mismo 4.8.1 y 4.8.2, agrúpalas en un solo perfil con sus códigos de competencia).
   - Marca con "isPrimaryTechnical": true EXCLUSIVAMENTE al PERFIL TÉCNICO PRINCIPAL del programa (el que corresponde a la denominación 1.1 y a la Red de Conocimiento del programa — por ejemplo, en "ASISTENCIA ADMINISTRATIVA", el perfil técnico de Gestión Administrativa de las competencias 210601020 Atención a Clientes, 210601031 Elaboración de Documentos y 210602001 Trámite de Documentos). NUNCA marques como perfil técnico principal una competencia transversal (Inglés, Cultura Física, SST, Ética, Comunicación, Derechos Fundamentales, Matemáticas, TIC básica o Emprendimiento), salvo que el programa completo trate de esa área.
   - Incluye también los demás perfiles 4.8 distintos del PDF (otras competencias técnicas específicas y transversales relevantes) con "isPrimaryTechnical": false, para que el evaluador pueda cambiar de perfil si la necesidad corresponde a otra competencia del programa. Omitir bloques 4.8 vacíos (como Etapa Práctica 999999999).

3. FIDELIDAD EN CADA PERFIL 4.8 (PRIORIDAD ABSOLUTA EN 4.8.1 Y 4.8.2):
   - "profileLabel": Nombre claro y breve del perfil (ej. "Perfil Técnico Principal — Gestión Administrativa", "Competencia Técnica — Contabilidad", "Competencia Técnica — Medios Tecnológicos / Sistemas", "Transversal — Inglés", etc.).
   - "competenceCodes": Lista de códigos y nombres de las competencias (ítems 4.2 y 4.3) cubiertas por ese bloque 4.8 (ej. ["210601020 — Atención a Clientes", "210601031 — Elaboración de Documentos", "210602001 — Trámite de Documentos"]).
   - "academicAlternatives" (ÍTEM 4.8.1 Requisitos Académicos): Transcribe de manera FIEL, COMPLETA y LITERAL todas las alternativas del ítem 4.8.1 (especialmente ALTERNATIVA 1 y ALTERNATIVA 2, y adicionales si existen), incluyendo exactamente los títulos exigidos, Núcleos Básicos de Conocimiento (NBC), notas sobre anexos y exigencia de Tarjeta Profesional.
   - "experienceAlternatives" (ÍTEM 4.8.2 Experiencia laboral y/o especialización): Transcribe de manera FIEL, COMPLETA y LITERAL todas las alternativas del ítem 4.8.2 (especialmente ALTERNATIVA 1 y ALTERNATIVA 2, y adicionales si existen), conservando los meses exactos totales, distribución entre experiencia laboral relacionada y experiencia docente certificada, alternativa de las catorce (14) certificaciones de la Ruta Formativa SENA y cualquier especialización exigida al candidato.
   - "instructorCompetencies" (ÍTEM 4.8.3 Competencias): Lista breve y limpia de las competencias del instructor declaradas en 4.8.3 (máximo 15 ítems, sin repetir).
   - "academicSummary": Resumen claro de 1-2 frases de 4.8.1 (Alternativa 1 y Alternativa 2) para vista previa rápida.
   - "experienceSummary": Resumen claro de 1-2 frases de 4.8.2 (Alternativa 1 y Alternativa 2: meses laborales, docentes y ruta SENA) para vista previa rápida.

4. IDENTIFICACIÓN GENERAL:
   - "programName": Valor exacto del ítem 1.1 Denominación del Programa (sin punto final sobrante).
   - "programCode": Código y versión del programa (ítems 1.2 y 1.3, ej. "134101 — Versión 3"). Si no aparece, cadena vacía.
   - "competencies": Lista consolidada de las competencias del programa (código y nombre, ítems 4.2 y 4.3, excluyendo etapa práctica vacía).

No inventes requisitos ni mezcles requisitos de competencias transversales dentro del perfil técnico principal.
`;

      const schema = {
        type: Type.OBJECT,
        properties: {
          programName: { type: Type.STRING },
          programCode: { type: Type.STRING },
          programLevelLabel: { type: Type.STRING },
          programLevel: {
            type: Type.STRING,
            enum: validLevels,
          },
          competencies: { type: Type.ARRAY, items: { type: Type.STRING } },
          instructorProfiles: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                profileLabel: { type: Type.STRING },
                isPrimaryTechnical: { type: Type.BOOLEAN },
                competenceCodes: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                academicSummary: { type: Type.STRING },
                experienceSummary: { type: Type.STRING },
                academicAlternatives: { type: Type.STRING },
                experienceAlternatives: { type: Type.STRING },
                instructorCompetencies: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: [
                'profileLabel',
                'isPrimaryTechnical',
                'competenceCodes',
                'academicSummary',
                'experienceSummary',
                'academicAlternatives',
                'experienceAlternatives',
                'instructorCompetencies',
              ],
            },
          },
        },
        required: [
          'programName',
          'programCode',
          'programLevelLabel',
          'programLevel',
          'competencies',
          'instructorProfiles',
        ],
      };

      const response = await aiQueue.run(abortCtx.signal, () =>
        generateWithOfficeResilience(
          ai,
          [file],
          [{ text: extractionPrompt }],
          (f) =>
            `\n>>> ESTRUCTURA CURRICULAR SENA CARGADA: "${f.originalname}" (${mimeType}) <<<\n`,
          {
            responseMimeType: 'application/json',
            responseSchema: schema,
          },
          abortCtx.signal
        )
      );

      const parsed = safeParseJsonFromText<any>(response.text || '');
      if (!parsed) {
        return res.status(502).json({
          error:
            'No se pudo estructurar la información del PDF de Estructura Curricular. Verifica que el PDF sea legible e intenta nuevamente.',
        });
      }

      const programName = String(parsed.programName || '')
        .replace(/\s*\.\s*$/, '')
        .trim()
        .slice(0, 140);
      const programCode = String(parsed.programCode || '')
        .trim()
        .slice(0, 80);
      const programLevelLabel = String(parsed.programLevelLabel || '')
        .trim()
        .slice(0, 80);
      const modelLevel: ProgramLevel = validLevels.includes(parsed.programLevel)
        ? parsed.programLevel
        : 'tecnologo';
      const programLevel: ProgramLevel = inferProgramLevelFromItem17(
        programLevelLabel,
        modelLevel
      );

      const competencies: string[] = Array.isArray(parsed.competencies)
        ? parsed.competencies
            .map((c: any) => String(c || '').trim())
            .filter(Boolean)
            .slice(0, 40)
        : [];

      const buildStructuredProfileText = (opt: {
        profileLabel: string;
        competenceCodes: string[];
        academicAlternatives: string;
        experienceAlternatives: string;
        instructorCompetencies: string[];
      }): string => {
        const levelHuman =
          PROGRAM_LEVEL_DISPLAY_ES[programLevel] || programLevel;
        const headerLines = [
          `PROGRAMA DE FORMACIÓN A ORIENTAR: ${programName || 'Programa SENA'}${programCode ? ` | Código: ${programCode}` : ''}`,
          `NIVEL DEL PROGRAMA (Ítem 1.7): ${programLevelLabel || levelHuman} (${levelHuman})`,
          `PERFIL DEL INSTRUCTOR (Ítem 4.8): ${opt.profileLabel}${opt.competenceCodes.length > 0 ? ` — Competencias: ${opt.competenceCodes.join('; ')}` : ''}`,
        ];

        const sections = [
          headerLines.join('\n'),
          opt.academicAlternatives
            ? `4.8.1 REQUISITOS ACADÉMICOS DEL ASPIRANTE:\n${opt.academicAlternatives}`
            : '',
          opt.experienceAlternatives
            ? `4.8.2 EXPERIENCIA LABORAL Y/O ESPECIALIZACIÓN DEL ASPIRANTE:\n${opt.experienceAlternatives}`
            : '',
          opt.instructorCompetencies.length > 0
            ? `4.8.3 COMPETENCIAS DEL INSTRUCTOR (Referencia):\n- ${opt.instructorCompetencies.join('\n- ')}`
            : '',
        ].filter(Boolean);

        let text = sections.join('\n\n');
        if (text.length > 11800) {
          text = `${text.slice(0, 11750).trim()}\n[Resumen ajustado al límite documental del perfil]`;
        }
        return text;
      };

      const rawProfiles: any[] = Array.isArray(parsed.instructorProfiles)
        ? parsed.instructorProfiles
        : [];

      const instructorProfiles = rawProfiles
        .map((p: any, idx: number) => {
          const academicAlternatives = String(
            p?.academicAlternatives || ''
          ).trim();
          const experienceAlternatives = String(
            p?.experienceAlternatives || ''
          ).trim();
          const competenceCodes = Array.isArray(p?.competenceCodes)
            ? p.competenceCodes
                .map((c: any) => String(c || '').trim())
                .filter(Boolean)
                .slice(0, 15)
            : [];
          const instructorCompetencies = Array.isArray(
            p?.instructorCompetencies
          )
            ? p.instructorCompetencies
                .map((c: any) => String(c || '').trim())
                .filter(Boolean)
                .slice(0, 20)
            : [];
          const profileLabel =
            String(p?.profileLabel || '').trim().slice(0, 120) ||
            `Perfil 4.8 #${idx + 1}`;
          const opt = {
            profileLabel,
            isPrimaryTechnical: Boolean(p?.isPrimaryTechnical),
            competenceCodes,
            academicSummary: String(p?.academicSummary || '').trim(),
            experienceSummary: String(p?.experienceSummary || '').trim(),
            academicAlternatives,
            experienceAlternatives,
            instructorCompetencies,
          };
          return {
            ...opt,
            profileText: buildStructuredProfileText(opt),
          };
        })
        .filter(
          (p) =>
            p.academicAlternatives.length > 5 ||
            p.experienceAlternatives.length > 5
        );

      // Ensure Primary Technical Profile is always first
      instructorProfiles.sort(
        (a, b) => Number(b.isPrimaryTechnical) - Number(a.isPrimaryTechnical)
      );
      if (
        instructorProfiles.length > 0 &&
        !instructorProfiles.some((p) => p.isPrimaryTechnical)
      ) {
        instructorProfiles[0].isPrimaryTechnical = true;
      }

      const primaryProfile = instructorProfiles[0];
      const profileText =
        primaryProfile?.profileText ||
        buildStructuredProfileText({
          profileLabel: 'Perfil General del Instructor',
          competenceCodes: competencies.slice(0, 8),
          academicAlternatives:
            'No se identificaron bloques 4.8.1 en el documento adjunto.',
          experienceAlternatives:
            'No se identificaron bloques 4.8.2 en el documento adjunto.',
          instructorCompetencies: [],
        });

      const cleanFileName = file.originalname.normalize('NFC').slice(0, 200);
      const suggestedTitle = programName
        ? `${programName}${programCode ? ` (${programCode})` : ''}`.slice(0, 160)
        : cleanFileName.replace(/\.[^.]+$/, '').slice(0, 140);

      return res.json({
        programName: programName || suggestedTitle,
        programCode,
        programLevel,
        programLevelLabel:
          programLevelLabel || PROGRAM_LEVEL_DISPLAY_ES[programLevel],
        suggestedTitle,
        curriculumFileName: cleanFileName,
        academicSummary: primaryProfile?.academicSummary || '',
        experienceSummary: primaryProfile?.experienceSummary || '',
        competencies,
        competenciesCount: competencies.length,
        profileText,
        instructorProfiles,
      });
    } catch (error: any) {
      if (error instanceof RequestCancelledError || abortCtx.signal.aborted) {
        if (!res.headersSent) {
          return res
            .status(499)
            .json({ error: 'Lectura de Estructura Curricular cancelada.' });
        }
        return;
      }
      console.error(
        'Error in /api/profiles/extract-curriculum:',
        error?.message || error
      );
      return sendGeminiApiError(
        res,
        error,
        'Error al extraer el perfil del instructor desde el PDF de Estructura Curricular.'
      );
    } finally {
      abortCtx.cleanup();
      await safeUnlinkTempFiles(file ? [file] : []);
    }
  }
);

// Express JSON error handler for Multer & API middleware errors
app.use(
  (
    err: any,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (!req.path.startsWith('/api/')) {
      return next(err);
    }
    if (err instanceof multer.MulterError) {
      const msg =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'Uno de los archivos supera el tamaño máximo permitido. Comprímelo antes de cargarlo.'
          : err.code === 'LIMIT_FILE_COUNT'
          ? 'Se superó la cantidad máxima de archivos permitidos por evaluación.'
          : `Error al recibir los archivos adjuntos (${err.code}).`;
      return res.status(413).json({ error: msg });
    }
    console.error('Unhandled API middleware error:', err?.message || err);
    return res.status(err?.status || 500).json({
      error:
        err?.message ||
        'Error interno procesando la solicitud. Intente nuevamente.',
    });
  }
);

// ============================================================================
// Mount Vite in development or static dist in production
// ============================================================================
const PORT = Number(process.env.PORT) || 3000;

function applyNoCacheHtmlHeaders(res: express.Response) {
  res.setHeader(
    'Cache-Control',
    'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0'
  );
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
}

function mountStaticProduction(distPath: string): boolean {
  const distIndexPath = path.join(distPath, 'index.html');
  if (!fs.existsSync(distIndexPath)) {
    console.warn(`Static build not found at ${distIndexPath}`);
    return false;
  }
  app.use(
    '/assets',
    express.static(path.join(distPath, 'assets'), {
      maxAge: '1y',
      immutable: true,
    })
  );
  app.use(express.static(distPath, { index: false }));
  // Express 5 compatible SPA catch-all (avoids path-to-regexp '*' PathError)
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) {
      return next();
    }
    applyNoCacheHtmlHeaders(res);
    res.sendFile(distIndexPath, {
      etag: false,
      lastModified: false,
      cacheControl: false,
    });
  });
  return true;
}

async function startServer() {
  const distPath = path.resolve(__dirname, 'dist');
  const hasBuiltDist = fs.existsSync(path.join(distPath, 'index.html'));
  const isDevExplicit = process.env.NODE_ENV === 'development';
  const useStaticProd = !isDevExplicit && hasBuiltDist;

  // Ensure the main HTML entry (/, /index.html) is never cached in dev or prod
  app.use((req, res, next) => {
    if (
      req.method === 'GET' &&
      !req.path.startsWith('/api/') &&
      (req.path === '/' || req.path === '/index.html')
    ) {
      applyNoCacheHtmlHeaders(res);
    }
    next();
  });

  if (useStaticProd) {
    mountStaticProduction(distPath);
  } else {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'spa',
      });
      // Serve a WebSocket-free @vite/client shim because HMR WebSockets are disabled
      // behind the preview proxy (prevents "WebSocket closed without opened" rejections
      // while preserving Vite's updateStyle/removeStyle CSS injection).
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`
const sheetsMap = new Map();
let lastInsertedStyle;
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
      app.use(vite.middlewares);
    } catch (err) {
      console.warn('Vite unavailable; falling back to static dist:', err);
      mountStaticProduction(distPath);
    }
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`InstruSENA 2027 server running on http://0.0.0.0:${PORT}`);
  });
  // Cloud Run safe keep-alive and long AI evaluation timeouts
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 300_000;
}

startServer();
