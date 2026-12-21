import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface VerifiedEvaluatorAuth {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export interface AuthenticatedRequest extends express.Request {
  evaluatorAuth?: VerifiedEvaluatorAuth;
}

let cachedProjectId: string | null = null;

export function resolveFirebaseProjectId(rootDir: string): string {
  if (cachedProjectId) return cachedProjectId;
  const fromEnv = (process.env.FIREBASE_PROJECT_ID || '').trim();
  if (fromEnv) {
    cachedProjectId = fromEnv;
    return cachedProjectId;
  }
  try {
    const configPath = path.resolve(rootDir, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (typeof parsed?.projectId === 'string' && parsed.projectId.trim()) {
      cachedProjectId = parsed.projectId.trim();
      return cachedProjectId;
    }
  } catch {
    // Fallback handled below
  }
  return '';
}

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let googleCertCache: CertCache | null = null;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && googleCertCache && now < googleCertCache.expiresAt) {
    return googleCertCache.certs;
  }

  const response = await fetch(GOOGLE_CERTS_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    if (googleCertCache) return googleCertCache.certs;
    throw new Error(`No se pudieron obtener certificados públicos de Firebase (${response.status}).`);
  }

  const certs = (await response.json()) as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;

  googleCertCache = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

const decodeBase64UrlJson = <T>(segment: string): T | null => {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

export interface VerifyTokenOptions {
  projectId: string;
  getCerts?: (forceRefresh?: boolean) => Promise<Record<string, string>>;
  nowSec?: number;
}

/**
 * Cryptographically verifies a Firebase Auth ID Token (RS256 JWT) against Google's
 * official public X.509 certificates and validates all Firebase security claims
 * (alg, kid, signature, aud, iss, exp, iat, sub, email_verified).
 */
export async function verifyFirebaseIdToken(
  token: string,
  options: VerifyTokenOptions
): Promise<VerifiedEvaluatorAuth> {
  const cleanToken = String(token || '').trim();
  const parts = cleanToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Token de sesión con formato inválido.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string; typ?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>(payloadB64);

  if (!header || !payload) {
    throw new Error('No fue posible decodificar el token de sesión.');
  }
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Algoritmo o identificador de firma del token no permitido.');
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const clockSkewSec = 60;

  if (!options.projectId) {
    throw new Error('Configuración de proyecto Firebase no disponible en el servidor.');
  }
  if (payload.aud !== options.projectId) {
    throw new Error('El token no corresponde a este proyecto institucional.');
  }
  const expectedIssuer = `https://securetoken.google.com/${options.projectId}`;
  if (payload.iss !== expectedIssuer) {
    throw new Error('Emisor de token no autorizado.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    throw new Error('Identificador de usuario inválido en el token.');
  }
  if (typeof payload.exp !== 'number' || payload.exp + clockSkewSec <= nowSec) {
    throw new Error('Tu sesión expiró. Vuelve a iniciar sesión o recarga para renovarla.');
  }
  if (typeof payload.iat !== 'number' || payload.iat - clockSkewSec > nowSec) {
    throw new Error('Marca de tiempo del token inválida.');
  }

  const certLoader = options.getCerts ?? fetchGooglePublicCerts;
  let certs = await certLoader(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await certLoader(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    throw new Error('Certificado de firma de sesión no reconocido.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signature = Buffer.from(signatureB64, 'base64url');
  const isValidSignature = verifier.verify(pem, signature);
  if (!isValidSignature) {
    throw new Error('Firma criptográfica de sesión inválida.');
  }

  if (payload.email && payload.email_verified === false) {
    throw new Error('Tu cuenta de correo electrónico debe estar verificada para usar los servicios de evaluación.');
  }

  return {
    uid: payload.sub.trim(),
    email: String(payload.email || '').trim(),
    name: String(payload.name || '').trim(),
    emailVerified: payload.email_verified !== false,
  };
}

export function createFirebaseAuthMiddleware(projectId: string): express.RequestHandler {
  return async (req, res, next) => {
    const authHeader = String(req.headers.authorization || '').trim();
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match || !match[1]) {
      return res.status(401).json({
        error:
          'Inicia sesión con tu cuenta de Google en el botón «Conectar Nube» (esquina superior derecha) para ejecutar evaluaciones con IA y proteger la cuota institucional.',
        code: 'AUTH_REQUIRED',
      });
    }

    try {
      const verified = await verifyFirebaseIdToken(match[1], { projectId });
      (req as AuthenticatedRequest).evaluatorAuth = verified;
      return next();
    } catch (err: any) {
      return res.status(401).json({
        error:
          err?.message ||
          'Tu sesión institucional no es válida o expiró. Conecta nuevamente tu cuenta de Google.',
        code: 'AUTH_INVALID',
      });
    }
  };
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  bucketName: string;
  keyGenerator?: (req: express.Request) => string;
  nowFn?: () => number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly nowFn: () => number;
  private readonly maxKeys = 2000;

  constructor(options: { windowMs: number; maxRequests: number; nowFn?: () => number }) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  check(key: string): RateLimitCheckResult {
    const now = this.nowFn();
    const cutoff = now - this.windowMs;
    const existing = this.buckets.get(key) || [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      this.buckets.set(key, recent);
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        retryAfterSec,
      };
    }

    recent.push(now);
    this.buckets.set(key, recent);

    // Bounded memory guard: evict oldest keys if map grows unusually large
    if (this.buckets.size > this.maxKeys) {
      const firstKey = this.buckets.keys().next().value;
      if (firstKey !== undefined) {
        this.buckets.delete(firstKey);
      }
    }

    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - recent.length),
      retryAfterSec: 0,
    };
  }
}

export function createRateLimiterMiddleware(options: RateLimiterOptions): express.RequestHandler {
  const limiter = new SlidingWindowRateLimiter({
    windowMs: options.windowMs,
    maxRequests: options.maxRequests,
    nowFn: options.nowFn,
  });

  return (req, res, next) => {
    const authUid = (req as AuthenticatedRequest).evaluatorAuth?.uid;
    const key = options.keyGenerator
      ? options.keyGenerator(req)
      : `${options.bucketName}:${authUid || req.ip || 'unknown'}`;

    const result = limiter.check(key);
    res.setHeader('X-RateLimit-Limit', String(result.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      return res.status(429).json({
        error: `Se superó el límite temporal de solicitudes para esta operación (${result.limit} por ventana). Espera ${result.retryAfterSec} segundos e intenta nuevamente.`,
        code: 'RATE_LIMITED',
      });
    }

    return next();
  };
}

/**
 * Adds safe baseline HTTP security headers without setting X-Frame-Options
 * so embedded preview/portal environments remain functional.
 */
export const applySecurityHeaders: express.RequestHandler = (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
};
