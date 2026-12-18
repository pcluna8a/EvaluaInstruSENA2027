/**
 * Phase 0 — Payload-First Security TDD Specification ("Dirty Dozen")
 * Verifies the 12 adversarial payloads defined in security_spec.md against firestore.rules.
 * Run with Firebase Emulator Suite (`@firebase/rules-unit-testing`) when validating locally.
 */

export interface SecurityTestCase {
  id: string;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: {
    uid: string;
    email: string;
    email_verified: boolean;
  } | null;
  payload?: Record<string, unknown>;
  expectedOutcome: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_SECURITY_CASES: SecurityTestCase[] = [
  {
    id: 'DD-01',
    name: 'Unauthenticated read on shared candidates collection',
    operation: 'get',
    path: 'centers/sena-huila-cies-2027/candidates/cand-001',
    auth: null,
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    name: 'Email spoofing attack with email_verified=false matching admin email',
    operation: 'delete',
    path: 'centers/sena-huila-cies-2027/candidates/cand-001',
    auth: {
      uid: 'spoof-uid',
      email: 'paceluo@gmail.com',
      email_verified: false,
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    name: 'Cross-user PII read on /users/{otherUid}',
    operation: 'get',
    path: 'users/victim-uid-123',
    auth: {
      uid: 'attacker-uid-456',
      email: 'evaluador2@sena.edu.co',
      email_verified: true,
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    name: 'Blanket LIST scraping of /users collection as non-admin',
    operation: 'list',
    path: 'users',
    auth: {
      uid: 'attacker-uid-456',
      email: 'evaluador2@sena.edu.co',
      email_verified: true,
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    name: 'Self-assigned admin privilege escalation in /members/{uid}',
    operation: 'create',
    path: 'centers/sena-huila-cies-2027/members/attacker-uid-456',
    auth: {
      uid: 'attacker-uid-456',
      email: 'evaluador2@sena.edu.co',
      email_verified: true,
    },
    payload: {
      uid: 'attacker-uid-456',
      displayName: 'Attacker',
      evaluatorRole: 'Evaluador',
      role: 'admin',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    name: 'Non-member LIST query on center candidates subcollection',
    operation: 'list',
    path: 'centers/sena-huila-cies-2027/candidates',
    auth: {
      uid: 'outsider-uid-789',
      email: 'externo@example.com',
      email_verified: true,
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    name: 'Shadow/ghost field injection (isVerified: true) on candidate create',
    operation: 'create',
    path: 'centers/sena-huila-cies-2027/candidates/cand-ghost',
    auth: {
      uid: 'member-uid-1',
      email: 'evaluador1@sena.edu.co',
      email_verified: true,
    },
    payload: {
      id: 'cand-ghost',
      needCode: 'CIES-01',
      candidateName: 'Test',
      isVerified: true,
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    name: 'Identity spoofing: createdByUid does not match request.auth.uid',
    operation: 'create',
    path: 'centers/sena-huila-cies-2027/candidates/cand-spoof',
    auth: {
      uid: 'member-uid-1',
      email: 'evaluador1@sena.edu.co',
      email_verified: true,
    },
    payload: {
      id: 'cand-spoof',
      createdByUid: 'victim-uid-999',
      updatedByUid: 'member-uid-1',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    name: 'Client-forged timestamp (createdAt != request.time)',
    operation: 'create',
    path: 'centers/sena-huila-cies-2027/profiles/prof-forged',
    auth: {
      uid: 'member-uid-1',
      email: 'evaluador1@sena.edu.co',
      email_verified: true,
    },
    payload: {
      id: 'prof-forged',
      needCode: 'CIES-01',
      createdAt: '2020-01-01T00:00:00Z',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    name: 'Immutable field tampering (mutating createdByUid on update)',
    operation: 'update',
    path: 'centers/sena-huila-cies-2027/candidates/cand-001',
    auth: {
      uid: 'member-uid-1',
      email: 'evaluador1@sena.edu.co',
      email_verified: true,
    },
    payload: {
      createdByUid: 'other-uid',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    name: 'Terminal state bypass (non-admin updating candidate with apeStatus=Contratado)',
    operation: 'update',
    path: 'centers/sena-huila-cies-2027/candidates/cand-contratado',
    auth: {
      uid: 'member-uid-1',
      email: 'evaluador1@sena.edu.co',
      email_verified: true,
    },
    payload: {
      apeStatus: 'NO CUMPLE',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    name: 'ID and value poisoning (invalid document ID characters or oversized string)',
    operation: 'create',
    path: 'centers/sena-huila-cies-2027/candidates/bad..id$poison',
    auth: {
      uid: 'member-uid-1',
      email: 'evaluador1@sena.edu.co',
      email_verified: true,
    },
    payload: {
      id: 'bad..id$poison',
      rejectionCausal: 'X'.repeat(5000),
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
];
