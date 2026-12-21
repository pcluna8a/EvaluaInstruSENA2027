import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildModalityCalculation,
  calculateNetDuration,
  parseFlexibleDate,
  resolveQualifyingTitleCutoff,
} from '../utils/deterministicExperienceEngine.ts';
import {
  deduplicateEducationItems,
  deduplicateExperienceCollections,
} from '../utils/experienceDeduplicator.ts';
import {
  buildCandidateValidationSheetModel,
  buildSheetsFormattingRequests,
} from '../services/candidateValidationSheetService.ts';
import {
  SlidingWindowRateLimiter,
  verifyFirebaseIdToken,
} from '../utils/serverSecurity.ts';
import type {
  CandidateProfile,
  EducationItem,
  EvaluationResult,
  ExperienceItem,
} from '../types.ts';

// ============================================================================
// 1. Deterministic Experience & Modality Calculation Engine
// ============================================================================

test('parseFlexibleDate parses DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD in UTC and rejects invalid calendar dates', () => {
  assert.equal(parseFlexibleDate('09/02/2011'), Date.UTC(2011, 1, 9));
  assert.equal(parseFlexibleDate('27-12-2011'), Date.UTC(2011, 11, 27));
  assert.equal(parseFlexibleDate('2024-02-29'), Date.UTC(2024, 1, 29)); // leap year valid
  assert.equal(parseFlexibleDate('29/02/2023'), null); // non-leap year invalid
  assert.equal(parseFlexibleDate('31/02/2024'), null); // impossible date
  assert.equal(parseFlexibleDate(''), null);
});

test('calculateNetDuration removes overlapping days accurately without DST drift', () => {
  const fixedNow = Date.UTC(2026, 11, 20);
  const items: ExperienceItem[] = [
    {
      company: 'Synergy Troop',
      role: 'Asistente Administrativo',
      startDate: '08/01/2019',
      endDate: '01/05/2026',
      durationMonths: 0,
      durationDays: 0,
      category: 'Laboral',
      description: 'Gestión administrativa y soporte documental',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
    {
      company: 'Amazon.com / The Work Number',
      role: 'Operations Associate',
      startDate: '10/10/2021',
      endDate: '17/12/2024',
      durationMonths: 0,
      durationDays: 0,
      category: 'Laboral',
      description: 'Operaciones y logística administrativa',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
  ];

  const audit = calculateNetDuration(items, 'Experiencia Laboral', fixedNow);

  // Synergy spans 2019-01-08 to 2026-05-01 inclusive = 2671 days; Amazon (1165 days) is 100% inside it
  assert.equal(audit.totalDays, 2671);
  assert.equal(audit.overlapDaysRemoved, 1165);
  assert.equal(audit.months, Math.floor(2671 / 30));
  assert.equal(audit.days, 2671 % 30);
  assert.equal(audit.futureOrInvertedDateAlerts.length, 0);
});

test('calculateNetDuration flags inverted and future dates without crashing', () => {
  const fixedNow = Date.UTC(2026, 11, 20);
  const items: ExperienceItem[] = [
    {
      company: 'Entidad Invertida',
      role: 'Instructor',
      startDate: '30/06/2024',
      endDate: '01/01/2024',
      durationMonths: 0,
      durationDays: 0,
      category: 'Docente',
      description: 'Docencia técnica',
      authenticityStatus: 'REQUIERE_CORROBORACIÓN',
      confidenceLevel: 'BAJA',
    },
    {
      company: 'Entidad Futura',
      role: 'Instructor',
      startDate: '01/01/2027',
      endDate: '30/06/2027',
      durationMonths: 0,
      durationDays: 0,
      category: 'Docente',
      description: 'Docencia técnica',
      authenticityStatus: 'REQUIERE_CORROBORACIÓN',
      confidenceLevel: 'BAJA',
    },
  ];

  const audit = calculateNetDuration(items, 'Experiencia Docente', fixedNow);
  assert.ok(
    audit.futureOrInvertedDateAlerts.some((a) => a.includes('Fechas invertidas')),
    'Must flag inverted date range'
  );
  assert.ok(
    audit.futureOrInvertedDateAlerts.some((a) => a.includes('futura')),
    'Must flag future date range'
  );
  assert.equal(audit.parsedRangeCount, 1);
});

test('buildModalityCalculation computes SENA 2027 fee percentages accurately', () => {
  const m160 = buildModalityCalculation('periodo_fijo_160', '4500000');
  assert.equal(m160.monthlyHours, 160);
  assert.equal(m160.feePercentage, 100);
  assert.equal(m160.estimatedFee, 4500000);

  const m120 = buildModalityCalculation('periodo_fijo_120', '$4,500,000');
  assert.equal(m120.monthlyHours, 120);
  assert.equal(m120.feePercentage, 75);
  assert.equal(m120.estimatedFee, 3375000);

  const m80 = buildModalityCalculation('periodo_fijo_80', '4500000');
  assert.equal(m80.monthlyHours, 80);
  assert.equal(m80.feePercentage, 50);
  assert.equal(m80.estimatedFee, 2250000);
});

// ============================================================================
// 2. Forensic Deduplication of Employment Certificates & Academic Degrees
// ============================================================================

test('deduplicateExperienceCollections eliminates duplicate SENA PDFs uploaded under different filenames while preserving distinct concurrent jobs', () => {
  const professional: ExperienceItem[] = [
    {
      company: 'Servicio Nacional de Aprendizaje SENA - Regional Huila',
      role: 'Apoyo Administrativo',
      startDate: '09-02-2012',
      endDate: '29-06-2012',
      durationMonths: 4,
      durationDays: 22,
      category: 'Laboral',
      isSenaExperience: true,
      description: 'Apoyo a la gestión administrativa',
      sourceFileName: 'CERTIFICACION LABORAL SENA.pdf',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
    {
      company: 'SENA Regional Huila - Grupo de Gestión del Talento Humano',
      role: 'Apoyo Administrativo',
      startDate: '21-07-2011',
      endDate: '27-12-2011',
      durationMonths: 5,
      durationDays: 10,
      category: 'Laboral',
      isSenaExperience: true,
      description: 'Apoyo a la gestión administrativa',
      sourceFileName: 'CERTIFICACION LABORAL SENA (2).pdf',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
    {
      company: 'Servicio Nacional de Aprendizaje SENA - Regional Huila',
      role: 'Apoyo Administrativo',
      startDate: '21-07-2011',
      endDate: '27-12-2011',
      durationMonths: 5,
      durationDays: 10,
      category: 'Laboral',
      isSenaExperience: true,
      description: 'Apoyo a la gestión administrativa',
      sourceFileName: 'CERTIFICACION LABORAL SENA.pdf',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
    {
      company: 'SENA Regional Huila - Grupo de Gestión del Talento Humano',
      role: 'Apoyo Administrativo',
      startDate: '09-02-2011',
      endDate: '30-06-2011',
      durationMonths: 4,
      durationDays: 22,
      category: 'Laboral',
      isSenaExperience: true,
      description: 'Apoyo a la gestión administrativa',
      sourceFileName: 'CERTIFICACION LABORAL SENA (2).pdf',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
    {
      company: 'Servicio Nacional de Aprendizaje SENA - Regional Huila',
      role: 'Apoyo Administrativo',
      startDate: '09-02-2011',
      endDate: '30-06-2011',
      durationMonths: 4,
      durationDays: 22,
      category: 'Laboral',
      isSenaExperience: true,
      description: 'Apoyo a la gestión administrativa',
      sourceFileName: 'CERTIFICACION LABORAL SENA.pdf',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
    // Two distinct concurrent employers during 2006-2007 MUST BOTH remain
    {
      company: 'CAFEXPO C.T.A.',
      role: 'Auxiliar Administrativo',
      startDate: '02-01-2006',
      endDate: '23-12-2007',
      durationMonths: 24,
      durationDays: 1,
      category: 'Laboral',
      description: 'Gestión administrativa y contable',
      sourceFileName: 'CERTIFICACION LABORAL CAFEXPO.pdf',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
    {
      company: 'BEL STAR S.A.',
      role: 'Asesora Comercial',
      startDate: '04-12-2006',
      endDate: '04-07-2007',
      durationMonths: 7,
      durationDays: 3,
      category: 'Laboral',
      description: 'Asesoría comercial y atención al cliente',
      sourceFileName: 'Certificación laboral Belstar_compressed.pdf',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
  ];

  const dedup = deduplicateExperienceCollections([], professional);
  assert.equal(dedup.duplicatesRemovedCount, 2);
  assert.equal(dedup.professionalExperience.length, 5);
  assert.equal(dedup.duplicateDetails.length, 2);

  const companies = dedup.professionalExperience.map((e) => e.company);
  assert.ok(companies.includes('CAFEXPO C.T.A.'));
  assert.ok(companies.includes('BEL STAR S.A.'));
});

test('deduplicateEducationItems removes duplicate diploma + acta de grado entries for the same degree', () => {
  const degrees: EducationItem[] = [
    {
      type: 'Diploma',
      academicLevel: 'Profesional',
      title: 'Administrador de Empresas',
      institution: 'Universidad Cooperativa de Colombia',
      date: '09/12/2004',
      hierarchyLevel: 4,
      meetsProfileRequirement: true,
      sourceFileName: 'DIPLOMA_UCC.pdf',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
    {
      type: 'Acta',
      academicLevel: 'Profesional',
      title: 'ADMINISTRADOR DE EMPRESAS',
      institution: 'Universidad Cooperativa de Colombia - Sede Neiva',
      date: '09-12-2004',
      hierarchyLevel: 4,
      meetsProfileRequirement: true,
      sourceFileName: 'ACTA_DE_GRADO_UCC.pdf',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
    {
      type: 'Diploma',
      academicLevel: 'Especialización',
      title: 'Especialista en Gerencia de Proyectos',
      institution: 'Corporación Universitaria Minuto de Dios - UNIMINUTO',
      date: '22/03/2013',
      hierarchyLevel: 5,
      meetsProfileRequirement: true,
      sourceFileName: 'ESP_UNIMINUTO.pdf',
      authenticityStatus: 'VERIFICABLE',
      confidenceLevel: 'ALTA',
    },
  ];

  const result = deduplicateEducationItems(degrees);
  assert.equal(result.educationAnalysis.length, 2);
  assert.equal(result.duplicatesRemovedCount, 1);
});

// ============================================================================
// 3. Official SENA Google Sheets Model & API v4 Schema Validation
// ============================================================================

test('candidateValidationSheetService builds official SENA sections and strictly valid Google Sheets API v4 batchUpdate requests', () => {
  const candidate: CandidateProfile = {
    needCode: 'NEC-2026-10827',
    name: 'Aspirante Prueba SENA',
    documentId: '10000001',
    programLevel: 'tecnologo',
    contractModality: 'periodo_fijo_160',
    baseRate: '4500000',
    specialProtectionClaimed: false,
  };

  const mockResult: EvaluationResult = {
    concept: 'CUMPLE',
    rejectionCausalCode: 'NINGUNA',
    rejectionCausal: '',
    reasoning: 'Cumple con formación profesional y experiencia requerida.',
    technologicalLevelCheck: {
      applicable: true,
      compliant: true,
      highestTitleDetected: 'Administrador de Empresas',
      explanation: 'Acredita título profesional en NBC Administración.',
    },
    preselectionCriteria: {
      priorityTier: 'G3_CRITERIOS_OBJETIVOS',
      constitutionalProtection2026: false,
      constitutionalProtectionNotes: 'No aplica',
      learningCurveOver10Years: false,
      senaExperienceYears: 1.1,
      senaExperienceMonths: 13,
      senaExperienceDays: 3,
      learningCurveNotes: 'Experiencia SENA inferior a 10 años.',
      prioritySummary: 'Criterios objetivos estándar',
    },
    modalityCalculation: buildModalityCalculation('periodo_fijo_160', '4500000'),
    educationAnalysis: [
      {
        type: 'Diploma',
        academicLevel: 'Profesional',
        title: 'Administrador de Empresas',
        institution: 'Universidad Cooperativa de Colombia',
        date: '09/12/2004',
        hierarchyLevel: 4,
        meetsProfileRequirement: true,
        authenticityStatus: 'VERIFICABLE',
        confidenceLevel: 'ALTA',
      },
      {
        type: 'Diploma',
        academicLevel: 'Especialización',
        title: 'Especialista en Gerencia de Proyectos',
        institution: 'UNIMINUTO',
        date: '22/03/2013',
        hierarchyLevel: 5,
        meetsProfileRequirement: true,
        authenticityStatus: 'VERIFICABLE',
        confidenceLevel: 'ALTA',
      },
    ],
    teachingExperience: [
      {
        company: 'Politécnico Americano',
        role: 'Docente',
        startDate: '02/02/2009',
        endDate: '30/06/2010',
        durationMonths: 17,
        durationDays: 4,
        category: 'Docente',
        description: 'Docencia en gestión administrativa',
        authenticityStatus: 'VERIFICABLE',
        confidenceLevel: 'ALTA',
      },
    ],
    professionalExperience: [
      {
        company: 'SENA Regional Huila',
        role: 'Apoyo Administrativo',
        startDate: '09/02/2011',
        endDate: '30/06/2011',
        durationMonths: 4,
        durationDays: 21,
        category: 'Laboral',
        isSenaExperience: true,
        description: 'Gestión administrativa',
        sourceFileName: 'CERTIFICACION LABORAL SENA.pdf',
        authenticityStatus: 'VERIFICABLE',
        confidenceLevel: 'ALTA',
      },
      {
        company: 'SENA Regional Huila - Grupo Talento Humano',
        role: 'Apoyo Administrativo',
        startDate: '09/02/2011',
        endDate: '30/06/2011',
        durationMonths: 4,
        durationDays: 21,
        category: 'Laboral',
        isSenaExperience: true,
        description: 'Gestión administrativa',
        sourceFileName: 'CERTIFICACION LABORAL SENA (2).pdf',
        authenticityStatus: 'VERIFICABLE',
        confidenceLevel: 'ALTA',
      },
    ],
    totalTeachingMonths: 17,
    totalTeachingDays: 4,
    totalProfessionalMonths: 4,
    totalProfessionalDays: 21,
    missingRequirements: [],
    hasSenaExperience: true,
  };

  const model = buildCandidateValidationSheetModel({
    candidate,
    result: mockResult,
    profileText: 'Asistencia Administrativa — Alternativa 1: Profesional en Administración',
    evaluatorIdentity: {
      name: 'EVALUADOR COMITE SENA',
      role: 'Instructor evaluador',
    },
    evaluationDate: new Date('2026-12-20T18:00:00.000Z'),
  });

  const flatText = model.values.flat().join('\n');
  for (const requiredSection of [
    '2. REQUISITOS ACADEMICOS',
    '2.1 EXPERIENCIA LABORAL',
    '3. PROTECCIÓN CONSTITUCIONAL',
    '4. EXPERIENCIA LABORAL',
    '4.1 EXPERIENCIA DOCENTE HORAS CÁTEDRA',
    '5. EXPERIENCIA LABORAL',
    '6. EXPERIENCIA INSTRUCTOR SENA',
    '7. GRADO DE SATISFACCIÓN',
    'CERTIFICACIONES DE COMPETENCIA',
    'CONCEPTO FINAL DE VERIFICACIÓN, PRELACIÓN Y TRAZABILIDAD',
  ]) {
    assert.ok(
      flatText.includes(requiredSection),
      `Expected official SENA sheet section "${requiredSection}" to be present`
    );
  }

  // Ensure the duplicate SENA period (09/02/2011 -> 30/06/2011) is NOT duplicated in section rows
  const senaPeriodRows = model.values.filter(
    (row) => row.includes('09/02/2011') && row.includes('30/06/2011')
  );
  assert.equal(
    senaPeriodRows.length,
    1,
    `Expected duplicate SENA PDF row to appear only once in sheet, found ${senaPeriodRows.length}`
  );

  // Validate Google Sheets API v4 request payload strictly (no decimal fontSize, no endColumnIndex)
  const requests = buildSheetsFormattingRequests(12345, model);
  assert.ok(requests.length > 50, 'Expected full set of formatting requests');

  for (const [idx, req] of requests.entries()) {
    const fontSize = req?.repeatCell?.cell?.userEnteredFormat?.textFormat?.fontSize;
    if (fontSize !== undefined) {
      assert.equal(
        Number.isInteger(fontSize),
        true,
        `requests[${idx}] fontSize must be INT32 integer, got ${fontSize}`
      );
    }
    if (req?.autoResizeDimensions?.dimensions) {
      assert.equal(
        'endColumnIndex' in req.autoResizeDimensions.dimensions,
        false,
        `requests[${idx}] autoResizeDimensions.dimensions must use endIndex, not endColumnIndex`
      );
      assert.ok(
        Number.isInteger(req.autoResizeDimensions.dimensions.endIndex),
        `requests[${idx}] autoResizeDimensions.dimensions.endIndex must be integer`
      );
    }
  }
});

test('post-graduation title cutoff excludes pre-graduation experience, clips straddling contracts, and picks earliest qualifying title', () => {
  const fixedNow = Date.UTC(2026, 11, 20);

  // Case 1: Candidate with Bachelor's (09/12/2004) + Specialization (22/03/2013) -> earliest qualifying title is 09/12/2004
  const multiEdu: EducationItem[] = [
    {
      type: 'Diploma',
      educationCategory: 'Educación Formal',
      academicLevel: 'Especialización',
      title: 'Especialista en Gerencia de Proyectos',
      institution: 'UNIMINUTO',
      date: '22/03/2013',
      hierarchyLevel: 5,
      meetsProfileRequirement: true,
    },
    {
      type: 'Diploma',
      educationCategory: 'Educación Formal',
      academicLevel: 'Profesional Universitario',
      title: 'Administrador de Empresas',
      institution: 'Universidad Cooperativa de Colombia',
      date: '09/12/2004',
      hierarchyLevel: 4,
      meetsProfileRequirement: true,
    },
    {
      type: 'Certificacion',
      educationCategory: 'Educación Informal',
      academicLevel: 'Curso',
      title: 'Curso Corto de Excel',
      institution: 'SENA',
      date: '15/01/2001',
      hierarchyLevel: 0,
      meetsProfileRequirement: false,
    },
  ];
  const earliestCutoff = resolveQualifyingTitleCutoff(multiEdu);
  assert.ok(earliestCutoff, 'Expected earliest qualifying title cutoff to resolve');
  assert.equal(earliestCutoff.formattedDate, '09/12/2004');

  const mixedExp: ExperienceItem[] = [
    {
      company: 'CETA (Pre-grado)',
      role: 'Auxiliar',
      startDate: '29/07/2002',
      endDate: '11/10/2002',
      durationMonths: 2,
      durationDays: 14,
      category: 'Laboral',
      description: 'Labores previas al grado',
    },
    {
      company: 'CAFEXPO C.T.A. (Post-grado)',
      role: 'Auxiliar Administrativo',
      startDate: '02/01/2006',
      endDate: '23/12/2007',
      durationMonths: 24,
      durationDays: 1,
      category: 'Laboral',
      description: 'Gestión administrativa posterior al grado',
    },
  ];
  const multiAudit = calculateNetDuration(mixedExp, 'Experiencia Laboral', {
    referenceNowMs: fixedNow,
    minQualifyingDateMs: earliestCutoff.cutoffMs,
    qualifyingTitleDateLabel: earliestCutoff.formattedDate,
  });
  assert.equal(multiAudit.preGraduationExcludedCount, 1);
  assert.equal(mixedExp[0].preGraduationExcluded, true);
  assert.equal(mixedExp[0].durationMonths, 0);
  assert.equal(mixedExp[0].durationDays, 0);
  assert.equal(mixedExp[1].preGraduationExcluded, false);
  assert.equal(multiAudit.totalDays, 721); // 2006-01-02..2007-12-23 inclusive

  // Case 2: Contract straddling graduation date (10/03/2026) -> clipped to start on 10/03/2026
  const straddleCutoff = parseFlexibleDate('10-03-2026')!;
  const straddleExp: ExperienceItem[] = [
    {
      company: 'Entidad Continua S.A.S.',
      role: 'Asistente Administrativo',
      startDate: '01/01/2025',
      endDate: '30/09/2026',
      durationMonths: 21,
      durationDays: 0,
      category: 'Laboral',
      description: 'Contrato iniciado antes del grado y finalizado después',
    },
  ];
  const straddleAudit = calculateNetDuration(straddleExp, 'Experiencia Laboral', {
    referenceNowMs: fixedNow,
    minQualifyingDateMs: straddleCutoff,
    qualifyingTitleDateLabel: '10/03/2026',
  });
  // 10/03/2026 to 30/09/2026 inclusive = (31-10+1=22) + 30 + 31 + 30 + 31 + 31 + 30 = 205 days = 6m 25d
  assert.equal(straddleAudit.totalDays, 205);
  assert.equal(straddleAudit.months, 6);
  assert.equal(straddleAudit.days, 25);
  assert.equal(straddleExp[0].effectiveStartDate, '10/03/2026');
  assert.equal(straddleExp[0].preGraduationExcluded, false);
  assert.equal(straddleExp[0].preGraduationDaysDiscounted, 433);
  assert.equal(straddleAudit.futureOrInvertedDateAlerts.length, 0);
});

test('Sheet export marks Section 2 (A8) CUMPLE and Section 2.1 (A23) NO CUMPLE with 0m 0d when degree meets profile but all work certificates precede graduation (C-03)', () => {
  const candidate: CandidateProfile = {
    needCode: 'NEC-2026-10827',
    name: 'Aspirante Tecnólogo Reciente',
    documentId: '10000099',
    programLevel: 'tecnico',
    contractModality: 'periodo_fijo_160',
    baseRate: '4500000',
    specialProtectionClaimed: false,
  };

  const mockResult: EvaluationResult = {
    concept: 'NO CUMPLE',
    rejectionCausalCode: 'C-03',
    rejectionCausalCategory: 'Experiencia laboral o docente insuficiente / no relacionada',
    rejectionCausal:
      'Causal C-03: Acredita título de Tecnólogo en Gestión Administrativa (10-03-2026), pero todas sus certificaciones laborales fueron ejecutadas antes de la fecha de titulación y no acredita experiencia docente.',
    reasoning:
      '• Educación Formal y Pertinencia: Cumple el requisito académico de la Alternativa 2 al acreditar diploma de Tecnólogo en Gestión Administrativa expedido por la CUN el 10-03-2026.\n• Experiencia Laboral Relacionada: No cumple; los soportes son anteriores a la obtención del título.\nPor lo anterior, el concepto técnico es NO CUMPLE.',
    technologicalLevelCheck: {
      applicable: false,
      compliant: true,
      highestTitleDetected: 'Tecnólogo en Gestión Administrativa',
      explanation: 'No aplica para nivel Técnico.',
    },
    preselectionCriteria: {
      priorityTier: 'G3_CRITERIOS_OBJETIVOS',
      constitutionalProtection2026: false,
      constitutionalProtectionNotes: 'No aplica',
      learningCurveOver10Years: false,
      senaExperienceYears: 0,
      senaExperienceMonths: 0,
      senaExperienceDays: 0,
      learningCurveNotes: 'Sin experiencia SENA.',
      prioritySummary: 'Criterios objetivos estándar',
    },
    modalityCalculation: buildModalityCalculation('periodo_fijo_160', '4500000'),
    educationAnalysis: [
      {
        type: 'Diploma',
        educationCategory: 'Educación Formal',
        academicLevel: 'Tecnólogo',
        title: 'Tecnólogo en Gestión Administrativa',
        institution: 'Corporación Unificada Nacional de Educación Superior (CUN)',
        date: '10-03-2026',
        hierarchyLevel: 2,
        meetsProfileRequirement: true,
        authenticityStatus: 'VERIFICABLE',
        confidenceLevel: 'ALTA',
      },
    ],
    teachingExperience: [],
    professionalExperience: [
      {
        company: 'CORPORACIÓN PARA EL DESARROLLO INTEGRAL SOCIAL CODEIS',
        role: 'Asistente Administrativo',
        startDate: '01-12-2022',
        endDate: '31-12-2023',
        durationMonths: 13,
        durationDays: 6,
        category: 'Laboral',
        description: 'Prestación de servicios profesionales anterior al título',
        authenticityStatus: 'REQUIERE_CORROBORACIÓN',
        confidenceLevel: 'ALTA',
      },
      {
        company: 'AIS S.A.S.',
        role: 'Aprendiz / Etapa Práctica',
        startDate: '02-09-2017',
        endDate: '01-03-2018',
        durationMonths: 6,
        durationDays: 1,
        category: 'Laboral',
        description: 'Etapa práctica de formación técnica anterior al título',
        authenticityStatus: 'REQUIERE_CORROBORACIÓN',
        confidenceLevel: 'ALTA',
      },
    ],
    // Deliberately pass stale pre-fix totals to verify Sheet model overrides them deterministically
    totalTeachingMonths: 0,
    totalTeachingDays: 0,
    totalProfessionalMonths: 19,
    totalProfessionalDays: 7,
    missingRequirements: ['18 meses de experiencia laboral posterior al título', '12 meses de experiencia docente'],
    hasSenaExperience: false,
    vrmRequirementsMatrix: [
      {
        criterionArea: 'Educación Formal',
        requiredCriteria: 'Tecnólogo en NBC Administración (Alternativa 2)',
        matchedEvidence: 'Tecnólogo en Gestión Administrativa — CUN (10-03-2026)',
        sourceFileName: 'Diploma.pdf',
        status: 'CUMPLE',
        confidenceLevel: 'ALTA',
      },
      {
        criterionArea: 'Experiencia Laboral Relacionada',
        requiredCriteria: '18 meses relacionados posteriores a la titulación',
        matchedEvidence: '0m 0d computables (certificaciones anteriores al 10/03/2026)',
        sourceFileName: 'Certificados.pdf',
        status: 'NO_CUMPLE',
        confidenceLevel: 'ALTA',
      },
    ],
  };

  const model = buildCandidateValidationSheetModel({
    candidate,
    result: mockResult,
    profileText:
      'Asistencia Administrativa (Código 134101, V.3). Alternativa 2: Tecnólogo en Administración + 18 meses experiencia relacionada y 12 meses experiencia docente.',
    evaluatorIdentity: {
      name: 'EVALUADOR COMITE SENA',
      role: 'Instructor evaluador',
    },
    evaluationDate: new Date('2026-12-20T18:00:00.000Z'),
  });

  // Section 2 (2. REQUISITOS ACADEMICOS) MUST be CUMPLE (NOT NO CUMPLE!)
  const sec2Row = model.values.find((row) => row[1] === '2. REQUISITOS ACADEMICOS');
  assert.ok(sec2Row, 'Expected Section 2 banner row');
  assert.equal(
    sec2Row[0],
    'CUMPLE',
    `Expected Section 2 (cell A8) to be CUMPLE for C-03 experience rejection, got "${sec2Row[0]}"`
  );

  // Section 2.1 (EXPERIENCIA LABORAL MINIMA) MUST be NO CUMPLE with 0 computable rows & 0m 0d
  const sec21Idx = model.values.findIndex((row) =>
    (row[1] || '').startsWith('2.1 EXPERIENCIA LABORAL')
  );
  assert.ok(sec21Idx >= 0, 'Expected Section 2.1 banner row');
  assert.equal(
    model.values[sec21Idx][0],
    'NO CUMPLE',
    `Expected Section 2.1 (cell A23) to be NO CUMPLE, got "${model.values[sec21Idx][0]}"`
  );
  assert.equal(model.allocation.sec21MinimumRequired.length, 0);
  assert.equal(model.allocation.excludedPreGraduation.length, 2);

  // Subtotal row under 2.1 must be 0 meses, 0 días
  const sec21SubtotalRow = model.values
    .slice(sec21Idx, sec21Idx + 8)
    .find((row) => (row[1] || '').startsWith('TOTAL EXPERIENCIA MÍNIMA VERIFICADA'));
  assert.ok(sec21SubtotalRow, 'Expected Section 2.1 subtotal row');
  assert.equal(sec21SubtotalRow[5], '0 meses, 0 días');

  // Final totals row must reflect 0m 0d labor and cutoff date 10/03/2026
  const totalsRow = model.values.find((row) => row[1] === 'TOTALES NETOS DETERMINISTAS');
  assert.ok(totalsRow, 'Expected TOTALES NETOS DETERMINISTAS row');
  assert.ok(
    totalsRow[3].includes('Laboral neta sin traslapes: 0m 0d'),
    `Expected 0m 0d post-graduation labor total, got "${totalsRow[3]}"`
  );
  assert.ok(
    totalsRow[3].includes('10/03/2026'),
    `Expected qualifying title cutoff date 10/03/2026 in totals row, got "${totalsRow[3]}"`
  );
});

// ============================================================================
// 4. Server Security: Cryptographic Firebase Token Verification & Rate Limiter
// ============================================================================

const makeSignedJwt = (
  privateKey: crypto.KeyObject,
  header: Record<string, unknown>,
  payload: Record<string, unknown>
): string => {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  signer.end();
  const sig = signer.sign(privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
};

test('verifyFirebaseIdToken validates genuine RS256 tokens and rejects forged, expired, or wrong-project tokens', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const projectId = 'gen-lang-client-0776993883';
  const nowSec = 1_760_000_000;
  const mockGetCerts = async () => ({ 'test-kid-1': publicPem });

  const validToken = makeSignedJwt(
    privateKey,
    { alg: 'RS256', typ: 'JWT', kid: 'test-kid-1' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid-eval-123',
      email: 'evaluador@sena.edu.co',
      email_verified: true,
      name: 'Evaluador Huila',
      iat: nowSec - 30,
      exp: nowSec + 3600,
    }
  );

  const verified = await verifyFirebaseIdToken(validToken, {
    projectId,
    getCerts: mockGetCerts,
    nowSec,
  });
  assert.equal(verified.uid, 'uid-eval-123');
  assert.equal(verified.email, 'evaluador@sena.edu.co');

  // Tampered payload must fail signature check
  const parts = validToken.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid-admin-hacker',
      email: 'hacker@evil.test',
      email_verified: true,
      iat: nowSec - 30,
      exp: nowSec + 3600,
    })
  ).toString('base64url');
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(`${parts[0]}.${tamperedPayload}.${parts[2]}`, {
        projectId,
        getCerts: mockGetCerts,
        nowSec,
      }),
    /Firma criptográfica/i
  );

  // Expired token must fail
  const expiredToken = makeSignedJwt(
    privateKey,
    { alg: 'RS256', typ: 'JWT', kid: 'test-kid-1' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid-eval-123',
      iat: nowSec - 7200,
      exp: nowSec - 120,
    }
  );
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(expiredToken, {
        projectId,
        getCerts: mockGetCerts,
        nowSec,
      }),
    /expiró/i
  );

  // Wrong project audience must fail
  const wrongAudToken = makeSignedJwt(
    privateKey,
    { alg: 'RS256', typ: 'JWT', kid: 'test-kid-1' },
    {
      aud: 'other-firebase-project',
      iss: 'https://securetoken.google.com/other-firebase-project',
      sub: 'uid-eval-123',
      iat: nowSec - 10,
      exp: nowSec + 3600,
    }
  );
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(wrongAudToken, {
        projectId,
        getCerts: mockGetCerts,
        nowSec,
      }),
    /no corresponde a este proyecto/i
  );
});

test('SlidingWindowRateLimiter enforces request ceilings and resets after the window elapses', () => {
  let fakeNow = 100_000;
  const limiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 3,
    nowFn: () => fakeNow,
  });

  assert.equal(limiter.check('user-a').allowed, true);
  assert.equal(limiter.check('user-a').allowed, true);
  assert.equal(limiter.check('user-a').allowed, true);

  const blocked = limiter.check('user-a');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSec >= 1);

  // Another user stays unaffected
  assert.equal(limiter.check('user-b').allowed, true);

  // Advance clock past window -> user-a allowed again
  fakeNow += 61_000;
  assert.equal(limiter.check('user-a').allowed, true);
});
