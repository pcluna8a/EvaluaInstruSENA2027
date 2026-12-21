import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildModalityCalculation,
  calculateNetDuration,
  parseFlexibleDate,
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
