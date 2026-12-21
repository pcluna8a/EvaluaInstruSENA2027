import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  BookMarked,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Cloud,
  Copy,
  Check,
  FileArchive,
  FileOutput,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Loader2,
  Pencil,
  PencilLine,
  PhoneCall,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  XCircle,
  AlertTriangle,
  ExternalLink,
  X,
} from 'lucide-react';
import {
  CONTRACT_MODALITIES_2027,
  NO_CUMPLE_CAUSALS_CATALOG,
  OFFICIAL_TITLE_VERIFICATION_PORTALS,
  PROGRAM_LEVEL_LABELS,
  PROGRAM_LEVEL_OPTIONS,
} from '../data/normativa2027';
import {
  buildIdoneidadDossierFingerprint,
  buildStatelessBatches,
  clearBatchCheckpoint,
  estimateBatchCount,
  evaluateCandidate2027,
  extractCurriculumProfilePdf,
  inspectSavedCheckpoint,
  isAbortError,
  type EvaluationProgressInfo,
} from '../services/geminiService';
import { deduplicateExperienceCollections } from '../utils/experienceDeduplicator';
import {
  calculateNetDuration,
  resolveQualifyingTitleCutoff,
} from '../utils/deterministicExperienceEngine';
import { generateSenaPdf } from '../utils/pdfGenerator';
import {
  clearIdoneidadDraft,
  loadIdoneidadDraft,
  saveIdoneidadDraft,
} from '../utils/committeeStorage';
import {
  analyzeDossierCapacity,
  detectProfileLevelMismatch,
  getPackageWeightStatus,
  OUT_OF_RANGE_SINGLE_FILE_BYTES,
  validateSelectedFiles,
  type FileQualityWarning,
} from '../utils/fileValidation';
import { optimizeFileLocally } from '../utils/localFileOptimizer';
import { expandZipAndClassifyFiles } from '../utils/zipExtractor';
import { ConfirmDialog } from './ConfirmDialog';
import { CandidateSheetExportModal } from './CandidateSheetExportModal';
import { DossierCapacityInspector } from './DossierCapacityInspector';
import {
  EvaluationProgressCard,
  type ProgressStage,
} from './EvaluationProgressCard';
import type {
  CandidateProfile,
  CommitteeCandidateRecord,
  CorroborationLogEntry,
  CurriculumExtractionResult,
  EvaluationResult,
  EvaluatorIdentity,
  FileCategory,
  IssuingEntityType,
  NeedProfileTemplate,
  PriorityTier2027,
  RejectionCausalCode,
  UploadedFileItem,
} from '../types';

interface IdoneidadViewProps {
  evaluatorIdentity: EvaluatorIdentity;
  onChangeEvaluatorIdentity: (next: EvaluatorIdentity) => void;
  corroborationLogs: CorroborationLogEntry[];
  needProfiles: NeedProfileTemplate[];
  cloudConnected?: boolean;
  cloudUserEmail?: string | null;
  workspaceAccessToken?: string | null;
  isConnectingSheets?: boolean;
  onConnectGoogleSheets?: () => Promise<void>;
  onWorkspaceTokenExpired?: () => void;
  onUpsertNeedProfile: (profile: NeedProfileTemplate) => void;
  onDeleteNeedProfile: (id: string) => void;
  onSaveToPreseleccion: (record: CommitteeCandidateRecord) => void;
  onOpenEntityContact: (
    entityName: string,
    entityType?: IssuingEntityType | string,
    documentContext?: string,
    candidateName?: string,
    candidateId?: string
  ) => void;
}

const SAMPLE_TECH_PROFILE = `Programa: Tecnólogo en Análisis y Desarrollo de Software (Centro de la Industria, la Empresa y los Servicios — Regional Huila).
Formación Académica Requerida: Título Profesional en Ingeniería de Sistemas, Ingeniería de Software o áreas afines del núcleo básico del conocimiento (Recuerde Circular 3-2026-000216 Lit. c: nivel tecnológico exige título superior al nivel formativo).
Experiencia Requerida: Mínimo 24 meses de experiencia relacionada, de los cuales al menos 12 meses correspondan a experiencia laboral en desarrollo de software y 12 meses en docencia o formación profesional integral.`;

const SAMPLE_COMPLEMENTARIA_PROFILE = `DISEÑO DE ACCIONES DE FORMACIÓN COMPLEMENTARIA — Código: 11220159 (Duración: 48 horas)
Programa: Inteligencia Artificial Generativa como Catalizador de la Productividad.

5. PERFIL TÉCNICO DEL INSTRUCTOR:
• Requisitos Académicos:
  - ALTERNATIVA 1: Título de Profesional Universitario en Núcleos Básicos de Conocimiento (NBC) de: Artes Plásticas, Visuales y Afines; o Ingeniería de Sistemas, Telemática y Afines. Tarjeta profesional en los casos que la profesión esté reglamentada.
  - ALTERNATIVA 2: Título de Tecnólogo en Núcleos Básicos de Conocimiento de: Artes Plásticas, Visuales y Afines; o Ingeniería de Sistemas, Telemática y Afines.
• Competencias mínimas: Habilidades pedagógicas, tecnológicas y de gestión; estrategias didácticas, herramientas digitales, comunicación efectiva y accesibilidad.
• Experiencia laboral y/o especialización:
  - ALTERNATIVA 1: 24 meses de experiencia (12 meses relacionada con el ejercicio de contenidos digitales + 12 meses de experiencia docente certificada por entidades legalmente reconocidas).
  - ALTERNATIVA 2: 30 meses de experiencia (18 meses relacionada con el ejercicio de contenidos digitales + 12 meses de experiencia docente certificada por entidades legalmente reconocidas).`;

const formatCOP = (value: number) =>
  new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(value);

const formatFileSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

interface StructuredReasoningBullet {
  label?: string;
  body: string;
}

interface StructuredReasoning {
  intro: string;
  bullets: StructuredReasoningBullet[];
  conclusion: string;
}

/**
 * Splits a technical evaluation reasoning string (whether newline-bulleted or
 * dense inline "A) ... B) ... C) ..." prose) into clean intro, bulleted aspects,
 * and closing conclusion for high-readability full-width rendering.
 */
const parseTechnicalReasoning = (raw?: string): StructuredReasoning => {
  if (!raw || !raw.trim()) {
    return { intro: '', bullets: [], conclusion: '' };
  }

  // Strip leaked internal schema field references like (technologicalLevelCheck.applicable = false)
  let text = raw
    .replace(/\s*\([a-zA-Z0-9_.]+\s*=\s*(?:true|false|null|["'][^"']*["'])\)/g, '')
    .replace(/\r\n/g, '\n')
    .trim();

  // Extract trailing conclusion sentence if present
  let conclusion = '';
  const conclusionRegex =
    /(?:^|\n|\.\s+)((?:Por lo anterior|En conclusión|Conclusión|En consecuencia)[\s\S]*)$/i;
  const conclMatch = text.match(conclusionRegex);
  if (conclMatch && conclMatch.index !== undefined) {
    const candidateConclusion = conclMatch[1].trim();
    if (candidateConclusion.length <= 360) {
      conclusion = candidateConclusion;
      text = text.slice(0, conclMatch.index).trim();
      if (text && !/[.:;!?]$/.test(text)) {
        text += '.';
      }
    }
  }

  const extractLabelAndBody = (segment: string): StructuredReasoningBullet => {
    const clean = segment
      .replace(/^(?:[•\-*]|(?:[A-F]|\d{1,2})[.)])\s*/i, '')
      .trim();
    const colonIdx = clean.indexOf(':');
    if (colonIdx > 2 && colonIdx <= 64) {
      const possibleLabel = clean.slice(0, colonIdx).trim();
      const rest = clean.slice(colonIdx + 1).trim();
      if (rest.length > 0 && !possibleLabel.includes('.')) {
        return { label: possibleLabel, body: rest };
      }
    }
    return { body: clean };
  };

  // Case 1: Already formatted with explicit newline bullets (•, -, *)
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const bulletLineCount = lines.filter((l) =>
    /^(?:[•\-*]|(?:[A-F]|\d{1,2})[.)])\s+/.test(l)
  ).length;

  if (bulletLineCount >= 2) {
    const introLines: string[] = [];
    const bullets: StructuredReasoningBullet[] = [];
    for (const line of lines) {
      if (/^(?:[•\-*]|(?:[A-F]|\d{1,2})[.)])\s+/.test(line)) {
        bullets.push(extractLabelAndBody(line));
      } else if (bullets.length === 0) {
        introLines.push(line);
      } else {
        bullets[bullets.length - 1].body = `${bullets[bullets.length - 1].body} ${line}`;
      }
    }
    return { intro: introLines.join(' '), bullets, conclusion };
  }

  // Case 2: Inline lettered sections ("A) Educación Formal: ... B) Experiencia Laboral: ... C) ...")
  const inlineLetterMatches = [...text.matchAll(/(?:^|\s)([A-F])\)\s+/g)];
  if (inlineLetterMatches.length >= 2) {
    const firstIdx = inlineLetterMatches[0].index ?? 0;
    const intro = text.slice(0, firstIdx).trim();
    const bullets: StructuredReasoningBullet[] = [];
    for (let i = 0; i < inlineLetterMatches.length; i++) {
      const start = inlineLetterMatches[i].index ?? 0;
      const end =
        i + 1 < inlineLetterMatches.length
          ? (inlineLetterMatches[i + 1].index ?? text.length)
          : text.length;
      const chunk = text.slice(start, end).trim();
      if (chunk) {
        bullets.push(extractLabelAndBody(chunk));
      }
    }
    return { intro, bullets, conclusion };
  }

  // Case 3: Inline numbered sections ("1) ... 2) ... 3) ...")
  const inlineNumMatches = [...text.matchAll(/(?:^|\s)(\d{1,2})\)\s+/g)];
  if (inlineNumMatches.length >= 2) {
    const firstIdx = inlineNumMatches[0].index ?? 0;
    const intro = text.slice(0, firstIdx).trim();
    const bullets: StructuredReasoningBullet[] = [];
    for (let i = 0; i < inlineNumMatches.length; i++) {
      const start = inlineNumMatches[i].index ?? 0;
      const end =
        i + 1 < inlineNumMatches.length
          ? (inlineNumMatches[i + 1].index ?? text.length)
          : text.length;
      const chunk = text.slice(start, end).trim();
      if (chunk) {
        bullets.push(extractLabelAndBody(chunk));
      }
    }
    return { intro, bullets, conclusion };
  }

  // Case 4: Multi-sentence dense paragraph -> break into clean readable bullets
  const sentences = text
    .split(/(?<=[.;])\s+(?=[A-ZÁÉÍÓÚÑ])/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length >= 3) {
    return {
      intro: sentences[0],
      bullets: sentences.slice(1).map((s) => extractLabelAndBody(s)),
      conclusion,
    };
  }

  return { intro: text, bullets: [], conclusion };
};

const DEFAULT_CANDIDATE: CandidateProfile = {
  name: '',
  documentId: '',
  needCode: '',
  programLevel: 'tecnologo',
  contractModality: 'periodo_fijo_160',
  baseRate: '',
  specialProtectionClaimed: false,
};

const EVALUATOR_ROLES = [
  'Evaluador designado',
  'Instructor evaluador',
  'Coordinador Académico',
  'Subdirector de Centro',
];

const IDONEIDAD_PROGRESS_STAGES: ProgressStage[] = [
  {
    label: 'Subiendo y verificando soportes',
    detail: 'Comprobando integridad, formato y deduplicación del expediente.',
    activatesAtSec: 0,
  },
  {
    label: 'Extrayendo títulos y certificaciones',
    detail: 'Leyendo fechas, entidades emisoras, NBC y citas documentales.',
    activatesAtSec: 3,
  },
  {
    label: 'Validando experiencia y reglas 2027',
    detail: 'Calculando meses netos sin traslapes, Circular 216 y prelación.',
    activatesAtSec: 9,
  },
];

export const IdoneidadView: React.FC<IdoneidadViewProps> = ({
  evaluatorIdentity,
  onChangeEvaluatorIdentity,
  corroborationLogs,
  needProfiles,
  cloudConnected = false,
  cloudUserEmail = null,
  workspaceAccessToken = null,
  isConnectingSheets = false,
  onConnectGoogleSheets,
  onWorkspaceTokenExpired,
  onUpsertNeedProfile,
  onDeleteNeedProfile,
  onSaveToPreseleccion,
  onOpenEntityContact,
}) => {
  const initialDraft = useMemo(() => loadIdoneidadDraft(), []);

  const [candidate, setCandidate] = useState<CandidateProfile>(() =>
    initialDraft?.candidate
      ? { ...DEFAULT_CANDIDATE, ...initialDraft.candidate }
      : DEFAULT_CANDIDATE
  );
  const [profileText, setProfileText] = useState<string>(
    () => initialDraft?.profileText || ''
  );
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(
    () => initialDraft?.savedAt || null
  );
  const [files, setFiles] = useState<UploadedFileItem[]>([]);
  const [rejectedFileNotices, setRejectedFileNotices] = useState<string[]>([]);
  const [fileQualityWarnings, setFileQualityWarnings] = useState<
    FileQualityWarning[]
  >([]);
  const [zipNotices, setZipNotices] = useState<string[]>([]);
  const [isUnpackingZip, setIsUnpackingZip] = useState(false);
  const [evaluationProgress, setEvaluationProgress] =
    useState<EvaluationProgressInfo | null>(null);
  const [checkpointRefreshTick, setCheckpointRefreshTick] = useState(0);

  // Quick Profile Library state
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [isProfileListOpen, setIsProfileListOpen] = useState(false);
  const [showSaveProfileBar, setShowSaveProfileBar] = useState(false);
  const [profileTitleInput, setProfileTitleInput] = useState('');
  const [curriculumExtraction, setCurriculumExtraction] =
    useState<CurriculumExtractionResult | null>(null);
  const [selectedCurriculumProfileIdx, setSelectedCurriculumProfileIdx] =
    useState(0);
  const [editCurriculumExtraction, setEditCurriculumExtraction] =
    useState<CurriculumExtractionResult | null>(null);
  const [editCurriculumProfileIdx, setEditCurriculumProfileIdx] = useState(0);
  const [editProgramLevel, setEditProgramLevel] = useState<
    CandidateProfile['programLevel'] | undefined
  >(undefined);
  const [isExtractingCurriculum, setIsExtractingCurriculum] = useState(false);
  const [curriculumExtractError, setCurriculumExtractError] = useState<
    string | null
  >(null);
  const curriculumAbortRef = useRef<AbortController | null>(null);
  const saveCurriculumInputRef = useRef<HTMLInputElement | null>(null);
  const editCurriculumInputRef = useRef<HTMLInputElement | null>(null);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [editProfileCode, setEditProfileCode] = useState('');
  const [editProfileTitle, setEditProfileTitle] = useState('');
  const [editProfileText, setEditProfileText] = useState('');
  const [editCurriculumFileName, setEditCurriculumFileName] = useState<
    string | undefined
  >(undefined);
  const [editProgramCode, setEditProgramCode] = useState<string | undefined>(
    undefined
  );
  const [confirmDeleteProfileId, setConfirmDeleteProfileId] = useState<
    string | null
  >(null);
  const [profileLibraryNotice, setProfileLibraryNotice] = useState<string | null>(
    null
  );

  // Optional HV APE declared text for cross-validation
  const [apeDeclaredSummary, setApeDeclaredSummary] = useState('');
  const [showApeCrossInput, setShowApeCrossInput] = useState(false);

  const [isEvaluating, setIsEvaluating] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [result, setResult] = useState<EvaluationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedCausal, setCopiedCausal] = useState(false);
  const [savedToBoard, setSavedToBoard] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const evaluationAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      evaluationAbortRef.current?.abort();
    };
  }, []);

  // Supervised manual override panel state
  const [showOverridePanel, setShowOverridePanel] = useState(false);
  const [overrideConcept, setOverrideConcept] = useState<'CUMPLE' | 'NO CUMPLE'>(
    'CUMPLE'
  );
  const [overrideCausalCode, setOverrideCausalCode] =
    useState<RejectionCausalCode>('C-01');
  const [overrideCausalText, setOverrideCausalText] = useState('');
  const [overrideTeachingMonths, setOverrideTeachingMonths] = useState('0');
  const [overrideProfessionalMonths, setOverrideProfessionalMonths] =
    useState('0');
  const [overrideSenaMonths, setOverrideSenaMonths] = useState('0');
  const [overrideSenaDays, setOverrideSenaDays] = useState('0');
  const [overrideJustification, setOverrideJustification] = useState('');
  const [overrideError, setOverrideError] = useState<string | null>(null);

  // Auto-save form draft to localStorage whenever candidate or profileText changes
  useEffect(() => {
    const hasContent = Boolean(
      candidate.name.trim() ||
        candidate.documentId.trim() ||
        candidate.needCode?.trim() ||
        candidate.baseRate.trim() ||
        profileText.trim()
    );
    if (!hasContent) {
      clearIdoneidadDraft();
      setDraftSavedAt(null);
      return;
    }
    const timer = window.setTimeout(() => {
      const savedAt = new Date().toISOString();
      saveIdoneidadDraft({ candidate, profileText, savedAt });
      setDraftSavedAt(savedAt);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [candidate, profileText]);

  const profileLevelMismatch = useMemo(
    () => detectProfileLevelMismatch(profileText, candidate.programLevel),
    [profileText, candidate.programLevel]
  );

  const selectedModality =
    CONTRACT_MODALITIES_2027.find((m) => m.id === candidate.contractModality) ||
    CONTRACT_MODALITIES_2027[0];

  const numericBaseRate = Number(candidate.baseRate.replace(/[^\d.]/g, ''));
  const previewFee =
    Number.isFinite(numericBaseRate) && numericBaseRate > 0
      ? selectedModality.percentage !== null
        ? Math.round((numericBaseRate * selectedModality.percentage) / 100)
        : numericBaseRate
      : null;

  const handleAddFiles = async (
    e: React.ChangeEvent<HTMLInputElement>,
    category: FileCategory,
    autoClassifyZip = false
  ) => {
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
        category,
        autoClassifyZip
      );

      if (expanded.zipSummaries.length > 0) {
        setZipNotices(expanded.zipSummaries);
      }

      const report = await validateSelectedFiles(
        expanded.items.map((item) => item.file),
        files
      );

      const allRejected = [...expanded.warnings, ...report.rejectedMessages];
      setRejectedFileNotices(allRejected);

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
        const categoryByFile = new Map<File, FileCategory>();
        for (const item of expanded.items) {
          categoryByFile.set(item.file, item.category);
        }
        const incoming: UploadedFileItem[] = report.acceptedFiles.map(
          (file, index) => ({
            id: `${Date.now()}-${index}-${file.name}`,
            file,
            category: categoryByFile.get(file) || category,
          })
        );
        setFiles((prev) => [...prev, ...incoming]);
      }
    } finally {
      if (hasZip) setIsUnpackingZip(false);
    }
  };

  const normalizeDisplayName = (value?: string) =>
    value ? value.normalize('NFC') : '';

  const handleApplySavedProfile = (profileId: string) => {
    setSelectedProfileId(profileId);
    setIsProfileListOpen(false);
    setConfirmDeleteProfileId(null);
    const tpl = needProfiles.find((p) => p.id === profileId);
    if (!tpl) return;
    setCandidate((prev) => ({
      ...prev,
      needCode: tpl.needCode,
      programLevel: tpl.programLevel,
      contractModality: tpl.contractModality,
      baseRate: tpl.baseRate || prev.baseRate,
    }));
    setProfileText(tpl.profileText);
    setCurriculumExtraction(null);
    setSelectedCurriculumProfileIdx(0);
    setCurriculumExtractError(null);
    const cleanPdfName = normalizeDisplayName(tpl.curriculumFileName);
    setProfileLibraryNotice(
      `Perfil "${tpl.needCode} — ${tpl.title}" cargado en el formulario${cleanPdfName ? ` (Estructura Curricular: ${cleanPdfName})` : ''}.`
    );
  };

  const handleStartEditSavedProfile = (tpl: NeedProfileTemplate) => {
    setShowSaveProfileBar(false);
    setConfirmDeleteProfileId(null);
    setEditingProfileId(tpl.id);
    setEditProfileCode(tpl.needCode);
    setEditProfileTitle(tpl.title);
    setEditProfileText(tpl.profileText);
    setEditProgramLevel(tpl.programLevel);
    setEditCurriculumFileName(
      tpl.curriculumFileName ? tpl.curriculumFileName.normalize('NFC') : undefined
    );
    setEditProgramCode(tpl.programCode);
    setEditCurriculumExtraction(null);
    setEditCurriculumProfileIdx(0);
    setCurriculumExtractError(null);
    setIsProfileListOpen(false);
    setProfileLibraryNotice(null);
  };

  const handleSelectCurriculumProfileOption = (
    idx: number,
    target: 'save' | 'edit'
  ) => {
    const extraction =
      target === 'save' ? curriculumExtraction : editCurriculumExtraction;
    const option = extraction?.instructorProfiles?.[idx];
    if (!option) return;
    if (target === 'save') {
      setSelectedCurriculumProfileIdx(idx);
      setProfileText(option.profileText);
    } else {
      setEditCurriculumProfileIdx(idx);
      setEditProfileText(option.profileText);
    }
  };

  const handleUploadCurriculumPdf = async (
    file: File | undefined,
    target: 'save' | 'edit'
  ) => {
    if (!file) return;
    const isPdf =
      file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) {
      setCurriculumExtractError(
        'Selecciona el documento PDF de la Estructura Curricular SENA (.pdf).'
      );
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setCurriculumExtractError(
        'El PDF de la Estructura Curricular supera 25 MB. Comprímelo antes de cargarlo.'
      );
      return;
    }

    curriculumAbortRef.current?.abort();
    const controller = new AbortController();
    curriculumAbortRef.current = controller;

    setCurriculumExtractError(null);
    setProfileLibraryNotice(null);
    setIsExtractingCurriculum(true);

    try {
      const extracted = await extractCurriculumProfilePdf(file, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      const normalizedExtracted: CurriculumExtractionResult = {
        ...extracted,
        curriculumFileName: normalizeDisplayName(extracted.curriculumFileName),
      };
      const primaryProfile = normalizedExtracted.instructorProfiles?.[0];
      const nextText =
        primaryProfile?.profileText || normalizedExtracted.profileText;
      const profilesCount = normalizedExtracted.instructorProfiles?.length || 1;

      if (target === 'save') {
        setCurriculumExtraction(normalizedExtracted);
        setSelectedCurriculumProfileIdx(0);
        setProfileText(nextText);
        setCandidate((prev) => ({
          ...prev,
          programLevel: normalizedExtracted.programLevel || prev.programLevel,
        }));
        setProfileTitleInput((prev) =>
          prev.trim() ? prev : normalizedExtracted.suggestedTitle
        );
        setProfileLibraryNotice(
          `Estructura Curricular "${normalizedExtracted.curriculumFileName}" leída: Nivel a orientar (ítem 1.7) = ${normalizedExtracted.programLevelLabel || PROGRAM_LEVEL_LABELS[normalizedExtracted.programLevel]}, y Perfil Técnico Principal del ítem 4.8 cargado (${profilesCount > 1 ? `${profilesCount} perfiles 4.8 detectados` : '4.8.1 y 4.8.2 Alt. 1 y 2'}). Revisa y haz clic en Guardar.`
        );
      } else {
        setEditCurriculumExtraction(normalizedExtracted);
        setEditCurriculumProfileIdx(0);
        setEditProfileText(nextText);
        setEditProgramLevel(normalizedExtracted.programLevel);
        setEditCurriculumFileName(normalizedExtracted.curriculumFileName);
        setEditProgramCode(normalizedExtracted.programCode || undefined);
        if (!editProfileTitle.trim()) {
          setEditProfileTitle(normalizedExtracted.suggestedTitle);
        }
        setProfileLibraryNotice(
          `Perfil actualizado desde "${normalizedExtracted.curriculumFileName}" (Nivel ítem 1.7: ${normalizedExtracted.programLevelLabel || PROGRAM_LEVEL_LABELS[normalizedExtracted.programLevel]} · Ítem 4.8.1 y 4.8.2 cargados). Haz clic en "Guardar cambios" para confirmar.`
        );
      }
    } catch (err: any) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setCurriculumExtractError(
        err?.message ||
          'No se pudo leer el PDF de Estructura Curricular. Intenta nuevamente.'
      );
    } finally {
      if (curriculumAbortRef.current === controller) {
        curriculumAbortRef.current = null;
        setIsExtractingCurriculum(false);
      }
    }
  };

  const handleCancelCurriculumExtraction = () => {
    curriculumAbortRef.current?.abort();
    curriculumAbortRef.current = null;
    setIsExtractingCurriculum(false);
  };

  const handleSaveEditedProfile = () => {
    if (!editingProfileId) return;
    const original = needProfiles.find((p) => p.id === editingProfileId);
    if (!original) return;

    const nextCode = editProfileCode.trim().toUpperCase();
    const nextTitle = editProfileTitle.trim();
    const nextText = editProfileText.trim();

    if (!nextCode) {
      setError('El Código de Necesidad no puede quedar vacío al editar.');
      return;
    }
    if (!nextTitle) {
      setError('El nombre corto del perfil no puede quedar vacío.');
      return;
    }
    if (nextText.length < 15) {
      setError('El texto del perfil curricular debe contener al menos 15 caracteres.');
      return;
    }

    const nextLevel = editProgramLevel ?? original.programLevel;
    const updated: NeedProfileTemplate = {
      ...original,
      needCode: nextCode,
      title: nextTitle,
      programLevel: nextLevel,
      profileText: nextText,
      curriculumFileName: normalizeDisplayName(
        editCurriculumFileName ?? original.curriculumFileName
      ) || undefined,
      programCode: editProgramCode ?? original.programCode,
      updatedBy: evaluatorIdentity.name.trim() || original.updatedBy,
      updatedAt: new Date().toISOString(),
    };

    onUpsertNeedProfile(updated);

    if (selectedProfileId === original.id) {
      setCandidate((prev) => ({
        ...prev,
        needCode: nextCode,
        programLevel: nextLevel,
      }));
      setProfileText(nextText);
    }

    setEditingProfileId(null);
    setEditCurriculumExtraction(null);
    setEditCurriculumProfileIdx(0);
    setEditProgramLevel(undefined);
    setError(null);
    setProfileLibraryNotice(
      `Perfil "${nextCode} — ${nextTitle}" actualizado correctamente.`
    );
  };

  const handleConfirmDeleteSavedProfile = (tpl: NeedProfileTemplate) => {
    onDeleteNeedProfile(tpl.id);
    if (selectedProfileId === tpl.id) {
      setSelectedProfileId('');
    }
    if (editingProfileId === tpl.id) {
      setEditingProfileId(null);
    }
    setConfirmDeleteProfileId(null);
    setProfileLibraryNotice(
      `Perfil "${tpl.needCode} — ${tpl.title}" eliminado de la biblioteca.`
    );
  };

  const handleSaveCurrentProfileToLibrary = () => {
    const code = (candidate.needCode || '').trim().toUpperCase();
    const text = profileText.trim();
    if (!code) {
      setError(
        'Ingresa primero el Código de Necesidad (ej. CIES-ADSO-2027-01) para guardarlo en la biblioteca.'
      );
      return;
    }
    if (text.length < 15) {
      setError(
        'Carga el PDF de la Estructura Curricular SENA o pega el texto completo del perfil antes de guardarlo.'
      );
      return;
    }

    const derivedTitle =
      profileTitleInput.trim() ||
      curriculumExtraction?.suggestedTitle ||
      text
        .split('\n')[0]
        .replace(/^programa\s*(de\s*formaci[oó]n)?\s*:?\s*/i, '')
        .slice(0, 75) ||
      `Perfil ${code}`;

    const existing = needProfiles.find(
      (p) => p.needCode.trim().toLowerCase() === code.toLowerCase()
    );
    const id =
      existing?.id ||
      `prof-${code.replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase()}-${Date.now().toString(36)}`;

    const nextTemplate: NeedProfileTemplate = {
      id,
      needCode: code,
      title: derivedTitle,
      programLevel: candidate.programLevel,
      contractModality: candidate.contractModality,
      baseRate: candidate.baseRate.trim(),
      profileText: text,
      curriculumFileName:
        normalizeDisplayName(
          curriculumExtraction?.curriculumFileName ||
            existing?.curriculumFileName
        ) || undefined,
      programCode: curriculumExtraction?.programCode || existing?.programCode,
      updatedBy: evaluatorIdentity.name.trim() || undefined,
      updatedAt: new Date().toISOString(),
    };

    onUpsertNeedProfile(nextTemplate);
    setSelectedProfileId(id);
    setShowSaveProfileBar(false);
    setProfileTitleInput('');
    setCurriculumExtraction(null);
    setSelectedCurriculumProfileIdx(0);
    setCurriculumExtractError(null);
    setError(null);
    setProfileLibraryNotice(
      existing
        ? `Perfil "${code}" actualizado en la biblioteca${cloudConnected ? ' compartida' : ' local'}${nextTemplate.curriculumFileName ? ` con soporte PDF (${nextTemplate.curriculumFileName})` : ''}.`
        : `Perfil "${code}" guardado en la biblioteca${cloudConnected ? ' compartida del Centro' : ' local'}${nextTemplate.curriculumFileName ? ` con soporte PDF (${nextTemplate.curriculumFileName})` : ''}.`
    );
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

  const handleCancelEvaluation = () => {
    evaluationAbortRef.current?.abort();
    evaluationAbortRef.current = null;
    setIsEvaluating(false);
  };

  const handleEvaluate = async () => {
    if (!candidate.name.trim()) {
      setError('Ingrese el nombre completo del aspirante.');
      return;
    }
    if (!profileText.trim()) {
      setError('Ingrese o pegue el perfil del diseño curricular / estudio previo.');
      return;
    }
    if (files.length === 0) {
      setError('Adjunte al menos un soporte académico o de experiencia laboral.');
      return;
    }

    evaluationAbortRef.current?.abort();
    const controller = new AbortController();
    evaluationAbortRef.current = controller;

    setError(null);
    setSavedToBoard(false);
    setShowOverridePanel(false);
    setOverrideError(null);
    setEvaluationProgress(null);
    setIsEvaluating(true);
    try {
      const evaluation = await evaluateCandidate2027(
        candidate,
        profileText,
        files,
        {
          signal: controller.signal,
          apeDeclaredSummary: apeDeclaredSummary.trim() || undefined,
          onProgress: (progressInfo) => {
            if (!controller.signal.aborted) {
              setEvaluationProgress(progressInfo);
            }
          },
        }
      );
      if (!controller.signal.aborted) {
        setResult(evaluation);
      }
    } catch (err: any) {
      if (isAbortError(err) || controller.signal.aborted) {
        return;
      }
      setError(err?.message || 'Error al evaluar la idoneidad técnica.');
    } finally {
      if (evaluationAbortRef.current === controller) {
        evaluationAbortRef.current = null;
        setIsEvaluating(false);
        setEvaluationProgress(null);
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
    if (files.length === 0 || !candidate.name.trim() || !profileText.trim()) {
      return null;
    }
    const fp = buildIdoneidadDossierFingerprint(candidate, profileText, files);
    return inspectSavedCheckpoint(fp);
  }, [candidate, profileText, files, checkpointRefreshTick]);

  const handleDiscardSavedCheckpoint = () => {
    if (!savedCheckpoint) return;
    clearBatchCheckpoint(savedCheckpoint.fingerprint);
    setCheckpointRefreshTick((t) => t + 1);
  };

  const getRelevantLogs = () =>
    corroborationLogs.filter(
      (log) =>
        (candidate.documentId && log.candidateId === candidate.documentId) ||
        (candidate.name &&
          log.candidateName?.toLowerCase() === candidate.name.toLowerCase())
    );

  const handleExportPdf = async () => {
    if (!result) return;
    setIsExportingPdf(true);
    try {
      await generateSenaPdf(
        candidate,
        result,
        profileText,
        getRelevantLogs(),
        evaluatorIdentity
      );
    } catch {
      setError('No se pudo generar el Acta PDF de Idoneidad.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleSaveToCommittee = () => {
    if (!result) return;
    const nowIso = new Date().toISOString();
    const record: CommitteeCandidateRecord = {
      id: candidate.documentId.trim()
        ? `cc-${candidate.documentId.trim()}`
        : `cand-${Date.now()}`,
      needCode: candidate.needCode?.trim() || 'NEC-2027-GENERAL',
      candidateName: candidate.name.trim(),
      candidateId: candidate.documentId.trim() || 'Sin ID',
      programLevel: candidate.programLevel,
      contractModality: candidate.contractModality,
      apeStatus: result.concept === 'CUMPLE' ? 'CUMPLE' : 'NO CUMPLE',
      concept: result.concept,
      rejectionCausalCode:
        result.concept === 'NO CUMPLE'
          ? result.rejectionCausalCode || 'C-01'
          : 'NINGUNA',
      rejectionCausal: result.rejectionCausal || '',
      priorityTier:
        result.preselectionCriteria?.priorityTier || 'G3_CRITERIOS_OBJETIVOS',
      constitutionalProtection2026: Boolean(
        result.preselectionCriteria?.constitutionalProtection2026
      ),
      learningCurveOver10Years: Boolean(
        result.preselectionCriteria?.learningCurveOver10Years
      ),
      senaExperienceYears:
        result.preselectionCriteria?.senaExperienceYears || 0,
      senaExperienceMonths:
        result.preselectionCriteria?.senaExperienceMonths ??
        Math.floor(
          ((result.preselectionCriteria?.senaExperienceYears || 0) * 365.25) / 30
        ),
      senaExperienceDays:
        result.preselectionCriteria?.senaExperienceDays ??
        Math.round(
          (result.preselectionCriteria?.senaExperienceYears || 0) * 365.25
        ) % 30,
      totalTeachingMonths: result.totalTeachingMonths || 0,
      totalProfessionalMonths: result.totalProfessionalMonths || 0,
      technologicalCompliant: result.technologicalLevelCheck?.applicable
        ? Boolean(result.technologicalLevelCheck.compliant)
        : true,
      priorityTieBreakNote: '',
      evaluatorName: evaluatorIdentity.name.trim() || undefined,
      evaluatorRole: evaluatorIdentity.name.trim()
        ? evaluatorIdentity.role
        : undefined,
      confidenceLevel: result.verificationAudit?.overallConfidence,
      manuallyAdjusted: Boolean(result.manualOverride?.adjusted),
      manualOverrideNote: result.manualOverride?.justificationNote || undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    onSaveToPreseleccion(record);
    setSavedToBoard(true);
  };

  const handleOpenOverridePanel = () => {
    if (!result) return;
    setOverrideConcept(result.concept);
    setOverrideCausalCode(
      result.rejectionCausalCode && result.rejectionCausalCode !== 'NINGUNA'
        ? result.rejectionCausalCode
        : 'C-01'
    );
    setOverrideCausalText(result.rejectionCausal || '');
    setOverrideTeachingMonths(String(result.totalTeachingMonths || 0));
    setOverrideProfessionalMonths(String(result.totalProfessionalMonths || 0));
    const currentSenaMonths =
      result.preselectionCriteria?.senaExperienceMonths ??
      Math.floor(
        ((result.preselectionCriteria?.senaExperienceYears ?? 0) * 365.25) / 30
      );
    const currentSenaDays =
      result.preselectionCriteria?.senaExperienceDays ??
      Math.round(
        (result.preselectionCriteria?.senaExperienceYears ?? 0) * 365.25
      ) % 30;
    setOverrideSenaMonths(String(currentSenaMonths));
    setOverrideSenaDays(String(currentSenaDays));
    setOverrideJustification(result.manualOverride?.justificationNote || '');
    setOverrideError(null);
    setShowOverridePanel((prev) => !prev);
  };

  const handleApplyOverride = (e: React.FormEvent) => {
    e.preventDefault();
    if (!result) return;
    const note = overrideJustification.trim();
    if (note.length < 10) {
      setOverrideError(
        'Ingrese una nota justificativa de al menos 10 caracteres que sustente el ajuste manual.'
      );
      return;
    }

    const nextTeaching = Math.max(0, Math.round(Number(overrideTeachingMonths) || 0));
    const nextProf = Math.max(0, Math.round(Number(overrideProfessionalMonths) || 0));
    const nextSenaMonths = Math.max(0, Math.floor(Number(overrideSenaMonths) || 0));
    const nextSenaDays = Math.max(
      0,
      Math.min(29, Math.floor(Number(overrideSenaDays) || 0))
    );
    const nextSenaYears =
      Math.round(((nextSenaMonths * 30 + nextSenaDays) / 365.25) * 10) / 10;
    const over10 = nextSenaYears > 10;
    const hasG1 = Boolean(result.preselectionCriteria?.constitutionalProtection2026);
    const nextPriorityTier: PriorityTier2027 = hasG1
      ? 'G1_PROTECCION_CONSTITUCIONAL'
      : over10
      ? 'G2_CURVA_APRENDIZAJE'
      : 'G3_CRITERIOS_OBJETIVOS';

    const selectedCatalog = NO_CUMPLE_CAUSALS_CATALOG.find(
      (c) => c.code === overrideCausalCode
    );

    const nextCausalCode: RejectionCausalCode =
      overrideConcept === 'NO CUMPLE'
        ? overrideCausalCode === 'NINGUNA'
          ? 'C-01'
          : overrideCausalCode
        : 'NINGUNA';

    const nextCausalText =
      overrideConcept === 'NO CUMPLE'
        ? overrideCausalText.trim() || selectedCatalog?.formalTemplate || ''
        : '';

    const originalConcept =
      result.manualOverride?.originalConcept || result.concept;

    setResult({
      ...result,
      concept: overrideConcept,
      rejectionCausalCode: nextCausalCode,
      rejectionCausalCategory:
        overrideConcept === 'NO CUMPLE' ? selectedCatalog?.title || '' : '',
      rejectionCausal: nextCausalText,
      totalTeachingMonths: nextTeaching,
      totalProfessionalMonths: nextProf,
      preselectionCriteria: {
        ...result.preselectionCriteria,
        senaExperienceYears: nextSenaYears,
        senaExperienceMonths: nextSenaMonths,
        senaExperienceDays: nextSenaDays,
        learningCurveOver10Years: over10,
        priorityTier: nextPriorityTier,
      },
      manualOverride: {
        adjusted: true,
        originalConcept,
        justificationNote: note,
        adjustedAt: new Date().toISOString(),
        adjustedBy: evaluatorIdentity.name.trim() || undefined,
      },
    });
    setSavedToBoard(false);
    setOverrideError(null);
    setShowOverridePanel(false);
  };

  const handleUpdateCausalCode = (code: RejectionCausalCode) => {
    if (!result) return;
    const found = NO_CUMPLE_CAUSALS_CATALOG.find((c) => c.code === code);
    setResult({
      ...result,
      rejectionCausalCode: code,
      rejectionCausalCategory: found?.title || '',
      rejectionCausal:
        result.rejectionCausal || found?.formalTemplate || '',
    });
  };

  const handleCopyCausal = async () => {
    if (!result?.rejectionCausal) return;
    const prefix =
      result.rejectionCausalCode && result.rejectionCausalCode !== 'NINGUNA'
        ? `[${result.rejectionCausalCode}] `
        : '';
    try {
      await navigator.clipboard.writeText(`${prefix}${result.rejectionCausal}`);
      setCopiedCausal(true);
      setTimeout(() => setCopiedCausal(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const hasDirtyData = Boolean(
    candidate.name.trim() ||
      candidate.documentId.trim() ||
      candidate.needCode?.trim() ||
      profileText.trim() ||
      files.length > 0 ||
      result
  );

  const performReset = () => {
    clearIdoneidadDraft();
    setCandidate(DEFAULT_CANDIDATE);
    setProfileText('');
    setDraftSavedAt(null);
    setFiles([]);
    setRejectedFileNotices([]);
    setFileQualityWarnings([]);
    setResult(null);
    setError(null);
    setSavedToBoard(false);
    setShowOverridePanel(false);
    setOverrideError(null);
    setConfirmResetOpen(false);
  };

  const handleRequestReset = () => {
    if (!hasDirtyData) {
      performReset();
      return;
    }
    setConfirmResetOpen(true);
  };

  const academicCount = files.filter((f) => f.category === 'academic').length;
  const experienceCount = files.filter((f) => f.category === 'experience').length;
  const specialCount = files.filter((f) => f.category === 'special').length;
  const packageWeight = useMemo(() => getPackageWeightStatus(files), [files]);

  const step1Done = Boolean(candidate.name.trim() && candidate.programLevel);
  const step2Done = Boolean(profileText.trim().length > 20 && files.length > 0);
  const step3Done = Boolean(result);

  const priorityLabel = (tier?: string) => {
    if (tier === 'G1_PROTECCION_CONSTITUCIONAL')
      return 'Prioridad g.1 · Protección Constitucional Especial (2026)';
    if (tier === 'G2_CURVA_APRENDIZAJE')
      return 'Prioridad g.2 · Curva de Aprendizaje (> 10 años SENA)';
    return 'Prioridad g.3 · Criterios Objetivos Dirección de Formación Profesional';
  };

  return (
    <div className="space-y-8 min-w-0 w-full">
      {/* Section Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200 dark:border-[#1B3447] min-w-0">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            SENA Regional Huila · Verificación y Preselección (09–20 dic 2026) · Circular 3-2026-000216
          </p>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
            Evaluación de Idoneidad Técnica 2027
          </h1>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              const isComplementaria =
                candidate.programLevel === 'formacion_complementaria';
              setProfileText(
                isComplementaria
                  ? SAMPLE_COMPLEMENTARIA_PROFILE
                  : SAMPLE_TECH_PROFILE
              );
              if (!candidate.needCode) {
                setCandidate((prev) => ({
                  ...prev,
                  needCode: isComplementaria
                    ? 'CIES-FC-11220159'
                    : 'CIES-ADSO-2027-01',
                }));
              }
            }}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
          >
            Cargar perfil ejemplo
          </button>
          <button
            type="button"
            onClick={handleRequestReset}
            className="px-3.5 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
          >
            Limpiar formulario
          </button>
        </div>
      </div>

      {/* Step-by-Step Progress Bar + Optional Evaluator Stamp */}
      <div className="bg-[#2D8600] dark:bg-[#1E5C00] border border-[#246B00] dark:border-[#39A900]/70 rounded-xl p-4 space-y-4 min-w-0 w-full overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs min-w-0">
          {[
            {
              num: '01',
              title: 'Datos del aspirante y nivel',
              done: step1Done,
              hint: step1Done
                ? `${candidate.name.trim()}`
                : 'Nombre y nivel formativo',
            },
            {
              num: '02',
              title: 'Perfil curricular y soportes',
              done: step2Done,
              hint: step2Done
                ? `${files.length} archivo${files.length === 1 ? '' : 's'} verificado${files.length === 1 ? '' : 's'}`
                : 'Pegue perfil y adjunte PDFs/imágenes',
            },
            {
              num: '03',
              title: 'Auditoría determinista y acta',
              done: step3Done,
              hint: step3Done
                ? `Dictamen ${result?.concept}${savedToBoard ? ' · En Preselección' : ''}`
                : 'Ejecute validación técnica',
            },
          ].map((step) => (
            <div
              key={step.num}
              className={`min-w-0 px-3.5 py-2.5 rounded-lg border flex items-center gap-3 transition-colors ${
                step.done
                  ? 'border-white/50 bg-white/20'
                  : 'border-white/20 bg-[#07131B]/20 dark:bg-[#07131B]/35'
              }`}
            >
              <span
                className={`font-mono tabular-nums font-bold text-xs shrink-0 ${
                  step.done ? 'text-white' : 'text-[#C6F6A6]'
                }`}
              >
                {step.num}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-white truncate">
                  {step.title}
                </p>
                <p className="text-[11px] text-emerald-50/90 truncate">
                  {step.hint}
                </p>
              </div>
              {step.done && (
                <CheckCircle2
                  size={15}
                  className="text-white ml-auto shrink-0"
                />
              )}
            </div>
          ))}
        </div>

        <div className="pt-3 border-t border-white/20 flex flex-wrap items-center justify-between gap-2.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
            <span className="text-xs font-medium text-white leading-snug">
              Evaluador (opcional · PDF/Excel):
            </span>
            <input
              type="text"
              value={evaluatorIdentity.name}
              onChange={(e) =>
                onChangeEvaluatorIdentity({
                  ...evaluatorIdentity,
                  name: e.target.value,
                })
              }
              placeholder="Nombre completo del evaluador o coordinador"
              className="flex-1 min-w-[160px] w-full sm:w-auto px-3 py-1.5 text-xs rounded-lg bg-white/95 dark:bg-[#07131B]/85 border border-white/30 dark:border-[#39A900]/45 text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:border-white dark:focus:border-[#39A900]"
            />
            <select
              value={evaluatorIdentity.role}
              onChange={(e) =>
                onChangeEvaluatorIdentity({
                  ...evaluatorIdentity,
                  role: e.target.value,
                })
              }
              aria-label="Rol del evaluador"
              className="max-w-full min-w-0 px-3 py-1.5 text-xs rounded-lg bg-white/95 dark:bg-[#07131B]/85 border border-white/30 dark:border-[#39A900]/45 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-white dark:focus:border-[#39A900]"
            >
              {EVALUATOR_ROLES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </div>
          {draftSavedAt && (
            <p className="text-[11px] text-emerald-50/90 font-mono tabular-nums break-words">
              Borrador guardado ·{' '}
              {new Date(draftSavedAt).toLocaleTimeString('es-CO', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 flex items-center gap-3 text-red-800 dark:text-red-300">
          <AlertTriangle size={18} className="shrink-0" />
          <p className="text-sm">{error}</p>
        </div>
      )}

      {/* Main Input Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Candidate + Circular 2027 Parameters */}
        <div className="lg:col-span-6 min-w-0 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              01. Datos del Aspirante y Reglas Vigencia 2027
            </h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              Lit. c, f, g y Num. 5
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Código Necesidad / Perfil
              </label>
              <input
                type="text"
                value={candidate.needCode || ''}
                onChange={(e) =>
                  setCandidate({ ...candidate, needCode: e.target.value })
                }
                placeholder="Ej. CIES-ADSO-01"
                className="w-full px-3 py-2.5 text-sm font-mono rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Número de documento
              </label>
              <input
                type="text"
                value={candidate.documentId}
                onChange={(e) =>
                  setCandidate({ ...candidate, documentId: e.target.value })
                }
                placeholder="Ej. 1075248931"
                className="w-full px-3 py-2.5 text-sm font-mono tabular-nums rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Nombre completo *
              </label>
              <input
                type="text"
                value={candidate.name}
                onChange={(e) =>
                  setCandidate({ ...candidate, name: e.target.value })
                }
                placeholder="Ej. Laura Rojas"
                className="w-full px-3 py-2.5 text-sm rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Nivel formativo a orientar
              </label>
              <select
                value={candidate.programLevel}
                onChange={(e) =>
                  setCandidate({
                    ...candidate,
                    programLevel: e.target.value as CandidateProfile['programLevel'],
                  })
                }
                className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
              >
                {PROGRAM_LEVEL_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                Formación que impartirá el instructor (ítem 1.7 del diseño curricular; distinto al título o especialización del aspirante en el ítem 4.8).
              </p>
              {candidate.programLevel === 'tecnologo' && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                  Regla obligatoria (Lit. c): exige título superior al nivel tecnológico.
                </p>
              )}
              {candidate.programLevel === 'formacion_complementaria' && (
                <p className="mt-1 text-xs text-[#2D8600] dark:text-[#39A900]">
                  Se valida contra el Numeral 5 (Perfil Técnico del Instructor) del diseño curricular y sus Alternativas 1 o 2 (NBC, competencias y experiencia).
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Modalidad contractual 2027
              </label>
              <select
                value={candidate.contractModality}
                onChange={(e) =>
                  setCandidate({
                    ...candidate,
                    contractModality: e.target.value as CandidateProfile['contractModality'],
                  })
                }
                className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
              >
                {CONTRACT_MODALITIES_2027.map((mod) => (
                  <option key={mod.id} value={mod.id}>
                    {mod.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Tarifa base mensual/hora 2027 (COP, opcional)
              </label>
              <input
                type="text"
                value={candidate.baseRate}
                onChange={(e) =>
                  setCandidate({ ...candidate, baseRate: e.target.value })
                }
                placeholder="Ej. 4800000"
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900]"
              />
              {previewFee !== null && (
                <p className="mt-1.5 text-xs font-mono tabular-nums text-[#2D8600] dark:text-[#39A900]">
                  Estimado ({selectedModality.shortLabel}): {formatCOP(previewFee)}
                </p>
              )}
            </div>

            <div className="pt-1 sm:pt-6">
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={candidate.specialProtectionClaimed}
                  onChange={(e) =>
                    setCandidate({
                      ...candidate,
                      specialProtectionClaimed: e.target.checked,
                    })
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#39A900] focus:ring-[#39A900]"
                />
                <span className="text-xs text-slate-700 dark:text-slate-300 leading-snug">
                  Aspirante contratado en 2026 que acredita{' '}
                  <strong className="font-semibold">
                    protección constitucional especial
                  </strong>{' '}
                  (Circular 246/2025 · Lit. g.1)
                </span>
              </label>
            </div>
          </div>

          {/* Quick Profile Library by Need Code */}
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-2.5 min-w-0 w-full overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex flex-wrap items-center gap-1.5 min-w-0">
                <BookMarked size={14} className="text-[#39A900] shrink-0" />
                <span className="break-words">
                  Biblioteca rápida de perfiles por Necesidad ({needProfiles.length})
                </span>
                {cloudConnected && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#2D8600] dark:text-[#C6F6A6] shrink-0">
                    <Cloud size={11} />
                    Compartida
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => {
                  setProfileLibraryNotice(null);
                  setEditingProfileId(null);
                  setConfirmDeleteProfileId(null);
                  setShowSaveProfileBar((prev) => !prev);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[#39A900]/45 text-[#1E5C00] dark:text-[#C6F6A6] hover:bg-[#39A900]/10 transition-colors shrink-0 cursor-pointer"
              >
                <BookmarkPlus size={12} />
                Guardar perfil actual
              </button>
            </div>

            {needProfiles.length > 0 ? (
              <div className="space-y-2 min-w-0 w-full">
                {(() => {
                  const activeProfile = needProfiles.find(
                    (p) => p.id === selectedProfileId
                  );
                  return (
                    <div className="flex items-stretch gap-1.5 w-full min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          setIsProfileListOpen((prev) => !prev);
                          setConfirmDeleteProfileId(null);
                        }}
                        aria-expanded={isProfileListOpen}
                        aria-label="Desplegar perfiles guardados por Necesidad"
                        className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-2 text-xs text-left rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] hover:border-[#39A900] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#39A900] transition-colors cursor-pointer"
                      >
                        <span className="min-w-0 flex-1 break-words whitespace-normal leading-snug">
                          {activeProfile ? (
                            <>
                              <span className="font-mono font-semibold text-[#2D8600] dark:text-[#C6F6A6]">
                                {activeProfile.needCode}
                              </span>
                              <span className="text-slate-400 mx-1">—</span>
                              <span>{activeProfile.title}</span>
                            </>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400">
                              Seleccionar Necesidad guardada para precargar con 1 clic...
                            </span>
                          )}
                        </span>
                        <ChevronDown
                          size={14}
                          className={`shrink-0 text-slate-400 transition-transform ${
                            isProfileListOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {activeProfile && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              handleStartEditSavedProfile(activeProfile)
                            }
                            title={`Editar "${activeProfile.needCode}"`}
                            aria-label={`Editar perfil ${activeProfile.needCode}`}
                            className="p-2 rounded-lg border border-slate-300 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B] text-slate-500 dark:text-slate-300 hover:text-[#2D8600] dark:hover:text-[#39A900] hover:border-[#39A900] transition-colors cursor-pointer"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsProfileListOpen(true);
                              setConfirmDeleteProfileId(activeProfile.id);
                            }}
                            title={`Eliminar "${activeProfile.needCode}"`}
                            aria-label={`Eliminar perfil ${activeProfile.needCode}`}
                            className="p-2 rounded-lg border border-slate-300 dark:border-[#1B3447] bg-white dark:bg-[#0C1E2B] text-slate-500 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 hover:border-red-400 transition-colors cursor-pointer"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Saved Profiles Dropdown List with Edit (Pencil) & Delete (Trash) per option */}
                {isProfileListOpen && (
                  <div className="rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] divide-y divide-slate-200 dark:divide-[#1B3447] max-h-64 overflow-y-auto custom-scrollbar min-w-0 w-full">
                    {needProfiles.map((tpl) => {
                      const isSelected = tpl.id === selectedProfileId;
                      const isConfirmingDelete =
                        confirmDeleteProfileId === tpl.id;
                      return (
                        <div
                          key={tpl.id}
                          className={`px-3 py-2.5 transition-colors min-w-0 ${
                            isSelected
                              ? 'bg-[#39A900]/10 dark:bg-[#39A900]/15'
                              : 'hover:bg-slate-50 dark:hover:bg-[#07131B]/70'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={() => handleApplySavedProfile(tpl.id)}
                              className="flex-1 min-w-0 text-left cursor-pointer group"
                            >
                              <p className="text-xs leading-snug break-words whitespace-normal text-slate-800 dark:text-slate-100">
                                <span className="font-mono font-semibold text-[#2D8600] dark:text-[#C6F6A6]">
                                  {tpl.needCode}
                                </span>
                                <span className="text-slate-400 mx-1">—</span>
                                <span className="group-hover:text-[#2D8600] dark:group-hover:text-[#C6F6A6] transition-colors">
                                  {tpl.title}
                                </span>
                              </p>
                              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 break-words whitespace-normal">
                                {isSelected ? 'Activo en formulario' : 'Clic para cargar'}
                                {tpl.programCode ? ` · Cód. ${tpl.programCode}` : ''}
                                {tpl.curriculumFileName
                                  ? ` · PDF: ${normalizeDisplayName(tpl.curriculumFileName)}`
                                  : ''}
                                {tpl.updatedBy ? ` · ${tpl.updatedBy}` : ''}
                              </p>
                            </button>

                            <div className="flex items-center gap-1 shrink-0 pt-0.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleStartEditSavedProfile(tpl);
                                }}
                                title={`Editar "${tpl.needCode} — ${tpl.title}"`}
                                aria-label={`Editar ${tpl.needCode}`}
                                className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-[#2D8600] dark:hover:text-[#39A900] hover:bg-[#39A900]/10 transition-colors cursor-pointer"
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteProfileId(
                                    isConfirmingDelete ? null : tpl.id
                                  );
                                }}
                                title={`Eliminar "${tpl.needCode} — ${tpl.title}"`}
                                aria-label={`Eliminar ${tpl.needCode}`}
                                className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>

                          {isConfirmingDelete && (
                            <div className="mt-2 pt-2 border-t border-slate-200 dark:border-[#1B3447] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span className="text-red-700 dark:text-red-400 font-medium break-words">
                                ¿Eliminar este perfil de la biblioteca?
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDeleteProfileId(null)
                                  }
                                  className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#1B3447] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleConfirmDeleteSavedProfile(tpl)
                                  }
                                  className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
                                >
                                  Eliminar
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 break-words leading-relaxed">
                Guarda una sola vez cada perfil curricular por Código de Necesidad y reutilízalo en todos los aspirantes del grupo sin volver a copiar y pegar.
              </p>
            )}

            {/* Inline Edit Saved Profile Panel */}
            {editingProfileId && (
              <div className="pt-2.5 border-t border-slate-200 dark:border-[#1B3447] space-y-2.5 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#2D8600] dark:text-[#C6F6A6] inline-flex items-center gap-1.5">
                    <Pencil size={12} />
                    Editando perfil guardado
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingProfileId(null)}
                    aria-label="Cancelar edición de perfil"
                    className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <div className="sm:col-span-4 min-w-0">
                    <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Código de Necesidad
                    </label>
                    <input
                      type="text"
                      value={editProfileCode}
                      onChange={(e) => setEditProfileCode(e.target.value)}
                      className="w-full min-w-0 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                    />
                  </div>
                  <div className="sm:col-span-8 min-w-0">
                    <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                      Nombre corto del perfil
                    </label>
                    <input
                      type="text"
                      value={editProfileTitle}
                      onChange={(e) => setEditProfileTitle(e.target.value)}
                      className="w-full min-w-0 px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                    />
                  </div>
                </div>

                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                      Texto del perfil curricular guardado
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        ref={editCurriculumInputRef}
                        type="file"
                        accept=".pdf,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const selected = e.target.files?.[0];
                          e.target.value = '';
                          void handleUploadCurriculumPdf(selected, 'edit');
                        }}
                      />
                      <button
                        type="button"
                        disabled={isExtractingCurriculum}
                        onClick={() => editCurriculumInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1E5C00] dark:text-[#C6F6A6] hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        {isExtractingCurriculum ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <FileText size={12} />
                        )}
                        {editCurriculumFileName
                          ? 'Actualizar desde PDF Estructura Curricular'
                          : 'Cargar PDF Estructura Curricular SENA'}
                      </button>
                    </div>
                  </div>
                  {editCurriculumFileName && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 break-words">
                      Soporte curricular vinculado:{' '}
                      <span className="font-mono text-slate-700 dark:text-slate-200">
                        {normalizeDisplayName(editCurriculumFileName)}
                      </span>
                      {editProgramCode ? ` · Cód. ${editProgramCode}` : ''}
                      {editProgramLevel
                        ? ` · Nivel programa (1.7): ${PROGRAM_LEVEL_LABELS[editProgramLevel]}`
                        : ''}
                    </p>
                  )}
                  {editCurriculumExtraction?.instructorProfiles &&
                    editCurriculumExtraction.instructorProfiles.length > 1 && (
                      <div className="space-y-1">
                        <label className="block text-[10px] font-semibold text-[#1E5C00] dark:text-[#C6F6A6]">
                          Perfil del Instructor (Ítem 4.8) detectado en el PDF:
                        </label>
                        <select
                          value={editCurriculumProfileIdx}
                          onChange={(e) =>
                            handleSelectCurriculumProfileOption(
                              Number(e.target.value),
                              'edit'
                            )
                          }
                          className="w-full min-w-0 px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#07131B] border border-[#39A900]/55 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                        >
                          {editCurriculumExtraction.instructorProfiles.map(
                            (opt, idx) => (
                              <option key={`${opt.profileLabel}-${idx}`} value={idx}>
                                {opt.isPrimaryTechnical ? '★ ' : ''}
                                {opt.profileLabel}
                                {opt.competenceCodes.length > 0
                                  ? ` (${opt.competenceCodes.length} comp.)`
                                  : ''}
                              </option>
                            )
                          )}
                        </select>
                      </div>
                    )}
                  <textarea
                    value={editProfileText}
                    onChange={(e) => setEditProfileText(e.target.value)}
                    rows={4}
                    className="w-full min-w-0 px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900] resize-y"
                  />
                </div>

                {curriculumExtractError && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 break-words">
                    {curriculumExtractError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingProfileId(null)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#1B3447] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={isExtractingCurriculum}
                    onClick={handleSaveEditedProfile}
                    className="px-3 py-1.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    Guardar cambios
                  </button>
                </div>
              </div>
            )}

            {showSaveProfileBar && (
              <div className="pt-2.5 border-t border-slate-200 dark:border-[#1B3447] space-y-2.5 min-w-0">
                {/* SENA Estructura Curricular PDF Upload Control */}
                <div className="rounded-lg border border-dashed border-[#39A900]/55 bg-white dark:bg-[#0C1E2B] p-3 space-y-2 min-w-0">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                        <FileText size={14} className="text-[#39A900] shrink-0" />
                        <span className="break-words">
                          Estructura Curricular SENA del Programa (PDF)
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug break-words">
                        Extrae el Nivel del programa (ítem 1.7) y el Perfil del Instructor del ítem 4.8 (4.8.1 Requisitos Académicos — Alt. 1 y 2; 4.8.2 Experiencia Laboral y/o Especialización — Alt. 1 y 2).
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        ref={saveCurriculumInputRef}
                        type="file"
                        accept=".pdf,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const selected = e.target.files?.[0];
                          e.target.value = '';
                          void handleUploadCurriculumPdf(selected, 'save');
                        }}
                      />
                      {isExtractingCurriculum ? (
                        <button
                          type="button"
                          onClick={handleCancelCurriculumExtraction}
                          className="px-2.5 py-1.5 rounded-md border border-red-300 dark:border-red-900/70 text-red-700 dark:text-red-300 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
                        >
                          Cancelar lectura
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => saveCurriculumInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-md border border-[#39A900]/60 bg-[#39A900]/10 hover:bg-[#39A900]/20 text-[#1E5C00] dark:text-[#C6F6A6] text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                        >
                          <FileText size={13} />
                          {curriculumExtraction
                            ? 'Cambiar PDF Curricular'
                            : 'Cargar PDF Estructura Curricular'}
                        </button>
                      )}
                    </div>
                  </div>

                  {isExtractingCurriculum && (
                    <div className="flex items-center gap-2 text-[11px] text-[#1E5C00] dark:text-[#C6F6A6] pt-1">
                      <Loader2 size={13} className="animate-spin shrink-0" />
                      <span>
                        Leyendo ítem 1.7 (nivel del programa) e ítem 4.8 (4.8.1 y 4.8.2 Alternativas 1 y 2)...
                      </span>
                    </div>
                  )}

                  {curriculumExtraction && !isExtractingCurriculum && (() => {
                    const activeOpt =
                      curriculumExtraction.instructorProfiles?.[
                        selectedCurriculumProfileIdx
                      ] || curriculumExtraction.instructorProfiles?.[0];
                    const academicPreview =
                      activeOpt?.academicSummary ||
                      curriculumExtraction.academicSummary;
                    const experiencePreview =
                      activeOpt?.experienceSummary ||
                      curriculumExtraction.experienceSummary;
                    return (
                      <div className="pt-2 border-t border-slate-200 dark:border-[#1B3447] space-y-2 text-[11px] text-slate-600 dark:text-slate-300">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-semibold text-[#1E5C00] dark:text-[#C6F6A6] break-words">
                            PDF: {normalizeDisplayName(curriculumExtraction.curriculumFileName)}
                          </span>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {curriculumExtraction.programCode
                              ? `Cód. ${curriculumExtraction.programCode} · `
                              : ''}
                            Ítem 1.7:{' '}
                            {curriculumExtraction.programLevelLabel ||
                              PROGRAM_LEVEL_LABELS[curriculumExtraction.programLevel]}
                          </span>
                        </div>

                        {curriculumExtraction.instructorProfiles &&
                          curriculumExtraction.instructorProfiles.length > 1 && (
                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                                Perfil del Instructor (Ítem 4.8) a aplicar ({curriculumExtraction.instructorProfiles.length} perfiles detectados en el PDF):
                              </label>
                              <select
                                value={selectedCurriculumProfileIdx}
                                onChange={(e) =>
                                  handleSelectCurriculumProfileOption(
                                    Number(e.target.value),
                                    'save'
                                  )
                                }
                                className="w-full min-w-0 px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-[#39A900]/55 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                              >
                                {curriculumExtraction.instructorProfiles.map(
                                  (opt, idx) => (
                                    <option
                                      key={`${opt.profileLabel}-${idx}`}
                                      value={idx}
                                    >
                                      {opt.isPrimaryTechnical ? '★ ' : ''}
                                      {opt.profileLabel}
                                      {opt.competenceCodes.length > 0
                                        ? ` (${opt.competenceCodes.length} comp.)`
                                        : ''}
                                    </option>
                                  )
                                )}
                              </select>
                            </div>
                          )}

                        {academicPreview && (
                          <p className="leading-snug break-words">
                            <strong className="font-semibold text-slate-800 dark:text-slate-100">
                              4.8.1 Académico:
                            </strong>{' '}
                            {academicPreview}
                          </p>
                        )}
                        {experiencePreview && (
                          <p className="leading-snug break-words">
                            <strong className="font-semibold text-slate-800 dark:text-slate-100">
                              4.8.2 Experiencia / Especialización:
                            </strong>{' '}
                            {experiencePreview}
                          </p>
                        )}
                      </div>
                    );
                  })()}

                  {curriculumExtractError && (
                    <p className="text-[11px] text-red-600 dark:text-red-400 break-words">
                      {curriculumExtractError}
                    </p>
                  )}
                </div>

                {/* Short Name & Save Button Row */}
                <div className="flex flex-col sm:flex-row gap-2 min-w-0">
                  <input
                    type="text"
                    value={profileTitleInput}
                    onChange={(e) => setProfileTitleInput(e.target.value)}
                    placeholder="Nombre corto (ej. Tecnólogo ADSO — Desarrollo Web)"
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#39A900]"
                  />
                  <button
                    type="button"
                    disabled={isExtractingCurriculum}
                    onClick={handleSaveCurrentProfileToLibrary}
                    className="px-3 py-1.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Guardar ({candidate.needCode?.trim().toUpperCase() || 'Necesidad'})
                  </button>
                </div>
              </div>
            )}

            {profileLibraryNotice && (
              <p className="text-[11px] text-[#2D8600] dark:text-[#C6F6A6] font-medium break-words whitespace-normal leading-snug">
                {profileLibraryNotice}
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-0.5">
              Perfil del diseño curricular — Ítem 4.8 (Requisitos del Aspirante) *
            </label>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1.5 leading-snug">
              Contiene los requisitos académicos (4.8.1 — Alternativas 1 y 2) y la experiencia laboral y/o especialización del candidato (4.8.2 — Alternativas 1 y 2).
            </p>
            <textarea
              value={profileText}
              onChange={(e) => setProfileText(e.target.value)}
              rows={5}
              placeholder="Pegue aquí o cargue desde el PDF el ítem 4.8 (4.8.1 Requisitos Académicos y 4.8.2 Experiencia Laboral y/o Especialización — Alternativas 1 y 2)..."
              className="w-full px-3.5 py-3 text-sm rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900] resize-y"
            />
            {profileLevelMismatch && (
              <div className="mt-2.5 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                  <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Posible desajuste entre el Nivel Formativo seleccionado y el perfil pegado
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed">
                      {profileLevelMismatch.reason}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setCandidate((prev) => ({
                      ...prev,
                      programLevel: profileLevelMismatch.suggestedLevel,
                    }))
                  }
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-700 hover:bg-amber-800 text-white whitespace-nowrap self-start sm:self-center cursor-pointer"
                >
                  Cambiar a {profileLevelMismatch.suggestedLabel}
                </button>
              </div>
            )}
          </div>

          {/* Optional HV APE Cross-Validation Input (CNSC–Servinformación Best Practice) */}
          <div className="pt-2 border-t border-slate-200 dark:border-[#1B3447]">
            <button
              type="button"
              onClick={() => setShowApeCrossInput((prev) => !prev)}
              className="text-xs font-medium text-[#00324D] dark:text-[#7DD3FC] hover:text-[#2D8600] dark:hover:text-[#39A900] transition-colors cursor-pointer"
            >
              {showApeCrossInput
                ? 'Ocultar campo de texto declarado en HV APE'
                : '+ Pegar resumen declarado en HV APE para convalidación cruzada (opcional)'}
            </button>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Si la carpeta .ZIP ya trae el PDF de la Hoja de Vida APE, la convalidación contra soportes se ejecuta automáticamente.
            </p>
            {showApeCrossInput && (
              <textarea
                value={apeDeclaredSummary}
                onChange={(e) => setApeDeclaredSummary(e.target.value)}
                rows={3}
                placeholder="Pegue opcionalmente los estudios y experiencias que el aspirante registró en el aplicativo APE para contrastarlos 1 a 1 contra los diplomas y certificados cargados..."
                className="mt-2 w-full px-3.5 py-2.5 text-xs rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#39A900] resize-y"
              />
            )}
          </div>
        </div>

        {/* Right: Multi-format Evidence Upload */}
        <div className="lg:col-span-6 min-w-0 bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                02. Carga de Soportes de Idoneidad
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                .ZIP APE · PDF · DOCX · XLSX · Imágenes
              </span>
            </div>

            {/* Direct .ZIP APE Automatic Extraction Dropzone */}
            <label className="flex items-center justify-between gap-3 px-4 py-3 border border-dashed border-[#39A900]/60 bg-[#39A900]/5 hover:bg-[#39A900]/10 rounded-xl cursor-pointer transition-colors">
              <div className="flex items-center gap-3 min-w-0">
                {isUnpackingZip ? (
                  <Loader2 size={20} className="animate-spin text-[#39A900] shrink-0" />
                ) : (
                  <FileArchive size={20} className="text-[#2D8600] dark:text-[#39A900] shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {isUnpackingZip
                      ? 'Descomprimiendo y clasificando soportes del .ZIP...'
                      : 'Cargar carpeta .ZIP descargada de la APE (descompresión automática)'}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Extrae todos los PDFs/imágenes y los clasifica automáticamente en Títulos, Experiencia y Prelación.
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-md bg-[#2D8600] text-white text-[11px] font-semibold whitespace-nowrap shrink-0">
                Subir .ZIP
              </span>
              <input
                type="file"
                multiple
                className="hidden"
                accept=".zip,application/zip,application/x-zip-compressed"
                onChange={(e) => handleAddFiles(e, 'experience', true)}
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

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="flex flex-col items-center justify-center p-5 border border-dashed border-slate-300 dark:border-[#24435A] rounded-xl cursor-pointer hover:border-[#39A900] hover:bg-[#39A900]/5 transition-colors text-center">
                <GraduationCap size={26} className="text-[#00324D] dark:text-[#39A900] mb-2" />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Títulos y Tarjetas
                </span>
                <span className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {academicCount} cargado{academicCount === 1 ? '' : 's'}
                </span>
                <input
                  type="file"
                  multiple
                  className="hidden"
                  accept=".zip,.pdf,.docx,.xls,.xlsx,.pptx,image/*"
                  onChange={(e) => handleAddFiles(e, 'academic', false)}
                />
              </label>

              <label className="flex flex-col items-center justify-center p-5 border border-dashed border-slate-300 dark:border-[#24435A] rounded-xl cursor-pointer hover:border-[#39A900] hover:bg-[#39A900]/5 transition-colors text-center">
                <Briefcase size={26} className="text-[#00324D] dark:text-[#39A900] mb-2" />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Experiencia Laboral
                </span>
                <span className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {experienceCount} cargado{experienceCount === 1 ? '' : 's'}
                </span>
                <input
                  type="file"
                  multiple
                  className="hidden"
                  accept=".zip,.pdf,.docx,.xls,.xlsx,.pptx,image/*"
                  onChange={(e) => handleAddFiles(e, 'experience', false)}
                />
              </label>

              <label className="flex flex-col items-center justify-center p-5 border border-dashed border-slate-300 dark:border-[#24435A] rounded-xl cursor-pointer hover:border-[#39A900] hover:bg-[#39A900]/5 transition-colors text-center">
                <UserCheck size={26} className="text-[#00324D] dark:text-[#39A900] mb-2" />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Prelación g.1 / SENA
                </span>
                <span className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {specialCount} cargado{specialCount === 1 ? '' : 's'}
                </span>
                <input
                  type="file"
                  multiple
                  className="hidden"
                  accept=".zip,.pdf,.docx,.xls,.xlsx,.pptx,image/*"
                  onChange={(e) => handleAddFiles(e, 'special', false)}
                />
              </label>
            </div>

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
              mode="idoneidad"
              onRemoveFile={handleRemoveFile}
              onRemoveOutOfRangeFiles={handleRemoveOutOfRangeFiles}
              onOptimizeImages={handleOptimizeImagesNow}
              disabled={isEvaluating}
            />

            <div className="border border-slate-200 dark:border-[#1B3447] rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Soportes cargados para auditoría</span>
                <span className="font-mono tabular-nums">
                  {files.length} archivos
                  {files.length > 0 ? ` · ${formatFileSize(packageWeight.totalBytes)}` : ''}
                </span>
              </div>
              {files.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Aún no hay archivos cargados. Seleccione una de las categorías superiores para adjuntar diplomas, actas, tarjetas profesionales o certificaciones.
                </div>
              ) : (
                <ul className="divide-y divide-slate-200 dark:divide-[#1B3447] max-h-56 overflow-y-auto custom-scrollbar">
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
                            <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {item.file.name.normalize('NFC')}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                              {item.category === 'academic'
                                ? 'Académico'
                                : item.category === 'experience'
                                ? 'Experiencia'
                                : 'Prelación'}{' '}
                              · {formatFileSize(item.file.size)}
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
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveFile(item.id)}
                          aria-label={`Eliminar ${item.file.name}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors shrink-0 cursor-pointer"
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

          {!isEvaluating && savedCheckpoint && (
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
                    ? 'Al validar se pasará directo a la consolidación final sin volver a subir archivos.'
                    : `Al pulsar Validar se retomará automáticamente desde el Lote #${savedCheckpoint.nextBatch}.`}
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
            onClick={handleEvaluate}
            disabled={isEvaluating}
            className="w-full py-3.5 px-6 rounded-xl bg-[#2D8600] hover:bg-[#39A900] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
          >
            {isEvaluating ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <ClipboardCheck size={18} />
            )}
            {isEvaluating
              ? evaluationProgress && evaluationProgress.totalBatches > 0
                ? evaluationProgress.phase === 'synthesizing'
                  ? `Consolidando dictamen final (${evaluationProgress.percent}%)...`
                  : evaluationProgress.phase === 'optimizing'
                  ? `Optimizando imágenes localmente (${evaluationProgress.percent}%)...`
                  : `Procesando Lote #${Math.max(1, evaluationProgress.currentBatch)} de ${evaluationProgress.totalBatches} (${evaluationProgress.percent}%)...`
                : 'Validando idoneidad con Circular 3-2026-000216...'
              : savedCheckpoint
              ? savedCheckpoint.completedBatches >= savedCheckpoint.totalBatches
                ? 'Finalizar Consolidación (Lotes ya guardados)'
                : `Reanudar Validación desde Lote #${savedCheckpoint.nextBatch} de ${savedCheckpoint.totalBatches}`
              : plannedBatchCount > 1
              ? `Validar Idoneidad Técnica 2027 (${plannedBatchCount} lotes automáticos)`
              : 'Validar Idoneidad Técnica 2027'}
          </button>
        </div>
      </div>

      {/* Live Step-by-Step Progress Card with Batch # Progress Bar & Cancel */}
      {isEvaluating && (
        <EvaluationProgressCard
          title="Evaluando idoneidad técnica (Vigencia 2027)"
          subtitle={
            evaluationProgress?.message ||
            `${files.length} soporte${files.length === 1 ? '' : 's'} (${formatFileSize(packageWeight.totalBytes)}) · Circular 3-2026-000216`
          }
          stages={IDONEIDAD_PROGRESS_STAGES}
          progress={evaluationProgress}
          onCancel={handleCancelEvaluation}
        />
      )}

      {/* Results Section */}
      {!isEvaluating && result && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl p-6 sm:p-8 space-y-6">
            {/* Full-Width Verdict Header + Action Buttons */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-[#1B3447]">
              <div className="space-y-1.5 min-w-0">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Dictamen Técnico · Banco de Instructores 2027 · SENA Regional Huila
                </p>
                <div className="flex items-center gap-3">
                  {result.concept === 'CUMPLE' ? (
                    <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-8 h-8 text-red-600 dark:text-red-400 shrink-0" />
                  )}
                  <h2
                    className={`text-3xl sm:text-4xl font-bold tracking-tight ${
                      result.concept === 'CUMPLE'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {result.concept}
                  </h2>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleOpenOverridePanel}
                  className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-[#1B3447] text-slate-700 dark:text-slate-200 hover:border-[#39A900] font-medium text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <PencilLine size={14} />
                  Ajuste manual supervisado
                </button>
                <button
                  type="button"
                  onClick={handleSaveToCommittee}
                  className={`px-4 py-2.5 rounded-lg font-semibold text-xs flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                    savedToBoard
                      ? 'bg-emerald-700 text-white'
                      : 'border border-slate-300 dark:border-[#1B3447] text-slate-800 dark:text-slate-100 hover:border-[#39A900]'
                  }`}
                >
                  {savedToBoard ? <Check size={15} /> : <Save size={15} />}
                  {savedToBoard
                    ? 'Guardado en Preselección'
                    : 'Guardar en Preselección'}
                </button>
                <button
                  type="button"
                  onClick={handleExportPdf}
                  disabled={isExportingPdf}
                  className="px-4 py-2.5 rounded-lg bg-[#00324D] hover:bg-[#004569] text-white font-semibold text-xs flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {isExportingPdf ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <FileOutput size={15} />
                  )}
                  Exportar PDF (Acta)
                </button>
                <button
                  type="button"
                  onClick={() => setIsExportModalOpen(true)}
                  className="px-4 py-2.5 rounded-lg bg-[#2D8600] hover:bg-[#39A900] text-white font-semibold text-xs flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <FileSpreadsheet size={15} />
                  Exportar a Google Sheets
                </button>
              </div>
            </div>

            {/* Full-Width Structured Technical Reasoning (Intro + Bulleted Aspects + Conclusion) */}
            {(() => {
              const structured = parseTechnicalReasoning(result.reasoning);
              const bulletGridCols =
                structured.bullets.length === 1
                  ? 'grid-cols-1'
                  : structured.bullets.length === 3
                  ? 'grid-cols-1 lg:grid-cols-3'
                  : 'grid-cols-1 lg:grid-cols-2';
              return (
                <div className="space-y-4 w-full min-w-0">
                  {structured.intro && (
                    <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                      {structured.intro}
                    </p>
                  )}

                  {structured.bullets.length > 0 && (
                    <ul className={`grid ${bulletGridCols} gap-3.5`}>
                      {structured.bullets.map((item, idx) => {
                        const spanFull =
                          structured.bullets.length >= 5 &&
                          structured.bullets.length % 2 === 1 &&
                          idx === structured.bullets.length - 1;
                        return (
                          <li
                            key={idx}
                            className={`p-4 rounded-lg bg-slate-50/90 dark:bg-[#07131B]/80 border border-slate-200 dark:border-[#1B3447] flex items-start gap-2.5 min-w-0 ${
                              spanFull ? 'lg:col-span-2' : ''
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#39A900] shrink-0"
                            />
                            <div className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed space-y-1 min-w-0">
                              {item.label && (
                                <p className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                                  {item.label}
                                </p>
                              )}
                              <p className="break-words whitespace-pre-line">
                                {item.body}
                              </p>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {structured.conclusion && (
                    <div
                      className={`px-4 py-3 rounded-lg border text-sm font-medium leading-relaxed ${
                        result.concept === 'CUMPLE'
                          ? 'bg-emerald-50/80 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900/50 text-emerald-900 dark:text-emerald-200'
                          : 'bg-red-50/80 dark:bg-red-950/25 border-red-200 dark:border-red-900/50 text-red-900 dark:text-red-200'
                      }`}
                    >
                      {structured.conclusion}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Deterministic Verification Audit & Quality Summary */}
            {result.verificationAudit && (
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#07131B] border border-slate-200 dark:border-[#1B3447] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <p className="font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <ShieldCheck size={15} className="text-[#2D8600] dark:text-[#39A900]" />
                    Resumen de Veracidad y Control Determinista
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
                    · Soportes citados:{' '}
                    <strong>
                      {result.verificationAudit.citedItemsCount}/
                      {result.verificationAudit.totalExtractedItems}
                    </strong>{' '}
                    · Traslapes descontados:{' '}
                    <strong>
                      {result.verificationAudit.overlapDaysRemovedTeaching}d doc /{' '}
                      {result.verificationAudit.overlapDaysRemovedProfessional}d lab
                    </strong>
                    {(result.verificationAudit.formalEducationCount !== undefined ||
                      result.verificationAudit.informalEducationCount !== undefined) && (
                      <>
                        {' '}
                        · Educación:{' '}
                        <strong>
                          {result.verificationAudit.formalEducationCount ?? 0} Formal /{' '}
                          {result.verificationAudit.informalEducationCount ?? 0} ETDH-Informal
                        </strong>
                      </>
                    )}
                    {(() => {
                      const cutoffDate =
                        result.verificationAudit.qualifyingTitleDate ||
                        resolveQualifyingTitleCutoff(result.educationAnalysis || [])?.formattedDate;
                      if (!cutoffDate) return null;
                      return (
                        <>
                          {' '}
                          · Corte titulación:{' '}
                          <strong className="text-[#00324D] dark:text-[#7DD3FC]">
                            {cutoffDate}
                          </strong>
                        </>
                      );
                    })()}
                  </p>
                </div>

                {/* VRM Human-in-the-Loop Routing Semaphore */}
                {result.verificationAudit.vrmRoutingStatus && (
                  <div
                    className={`p-3 rounded-md border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      result.verificationAudit.vrmRoutingStatus === 'APROBACION_DIRECTA'
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900/60 text-emerald-900 dark:text-emerald-200'
                        : result.verificationAudit.vrmRoutingStatus === 'REVISION_DIRIGIDA'
                        ? 'bg-amber-50/80 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                        : 'bg-red-50/80 dark:bg-red-950/25 border-red-200 dark:border-red-900/60 text-red-900 dark:text-red-200'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <p className="font-semibold">
                        Ruta VRM sugerida:{' '}
                        {result.verificationAudit.vrmRoutingStatus === 'APROBACION_DIRECTA'
                          ? 'Dictamen Directo (Alta Certeza)'
                          : result.verificationAudit.vrmRoutingStatus === 'REVISION_DIRIGIDA'
                          ? 'Revisión Dirigida (Confirmar puntos clave)'
                          : 'Auditoría Humana Obligatoria (Alertas detectadas)'}
                      </p>
                      {result.verificationAudit.vrmRoutingReason && (
                        <p className="text-[11px] opacity-90 leading-relaxed">
                          {result.verificationAudit.vrmRoutingReason}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {result.verificationAudit.futureOrInvertedDateAlerts.length > 0 && (
                  <div className="p-2.5 rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                    <p className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle size={13} />
                      Alertas de fechas futuras o invertidas (verificar certificado original):
                    </p>
                    <ul className="list-disc pl-4 text-[11px] space-y-0.5">
                      {result.verificationAudit.futureOrInvertedDateAlerts.map(
                        (alert, i) => (
                          <li key={i}>{alert}</li>
                        )
                      )}
                    </ul>
                  </div>
                )}

                {result.verificationAudit.lowConfidenceItems.length > 0 && (
                  <div className="p-2.5 rounded-md bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                    <p className="font-semibold">
                      Registros con confianza MEDIA/BAJA (recomendado verificar antes de guardar):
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

            {/* Applied Manual Override Traceability Notice */}
            {result.manualOverride?.adjusted && (
              <div className="p-4 rounded-lg bg-[#00324D]/5 dark:bg-[#00324D]/25 border border-[#00324D]/25 dark:border-[#7DD3FC]/30 text-xs space-y-1">
                <p className="font-semibold text-[#00324D] dark:text-[#7DD3FC] flex items-center gap-1.5">
                  <PencilLine size={14} />
                  Dictamen ajustado manualmente por el Comité Evaluador
                  {result.manualOverride.adjustedBy
                    ? ` · ${result.manualOverride.adjustedBy}`
                    : ''}{' '}
                  · Concepto original IA: {result.manualOverride.originalConcept}
                </p>
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  <strong>Nota justificativa:</strong>{' '}
                  {result.manualOverride.justificationNote}
                </p>
              </div>
            )}

            {/* Supervised Manual Override Form */}
            {showOverridePanel && (
              <form
                onSubmit={handleApplyOverride}
                className="p-4 rounded-lg border border-slate-300 dark:border-[#24435A] bg-slate-50 dark:bg-[#07131B] space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Ajuste Manual Supervisado del Dictamen (queda registrado en Acta PDF y Excel)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowOverridePanel(false)}
                    className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>

                {overrideError && (
                  <p className="text-xs text-red-700 dark:text-red-400 font-medium">
                    {overrideError}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Concepto final
                    </label>
                    <select
                      value={overrideConcept}
                      onChange={(e) =>
                        setOverrideConcept(
                          e.target.value as 'CUMPLE' | 'NO CUMPLE'
                        )
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
                    >
                      <option value="CUMPLE">CUMPLE</option>
                      <option value="NO CUMPLE">NO CUMPLE</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Meses Docencia Netos
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={overrideTeachingMonths}
                      onChange={(e) => setOverrideTeachingMonths(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Meses Laboral Netos
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={overrideProfessionalMonths}
                      onChange={(e) =>
                        setOverrideProfessionalMonths(e.target.value)
                      }
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Experiencia SENA (Matriz CIES: Años = 0)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        min="0"
                        value={overrideSenaMonths}
                        onChange={(e) => setOverrideSenaMonths(e.target.value)}
                        placeholder="Meses"
                        title="Total meses acumulados como instructor SENA"
                        className="w-full px-2.5 py-2 text-xs font-mono rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="number"
                        min="0"
                        max="29"
                        value={overrideSenaDays}
                        onChange={(e) => setOverrideSenaDays(e.target.value)}
                        placeholder="Días"
                        title="Días adicionales SENA (0-29)"
                        className="w-full px-2.5 py-2 text-xs font-mono rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>

                {overrideConcept === 'NO CUMPLE' && (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <select
                      value={overrideCausalCode}
                      onChange={(e) => {
                        const code = e.target.value as RejectionCausalCode;
                        const found = NO_CUMPLE_CAUSALS_CATALOG.find(
                          (c) => c.code === code
                        );
                        setOverrideCausalCode(code);
                        if (found && !overrideCausalText.trim()) {
                          setOverrideCausalText(found.formalTemplate);
                        }
                      }}
                      className="sm:col-span-4 px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
                    >
                      {NO_CUMPLE_CAUSALS_CATALOG.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code} · {c.title}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={overrideCausalText}
                      onChange={(e) => setOverrideCausalText(e.target.value)}
                      placeholder="Redacción de causal para aplicativo APE..."
                      className="sm:col-span-8 px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Nota justificativa obligatoria del ajuste manual *
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={overrideJustification}
                    onChange={(e) => setOverrideJustification(e.target.value)}
                    placeholder="Ej. Se verifica certificado laboral físico adicional que acredita 14 meses netos en el NBC requerido..."
                    className="w-full px-3 py-2 text-xs rounded-lg bg-white dark:bg-[#0C1E2B] border border-slate-300 dark:border-[#1B3447] text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowOverridePanel(false)}
                    className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-[#1B3447] text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-[#00324D] hover:bg-[#004569] dark:bg-[#39A900] dark:hover:bg-[#2D8600] text-white cursor-pointer"
                  >
                    Aplicar ajuste con constancia
                  </button>
                </div>
              </form>
            )}

            {/* Typified Mandatory Rejection Causal if NO CUMPLE */}
            {result.concept === 'NO CUMPLE' && (
              <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs font-semibold text-red-800 dark:text-red-300 flex items-center gap-1.5">
                    <ShieldAlert size={15} />
                    Causal tipificada obligatoria para aplicativo APE (Circular 216, Lit. f)
                  </p>
                  <div className="flex items-center gap-2">
                    <select
                      value={result.rejectionCausalCode || 'C-01'}
                      onChange={(e) =>
                        handleUpdateCausalCode(
                          e.target.value as RejectionCausalCode
                        )
                      }
                      className="px-2.5 py-1 text-xs font-mono rounded-md bg-white dark:bg-[#07131B] border border-red-300 dark:border-red-800 text-red-900 dark:text-red-200"
                    >
                      {NO_CUMPLE_CAUSALS_CATALOG.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.code} · {c.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleCopyCausal}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-red-300 dark:border-red-800 text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors cursor-pointer"
                    >
                      {copiedCausal ? <Check size={13} /> : <Copy size={13} />}
                      {copiedCausal ? 'Copiada' : 'Copiar causal'}
                    </button>
                  </div>
                </div>
                <p className="text-sm text-red-900 dark:text-red-200 leading-relaxed">
                  {result.rejectionCausal}
                </p>
              </div>
            )}

            {/* 4-Column Tabular KPI Strip */}
            {(() => {
              const kpiDedup = deduplicateExperienceCollections(
                result.teachingExperience || [],
                result.professionalExperience || []
              );
              const kpiTeachCloned = kpiDedup.teachingExperience.map((e) => ({ ...e }));
              const kpiProfCloned = kpiDedup.professionalExperience.map((e) => ({ ...e }));
              const kpiCutoff = resolveQualifyingTitleCutoff(result.educationAnalysis || []);
              const kpiOpts = kpiCutoff
                ? {
                    minQualifyingDateMs: kpiCutoff.cutoffMs,
                    qualifyingTitleDateLabel: kpiCutoff.formattedDate,
                    qualifyingTitleName: kpiCutoff.title,
                  }
                : undefined;
              const kpiTeach = calculateNetDuration(kpiTeachCloned, 'Docente', kpiOpts);
              const kpiProf = calculateNetDuration(kpiProfCloned, 'Laboral', kpiOpts);
              const kpiPreGradDays =
                kpiTeach.preGraduationDaysExcluded + kpiProf.preGraduationDaysExcluded;

              return (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-200 dark:border-[#1B3447]">
                  <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#07131B]">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Experiencia Docente Neta
                    </p>
                    <p className="mt-1 text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                      {kpiTeach.months}m {kpiTeach.days}d
                    </p>
                    {kpiCutoff && (
                      <p className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        Desde título: {kpiCutoff.formattedDate}
                      </p>
                    )}
                  </div>
                  <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#07131B]">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Experiencia Laboral Neta
                    </p>
                    <p className="mt-1 text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                      {kpiProf.months}m {kpiProf.days}d
                    </p>
                    {kpiCutoff && (
                      <p className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {kpiPreGradDays > 0
                          ? `${kpiPreGradDays}d previos al grado excluidos`
                          : `Desde título: ${kpiCutoff.formattedDate}`}
                      </p>
                    )}
                  </div>
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#07131B]">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Trayectoria SENA (Matriz CIES)
                </p>
                <p className="mt-1 text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                  {result.preselectionCriteria?.senaExperienceMonths ??
                    Math.floor(
                      ((result.preselectionCriteria?.senaExperienceYears ?? 0) *
                        365.25) /
                        30
                    )}
                  m{' '}
                  {result.preselectionCriteria?.senaExperienceDays ??
                    Math.round(
                      (result.preselectionCriteria?.senaExperienceYears ?? 0) *
                        365.25
                    ) % 30}
                  d
                </p>
                <p className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Columna Años = 0 · Equiv.{' '}
                  {result.preselectionCriteria?.senaExperienceYears ?? 0}a
                </p>
              </div>
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-[#07131B]">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Modalidad Contractual 2027
                </p>
                <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {result.modalityCalculation?.feePercentage
                    ? `${result.modalityCalculation.monthlyHours} h/mes · ${result.modalityCalculation.feePercentage}%`
                    : 'Por Horas'}
                </p>
                  <p className="mt-0.5 text-xs font-mono tabular-nums text-[#2D8600] dark:text-[#39A900]">
                    {result.modalityCalculation?.estimatedFee
                      ? formatCOP(result.modalityCalculation.estimatedFee)
                      : 'Según tabla vigente 2027'}
                  </p>
                </div>
              </div>
              );
            })()}

            {/* Circular 216 Specific Checks */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-4 border-t border-slate-200 dark:border-[#1B3447]">
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Verificación Nivel Tecnológico (Circular 216, Lit. c)
                </p>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {result.technologicalLevelCheck?.applicable
                    ? result.technologicalLevelCheck.compliant
                      ? `CUMPLE título superior (${result.technologicalLevelCheck.highestTitleDetected})`
                      : `NO CUMPLE título superior (${result.technologicalLevelCheck.highestTitleDetected})`
                    : `No aplica nivel tecnológico · Mayor título: ${
                        result.technologicalLevelCheck?.highestTitleDetected || 'Detectado'
                      }`}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {result.technologicalLevelCheck?.explanation}
                </p>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Criterios Objetivos de Preselección (Circular 216, Lit. g)
                </p>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {priorityLabel(result.preselectionCriteria?.priorityTier)}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {result.preselectionCriteria?.prioritySummary}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  g.1 Protección Constitucional 2026:{' '}
                  <strong>
                    {result.preselectionCriteria?.constitutionalProtection2026
                      ? 'Acreditada'
                      : 'No acreditada'}
                  </strong>{' '}
                  · g.2 Curva &gt;10 años SENA:{' '}
                  <strong>
                    {result.preselectionCriteria?.learningCurveOver10Years
                      ? 'Sí supera 10 años'
                      : 'No supera 10 años'}
                  </strong>
                </p>
              </div>
            </div>
          </div>

          {/* VRM Matrix: Requirement-to-Evidence Structured Verification (CNSC–Servinformación Best Practice) */}
          {result.vrmRequirementsMatrix && result.vrmRequirementsMatrix.length > 0 && (
            <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-[#1B3447] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Matriz VRM — Verificación Requisito a Evidencia
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Contraste estructurado entre cada criterio exigido en el diseño curricular y el soporte documental acreditado
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {result.vrmRequirementsMatrix.filter((r) => r.status === 'CUMPLE').length}/
                  {result.vrmRequirementsMatrix.length} criterios cumplidos
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4 font-semibold">Criterio VRM</th>
                      <th className="py-3 px-4 font-semibold">Requisito del Perfil</th>
                      <th className="py-3 px-4 font-semibold">Evidencia y Soporte Encontrado</th>
                      <th className="py-3 px-4 font-semibold">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                    {result.vrmRequirementsMatrix.map((row, idx) => (
                      <tr
                        key={idx}
                        className="hover:bg-slate-50/70 dark:hover:bg-[#07131B]/50 transition-colors"
                      >
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {row.criterionArea}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300 leading-relaxed">
                          {row.requiredCriteria}
                        </td>
                        <td className="py-3 px-4 text-slate-800 dark:text-slate-200 leading-relaxed">
                          <p>{row.matchedEvidence}</p>
                          {(row.sourceFileName || row.confidenceLevel) && (
                            <p className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {row.sourceFileName || 'Sin archivo específico'}
                              {row.confidenceLevel ? ` · Confianza ${row.confidenceLevel}` : ''}
                            </p>
                          )}
                          {row.notes && (
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {row.notes}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-semibold">
                          <span
                            className={
                              row.status === 'CUMPLE'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : row.status === 'NO_CUMPLE'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }
                          >
                            {row.status === 'NO_CUMPLE'
                              ? 'NO CUMPLE'
                              : row.status === 'VERIFICAR'
                              ? 'VERIFICAR'
                              : row.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Cross-Validation Table: Declared in HV APE vs. Physical Supports */}
          {result.apeCrossValidation && result.apeCrossValidation.length > 0 && (
            <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-[#1B3447] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Convalidación Cruzada: Hoja de Vida APE vs. Soportes Adjuntos
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Contraste automático entre la información diligenciada en plataforma y los documentos probatorios reales
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {result.apeCrossValidation.filter(
                    (i) => i.status === 'DISCREPANCIA' || i.status === 'SIN_SOPORTE'
                  ).length}{' '}
                  alerta(s) de cruce
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4 font-semibold">Dimensión</th>
                      <th className="py-3 px-4 font-semibold">Declarado en HV APE</th>
                      <th className="py-3 px-4 font-semibold">Hallado en Soportes</th>
                      <th className="py-3 px-4 font-semibold">Resultado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                    {result.apeCrossValidation.map((item, idx) => (
                      <tr
                        key={idx}
                        className="hover:bg-slate-50/70 dark:hover:bg-[#07131B]/50 transition-colors"
                      >
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {item.dimension}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                          {item.declaredInApe}
                        </td>
                        <td className="py-3 px-4 text-slate-800 dark:text-slate-200">
                          <p>{item.foundInSupport}</p>
                          {item.sourceFileName && (
                            <p className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {item.sourceFileName}
                            </p>
                          )}
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {item.impactNote}
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-semibold">
                          <span
                            className={
                              item.status === 'CONVALIDADO'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : item.status === 'SOPORTE_ADICIONAL'
                                ? 'text-[#00324D] dark:text-[#7DD3FC]'
                                : 'text-red-700 dark:text-red-400'
                            }
                          >
                            {item.status === 'SIN_SOPORTE'
                              ? 'SIN SOPORTE'
                              : item.status === 'SOPORTE_ADICIONAL'
                              ? 'SOPORTE ADICIONAL'
                              : item.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Education Table */}
          <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-[#1B3447] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Formación Académica Detectada (Formal vs. ETDH / Informal) y Verificación de IES
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pulse clic sobre la entidad emisora para consultar contacto y registrar corroboración
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  Validación directa de títulos:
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
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                Directiva 022/2026 PGN (Num. 4, 8 y 9): el registro en SIGEP II no prueba autenticidad; registre constancia de fuente, fecha, resultado y responsable al consultar. Toda inconsistencia exige aclaración y debido proceso.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">Clasificación VRM</th>
                    <th className="py-3 px-4 font-semibold">Título</th>
                    <th className="py-3 px-4 font-semibold">Entidad Emisora (Clic para contactar)</th>
                    <th className="py-3 px-4 font-semibold">Fecha</th>
                    <th className="py-3 px-4 font-semibold">Autenticidad</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                  {(result.educationAnalysis || []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 px-4 text-center text-slate-500">
                        No se identificaron títulos académicos en los archivos cargados.
                      </td>
                    </tr>
                  ) : (
                    result.educationAnalysis.map((edu, idx) => {
                      const entityLabel = edu.issuingEntity || edu.institution;
                      return (
                        <tr
                          key={idx}
                          className="hover:bg-slate-50/70 dark:hover:bg-[#07131B]/50 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <p
                              className={`font-semibold ${
                                edu.educationCategory === 'Educación Informal'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : edu.educationCategory === 'Educación para el Trabajo (ETDH)'
                                  ? 'text-[#00324D] dark:text-[#7DD3FC]'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {edu.educationCategory || edu.type}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {edu.academicLevel || edu.type}
                              {edu.hoursOrCredits ? ` · ${edu.hoursOrCredits}` : ''}
                            </p>
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                            <p>{edu.title}</p>
                            {(edu.sourceFileName || edu.confidenceLevel) && (
                              <p className="mt-0.5 text-[11px] font-normal font-mono text-slate-500 dark:text-slate-400">
                                {edu.sourceFileName || 'Soporte cargado'}
                                {edu.confidenceLevel
                                  ? ` · Confianza ${edu.confidenceLevel}`
                                  : ''}
                              </p>
                            )}
                            {edu.evidenceQuote && (
                              <p className="mt-0.5 text-[11px] font-normal italic text-slate-500 dark:text-slate-400 line-clamp-2">
                                &ldquo;{edu.evidenceQuote}&rdquo;
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {entityLabel ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenEntityContact(
                                    entityLabel,
                                    edu.entityType || 'Universidad / IES',
                                    `${edu.type}: ${edu.title} (${edu.date})`,
                                    candidate.name,
                                    candidate.documentId
                                  )
                                }
                                className="inline-flex items-center gap-1.5 font-semibold text-[#00324D] dark:text-[#7DD3FC] hover:text-[#2D8600] dark:hover:text-[#39A900] underline decoration-dotted underline-offset-4 text-left cursor-pointer"
                              >
                                <PhoneCall size={13} className="shrink-0" />
                                <span>{entityLabel}</span>
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {edu.date}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                edu.authenticityStatus === 'ALERTA_AUTENTICIDAD'
                                  ? 'text-red-600 dark:text-red-400'
                                  : edu.authenticityStatus === 'REQUIERE_CORROBORACIÓN'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              <ShieldCheck size={13} />
                              {edu.authenticityStatus || 'VERIFICABLE'}
                            </span>
                            {edu.authenticityNotes && (
                              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                {edu.authenticityNotes}
                              </p>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Experience Table */}
          <div className="bg-white dark:bg-[#0C1E2B] border border-slate-200 dark:border-[#1B3447] rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-[#1B3447] flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Certificaciones de Experiencia Docente y Laboral
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pulse clic en la empresa o entidad para corroborar telefónicamente o por correo
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-[#07131B] border-b border-slate-200 dark:border-[#1B3447] text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 font-semibold">Entidad Emisora (Clic para contactar)</th>
                    <th className="py-3 px-4 font-semibold">Cargo / Rol</th>
                    <th className="py-3 px-4 font-semibold">Tipo</th>
                    <th className="py-3 px-4 font-semibold">Período</th>
                    <th className="py-3 px-4 font-semibold text-right">Duración</th>
                    <th className="py-3 px-4 font-semibold">Autenticidad</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#1B3447]">
                  {(() => {
                    const dedupViewExp = deduplicateExperienceCollections(
                      result.teachingExperience || [],
                      result.professionalExperience || []
                    );
                    const viewTeachCloned = dedupViewExp.teachingExperience.map((e) => ({ ...e }));
                    const viewProfCloned = dedupViewExp.professionalExperience.map((e) => ({ ...e }));
                    const viewCutoff = resolveQualifyingTitleCutoff(result.educationAnalysis || []);
                    const viewOpts = viewCutoff
                      ? {
                          minQualifyingDateMs: viewCutoff.cutoffMs,
                          qualifyingTitleDateLabel: viewCutoff.formattedDate,
                          qualifyingTitleName: viewCutoff.title,
                        }
                      : undefined;
                    calculateNetDuration(viewTeachCloned, 'Docente', viewOpts);
                    calculateNetDuration(viewProfCloned, 'Laboral', viewOpts);
                    const uniqueExpRows = [...viewTeachCloned, ...viewProfCloned];
                    if (uniqueExpRows.length === 0) {
                      return (
                        <tr>
                          <td colSpan={6} className="py-6 px-4 text-center text-slate-500">
                            No se detectaron certificaciones de experiencia.
                          </td>
                        </tr>
                      );
                    }
                    return uniqueExpRows.map((exp, idx) => {
                      const entityLabel = exp.issuingEntity || exp.company;
                      return (
                        <tr
                          key={idx}
                          className={`transition-colors ${
                            exp.preGraduationExcluded
                              ? 'bg-amber-50/40 dark:bg-amber-950/15 hover:bg-amber-50/70 dark:hover:bg-amber-950/25'
                              : 'hover:bg-slate-50/70 dark:hover:bg-[#07131B]/50'
                          }`}
                        >
                          <td className="py-3 px-4">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenEntityContact(
                                  entityLabel,
                                  exp.entityType || 'Empresa',
                                  `Certificación laboral: ${exp.role} (${exp.startDate} a ${exp.endDate})`,
                                  candidate.name,
                                  candidate.documentId
                                )
                              }
                              className="inline-flex items-center gap-1.5 font-semibold text-[#00324D] dark:text-[#7DD3FC] hover:text-[#2D8600] dark:hover:text-[#39A900] underline decoration-dotted underline-offset-4 text-left cursor-pointer"
                            >
                              <PhoneCall size={13} className="shrink-0" />
                              <span>{entityLabel}</span>
                            </button>
                          </td>
                          <td className="py-3 px-4 text-slate-800 dark:text-slate-200">
                            <p>{exp.role}</p>
                            {(exp.sourceFileName || exp.confidenceLevel) && (
                              <p className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                {exp.sourceFileName || 'Certificación cargada'}
                                {exp.confidenceLevel
                                  ? ` · Confianza ${exp.confidenceLevel}`
                                  : ''}
                              </p>
                            )}
                            {exp.evidenceQuote && (
                              <p className="mt-0.5 text-[11px] italic text-slate-500 dark:text-slate-400 line-clamp-2">
                                &ldquo;{exp.evidenceQuote}&rdquo;
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                            {exp.category}
                            {exp.isSenaExperience ? ' · SENA' : ''}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            <div>
                              {exp.startDate} — {exp.endDate}
                            </div>
                            {exp.effectiveStartDate &&
                              (exp.preGraduationDaysDiscounted || 0) > 0 && (
                                <div className="mt-0.5 text-[10px] text-amber-700 dark:text-amber-400">
                                  Cómputo desde {exp.effectiveStartDate}
                                </div>
                              )}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            <div>
                              {Math.floor(exp.durationMonths || 0)}m{' '}
                              {Math.floor(exp.durationDays || 0)}d
                            </div>
                            {exp.preGraduationExcluded && (
                              <div className="mt-0.5 text-[10px] font-sans font-medium text-amber-700 dark:text-amber-400">
                                Anterior a título ({exp.qualifyingTitleDateUsed || viewCutoff?.formattedDate})
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`font-semibold ${
                                exp.authenticityStatus === 'ALERTA_AUTENTICIDAD'
                                  ? 'text-red-600 dark:text-red-400'
                                  : exp.authenticityStatus === 'REQUIERE_CORROBORACIÓN'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {exp.authenticityStatus || 'VERIFICABLE'}
                            </span>
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {result && (
        <CandidateSheetExportModal
          isOpen={isExportModalOpen}
          onClose={() => setIsExportModalOpen(false)}
          candidate={candidate}
          result={result}
          profileText={profileText}
          evaluatorIdentity={evaluatorIdentity}
          corroborationLogs={getRelevantLogs()}
          accessToken={workspaceAccessToken}
          isConnectingSheets={isConnectingSheets}
          userEmail={cloudUserEmail}
          onConnectGoogleSheets={
            onConnectGoogleSheets || (async () => undefined)
          }
          onTokenExpired={onWorkspaceTokenExpired || (() => undefined)}
          onExportPdf={handleExportPdf}
          isExportingPdf={isExportingPdf}
        />
      )}

      <ConfirmDialog
        isOpen={confirmResetOpen}
        title="¿Limpiar formulario y soportes cargados?"
        description="Se borrará el borrador actual del aspirante, el perfil curricular pegado, los soportes cargados y el dictamen visible en pantalla. Los aspirantes ya guardados en la pestaña Preselección no se verán afectados."
        confirmLabel="Sí, limpiar formulario"
        cancelLabel="Conservar borrador"
        variant="danger"
        onConfirm={performReset}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
};
