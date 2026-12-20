import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, CloudOff, LogIn, LogOut, Moon, Sun } from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { IdoneidadView } from './components/IdoneidadView';
import { RevisionView } from './components/RevisionView';
import { PreseleccionView } from './components/PreseleccionView';
import { NormativaCenterView } from './components/NormativaCenterView';
import { GuiaUsoView } from './components/GuiaUsoView';
import { EntityContactModal } from './components/EntityContactModal';
import { lookupIssuingEntityContact } from './services/geminiService';
import {
  addCloudCorroboration,
  auth,
  clearWorkspaceAccessToken,
  connectGoogleSheetsWithPopup,
  DEFAULT_CENTER_ID,
  deleteCloudCandidate,
  deleteCloudCorroboration,
  deleteCloudProfile,
  ensureCenterWorkspaceAndMembership,
  getWorkspaceAccessToken,
  sanitizeFirestoreId,
  signInWithGoogleEvaluator,
  signOutEvaluator,
  subscribeCenterWorkspace,
  upsertCloudCandidate,
  upsertCloudProfile,
} from './services/firebase';
import {
  loadCommitteeRecords,
  loadCorroborationLogs,
  loadEvaluatorIdentity,
  loadNeedProfiles,
  mergeCommitteeRecords,
  mergeCorroborationLogs,
  mergeNeedProfiles,
  saveCommitteeRecords,
  saveCorroborationLogs,
  saveEvaluatorIdentity,
  saveNeedProfiles,
} from './utils/committeeStorage';
import type {
  CenterMemberSummary,
  CommitteeCandidateRecord,
  CorroborationLogEntry,
  EntityContactLookupResult,
  EvaluatorIdentity,
  IssuingEntityType,
  NeedProfileTemplate,
} from './types';

type ActiveTab = 'idoneidad' | 'revision' | 'preseleccion' | 'normativa' | 'guia';

interface ActiveEntityModalState {
  isOpen: boolean;
  entityName: string;
  entityType?: string;
  documentContext?: string;
  candidateName?: string;
  candidateId?: string;
  isLoading: boolean;
  error: string | null;
  result: EntityContactLookupResult | null;
}

const normalizeKey = (value?: string) => (value || '').trim().toLowerCase();

function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('idoneidad');
  const [micrositeCheckNonce, setMicrositeCheckNonce] = useState(0);

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('instrusena-theme-v2');
      if (saved === 'light') return false;
      if (saved === 'dark') return true;
    } catch {
      // Ignore storage errors
    }
    return true;
  });

  // Local fallback data
  const [localRecords, setLocalRecords] = useState<CommitteeCandidateRecord[]>(
    () => loadCommitteeRecords()
  );
  const [localLogs, setLocalLogs] = useState<CorroborationLogEntry[]>(() =>
    loadCorroborationLogs()
  );
  const [localProfiles, setLocalProfiles] = useState<NeedProfileTemplate[]>(
    () => loadNeedProfiles()
  );

  // Firebase Auth & Shared Cloud Workspace State
  const [authReady, setAuthReady] = useState(false);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [cloudConnected, setCloudConnected] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isConnectingSheets, setIsConnectingSheets] = useState(false);
  const [workspaceAccessToken, setWorkspaceAccessToken] = useState<string | null>(
    () => getWorkspaceAccessToken()
  );
  const [isSyncingLocal, setIsSyncingLocal] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudRecords, setCloudRecords] = useState<CommitteeCandidateRecord[]>([]);
  const [cloudLogs, setCloudLogs] = useState<CorroborationLogEntry[]>([]);
  const [cloudProfiles, setCloudProfiles] = useState<NeedProfileTemplate[]>([]);
  const [centerMembers, setCenterMembers] = useState<CenterMemberSummary[]>([]);

  const [evaluatorIdentity, setEvaluatorIdentity] = useState<EvaluatorIdentity>(
    () => loadEvaluatorIdentity()
  );

  const [contactCache, setContactCache] = useState<
    Record<string, EntityContactLookupResult>
  >({});

  const [entityModal, setEntityModal] = useState<ActiveEntityModalState>({
    isOpen: false,
    entityName: '',
    entityType: undefined,
    documentContext: undefined,
    candidateName: undefined,
    candidateId: undefined,
    isLoading: false,
    error: null,
    result: null,
  });

  // Debounce timers for rapid inline edits so Firestore never receives per-keystroke writes
  const cloudWriteTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    return () => {
      (Object.values(cloudWriteTimersRef.current) as number[]).forEach((t) =>
        window.clearTimeout(t)
      );
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDarkMode);
    try {
      localStorage.setItem('instrusena-theme-v2', isDarkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [isDarkMode]);

  useEffect(() => {
    saveCommitteeRecords(localRecords);
  }, [localRecords]);

  useEffect(() => {
    saveCorroborationLogs(localLogs);
  }, [localLogs]);

  useEffect(() => {
    saveNeedProfiles(localProfiles);
  }, [localProfiles]);

  useEffect(() => {
    saveEvaluatorIdentity(evaluatorIdentity);
  }, [evaluatorIdentity]);

  // Subscribe to Firebase Authentication state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCloudUser(user);
      setAuthReady(true);
      if (user?.displayName) {
        setEvaluatorIdentity((prev) =>
          prev.name.trim() ? prev : { ...prev, name: user.displayName || '' }
        );
      }
      if (!user) {
        clearWorkspaceAccessToken();
        setWorkspaceAccessToken(null);
        setCloudConnected(false);
        setCloudRecords([]);
        setCloudLogs([]);
        setCloudProfiles([]);
        setCenterMembers([]);
      }
    });
    return unsubscribe;
  }, []);

  // Join shared Center workspace & attach bounded real-time Firestore listeners once signed in
  const cloudUid = cloudUser?.uid || null;
  useEffect(() => {
    if (!authReady || !cloudUser || !cloudUid) return;

    let cancelled = false;
    let unsubWorkspace: (() => void) | null = null;

    const connect = async () => {
      setCloudError(null);
      try {
        await ensureCenterWorkspaceAndMembership(
          cloudUser,
          evaluatorIdentity,
          DEFAULT_CENTER_ID
        );
        if (cancelled) return;

        unsubWorkspace = subscribeCenterWorkspace(DEFAULT_CENTER_ID, {
          onCandidates: (records) => {
            setCloudRecords(records);
            setCloudConnected(true);
          },
          onCorroborations: (logs) => setCloudLogs(logs),
          onProfiles: (profiles) => setCloudProfiles(profiles),
          onMembers: (members) => setCenterMembers(members),
          onError: (err) => {
            setCloudError(
              err.message.includes('Quota exceeded')
                ? 'Se alcanzó el límite diario gratuito de lecturas/escrituras de Firebase (se reinicia a medianoche hora Pacífico).'
                : 'Error de sincronización en la matriz compartida. Verifica tu conexión e intenta nuevamente.'
            );
          },
        });
      } catch (err: any) {
        if (!cancelled) {
          setCloudConnected(false);
          setCloudError(
            err?.message?.includes('Quota exceeded')
              ? 'Se alcanzó la cuota diaria gratuita de Firebase Firestore.'
              : 'No se pudo conectar al espacio compartido del Centro. Puedes continuar trabajando en modo local.'
          );
        }
      }
    };

    void connect();

    return () => {
      cancelled = true;
      unsubWorkspace?.();
    };
    // Deliberately keyed on primitive authReady + cloudUid to prevent listener churn
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, cloudUid]);

  // Active data shown in UI: live shared cloud records when connected, otherwise local
  const committeeRecords = cloudConnected ? cloudRecords : localRecords;
  const corroborationLogs = cloudConnected ? cloudLogs : localLogs;
  const needProfiles = useMemo(
    () =>
      cloudConnected
        ? mergeNeedProfiles(localProfiles, cloudProfiles)
        : localProfiles,
    [cloudConnected, localProfiles, cloudProfiles]
  );

  // Count local-only records not yet present in cloud so evaluator can upload them with 1 click
  const unsyncedLocalCount = useMemo(() => {
    if (!cloudConnected) return 0;
    const cloudIds = new Set(cloudRecords.map((r) => r.id));
    const cloudDocs = new Set(
      cloudRecords
        .filter((r) => r.candidateId.trim())
        .map((r) => `${normalizeKey(r.candidateId)}::${normalizeKey(r.needCode)}`)
    );
    const unsyncedRecs = localRecords.filter((r) => {
      if (cloudIds.has(r.id)) return false;
      const key = `${normalizeKey(r.candidateId)}::${normalizeKey(r.needCode)}`;
      return !(r.candidateId.trim() && cloudDocs.has(key));
    }).length;
    const cloudProfileIds = new Set(cloudProfiles.map((p) => p.id));
    const unsyncedProfs = localProfiles.filter(
      (p) => !cloudProfileIds.has(p.id)
    ).length;
    return unsyncedRecs + unsyncedProfs;
  }, [cloudConnected, cloudRecords, localRecords, cloudProfiles, localProfiles]);

  const handleSignInCloud = async () => {
    setCloudError(null);
    setIsSigningIn(true);
    try {
      const { accessToken } = await signInWithGoogleEvaluator();
      if (accessToken) {
        setWorkspaceAccessToken(accessToken);
      }
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        setCloudError(
          'No se pudo iniciar sesión con Google. Verifica que las ventanas emergentes estén permitidas.'
        );
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleConnectGoogleSheets = async () => {
    setCloudError(null);
    setIsConnectingSheets(true);
    try {
      const { accessToken } = await connectGoogleSheetsWithPopup();
      setWorkspaceAccessToken(accessToken);
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        setCloudError(
          err?.message ||
            'No se pudo autorizar Google Sheets. Verifica que las ventanas emergentes estén permitidas.'
        );
      }
    } finally {
      setIsConnectingSheets(false);
    }
  };

  const handleWorkspaceTokenExpired = useCallback(() => {
    clearWorkspaceAccessToken();
    setWorkspaceAccessToken(null);
  }, []);

  const handleSignOutCloud = async () => {
    setCloudError(null);
    clearWorkspaceAccessToken();
    setWorkspaceAccessToken(null);
    await signOutEvaluator();
  };

  const scheduleCloudCandidateWrite = useCallback(
    (record: CommitteeCandidateRecord, debounceMs = 0) => {
      if (!cloudUser || !cloudConnected) return;
      const key = `cand:${record.id}`;
      if (cloudWriteTimersRef.current[key]) {
        window.clearTimeout(cloudWriteTimersRef.current[key]);
      }
      const runWrite = () => {
        delete cloudWriteTimersRef.current[key];
        void upsertCloudCandidate(
          record,
          cloudUser,
          evaluatorIdentity,
          DEFAULT_CENTER_ID
        ).catch((err) => {
          setCloudError(
            String(err?.message || '').includes('permission')
              ? 'No se pudo actualizar el registro en la nube (un registro en estado Contratado solo puede ser modificado por el coordinador administrador).'
              : 'Error al guardar el registro en la matriz compartida.'
          );
        });
      };
      if (debounceMs > 0) {
        cloudWriteTimersRef.current[key] = window.setTimeout(
          runWrite,
          debounceMs
        );
      } else {
        runWrite();
      }
    },
    [cloudUser, cloudConnected, evaluatorIdentity]
  );

  const handleUploadLocalToCloud = async () => {
    if (!cloudUser || !cloudConnected) return;
    setIsSyncingLocal(true);
    setCloudError(null);
    try {
      const cloudIds = new Set(cloudRecords.map((r) => r.id));
      for (const rec of localRecords) {
        if (!cloudIds.has(rec.id)) {
          await upsertCloudCandidate(
            rec,
            cloudUser,
            evaluatorIdentity,
            DEFAULT_CENTER_ID
          );
        }
      }
      const cloudLogIds = new Set(cloudLogs.map((l) => l.id));
      for (const log of localLogs) {
        if (!cloudLogIds.has(log.id)) {
          await addCloudCorroboration(log, cloudUser, DEFAULT_CENTER_ID);
        }
      }
      const cloudProfileIds = new Set(cloudProfiles.map((p) => p.id));
      for (const prof of localProfiles) {
        if (!cloudProfileIds.has(prof.id)) {
          await upsertCloudProfile(
            prof,
            cloudUser,
            evaluatorIdentity,
            DEFAULT_CENTER_ID
          );
        }
      }
    } catch {
      setCloudError('Ocurrió un error al migrar algunos registros locales a la nube.');
    } finally {
      setIsSyncingLocal(false);
    }
  };

  const handleUpsertCommitteeRecord = (
    record: CommitteeCandidateRecord,
    options?: { debounce?: boolean }
  ) => {
    const sourceList = cloudConnected ? cloudRecords : localRecords;
    const nowIso = new Date().toISOString();
    const safeId = sanitizeFirestoreId(record.id, 'cand');

    const byId = sourceList.find((item) => item.id === safeId || item.id === record.id);
    const normDoc = normalizeKey(record.candidateId);
    const normNeed = normalizeKey(record.needCode);
    const byDoc =
      !byId && normDoc
        ? sourceList.find(
            (item) =>
              normalizeKey(item.candidateId) === normDoc &&
              (!normNeed ||
                normalizeKey(item.needCode) === normNeed ||
                normalizeKey(item.needCode) === 'sin-codigo')
          )
        : undefined;

    const target = byId || byDoc;
    const finalRecord: CommitteeCandidateRecord = target
      ? {
          ...target,
          ...record,
          id: target.id,
          createdAt: target.createdAt,
          needCode:
            record.needCode && normalizeKey(record.needCode) !== 'sin-codigo'
              ? record.needCode
              : target.needCode,
          revisionCorrectCount:
            record.revisionCorrectCount ?? target.revisionCorrectCount,
          revisionObservationCount:
            record.revisionObservationCount ?? target.revisionObservationCount,
          revisionMissingCount:
            record.revisionMissingCount ?? target.revisionMissingCount,
          identityVerified: record.identityVerified ?? target.identityVerified,
          preselectedAt:
            record.apeStatus === 'CUMPLE' || record.apeStatus === 'NO CUMPLE'
              ? undefined
              : record.preselectedAt ?? target.preselectedAt,
          reNotificationCount:
            record.reNotificationCount ?? target.reNotificationCount,
          reNotificationReason:
            record.reNotificationReason ?? target.reNotificationReason,
          updatedAt: nowIso,
        }
      : {
          ...record,
          id: safeId,
          createdAt: record.createdAt || nowIso,
          updatedAt: nowIso,
        };

    // Optimistic local state update
    setLocalRecords((prev) => {
      const idx = prev.findIndex((item) => item.id === finalRecord.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = finalRecord;
        return next;
      }
      return [finalRecord, ...prev];
    });

    if (cloudConnected) {
      setCloudRecords((prev) => {
        const idx = prev.findIndex((item) => item.id === finalRecord.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = finalRecord;
          return next;
        }
        return [finalRecord, ...prev];
      });
      scheduleCloudCandidateWrite(finalRecord, options?.debounce ? 1200 : 0);
    }
  };

  const handleSaveRevisionToPreseleccion = (payload: {
    candidateName: string;
    candidateId: string;
    correctCount: number;
    observationCount: number;
    missingCount: number;
    identityVerified: boolean;
  }) => {
    const now = new Date().toISOString();
    const sourceList = cloudConnected ? cloudRecords : localRecords;
    const normDoc = normalizeKey(payload.candidateId);
    const normName = normalizeKey(payload.candidateName);

    const existing = sourceList.find((item) => {
      if (normDoc && normalizeKey(item.candidateId) === normDoc) return true;
      if (!normDoc && normName && normalizeKey(item.candidateName) === normName) {
        return true;
      }
      return false;
    });

    if (existing) {
      handleUpsertCommitteeRecord({
        ...existing,
        candidateName: existing.candidateName || payload.candidateName,
        candidateId: existing.candidateId || payload.candidateId,
        revisionCorrectCount: payload.correctCount,
        revisionObservationCount: payload.observationCount,
        revisionMissingCount: payload.missingCount,
        identityVerified: payload.identityVerified,
        updatedAt: now,
      });
      return;
    }

    const newRecord: CommitteeCandidateRecord = {
      id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      needCode: 'SIN-CODIGO',
      candidateName: payload.candidateName || 'Aspirante sin nombre',
      candidateId: payload.candidateId || 'Sin documento',
      programLevel: 'tecnologo',
      contractModality: 'periodo_fijo_160',
      apeStatus: 'Para verificación HV',
      concept: 'PENDIENTE',
      rejectionCausalCode: 'NINGUNA',
      rejectionCausal: '',
      priorityTier: 'G3_CRITERIOS_OBJETIVOS',
      constitutionalProtection2026: false,
      learningCurveOver10Years: false,
      senaExperienceYears: 0,
      totalTeachingMonths: 0,
      totalProfessionalMonths: 0,
      technologicalCompliant: true,
      priorityTieBreakNote:
        'Vinculado desde Revisión Documental (pendiente dictamen de Idoneidad).',
      revisionCorrectCount: payload.correctCount,
      revisionObservationCount: payload.observationCount,
      revisionMissingCount: payload.missingCount,
      identityVerified: payload.identityVerified,
      createdAt: now,
      updatedAt: now,
    };

    handleUpsertCommitteeRecord(newRecord);
  };

  const handleDeleteCommitteeRecord = (id: string) => {
    setLocalRecords((prev) => prev.filter((item) => item.id !== id));
    if (cloudConnected && cloudUser) {
      void deleteCloudCandidate(id, DEFAULT_CENTER_ID).catch(() => {
        setCloudError(
          'Solo el evaluador que creó este registro o el coordinador administrador puede eliminarlo de la matriz compartida.'
        );
      });
    }
  };

  const handleAddCorroborationLog = (
    entry: Omit<CorroborationLogEntry, 'id' | 'loggedAt'>
  ) => {
    const newEntry: CorroborationLogEntry = {
      ...entry,
      id: `corr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      loggedAt: new Date().toISOString(),
    };
    setLocalLogs((prev) => [newEntry, ...prev]);
    if (cloudConnected && cloudUser) {
      void addCloudCorroboration(newEntry, cloudUser, DEFAULT_CENTER_ID).catch(
        () => {
          setCloudError('Error al sincronizar el registro de corroboración.');
        }
      );
    }
  };

  const handleDeleteCorroborationLog = (id: string) => {
    setLocalLogs((prev) => prev.filter((item) => item.id !== id));
    if (cloudConnected && cloudUser) {
      void deleteCloudCorroboration(id, DEFAULT_CENTER_ID).catch(() => {
        setCloudError(
          'Solo el autor del registro o el coordinador administrador puede eliminar esta bitácora.'
        );
      });
    }
  };

  const handleUpsertNeedProfile = (profile: NeedProfileTemplate) => {
    const safeProfile: NeedProfileTemplate = {
      ...profile,
      id: sanitizeFirestoreId(profile.id, 'prof'),
      updatedAt: new Date().toISOString(),
      updatedBy:
        profile.updatedBy ||
        evaluatorIdentity.name ||
        cloudUser?.displayName ||
        'Evaluador SENA',
    };
    setLocalProfiles((prev) => {
      const idx = prev.findIndex((p) => p.id === safeProfile.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = safeProfile;
        return next;
      }
      return [safeProfile, ...prev];
    });
    if (cloudConnected && cloudUser) {
      void upsertCloudProfile(
        safeProfile,
        cloudUser,
        evaluatorIdentity,
        DEFAULT_CENTER_ID
      ).catch(() => {
        setCloudError('Error al sincronizar el perfil en la biblioteca compartida.');
      });
    }
  };

  const handleDeleteNeedProfile = (id: string) => {
    setLocalProfiles((prev) => prev.filter((p) => p.id !== id));
    if (cloudConnected && cloudUser) {
      void deleteCloudProfile(id, DEFAULT_CENTER_ID).catch(() => {
        setCloudError(
          'Solo el creador del perfil o el coordinador administrador puede eliminarlo de la biblioteca compartida.'
        );
      });
    }
  };

  const handleImportBackup = (
    incomingRecords: CommitteeCandidateRecord[],
    incomingLogs: CorroborationLogEntry[],
    mode: 'merge' | 'replace'
  ) => {
    if (mode === 'replace') {
      setLocalRecords(incomingRecords);
      setLocalLogs(incomingLogs);
    } else {
      setLocalRecords((prev) => mergeCommitteeRecords(prev, incomingRecords));
      setLocalLogs((prev) => mergeCorroborationLogs(prev, incomingLogs));
    }
    if (cloudConnected && cloudUser) {
      void (async () => {
        for (const rec of incomingRecords) {
          await upsertCloudCandidate(
            rec,
            cloudUser,
            evaluatorIdentity,
            DEFAULT_CENTER_ID
          );
        }
        for (const log of incomingLogs) {
          await addCloudCorroboration(log, cloudUser, DEFAULT_CENTER_ID);
        }
      })().catch(() => {
        setCloudError('Algunos registros del respaldo no pudieron subirse a la nube.');
      });
    }
  };

  const runEntityContactLookup = async (
    entityName: string,
    entityType?: IssuingEntityType | string,
    documentContext?: string,
    candidateName?: string,
    candidateId?: string,
    bypassCache = false
  ) => {
    const cacheKey = entityName.trim().toLowerCase();
    const cached = !bypassCache ? contactCache[cacheKey] : undefined;

    if (cached) {
      setEntityModal({
        isOpen: true,
        entityName,
        entityType,
        documentContext,
        candidateName,
        candidateId,
        isLoading: false,
        error: null,
        result: cached,
      });
      return;
    }

    setEntityModal({
      isOpen: true,
      entityName,
      entityType,
      documentContext,
      candidateName,
      candidateId,
      isLoading: true,
      error: null,
      result: null,
    });

    try {
      const lookupResult = await lookupIssuingEntityContact({
        entityName,
        entityType,
        documentContext,
      });
      setContactCache((prev) => ({ ...prev, [cacheKey]: lookupResult }));
      setEntityModal((prev) => ({
        ...prev,
        isLoading: false,
        error: null,
        result: lookupResult,
      }));
    } catch (err: any) {
      setEntityModal((prev) => ({
        ...prev,
        isLoading: false,
        error:
          err?.message ||
          'No se pudieron obtener los datos de contacto de la entidad.',
      }));
    }
  };

  const handleOpenEntityContact = (
    entityName: string,
    entityType?: IssuingEntityType | string,
    documentContext?: string,
    candidateName?: string,
    candidateId?: string
  ) => {
    void runEntityContactLookup(
      entityName,
      entityType,
      documentContext,
      candidateName,
      candidateId,
      false
    );
  };

  const handleOpenNormativaMonitor = () => {
    setActiveTab('normativa');
    setMicrositeCheckNonce((prev) => prev + 1);
  };

  return (
    <div className="min-h-screen w-full overflow-x-clip flex flex-col bg-[#F8FAFC] dark:bg-[#07131B] text-slate-900 dark:text-slate-100 transition-colors duration-200">
      {/* Top Bar — Strict 3-Zone Contract */}
      <header className="sticky top-0 z-40 w-full bg-white/95 dark:bg-[#07131B]/95 backdrop-blur-md border-b border-slate-200 dark:border-[#1B3447]">
        <div className="max-w-7xl w-full mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('idoneidad')}
            className="font-display text-base sm:text-lg font-bold tracking-tight text-[#00324D] dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            InstruSENA <span className="text-[#39A900]">2027</span>
          </button>

          {/* Zone 2: Concise Single-Line Navigation Links (5 Views) */}
          <nav
            aria-label="Navegación principal"
            className="flex-1 min-w-0 flex items-center justify-start lg:justify-center gap-3 sm:gap-5 overflow-x-auto custom-scrollbar"
          >
            {(
              [
                { id: 'idoneidad', label: 'Idoneidad' },
                { id: 'revision', label: 'Revisión' },
                {
                  id: 'preseleccion',
                  label:
                    committeeRecords.length > 0
                      ? `Preselección (${committeeRecords.length})`
                      : 'Preselección',
                },
                { id: 'normativa', label: 'Centro Normativo' },
                { id: 'guia', label: 'Guía de Uso' },
              ] as const
            ).map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer tabular-nums ${
                    active
                      ? 'text-[#00324D] dark:text-white font-semibold'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#39A900]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Cloud Sync + Theme Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            {cloudUser ? (
              <button
                type="button"
                onClick={handleSignOutCloud}
                title={`Conectado como ${cloudUser.displayName || cloudUser.email} — Clic para cerrar sesión`}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#39A900]/45 bg-[#39A900]/10 text-[#1E5C00] dark:text-[#C6F6A6] hover:bg-[#39A900]/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Cloud size={14} className="text-[#39A900]" />
                <span className="hidden md:inline max-w-[110px] truncate">
                  {cloudUser.displayName?.split(' ')[0] || 'Comité'}
                </span>
                <LogOut size={13} className="opacity-75" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignInCloud}
                disabled={isSigningIn}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isSigningIn ? (
                  <CloudOff size={14} />
                ) : (
                  <LogIn size={14} />
                )}
                <span className="hidden sm:inline">
                  {isSigningIn ? 'Conectando...' : 'Conectar Nube'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsDarkMode((prev) => !prev)}
              aria-label={
                isDarkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'
              }
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#1B3447] bg-slate-50 dark:bg-[#0C1E2B] text-slate-700 dark:text-slate-200 hover:border-[#39A900] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isDarkMode ? (
                <>
                  <Sun size={15} className="text-[#39A900]" />
                  <span className="hidden lg:inline">Modo Claro</span>
                </>
              ) : (
                <>
                  <Moon size={15} className="text-[#00324D]" />
                  <span className="hidden lg:inline">Modo Oscuro</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full min-w-0 mx-auto px-4 sm:px-6 py-8 sm:py-10">
        {activeTab === 'idoneidad' && (
          <IdoneidadView
            evaluatorIdentity={evaluatorIdentity}
            onChangeEvaluatorIdentity={setEvaluatorIdentity}
            corroborationLogs={corroborationLogs}
            needProfiles={needProfiles}
            cloudConnected={cloudConnected}
            cloudUserEmail={cloudUser?.email || null}
            workspaceAccessToken={workspaceAccessToken}
            isConnectingSheets={isConnectingSheets}
            onConnectGoogleSheets={handleConnectGoogleSheets}
            onWorkspaceTokenExpired={handleWorkspaceTokenExpired}
            onUpsertNeedProfile={handleUpsertNeedProfile}
            onDeleteNeedProfile={handleDeleteNeedProfile}
            onSaveToPreseleccion={(record) => handleUpsertCommitteeRecord(record)}
            onOpenEntityContact={handleOpenEntityContact}
          />
        )}
        {activeTab === 'revision' && (
          <RevisionView
            evaluatorIdentity={evaluatorIdentity}
            corroborationLogs={corroborationLogs}
            onSaveRevisionToPreseleccion={handleSaveRevisionToPreseleccion}
            onOpenEntityContact={handleOpenEntityContact}
          />
        )}
        {activeTab === 'preseleccion' && (
          <PreseleccionView
            records={committeeRecords}
            corroborationLogs={corroborationLogs}
            cloudUserEmail={cloudUser?.email || null}
            cloudUserName={cloudUser?.displayName || null}
            cloudConnected={cloudConnected}
            cloudError={cloudError}
            centerMembers={centerMembers}
            unsyncedLocalCount={unsyncedLocalCount}
            isSigningIn={isSigningIn}
            isSyncingLocal={isSyncingLocal}
            workspaceAccessToken={workspaceAccessToken}
            isConnectingSheets={isConnectingSheets}
            onConnectGoogleSheets={handleConnectGoogleSheets}
            onWorkspaceTokenExpired={handleWorkspaceTokenExpired}
            onSignInCloud={handleSignInCloud}
            onSignOutCloud={handleSignOutCloud}
            onUploadLocalToCloud={handleUploadLocalToCloud}
            onDismissCloudError={() => setCloudError(null)}
            onUpsertRecord={handleUpsertCommitteeRecord}
            onDeleteRecord={handleDeleteCommitteeRecord}
            onDeleteCorroborationLog={handleDeleteCorroborationLog}
            onImportBackup={handleImportBackup}
            onOpenNormativaMonitor={handleOpenNormativaMonitor}
          />
        )}
        {activeTab === 'normativa' && (
          <NormativaCenterView
            autoCheckMicrositeNonce={micrositeCheckNonce}
            onOpenEntityContact={handleOpenEntityContact}
          />
        )}
        {activeTab === 'guia' && (
          <GuiaUsoView onNavigateTab={(tab) => setActiveTab(tab)} />
        )}
      </main>

      {/* Institutional Footer */}
      <footer className="mt-auto border-t border-slate-200 dark:border-[#1B3447] bg-white dark:bg-[#07131B]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <p>
            SENA Regional Huila · Banco de Instructores Vigencia 2027 · Etapa
            Verificación y Preselección (09–20 dic 2026)
          </p>
          <p>
            Circular 3-2026-000216 (29/10/2026) · Términos y Condiciones de Uso
            APE
          </p>
        </div>
      </footer>

      {/* Focused Contact Lookup & Corroboration Log Modal for Issuing Entities */}
      <EntityContactModal
        isOpen={entityModal.isOpen}
        entityName={entityModal.entityName}
        entityType={entityModal.entityType}
        documentContext={entityModal.documentContext}
        candidateName={entityModal.candidateName}
        candidateId={entityModal.candidateId}
        isLoading={entityModal.isLoading}
        error={entityModal.error}
        result={entityModal.result}
        existingLogs={corroborationLogs}
        onLogCorroboration={handleAddCorroborationLog}
        onClose={() => setEntityModal((prev) => ({ ...prev, isOpen: false }))}
        onRetry={() =>
          void runEntityContactLookup(
            entityModal.entityName,
            entityModal.entityType,
            entityModal.documentContext,
            entityModal.candidateName,
            entityModal.candidateId,
            true
          )
        }
      />
    </div>
  );
}

export default App;
