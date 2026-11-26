# Security Specification — CBT_SUMATIF DIGITAL_SMP NEGERI 41 BULUKUMBA

## 1. Data Invariants
1. **Strict Answer Key Isolation**: Documents in `/exams/{examId}/answerKeys/{questionId}` MUST NEVER be readable or listable by students (`role == 'student'`), even during or after an active exam. Only verified Super Admins and Teachers may read or mutate answer keys.
2. **Role Escalation Prevention**: A user registering in `/users/{uid}` may never assign themselves `super_admin` or `teacher` unless verified against `/admins/{uid}` or a pre-registered `/userDirectory/{emailKey}` entry created by an Admin, or matching the bootstrapped Super Admin email (`aumar57@guru.smp.belajar.id` with `email_verified == true`).
3. **Exam Session Ownership & Terminal Locking**: A student may only create, read, or update their own `/exam_sessions/{sessionId}` (`studentUid == request.auth.uid`) and `/exam_sessions/{sessionId}/answers/{questionId}`, and may never update a session after `status == 'SELESAI'` unless unlocked by an Admin/Teacher.
4. **PII Isolation**: `/students/{studentId}`, `/teachers/{teacherId}`, and `/users/{uid}` contain emails and phone numbers and must never allow blanket `isSignedIn()` reads. Students can only read their own matching record (`resource.data.email == request.auth.token.email`).
5. **Path ID & Size Bounds**: Every single-document path ID must pass `isValidId()`, and every string/list field must enforce explicit `.size()` upper bounds.

## 2. The "Dirty Dozen" Attack Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read of `/students/stu_1`.
2. Student reading `/exams/exam_1/answerKeys/q_1` to leak correct options.
3. Student listing `/exams/exam_1/answerKeys`.
4. Student creating `/users/{uid}` with `role: "super_admin"` (privilege escalation).
5. Student updating `/users/{uid}` to change `role` from `"student"` to `"teacher"`.
6. Student reading another student's `/exam_sessions/other_session`.
7. Student updating `/exam_sessions/{ownSession}` when `status == 'SELESAI'` (bypassing terminal state lock).
8. Student updating `/exam_sessions/{ownSession}` to increase `extraMinutes` or reset `warningCount: 0`.
9. Student writing `/exam_results/{resultId}` directly to fabricate `finalScore: 100`.
10. Unverified email (`email_verified: false`) spoofing `aumar57@guru.smp.belajar.id` to access `/admins`.
11. Injecting oversized 2KB document ID into `/exams/{examId}` (`isValidId` guard).
12. Ghost-field shadow update adding `isAdmin: true` on `/users/{uid}` or `/exam_sessions/{sessionId}`.
