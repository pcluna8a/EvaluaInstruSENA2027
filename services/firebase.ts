import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  CenterMemberSummary,
  CommitteeCandidateRecord,
  CorroborationLogEntry,
  EvaluatorIdentity,
  NeedProfileTemplate,
} from '../types';

export const DEFAULT_CENTER_ID = 'sena-huila-cies-2027';
const BOOTSTRAPPED_ADMIN_EMAIL = 'paceluo@gmail.com';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
] as const;

const googleProvider = new GoogleAuthProvider();
WORKSPACE_SCOPES.forEach((scope) => googleProvider.addScope(scope));
googleProvider.setCustomParameters({ prompt: 'select_account' });

// In-memory only cache for Google Workspace OAuth access token (never stored in localStorage/sessionStorage)
let cachedWorkspaceAccessToken: string | null = null;

export function getWorkspaceAccessToken(): string | null {
  return cachedWorkspaceAccessToken;
}

export function clearWorkspaceAccessToken(): void {
  cachedWorkspaceAccessToken = null;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function signInWithGoogleEvaluator() {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  cachedWorkspaceAccessToken = credential?.accessToken || null;
  return {
    result,
    accessToken: cachedWorkspaceAccessToken,
  };
}

export async function connectGoogleSheetsWithPopup() {
  const consentProvider = new GoogleAuthProvider();
  WORKSPACE_SCOPES.forEach((scope) => consentProvider.addScope(scope));
  consentProvider.setCustomParameters({ prompt: 'select_account consent' });
  const result = await signInWithPopup(auth, consentProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error(
      'No se obtuvo el permiso de acceso a Google Sheets. Acepta los permisos de Google Drive y Hojas de cálculo e intenta nuevamente.'
    );
  }
  cachedWorkspaceAccessToken = credential.accessToken;
  return {
    user: result.user,
    accessToken: cachedWorkspaceAccessToken,
  };
}

export async function signOutEvaluator() {
  cachedWorkspaceAccessToken = null;
  return signOut(auth);
}

// =============================================================================
// Blueprint-Synchronized Sanitization Helpers (matches firebase-blueprint.json)
// =============================================================================
export const sanitizeFirestoreId = (raw: string, fallbackPrefix = 'doc'): string => {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
  if (cleaned && /^[a-zA-Z0-9_\-]+$/.test(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
};

const clip = (value: unknown, maxLen: number, fallback = ''): string => {
  const str = typeof value === 'string' ? value.trim() : fallback;
  return str.slice(0, maxLen);
};

const clipNonEmpty = (value: unknown, maxLen: number, fallback: string): string => {
  const str = typeof value === 'string' ? value.trim() : '';
  return (str || fallback).slice(0, maxLen);
};

const safeNum = (value: unknown, fallback = 0): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const stripUndefined = <T extends Record<string, any>>(obj: T): T => {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
};

export async function ensureCenterWorkspaceAndMembership(
  user: User,
  evaluatorIdentity: EvaluatorIdentity,
  centerId = DEFAULT_CENTER_ID
): Promise<void> {
  const uid = sanitizeFirestoreId(user.uid, 'user');
  const displayName = clipNonEmpty(
    evaluatorIdentity.name || user.displayName || user.email?.split('@')[0],
    120,
    'Evaluador SENA'
  );
  const evaluatorRole = clipNonEmpty(
    evaluatorIdentity.role,
    80,
    'Evaluador designado'
  );
  const email = clipNonEmpty(user.email, 160, 'usuario@sena.edu.co');

  // 1. Private user profile (PII isolated to owner/admin)
  const userPath = `users/${uid}`;
  try {
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName,
        email,
        evaluatorRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName,
        email,
        evaluatorRole,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  // 2. Ensure Master Center Workspace exists
  const centerPath = `centers/${centerId}`;
  try {
    const centerRef = doc(db, 'centers', centerId);
    const centerSnap = await getDoc(centerRef);
    if (!centerSnap.exists()) {
      await setDoc(centerRef, {
        name: 'SENA Regional Huila — CIES (Comité 2027)',
        regional: 'Regional Huila',
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, centerPath);
  }

  // 3. Ensure non-PII membership document under centers/{centerId}/members/{uid}
  const memberPath = `centers/${centerId}/members/${uid}`;
  try {
    const memberRef = doc(db, 'centers', centerId, 'members', uid);
    const memberSnap = await getDoc(memberRef);
    const isAdminUser =
      user.emailVerified && user.email === BOOTSTRAPPED_ADMIN_EMAIL;
    if (!memberSnap.exists()) {
      await setDoc(memberRef, {
        uid,
        displayName,
        evaluatorRole,
        role: isAdminUser ? 'admin' : 'evaluator',
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(memberRef, {
        displayName,
        evaluatorRole,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, memberPath);
  }
}

export function subscribeCenterWorkspace(
  centerId: string,
  callbacks: {
    onCandidates: (records: CommitteeCandidateRecord[]) => void;
    onCorroborations: (logs: CorroborationLogEntry[]) => void;
    onProfiles: (profiles: NeedProfileTemplate[]) => void;
    onMembers: (members: CenterMemberSummary[]) => void;
    onError?: (err: Error) => void;
  }
): Unsubscribe {
  const candidatesPath = `centers/${centerId}/candidates`;
  const corroborationsPath = `centers/${centerId}/corroborations`;
  const profilesPath = `centers/${centerId}/profiles`;
  const membersPath = `centers/${centerId}/members`;

  const unsubCandidates = onSnapshot(
    query(
      collection(db, 'centers', centerId, 'candidates'),
      orderBy('updatedAt', 'desc'),
      limit(200)
    ),
    (snap) => {
      const records: CommitteeCandidateRecord[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          needCode: String(data.needCode || 'SIN-CODIGO'),
          candidateName: String(data.candidateName || ''),
          candidateId: String(data.candidateId || ''),
          programLevel: data.programLevel,
          contractModality: data.contractModality,
          apeStatus: data.apeStatus,
          concept: data.concept,
          rejectionCausalCode: data.rejectionCausalCode || 'NINGUNA',
          rejectionCausal: String(data.rejectionCausal || ''),
          priorityTier: data.priorityTier || 'G3_CRITERIOS_OBJETIVOS',
          constitutionalProtection2026: Boolean(data.constitutionalProtection2026),
          learningCurveOver10Years: Boolean(data.learningCurveOver10Years),
          senaExperienceYears: safeNum(data.senaExperienceYears, 0),
          senaExperienceMonths:
            data.senaExperienceMonths !== undefined
              ? safeNum(data.senaExperienceMonths, 0)
              : undefined,
          senaExperienceDays:
            data.senaExperienceDays !== undefined
              ? safeNum(data.senaExperienceDays, 0)
              : undefined,
          totalTeachingMonths: safeNum(data.totalTeachingMonths, 0),
          totalProfessionalMonths: safeNum(data.totalProfessionalMonths, 0),
          technologicalCompliant: Boolean(data.technologicalCompliant),
          priorityTieBreakNote: String(data.priorityTieBreakNote || ''),
          revisionCorrectCount:
            data.revisionCorrectCount !== undefined
              ? safeNum(data.revisionCorrectCount, 0)
              : undefined,
          revisionObservationCount:
            data.revisionObservationCount !== undefined
              ? safeNum(data.revisionObservationCount, 0)
              : undefined,
          revisionMissingCount:
            data.revisionMissingCount !== undefined
              ? safeNum(data.revisionMissingCount, 0)
              : undefined,
          identityVerified:
            data.identityVerified !== undefined
              ? Boolean(data.identityVerified)
              : undefined,
          preselectedAt:
            typeof data.preselectedAt === 'string' ? data.preselectedAt : undefined,
          reNotificationCount:
            data.reNotificationCount !== undefined
              ? safeNum(data.reNotificationCount, 0)
              : undefined,
          reNotificationReason:
            typeof data.reNotificationReason === 'string'
              ? data.reNotificationReason
              : undefined,
          evaluatorName:
            typeof data.evaluatorName === 'string' ? data.evaluatorName : undefined,
          evaluatorRole:
            typeof data.evaluatorRole === 'string' ? data.evaluatorRole : undefined,
          confidenceLevel: data.confidenceLevel,
          manualOverrideNote:
            typeof data.manualOverrideNote === 'string'
              ? data.manualOverrideNote
              : undefined,
          driveMatrixLogged:
            data.driveMatrixLogged !== undefined
              ? Boolean(data.driveMatrixLogged)
              : undefined,
          driveExcelUploaded:
            data.driveExcelUploaded !== undefined
              ? Boolean(data.driveExcelUploaded)
              : undefined,
          drivePdfSignedUploaded:
            data.drivePdfSignedUploaded !== undefined
              ? Boolean(data.drivePdfSignedUploaded)
              : undefined,
          createdByUid:
            typeof data.createdByUid === 'string' ? data.createdByUid : undefined,
          updatedByUid:
            typeof data.updatedByUid === 'string' ? data.updatedByUid : undefined,
          updatedByName:
            typeof data.updatedByName === 'string' ? data.updatedByName : undefined,
          createdAt: String(data.createdAtIso || new Date().toISOString()),
          updatedAt: String(data.updatedAtIso || new Date().toISOString()),
        };
      });
      callbacks.onCandidates(records);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, candidatesPath);
      } catch (e) {
        callbacks.onError?.(e as Error);
      }
    }
  );

  const unsubCorroborations = onSnapshot(
    query(
      collection(db, 'centers', centerId, 'corroborations'),
      orderBy('createdAt', 'desc'),
      limit(150)
    ),
    (snap) => {
      const logs: CorroborationLogEntry[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          entityName: String(data.entityName || ''),
          entityType: String(data.entityType || ''),
          candidateName:
            typeof data.candidateName === 'string' ? data.candidateName : undefined,
          candidateId:
            typeof data.candidateId === 'string' ? data.candidateId : undefined,
          documentContext:
            typeof data.documentContext === 'string'
              ? data.documentContext
              : undefined,
          channel: data.channel,
          outcome: data.outcome,
          contactedPerson: String(data.contactedPerson || ''),
          notes: String(data.notes || ''),
          loggedAt: String(data.loggedAt || new Date().toISOString()),
        };
      });
      callbacks.onCorroborations(logs);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, corroborationsPath);
      } catch (e) {
        callbacks.onError?.(e as Error);
      }
    }
  );

  const unsubProfiles = onSnapshot(
    query(
      collection(db, 'centers', centerId, 'profiles'),
      orderBy('updatedAt', 'desc'),
      limit(100)
    ),
    (snap) => {
      const profiles: NeedProfileTemplate[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          needCode: String(data.needCode || ''),
          title: String(data.title || ''),
          programLevel: data.programLevel,
          contractModality: data.contractModality,
          baseRate: String(data.baseRate || ''),
          profileText: String(data.profileText || ''),
          curriculumFileName:
            typeof data.curriculumFileName === 'string'
              ? data.curriculumFileName
              : undefined,
          programCode:
            typeof data.programCode === 'string' ? data.programCode : undefined,
          updatedBy:
            typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
          createdByUid:
            typeof data.createdByUid === 'string' ? data.createdByUid : undefined,
          updatedAt: String(data.updatedAtIso || new Date().toISOString()),
        };
      });
      callbacks.onProfiles(profiles);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, profilesPath);
      } catch (e) {
        callbacks.onError?.(e as Error);
      }
    }
  );

  const unsubMembers = onSnapshot(
    query(
      collection(db, 'centers', centerId, 'members'),
      limit(60)
    ),
    (snap) => {
      const members: CenterMemberSummary[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          uid: String(data.uid || d.id),
          displayName: String(data.displayName || 'Evaluador SENA'),
          evaluatorRole: String(data.evaluatorRole || 'Evaluador designado'),
          role: data.role === 'admin' ? 'admin' : 'evaluator',
        };
      });
      callbacks.onMembers(members);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, membersPath);
      } catch (e) {
        callbacks.onError?.(e as Error);
      }
    }
  );

  return () => {
    unsubCandidates();
    unsubCorroborations();
    unsubProfiles();
    unsubMembers();
  };
}

export async function upsertCloudCandidate(
  record: CommitteeCandidateRecord,
  user: User,
  evaluatorIdentity: EvaluatorIdentity,
  centerId = DEFAULT_CENTER_ID
): Promise<void> {
  const docId = sanitizeFirestoreId(record.id, 'cand');
  const uid = sanitizeFirestoreId(user.uid, 'user');
  const docPath = `centers/${centerId}/candidates/${docId}`;
  const docRef = doc(db, 'centers', centerId, 'candidates', docId);
  const nowIso = new Date().toISOString();

  const updatedByName = clip(
    evaluatorIdentity.name || user.displayName || 'Evaluador SENA',
    120
  );

  const sharedFields = stripUndefined({
    needCode: clipNonEmpty(record.needCode, 80, 'SIN-CODIGO'),
    programLevel: record.programLevel || 'tecnologo',
    contractModality: record.contractModality || 'periodo_fijo_160',
    apeStatus: record.apeStatus || 'Para verificación HV',
    concept: record.concept || 'PENDIENTE',
    rejectionCausalCode: record.rejectionCausalCode || 'NINGUNA',
    rejectionCausal: clip(record.rejectionCausal, 1200),
    priorityTier: record.priorityTier || 'G3_CRITERIOS_OBJETIVOS',
    constitutionalProtection2026: Boolean(record.constitutionalProtection2026),
    learningCurveOver10Years: Boolean(record.learningCurveOver10Years),
    senaExperienceYears: safeNum(record.senaExperienceYears, 0),
    senaExperienceMonths:
      record.senaExperienceMonths !== undefined
        ? safeNum(record.senaExperienceMonths, 0)
        : undefined,
    senaExperienceDays:
      record.senaExperienceDays !== undefined
        ? safeNum(record.senaExperienceDays, 0)
        : undefined,
    totalTeachingMonths: safeNum(record.totalTeachingMonths, 0),
    totalProfessionalMonths: safeNum(record.totalProfessionalMonths, 0),
    technologicalCompliant: Boolean(record.technologicalCompliant),
    priorityTieBreakNote: clip(record.priorityTieBreakNote, 1000),
    revisionCorrectCount:
      record.revisionCorrectCount !== undefined
        ? safeNum(record.revisionCorrectCount, 0)
        : undefined,
    revisionObservationCount:
      record.revisionObservationCount !== undefined
        ? safeNum(record.revisionObservationCount, 0)
        : undefined,
    revisionMissingCount:
      record.revisionMissingCount !== undefined
        ? safeNum(record.revisionMissingCount, 0)
        : undefined,
    identityVerified:
      record.identityVerified !== undefined
        ? Boolean(record.identityVerified)
        : undefined,
    preselectedAt: record.preselectedAt ? clip(record.preselectedAt, 64) : undefined,
    reNotificationCount:
      record.reNotificationCount !== undefined
        ? safeNum(record.reNotificationCount, 0)
        : undefined,
    reNotificationReason: record.reNotificationReason
      ? clip(record.reNotificationReason, 600)
      : undefined,
    evaluatorName: record.evaluatorName
      ? clip(record.evaluatorName, 120)
      : updatedByName || undefined,
    evaluatorRole: record.evaluatorRole
      ? clip(record.evaluatorRole, 80)
      : clip(evaluatorIdentity.role, 80) || undefined,
    confidenceLevel: record.confidenceLevel,
    manualOverrideNote: record.manualOverrideNote
      ? clip(record.manualOverrideNote, 1000)
      : undefined,
    driveMatrixLogged:
      record.driveMatrixLogged !== undefined
        ? Boolean(record.driveMatrixLogged)
        : undefined,
    driveExcelUploaded:
      record.driveExcelUploaded !== undefined
        ? Boolean(record.driveExcelUploaded)
        : undefined,
    drivePdfSignedUploaded:
      record.drivePdfSignedUploaded !== undefined
        ? Boolean(record.drivePdfSignedUploaded)
        : undefined,
    updatedByUid: uid,
    updatedByName: updatedByName || undefined,
    updatedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  });

  try {
    const existingSnap = await getDoc(docRef);
    if (!existingSnap.exists()) {
      await setDoc(
        docRef,
        stripUndefined({
          id: docId,
          candidateName: clipNonEmpty(
            record.candidateName,
            160,
            'Aspirante sin nombre'
          ),
          candidateId: clip(record.candidateId, 60),
          createdByUid: uid,
          createdAtIso: clipNonEmpty(record.createdAt, 64, nowIso),
          createdAt: serverTimestamp(),
          ...sharedFields,
        })
      );
    } else {
      const existingData = existingSnap.data();
      const isCreatorOrAdmin =
        existingData.createdByUid === uid ||
        (user.emailVerified && user.email === BOOTSTRAPPED_ADMIN_EMAIL);

      if (isCreatorOrAdmin) {
        await updateDoc(
          docRef,
          stripUndefined({
            candidateName: clipNonEmpty(
              record.candidateName,
              160,
              existingData.candidateName || 'Aspirante sin nombre'
            ),
            candidateId: clip(record.candidateId, 60),
            ...sharedFields,
          })
        );
      } else {
        await updateDoc(docRef, sharedFields);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function deleteCloudCandidate(
  id: string,
  centerId = DEFAULT_CENTER_ID
): Promise<void> {
  const docId = sanitizeFirestoreId(id, 'cand');
  const docPath = `centers/${centerId}/candidates/${docId}`;
  try {
    await deleteDoc(doc(db, 'centers', centerId, 'candidates', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function addCloudCorroboration(
  entry: CorroborationLogEntry,
  user: User,
  centerId = DEFAULT_CENTER_ID
): Promise<void> {
  const docId = sanitizeFirestoreId(entry.id, 'corr');
  const uid = sanitizeFirestoreId(user.uid, 'user');
  const docPath = `centers/${centerId}/corroborations/${docId}`;
  try {
    await setDoc(
      doc(db, 'centers', centerId, 'corroborations', docId),
      stripUndefined({
        id: docId,
        entityName: clipNonEmpty(entry.entityName, 180, 'Entidad emisora'),
        entityType: clip(entry.entityType, 80),
        candidateName: entry.candidateName
          ? clip(entry.candidateName, 160)
          : undefined,
        candidateId: entry.candidateId ? clip(entry.candidateId, 60) : undefined,
        documentContext: entry.documentContext
          ? clip(entry.documentContext, 300)
          : undefined,
        channel: entry.channel,
        outcome: entry.outcome,
        contactedPerson: clip(entry.contactedPerson, 140),
        notes: clip(entry.notes, 1200),
        loggedAt: clipNonEmpty(entry.loggedAt, 64, new Date().toISOString()),
        createdByUid: uid,
        createdAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function deleteCloudCorroboration(
  id: string,
  centerId = DEFAULT_CENTER_ID
): Promise<void> {
  const docId = sanitizeFirestoreId(id, 'corr');
  const docPath = `centers/${centerId}/corroborations/${docId}`;
  try {
    await deleteDoc(doc(db, 'centers', centerId, 'corroborations', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function upsertCloudProfile(
  profile: NeedProfileTemplate,
  user: User,
  evaluatorIdentity: EvaluatorIdentity,
  centerId = DEFAULT_CENTER_ID
): Promise<void> {
  const docId = sanitizeFirestoreId(profile.id, 'prof');
  const uid = sanitizeFirestoreId(user.uid, 'user');
  const docPath = `centers/${centerId}/profiles/${docId}`;
  const docRef = doc(db, 'centers', centerId, 'profiles', docId);
  const nowIso = new Date().toISOString();

  const updatedBy = clip(
    profile.updatedBy || evaluatorIdentity.name || user.displayName || 'Evaluador SENA',
    120
  );

  const mutableFields = stripUndefined({
    needCode: clipNonEmpty(profile.needCode, 80, 'SIN-CODIGO'),
    title: clipNonEmpty(profile.title, 180, 'Perfil sin título'),
    programLevel: profile.programLevel || 'tecnologo',
    contractModality: profile.contractModality || 'periodo_fijo_160',
    baseRate: clip(profile.baseRate, 40),
    profileText: clipNonEmpty(profile.profileText, 12000, 'Perfil técnico SENA'),
    curriculumFileName: clip(profile.curriculumFileName, 200) || undefined,
    programCode: clip(profile.programCode, 80) || undefined,
    updatedBy: updatedBy || undefined,
    updatedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  });

  try {
    const existingSnap = await getDoc(docRef);
    if (!existingSnap.exists()) {
      await setDoc(
        docRef,
        stripUndefined({
          id: docId,
          createdByUid: uid,
          createdAt: serverTimestamp(),
          ...mutableFields,
        })
      );
    } else {
      await updateDoc(docRef, mutableFields);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function deleteCloudProfile(
  id: string,
  centerId = DEFAULT_CENTER_ID
): Promise<void> {
  const docId = sanitizeFirestoreId(id, 'prof');
  const docPath = `centers/${centerId}/profiles/${docId}`;
  try {
    await deleteDoc(doc(db, 'centers', centerId, 'profiles', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
