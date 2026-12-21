export type ProgramLevel =
  | 'formacion_complementaria'
  | 'auxiliar_operario'
  | 'tecnico'
  | 'tecnologo'
  | 'especializacion_tecnologica';

export type ContractModality =
  | 'horas'
  | 'periodo_fijo_160'
  | 'periodo_fijo_120'
  | 'periodo_fijo_80';

export type AuthenticityStatus =
  | 'VERIFICABLE'
  | 'REQUIERE_CORROBORACIÓN'
  | 'ALERTA_AUTENTICIDAD';

export type ConfidenceLevel = 'ALTA' | 'MEDIA' | 'BAJA';

export interface EvaluatorIdentity {
  name: string;
  role: string;
}

export type EducationCategory =
  | 'Educación Formal'
  | 'Educación para el Trabajo (ETDH)'
  | 'Educación Informal';

export type VrmRequirementStatus =
  | 'CUMPLE'
  | 'PARCIAL'
  | 'NO_CUMPLE'
  | 'VERIFICAR';

export type ApeCrossValidationStatus =
  | 'CONVALIDADO'
  | 'DISCREPANCIA'
  | 'SIN_SOPORTE'
  | 'SOPORTE_ADICIONAL';

export type VrmRoutingStatus =
  | 'APROBACION_DIRECTA'
  | 'REVISION_DIRIGIDA'
  | 'AUDITORIA_HUMANA_OBLIGATORIA';

export interface VrmRequirementMatch {
  criterionArea:
    | 'Educación Formal'
    | 'Educación Informal / ETDH'
    | 'Tarjeta Profesional / Habilitación'
    | 'Experiencia Laboral Relacionada'
    | 'Experiencia Docente'
    | 'Competencias / Alternativa Curricular';
  requiredCriteria: string;
  matchedEvidence: string;
  sourceFileName?: string;
  status: VrmRequirementStatus;
  confidenceLevel?: ConfidenceLevel;
  notes?: string;
}

export interface ApeCrossValidationItem {
  dimension:
    | 'Identidad'
    | 'Educación Formal'
    | 'Educación Informal / ETDH'
    | 'Experiencia Laboral'
    | 'Experiencia Docente';
  declaredInApe: string;
  foundInSupport: string;
  sourceFileName?: string;
  status: ApeCrossValidationStatus;
  impactNote: string;
}

export interface VerificationAuditSummary {
  overallConfidence: ConfidenceLevel;
  vrmRoutingStatus?: VrmRoutingStatus;
  vrmRoutingReason?: string;
  formalEducationCount?: number;
  informalEducationCount?: number;
  crossValidationDiscrepancies?: number;
  overlapDaysRemovedTeaching: number;
  overlapDaysRemovedProfessional: number;
  futureOrInvertedDateAlerts: string[];
  lowConfidenceItems: string[];
  citedItemsCount: number;
  totalExtractedItems: number;
  deterministicChecks: string[];
  qualifyingTitleDate?: string;
  qualifyingTitleLabel?: string;
  preGraduationDaysExcluded?: number;
}

export interface ManualOverrideInfo {
  adjusted: boolean;
  originalConcept: 'CUMPLE' | 'NO CUMPLE';
  justificationNote: string;
  adjustedAt: string;
  adjustedBy?: string;
}

export type IssuingEntityType =
  | 'Universidad / IES'
  | 'Empresa'
  | 'Entidad Pública'
  | 'Consejo Profesional'
  | 'Entidad Financiera / Salud'
  | 'Otro';

export type RejectionCausalCode =
  | 'NINGUNA'
  | 'C-01'
  | 'C-02'
  | 'C-03'
  | 'C-04'
  | 'C-05'
  | 'C-06';

export type ApeLifecycleStatus =
  | 'Para verificación HV'
  | 'CUMPLE'
  | 'NO CUMPLE'
  | 'Preseleccionado'
  | 'Seleccionado'
  | 'Contratado';

export type PriorityTier2027 =
  | 'G1_PROTECCION_CONSTITUCIONAL'
  | 'G2_CURVA_APRENDIZAJE'
  | 'G3_CRITERIOS_OBJETIVOS';

export type CorroborationChannel =
  | 'Llamada telefónica'
  | 'Correo electrónico'
  | 'Portal oficial de validación';

export type CorroborationOutcome =
  | 'Confirmado auténtico'
  | 'Pendiente de respuesta'
  | 'Inconsistencia / Alerta';

export interface CorroborationLogEntry {
  id: string;
  entityName: string;
  entityType: string;
  candidateName?: string;
  candidateId?: string;
  documentContext?: string;
  channel: CorroborationChannel;
  outcome: CorroborationOutcome;
  contactedPerson: string;
  notes: string;
  loggedAt: string;
}

export interface CandidateProfile {
  name: string;
  documentId: string;
  needCode?: string;
  programLevel: ProgramLevel;
  contractModality: ContractModality;
  baseRate: string;
  specialProtectionClaimed: boolean;
}

export interface EducationItem {
  type: 'Diploma' | 'Acta' | 'Tarjeta' | 'Certificacion' | 'Otro';
  educationCategory?: EducationCategory;
  academicLevel?: string;
  hoursOrCredits?: string;
  meetsProfileRequirement?: boolean;
  title: string;
  institution: string;
  issuingEntity?: string;
  entityType?: IssuingEntityType;
  date: string;
  hierarchyLevel: number;
  authenticityStatus?: AuthenticityStatus;
  authenticityNotes?: string;
  sourceFileName?: string;
  evidenceQuote?: string;
  confidenceLevel?: ConfidenceLevel;
}

export interface ExperienceItem {
  company: string;
  issuingEntity?: string;
  entityType?: IssuingEntityType;
  role: string;
  startDate: string;
  endDate: string;
  durationMonths: number;
  durationDays: number;
  category: 'Docente' | 'Laboral';
  isSenaExperience?: boolean;
  description: string;
  authenticityStatus?: AuthenticityStatus;
  authenticityNotes?: string;
  sourceFileName?: string;
  evidenceQuote?: string;
  confidenceLevel?: ConfidenceLevel;
  preGraduationExcluded?: boolean;
  preGraduationDaysDiscounted?: number;
  effectiveStartDate?: string;
  qualifyingTitleDateUsed?: string;
}

export interface PreselectionCriteria2027 {
  constitutionalProtection2026: boolean;
  constitutionalProtectionNotes: string;
  learningCurveOver10Years: boolean;
  senaExperienceYears: number;
  senaExperienceMonths?: number;
  senaExperienceDays?: number;
  learningCurveNotes: string;
  priorityTier: PriorityTier2027;
  prioritySummary: string;
}

export interface TechnologicalLevelCheck {
  applicable: boolean;
  compliant: boolean;
  highestTitleDetected: string;
  explanation: string;
}

export interface ModalityCalculation {
  modality: ContractModality;
  label: string;
  monthlyHours: number | null;
  feePercentage: number | null;
  estimatedFee: number | null;
  normativeReference: string;
}

export interface EvaluationResult {
  concept: 'CUMPLE' | 'NO CUMPLE';
  rejectionCausalCode?: RejectionCausalCode;
  rejectionCausalCategory?: string;
  rejectionCausal: string;
  reasoning: string;
  technologicalLevelCheck: TechnologicalLevelCheck;
  preselectionCriteria: PreselectionCriteria2027;
  modalityCalculation: ModalityCalculation;
  educationAnalysis: EducationItem[];
  teachingExperience: ExperienceItem[];
  professionalExperience: ExperienceItem[];
  totalTeachingMonths: number;
  totalTeachingDays: number;
  totalProfessionalMonths: number;
  totalProfessionalDays: number;
  missingRequirements: string[];
  hasSenaExperience: boolean;
  vrmRequirementsMatrix?: VrmRequirementMatch[];
  apeCrossValidation?: ApeCrossValidationItem[];
  verificationAudit?: VerificationAuditSummary;
  manualOverride?: ManualOverrideInfo;
}

export interface DocumentCheck {
  itemNumber?: number;
  documentName: string;
  matchedFileName?: string;
  status: 'CORRECTO' | 'OBSERVACIÓN' | 'FALTANTE';
  observation: string;
  issuingEntity?: string;
  entityType?: IssuingEntityType;
  authenticityStatus?: AuthenticityStatus;
  authenticityIndicators?: string;
  headerAndLogoDetails?: string;
  evidenceQuote?: string;
  confidenceLevel?: ConfidenceLevel;
}

export interface IdentityVerification {
  namesMatch: boolean;
  idsMatch: boolean;
  detectedName?: string;
  detectedId?: string;
  mismatchDetails: string;
}

export interface RevisionResult {
  candidateName: string;
  candidateId: string;
  overallStatus: string;
  authenticitySummary?: string;
  identityVerification: IdentityVerification;
  checklist: DocumentCheck[];
  technicalSummary: string;
  verificationAudit?: VerificationAuditSummary;
}

export interface CommitteeCandidateRecord {
  id: string;
  needCode: string;
  candidateName: string;
  candidateId: string;
  programLevel: ProgramLevel;
  contractModality: ContractModality;
  apeStatus: ApeLifecycleStatus;
  concept: 'CUMPLE' | 'NO CUMPLE' | 'PENDIENTE';
  rejectionCausalCode: RejectionCausalCode;
  rejectionCausal: string;
  priorityTier: PriorityTier2027;
  constitutionalProtection2026: boolean;
  learningCurveOver10Years: boolean;
  senaExperienceYears: number;
  senaExperienceMonths?: number;
  senaExperienceDays?: number;
  totalTeachingMonths: number;
  totalProfessionalMonths: number;
  technologicalCompliant: boolean;
  priorityTieBreakNote: string;
  revisionCorrectCount?: number;
  revisionObservationCount?: number;
  revisionMissingCount?: number;
  identityVerified?: boolean;
  preselectedAt?: string;
  reNotificationCount?: number;
  reNotificationReason?: string;
  evaluatorName?: string;
  evaluatorRole?: string;
  confidenceLevel?: ConfidenceLevel;
  manuallyAdjusted?: boolean;
  manualOverrideNote?: string;
  driveMatrixLogged?: boolean;
  driveExcelUploaded?: boolean;
  drivePdfSignedUploaded?: boolean;
  createdByUid?: string;
  updatedByUid?: string;
  updatedByName?: string;
  updatedAt: string;
  createdAt: string;
}

export interface NeedProfileTemplate {
  id: string;
  needCode: string;
  title: string;
  programLevel: ProgramLevel;
  contractModality: ContractModality;
  baseRate: string;
  profileText: string;
  curriculumFileName?: string;
  programCode?: string;
  updatedBy?: string;
  createdByUid?: string;
  updatedAt: string;
}

export interface CurriculumInstructorProfileOption {
  profileLabel: string;
  isPrimaryTechnical: boolean;
  competenceCodes: string[];
  academicSummary: string;
  experienceSummary: string;
  academicAlternatives: string;
  experienceAlternatives: string;
  instructorCompetencies: string[];
  profileText: string;
}

export interface CurriculumExtractionResult {
  programName: string;
  programCode: string;
  programLevel: ProgramLevel;
  programLevelLabel?: string;
  suggestedTitle: string;
  curriculumFileName: string;
  academicSummary: string;
  experienceSummary: string;
  competencies: string[];
  competenciesCount: number;
  profileText: string;
  instructorProfiles?: CurriculumInstructorProfileOption[];
}

export interface CenterMemberSummary {
  uid: string;
  displayName: string;
  evaluatorRole: string;
  role: 'evaluator' | 'admin';
}

export interface CommitteeBackupPayload {
  version: '2027.1';
  exportedAt: string;
  regional: string;
  records: CommitteeCandidateRecord[];
  corroborationLogs: CorroborationLogEntry[];
  needProfiles?: NeedProfileTemplate[];
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface EntityContactLookupResult {
  entityName: string;
  officialFullName: string;
  entityType: string;
  nit: string;
  city: string;
  address: string;
  phones: { label: string; number: string }[];
  emails: { label: string; email: string }[];
  website: string;
  verificationPortalUrl: string;
  verificationGuidance: string;
  sources: GroundingSource[];
  searchedAt: string;
}

export interface NormativeSearchResponse {
  answer: string;
  sources: GroundingSource[];
  searchedAt: string;
}

export interface MicrositeUpdateItem {
  title: string;
  detail: string;
  impact: 'CRÍTICO' | 'INFORMATIVO' | 'OPERATIVO';
}

export interface MicrositeCheckResponse {
  checkedAt: string;
  micrositeUrl: string;
  currentStage: string;
  stageWindow: string;
  headlineSummary: string;
  updatesDetected: MicrositeUpdateItem[];
  criticalAlerts: string[];
  sources: GroundingSource[];
}

export interface DocumentAnalysisResult {
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  documentType: string;
  executiveSummary: string;
  keyPoints: string[];
  structuredData: { label: string; value: string }[];
  alertsAndRisks: string[];
  detectedIssuingEntity?: string;
  detectedEntityType?: IssuingEntityType;
  suggestedQuestions: string[];
}

export interface DocumentQAMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

export type FileCategory = 'academic' | 'experience' | 'special' | 'revision';

export interface UploadedFileItem {
  id: string;
  file: File;
  category: FileCategory;
}
