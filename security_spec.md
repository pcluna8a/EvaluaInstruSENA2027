# Security Specification — InstruSENA 2027 Firestore Rules

## 1. Data Invariants
1. **Default Deny**: All unspecified paths under `/databases/{database}/documents` are denied by default.
2. **Verified Identity Required**: Every write requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Master Gate Membership**: Access to `/centers/{centerId}/candidates`, `/centers/{centerId}/corroborations`, and `/centers/{centerId}/profiles` requires that the parent `/centers/{centerId}` exists AND the caller is either a registered member in `/centers/{centerId}/members/{uid}` or a verified admin.
4. **No Self-Admin Escalation**: A non-admin user creating their own `/centers/{centerId}/members/{uid}` document can ONLY assign `role == 'evaluator'` and can NEVER elevate `role` to `'admin'`.
5. **PII Isolation**: `/users/{userId}` stores private email and is readable/writable ONLY by the owner (`request.auth.uid == userId`) or a verified admin; listing `/users` is forbidden for non-admins.
6. **Immutability & Server Timestamps**: `createdByUid` and `createdAt` are immutable after creation; `createdAt == request.time` on create and `updatedAt == request.time` on update.
7. **Terminal State Protection**: Once a candidate reaches `apeStatus == 'Contratado'`, standard evaluators cannot modify or delete the record; only a verified admin can override.
8. **Strict Schema & Bounds**: All IDs match `^[a-zA-Z0-9_\-]+$` (<= 128 chars), every string has explicit `.size()` bounds, no shadow/ghost keys are allowed (`hasOnly`), and updates use action-based `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated read/write** to `/centers/sena-huila-cies-2027/candidates/cand-1` -> `PERMISSION_DENIED`.
2. **Unverified email write** (`email_verified: false`) even when email matches admin -> `PERMISSION_DENIED`.
3. **Cross-user PII read** (`GET /users/otherUid` as non-admin evaluator) -> `PERMISSION_DENIED`.
4. **Users collection scraping** (`LIST /users` as non-admin evaluator) -> `PERMISSION_DENIED`.
5. **Self-assigned admin escalation** (`CREATE /centers/c1/members/{uid}` with `role: 'admin'`) -> `PERMISSION_DENIED`.
6. **Non-member subcollection read/list** (`LIST /centers/c1/candidates` without a `/members/{uid}` doc) -> `PERMISSION_DENIED`.
7. **Shadow/ghost field injection** (`CREATE candidate` with extra key `isVerified: true`) -> `PERMISSION_DENIED`.
8. **Identity spoofing on create** (`CREATE candidate` with `createdByUid: 'victim-uid'`) -> `PERMISSION_DENIED`.
9. **Client-forged timestamp** (`CREATE candidate` with `createdAt` != `request.time`) -> `PERMISSION_DENIED`.
10. **Immutable field tampering** (`UPDATE candidate` changing `createdByUid` or `createdAt`) -> `PERMISSION_DENIED`.
11. **Terminal state bypass** (`UPDATE candidate` whose existing `apeStatus == 'Contratado'` as non-admin evaluator) -> `PERMISSION_DENIED`.
12. **ID & string poisoning** (`CREATE candidate` with 200-char invalid ID or 50KB `rejectionCausal` string) -> `PERMISSION_DENIED`.
