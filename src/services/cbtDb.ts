import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BOOT_ADMIN_EMAIL,
  DEFAULT_SCHOOL_SETTINGS,
  emailToKey,
  gradeEssayAgainstKey,
  makeSafeId,
} from '../utils/cbtHelpers';
import type {
  Announcement,
  AnswerKeySecret,
  AuditLog,
  DeviceSession,
  EssayGradingItem,
  Exam,
  ExamQrCode,
  ExamResult,
  ExamSession,
  QuestionEditorItem,
  QuestionPublic,
  SchoolClass,
  SchoolPhoto,
  SchoolSettings,
  Student,
  StudentAnswer,
  StudentRosterItem,
  Subject,
  SystemSupabaseConfig,
  Teacher,
  UserAccount,
  UserRole,
  ViolationLog,
} from '../types/cbt';

const nowIso = () => new Date().toISOString();

async function withFirestoreRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      const isTransient =
        msg.includes('unavailable') ||
        msg.includes('deadline-exceeded') ||
        msg.includes('aborted') ||
        msg.includes('resource-exhausted') ||
        msg.includes('offline');
      if (!isTransient || attempt >= maxAttempts) break;
      const jitterMs = 200 * attempt + Math.floor(Math.random() * 250);
      await new Promise((resolve) => setTimeout(resolve, jitterMs));
    }
  }
  throw lastErr;
}

export async function logAudit(
  actorUid: string,
  actorEmail: string,
  actorRole: string,
  action: string,
  target = '-',
  detail = ''
) {
  try {
    const id = makeSafeId('aud');
    await setDoc(doc(db, 'audit_logs', id), {
      actorUid,
      actorEmail,
      actorRole,
      action: action.slice(0, 120),
      target: target.slice(0, 200),
      detail: detail.slice(0, 1000),
      createdAt: nowIso(),
    });
  } catch (err) {
    console.warn('Audit log skipped:', err);
  }
}

export async function getSchoolSettings(): Promise<SchoolSettings> {
  try {
    const snap = await getDoc(doc(db, 'school_settings', 'main'));
    if (!snap.exists()) return DEFAULT_SCHOOL_SETTINGS;
    return { ...DEFAULT_SCHOOL_SETTINGS, ...(snap.data() as Partial<SchoolSettings>) };
  } catch {
    return DEFAULT_SCHOOL_SETTINGS;
  }
}

export async function saveSchoolSettings(settings: SchoolSettings, actorUid: string, actorEmail: string) {
  const path = 'school_settings/main';
  try {
    await setDoc(doc(db, 'school_settings', 'main'), {
      ...settings,
      updatedAt: nowIso(),
    });
    await logAudit(actorUid, actorEmail, 'super_admin', 'PERBARUI_PENGATURAN_APLIKASI', 'school_settings/main', settings.schoolName);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveHeroImageOnly(
  heroImageUrl: string,
  actorUid: string,
  actorEmail: string,
  actorRole: string
) {
  const path = 'school_settings/main';
  try {
    const snap = await getDoc(doc(db, 'school_settings', 'main'));
    if (snap.exists()) {
      await updateDoc(doc(db, 'school_settings', 'main'), {
        heroImageUrl,
        updatedAt: nowIso(),
      });
    } else {
      await setDoc(doc(db, 'school_settings', 'main'), {
        ...DEFAULT_SCHOOL_SETTINGS,
        heroImageUrl,
        updatedAt: nowIso(),
      });
    }
    await logAudit(actorUid, actorEmail, actorRole, 'UBAH_GAMBAR_BERANDA', path, heroImageUrl ? 'Gambar utama diperbarui' : 'Reset ke gambar bawaan');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveWhatsappTemplateOnly(
  whatsappTemplate: string,
  actorUid: string,
  actorEmail: string,
  actorRole: string
) {
  const path = 'school_settings/main';
  try {
    const snap = await getDoc(doc(db, 'school_settings', 'main'));
    if (snap.exists()) {
      await updateDoc(doc(db, 'school_settings', 'main'), {
        whatsappTemplate,
        updatedAt: nowIso(),
      });
    } else {
      await setDoc(doc(db, 'school_settings', 'main'), {
        ...DEFAULT_SCHOOL_SETTINGS,
        whatsappTemplate,
        updatedAt: nowIso(),
      });
    }
    await logAudit(actorUid, actorEmail, actorRole, 'PERBARUI_TEMPLATE_WHATSAPP', path, 'Templat pesan WhatsApp diperbarui');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export const DEFAULT_SUPABASE_CONFIG: SystemSupabaseConfig = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  enabled: false,
  syncNotes: '',
};

export async function getSupabaseConfig(): Promise<SystemSupabaseConfig> {
  try {
    const snap = await getDoc(doc(db, 'system_config', 'supabase'));
    if (!snap.exists()) return DEFAULT_SUPABASE_CONFIG;
    return { ...DEFAULT_SUPABASE_CONFIG, ...(snap.data() as Partial<SystemSupabaseConfig>) };
  } catch {
    return DEFAULT_SUPABASE_CONFIG;
  }
}

export async function saveSupabaseConfig(
  cfg: SystemSupabaseConfig,
  actorUid: string,
  actorEmail: string,
  actorRole: string
) {
  const path = 'system_config/supabase';
  try {
    await setDoc(doc(db, 'system_config', 'supabase'), {
      supabaseUrl: cfg.supabaseUrl.trim().replace(/\/+$/, ''),
      supabaseAnonKey: (cfg.supabaseAnonKey || '').trim(),
      enabled: Boolean(cfg.enabled),
      syncNotes: (cfg.syncNotes || '').slice(0, 1000),
      updatedBy: actorEmail,
      updatedAt: nowIso(),
    });
    await logAudit(actorUid, actorEmail, actorRole, 'PERBARUI_KONEKSI_SUPABASE', path, cfg.supabaseUrl || 'Dinonaktifkan');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function ensureInitialSchoolBootstrap(
  uid: string,
  email: string,
  displayName: string,
  emailVerified = true
) {
  const normalizedEmail = email.trim().toLowerCase();
  const isBoot = normalizedEmail === BOOT_ADMIN_EMAIL.toLowerCase();
  if (!isBoot || !emailVerified) return;

  // Pastikan dokumen admin, pengaturan awal, kelas, mapel, pengumuman, dan contoh data siap digunakan
  try {
    await setDoc(
      doc(db, 'admins', uid),
      {
        uid,
        email: normalizedEmail,
        role: 'super_admin',
        createdAt: nowIso(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Bootstrap admins warning:', err);
  }

  try {
    const settingsSnap = await getDoc(doc(db, 'school_settings', 'main'));
    if (!settingsSnap.exists()) {
      await setDoc(doc(db, 'school_settings', 'main'), {
        ...DEFAULT_SCHOOL_SETTINGS,
        updatedAt: nowIso(),
      });
    }
  } catch (err) {
    console.warn('Bootstrap school_settings warning:', err);
  }

  try {
    const classesSnap = await getDocs(collection(db, 'classes'));
    if (classesSnap.empty) {
      const defaultClasses = [
        { id: 'cls_7a', name: 'VII-A', gradeLevel: 'VII', homeroomTeacher: 'Dra. Hj. St. Rahmah' },
        { id: 'cls_7b', name: 'VII-B', gradeLevel: 'VII', homeroomTeacher: 'Andi Darmawan, S.Pd.' },
        { id: 'cls_8a', name: 'VIII-A', gradeLevel: 'VIII', homeroomTeacher: 'Sitti Aminah, S.Pd.' },
        { id: 'cls_8b', name: 'VIII-B', gradeLevel: 'VIII', homeroomTeacher: 'Muhammad Iqbal, S.Pd.' },
        { id: 'cls_9a', name: 'IX-A', gradeLevel: 'IX', homeroomTeacher: 'Nurhayati, S.Pd., M.Pd.' },
        { id: 'cls_9b', name: 'IX-B', gradeLevel: 'IX', homeroomTeacher: 'Ridwan, S.Ag.' },
      ];
      for (const c of defaultClasses) {
        const { id, ...classPayload } = c;
        await setDoc(doc(db, 'classes', id), { ...classPayload, createdAt: nowIso(), updatedAt: nowIso() }, { merge: true });
      }
    }
  } catch (err) {
    console.warn('Bootstrap classes warning:', err);
  }

  try {
    const subjectsSnap = await getDocs(collection(db, 'subjects'));
    if (subjectsSnap.empty) {
      const defaultSubjects = [
        { id: 'sub_mtk', code: 'MTK', name: 'Matematika', supportsMath: true, supportsArabic: false },
        { id: 'sub_ipa', code: 'IPA', name: 'Ilmu Pengetahuan Alam', supportsMath: true, supportsArabic: false },
        { id: 'sub_pai', code: 'PAI', name: 'Pendidikan Agama Islam & Budi Pekerti', supportsMath: false, supportsArabic: true },
        { id: 'sub_bind', code: 'BIN', name: 'Bahasa Indonesia', supportsMath: false, supportsArabic: false },
        { id: 'sub_bing', code: 'BIG', name: 'Bahasa Inggris', supportsMath: false, supportsArabic: false },
        { id: 'sub_ips', code: 'IPS', name: 'Ilmu Pengetahuan Sosial', supportsMath: false, supportsArabic: false },
        { id: 'sub_ppkn', code: 'PKN', name: 'Pendidikan Pancasila', supportsMath: false, supportsArabic: false },
        { id: 'sub_inf', code: 'INF', name: 'Informatika', supportsMath: true, supportsArabic: false },
      ];
      for (const s of defaultSubjects) {
        const { id, ...subjectPayload } = s;
        await setDoc(doc(db, 'subjects', id), { ...subjectPayload, createdAt: nowIso(), updatedAt: nowIso() }, { merge: true });
      }
    }
  } catch (err) {
    console.warn('Bootstrap subjects warning:', err);
  }

  try {
    const annSnap = await getDocs(query(collection(db, 'announcements'), where('isPublic', '==', true)));
    if (annSnap.empty) {
      await setDoc(doc(db, 'announcements', 'ann_sas_2026'), {
        title: 'Pelaksanaan Sumatif Akhir Semester (SAS) TP 2026/2027',
        content:
          'Seluruh peserta didik SMP Negeri 41 Bulukumba wajib login menggunakan email terdaftar, memindai QR Code ujian sesuai jadwal kelas masing-masing, serta memilih identitas dengan benar sebelum memulai ujian.',
        priority: 'PENTING',
        isPublic: true,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      }, { merge: true });
    }
  } catch (err) {
    console.warn('Bootstrap announcements warning:', err);
  }

  try {
    await setDoc(
      doc(db, 'users', uid),
      {
        uid,
        email: normalizedEmail,
        displayName: (displayName || 'Super Admin SMPN 41 Bulukumba').slice(0, 120),
        role: 'super_admin',
        linkedEntityId: 'admin_root',
        className: 'ADMIN',
        active: true,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  // Sinkronkan student_roster untuk data siswa yang sudah ada sebelumnya
  try {
    const [stuSnap, rosterSnap] = await Promise.all([
      getDocs(collection(db, 'students')),
      getDocs(collection(db, 'student_roster')),
    ]);
    if (!stuSnap.empty && rosterSnap.size < stuSnap.size) {
      const existingRosterIds = new Set(rosterSnap.docs.map((d) => d.id));
      const batch = writeBatch(db);
      let count = 0;
      for (const sd of stuSnap.docs) {
        if (!existingRosterIds.has(sd.id)) {
          const s = sd.data() as Student;
          batch.set(doc(db, 'student_roster', sd.id), {
            fullName: s.fullName,
            className: s.className,
            status: s.status || 'AKTIF',
            updatedAt: nowIso(),
          });
          count += 1;
        }
      }
      if (count > 0) await batch.commit();
    }
  } catch {
    // Abaikan bila belum ada data siswa
  }
}

export async function resolveOrCreateUserAccount(
  uid: string,
  email: string,
  displayName: string,
  emailVerified = true
): Promise<{ account: UserAccount; studentProfile?: Student; teacherProfile?: Teacher }> {
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail === BOOT_ADMIN_EMAIL.toLowerCase() && !emailVerified) {
    throw new Error(
      'Akun Super Admin utama wajib masuk menggunakan tombol "Masuk dengan Akun Google Terdaftar" agar email terverifikasi.'
    );
  }

  await ensureInitialSchoolBootstrap(uid, normalizedEmail, displayName, emailVerified);

  const userRef = doc(db, 'users', uid);
  let userSnap;
  try {
    userSnap = await withFirestoreRetry(() => getDoc(userRef));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  if (userSnap.exists()) {
    const existing = userSnap.data() as UserAccount;
    let studentProfile: Student | undefined;
    let teacherProfile: Teacher | undefined;
    if (emailVerified && existing.role === 'student') {
      try {
        const qStu = query(collection(db, 'students'), where('email', '==', normalizedEmail));
        const stuSnap = await getDocs(qStu);
        if (!stuSnap.empty) {
          studentProfile = { id: stuSnap.docs[0].id, ...(stuSnap.docs[0].data() as Omit<Student, 'id'>) };
        }
      } catch (err) {
        console.warn('Student profile lookup:', err);
      }
    } else if (emailVerified && existing.role === 'teacher') {
      try {
        const qTch = query(collection(db, 'teachers'), where('email', '==', normalizedEmail));
        const tchSnap = await getDocs(qTch);
        if (!tchSnap.empty) {
          teacherProfile = { id: tchSnap.docs[0].id, ...(tchSnap.docs[0].data() as Omit<Teacher, 'id'>) };
        }
      } catch (err) {
        console.warn('Teacher profile lookup:', err);
      }
    }
    return { account: existing, studentProfile, teacherProfile };
  }

  // Cek apakah email terdaftar di userDirectory / students / teachers (hanya untuk user terverifikasi email)
  let role: UserRole = normalizedEmail === BOOT_ADMIN_EMAIL.toLowerCase() && emailVerified ? 'super_admin' : 'student';
  let linkedEntityId = '';
  let className = '';
  let resolvedName = (displayName || normalizedEmail.split('@')[0]).slice(0, 120);

  let studentProfile: Student | undefined;
  let teacherProfile: Teacher | undefined;

  if (emailVerified) {
    try {
      const dirDoc = await getDoc(doc(db, 'userDirectory', emailToKey(normalizedEmail)));
      if (dirDoc.exists()) {
        const dirData = dirDoc.data() as {
          role: UserRole;
          linkedEntityId?: string;
          fullName?: string;
          className?: string;
          active?: boolean;
        };
        if (dirData.active !== false) {
          role = dirData.role;
          linkedEntityId = dirData.linkedEntityId || '';
          className = dirData.className || '';
          resolvedName = (dirData.fullName || resolvedName).slice(0, 120);
        }
      } else {
        const dirSnap = await getDocs(query(collection(db, 'userDirectory'), where('email', '==', normalizedEmail)));
        if (!dirSnap.empty) {
          const dirData = dirSnap.docs[0].data() as {
            role: UserRole;
            linkedEntityId?: string;
            fullName?: string;
            className?: string;
          };
          role = dirData.role;
          linkedEntityId = dirData.linkedEntityId || '';
          className = dirData.className || '';
          resolvedName = (dirData.fullName || resolvedName).slice(0, 120);
        }
      }
    } catch (err) {
      console.warn('userDirectory lookup skipped:', err);
    }

    try {
      const stuQuery = query(collection(db, 'students'), where('email', '==', normalizedEmail));
      const stuDocs = await getDocs(stuQuery);
      if (!stuDocs.empty) {
        const d = stuDocs.docs[0];
        studentProfile = { id: d.id, ...(d.data() as Omit<Student, 'id'>) };
        if (role !== 'super_admin' && role !== 'teacher') {
          role = 'student';
          linkedEntityId = d.id;
          className = studentProfile.className;
          resolvedName = studentProfile.fullName;
        }
      }
    } catch (err) {
      console.warn('students lookup skipped:', err);
    }

    try {
      const tchQuery = query(collection(db, 'teachers'), where('email', '==', normalizedEmail));
      const tchDocs = await getDocs(tchQuery);
      if (!tchDocs.empty && role !== 'super_admin') {
        const d = tchDocs.docs[0];
        teacherProfile = { id: d.id, ...(d.data() as Omit<Teacher, 'id'>) };
        if (role === 'teacher') {
          linkedEntityId = d.id;
          resolvedName = teacherProfile.fullName;
        }
      }
    } catch (err) {
      console.warn('teachers lookup skipped:', err);
    }
  }

  const newAccount: UserAccount = {
    uid,
    email: normalizedEmail,
    displayName: resolvedName.slice(0, 120),
    role,
    linkedEntityId,
    className: className.slice(0, 40),
    active: true,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };

  try {
    await withFirestoreRetry(() => setDoc(userRef, newAccount));
  } catch (err) {
    // Jika terjadi bentrok pembuatan profil pada multi-tab atau hak akses role belum sinkron, fallback ke student
    if (role !== 'student' && normalizedEmail !== BOOT_ADMIN_EMAIL.toLowerCase()) {
      try {
        const fallbackAccount: UserAccount = { ...newAccount, role: 'student' };
        await setDoc(userRef, fallbackAccount);
        return { account: fallbackAccount, studentProfile, teacherProfile };
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.CREATE, `users/${uid}`);
      }
    }
    handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
  }
  await logAudit(uid, normalizedEmail, role, 'LOGIN_PERTAMA', `users/${uid}`, `Akun masuk sebagai ${role}`);
  return { account: newAccount, studentProfile, teacherProfile };
}

// --- Subscriptions ---
export function subscribePublicSettings(cb: (settings: SchoolSettings) => void): Unsubscribe {
  return onSnapshot(
    doc(db, 'school_settings', 'main'),
    (snap) => {
      if (snap.exists()) {
        cb({ ...DEFAULT_SCHOOL_SETTINGS, ...(snap.data() as Partial<SchoolSettings>) });
      } else {
        cb(DEFAULT_SCHOOL_SETTINGS);
      }
    },
    (err) => {
      console.warn('Settings listener fallback:', err.message);
      cb(DEFAULT_SCHOOL_SETTINGS);
    }
  );
}

export function subscribePublicAnnouncements(cb: (list: Announcement[]) => void): Unsubscribe {
  const q = query(collection(db, 'announcements'), where('isPublic', '==', true));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Announcement, 'id'>) }))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      cb(items);
    },
    (err) => {
      console.warn('Announcements listener:', err.message);
      cb([]);
    }
  );
}

export function subscribePublicExams(cb: (list: Exam[]) => void): Unsubscribe {
  const q = query(collection(db, 'exams'), where('isPublic', '==', true));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Exam, 'id'>) }))
        .sort((a, b) => (a.examDate || '').localeCompare(b.examDate || ''));
      cb(items);
    },
    (err) => {
      console.warn('Public exams listener:', err.message);
      cb([]);
    }
  );
}

export function subscribeClasses(cb: (list: SchoolClass[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'classes'),
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SchoolClass, 'id'>) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      cb(items);
    },
    (err) => {
      console.warn('Classes listener:', err.message);
    }
  );
}

export function subscribeSubjects(cb: (list: Subject[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'subjects'),
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Subject, 'id'>) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      cb(items);
    },
    (err) => {
      console.warn('Subjects listener:', err.message);
    }
  );
}

export function subscribeStudentRoster(cb: (list: StudentRosterItem[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'student_roster'),
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<StudentRosterItem, 'id'>) }))
        .filter((s) => s.status === 'AKTIF')
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
      cb(items);
    },
    (err) => {
      console.warn('Student roster listener:', err.message);
    }
  );
}

export function subscribePublicPhotos(cb: (list: SchoolPhoto[]) => void): Unsubscribe {
  const q = query(collection(db, 'school_photos'), where('isPublic', '==', true));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SchoolPhoto, 'id'>) }))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      cb(items);
    },
    (err) => {
      console.warn('Public photos listener:', err.message);
      cb([]);
    }
  );
}

export function subscribeAllPhotos(cb: (list: SchoolPhoto[]) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'school_photos'),
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SchoolPhoto, 'id'>) }))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      cb(items);
    },
    (err) => {
      console.warn('All photos listener:', err.message);
    }
  );
}

export async function upsertSchoolPhoto(
  photo: Omit<SchoolPhoto, 'id'> & { id?: string },
  actorUid: string,
  actorEmail: string,
  actorRole: string
) {
  const id = photo.id || makeSafeId('pho');
  const payload = {
    title: photo.title.trim().slice(0, 140),
    caption: (photo.caption || '').trim().slice(0, 500),
    category: photo.category,
    imageData: photo.imageData,
    uploadedBy: (photo.uploadedBy || actorEmail).slice(0, 160),
    isPublic: Boolean(photo.isPublic),
    createdAt: photo.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
  try {
    await setDoc(doc(db, 'school_photos', id), payload, { merge: true });
    await logAudit(actorUid, actorEmail, actorRole, 'TAMBAH_FOTO_GALERI', `school_photos/${id}`, payload.title);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `school_photos/${id}`);
  }
}

// --- CRUD Helpers for Admin & Guru ---
export async function upsertStudent(
  student: Omit<Student, 'id'> & { id?: string },
  actorUid: string,
  actorEmail: string
) {
  const id = student.id || makeSafeId('stu');
  const email = (student.email || '').trim().toLowerCase();
  const payload: Record<string, unknown> = {
    nis: student.nis || '',
    nisn: student.nisn || '',
    fullName: student.fullName.trim().toUpperCase(),
    classId: student.classId || '',
    className: student.className.trim().toUpperCase(),
    gender: student.gender || 'L',
    parentPhone: student.parentPhone || '',
    activeDeviceId: student.activeDeviceId || '',
    lastIp: student.lastIp || '',
    status: student.status || 'AKTIF',
    createdAt: student.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
  if (email) {
    payload.email = email;
  }
  try {
    await setDoc(doc(db, 'students', id), payload, { merge: true });
    await setDoc(
      doc(db, 'student_roster', id),
      {
        fullName: payload.fullName,
        className: payload.className,
        status: payload.status,
        updatedAt: nowIso(),
      },
      { merge: true }
    );
    if (email) {
      await setDoc(
        doc(db, 'userDirectory', emailToKey(email)),
        {
          email,
          role: 'student',
          linkedEntityId: id,
          fullName: payload.fullName,
          className: payload.className,
          active: payload.status === 'AKTIF',
          updatedAt: nowIso(),
        },
        { merge: true }
      );
    }
    await logAudit(actorUid, actorEmail, 'staff', 'SIMPAN_DATA_SISWA', `students/${id}`, `${payload.fullName} (${payload.className})`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `students/${id}`);
  }
}

export async function upsertTeacher(
  teacher: Omit<Teacher, 'id'> & { id?: string },
  actorUid: string,
  actorEmail: string
) {
  const id = teacher.id || makeSafeId('tch');
  const email = teacher.email.trim().toLowerCase();
  const teacherRole = teacher.teacherRole === 'WALI_KELAS' ? 'WALI_KELAS' : 'GURU_MAPEL';
  const payload = {
    nip: teacher.nip || '',
    fullName: teacher.fullName.trim(),
    email,
    teacherRole,
    homeroomClass: teacherRole === 'WALI_KELAS' ? (teacher.homeroomClass || '').trim().toUpperCase() : '',
    subjectNames: teacher.subjectNames || '',
    phone: teacher.phone || '',
    active: teacher.active ?? true,
    createdAt: teacher.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
  try {
    await setDoc(doc(db, 'teachers', id), payload, { merge: true });
    await setDoc(
      doc(db, 'userDirectory', emailToKey(email)),
      {
        email,
        role: 'teacher',
        linkedEntityId: id,
        fullName: payload.fullName,
        className: payload.teacherRole === 'WALI_KELAS' ? payload.homeroomClass || 'WALI' : 'GURU',
        active: payload.active,
        updatedAt: nowIso(),
      },
      { merge: true }
    );
    await logAudit(actorUid, actorEmail, 'super_admin', 'SIMPAN_DATA_GURU', `teachers/${id}`, `${payload.fullName} (${teacherRole})`);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `teachers/${id}`);
  }
}

export async function upsertExam(exam: Omit<Exam, 'id'> & { id?: string }, actorUid: string, actorEmail: string) {
  const id = exam.id || makeSafeId('exm');
  const isPublished = ['TERJADWAL', 'DIPOSTING', 'SEDANG BERLANGSUNG', 'SELESAI'].includes(exam.status);
  const payload = {
    title: exam.title.trim(),
    subjectId: exam.subjectId || '',
    subjectName: exam.subjectName.trim(),
    classId: exam.classId || '',
    className: exam.className.trim().toUpperCase(),
    semester: exam.semester,
    academicYear: exam.academicYear,
    teacherEmail: (exam.teacherEmail || actorEmail).trim().toLowerCase(),
    teacherName: exam.teacherName.trim(),
    dayName: exam.dayName || '',
    examDate: exam.examDate,
    startTime: exam.startTime,
    endTime: exam.endTime,
    durationMinutes: Math.min(300, Math.max(5, Math.round(Number(exam.durationMinutes) || 90))),
    questionCount: Math.round(Number(exam.questionCount) || 0),
    status: exam.status,
    instructions: exam.instructions || '',
    examCode: exam.examCode || `SAS-${id.slice(-5).toUpperCase()}`,
    randomizeQuestions: Boolean(exam.randomizeQuestions),
    randomizeOptions: Boolean(exam.randomizeOptions),
    cameraMode: exam.cameraMode || 'INITIAL_PHOTO',
    pgWeight: Number(exam.pgWeight ?? 2),
    pgComplexWeight: Number(exam.pgComplexWeight ?? 3),
    essayWeight: Number(exam.essayWeight ?? 10),
    isLocked: exam.status === 'DIPOSTING' || exam.status === 'SEDANG BERLANGSUNG' || exam.status === 'SELESAI',
    isPublic: isPublished,
    createdAt: exam.createdAt || nowIso(),
    updatedAt: nowIso(),
  };

  await setDoc(doc(db, 'exams', id), payload, { merge: true });

  // Sinkronkan ke exam_schedules agar jadwal selalu konsisten
  await setDoc(
    doc(db, 'exam_schedules', `sch_${id}`),
    {
      examId: id,
      subjectName: payload.subjectName,
      className: payload.className,
      dayName: payload.dayName,
      examDate: payload.examDate,
      startTime: payload.startTime,
      endTime: payload.endTime,
      status: payload.status,
      isPublic: payload.isPublic,
    },
    { merge: true }
  );

  // Bila diposting atau berlangsung, pastikan QR Code aktif tersedia
  if (payload.status === 'DIPOSTING' || payload.status === 'SEDANG BERLANGSUNG') {
    const expiresDate = new Date(`${payload.examDate}T${payload.endTime || '23:59'}:00+08:00`);
    const expiresIso = Number.isNaN(expiresDate.getTime())
      ? new Date(Date.now() + 86400000).toISOString()
      : new Date(expiresDate.getTime() + 3600000).toISOString();

    await setDoc(
      doc(db, 'exam_qr_codes', `qr_${id}`),
      {
        examId: id,
        examCode: payload.examCode,
        subjectName: payload.subjectName,
        className: payload.className,
        examDate: payload.examDate,
        expiresAt: expiresIso,
        active: true,
      },
      { merge: true }
    );

    // Tandai seluruh soal exam ini sebagai published agar dapat diakses siswa
    const qSnap = await getDocs(collection(db, 'exams', id, 'questions'));
    if (!qSnap.empty) {
      const batch = writeBatch(db);
      qSnap.docs.forEach((d) => {
        batch.update(d.ref, { isPublished: true, updatedAt: nowIso() });
      });
      await batch.commit();
    }
  }

  await logAudit(actorUid, actorEmail, 'staff', 'SIMPAN_UJIAN', `exams/${id}`, `${payload.subjectName} (${payload.className}) [${payload.status}]`);
  return id;
}

export async function saveExamQuestions(
  examId: string,
  items: QuestionEditorItem[],
  isExamPublished: boolean,
  actorUid: string,
  actorEmail: string,
  revisionReason?: string
) {
  const existingQSnap = await getDocs(collection(db, 'exams', examId, 'questions'));
  const incomingIds = new Set(items.map((it) => it.id));

  const batch = writeBatch(db);

  // Hapus soal yang dibuang
  for (const oldDoc of existingQSnap.docs) {
    if (!incomingIds.has(oldDoc.id)) {
      batch.delete(oldDoc.ref);
      batch.delete(doc(db, 'exams', examId, 'answerKeys', oldDoc.id));
    }
  }

  items.forEach((item, index) => {
    const qId = item.id || makeSafeId('q');
    const orderNum = index + 1;
    const publicDoc: Omit<QuestionPublic, 'id'> = {
      order: orderNum,
      type: item.type,
      prompt: item.prompt,
      mathFormula: item.mathFormula || '',
      arabicText: item.arabicText || '',
      imageData: item.imageData || '',
      attachmentName: item.attachmentName || '',
      attachmentType: item.attachmentType || '',
      attachmentData: item.attachmentData || '',
      tableJson: item.tableJson || '',
      options: item.type === 'ESSAY' ? [] : item.options || [],
      weight: Number(item.weight) || (item.type === 'ESSAY' ? 10 : 2),
      difficulty: item.difficulty || 'SEDANG',
      isPublished: isExamPublished,
      updatedAt: nowIso(),
    };

    const keyDoc: AnswerKeySecret = {
      questionId: qId,
      type: item.type,
      correctOptionId: item.correctOptionId || '',
      correctOptionIds: item.correctOptionIds || [],
      essayKey: item.essayKey || '',
      rubric: item.rubric || '',
      explanation: item.explanation || '',
      weight: publicDoc.weight,
      updatedAt: nowIso(),
    };

    batch.set(doc(db, 'exams', examId, 'questions', qId), publicDoc);
    batch.set(doc(db, 'exams', examId, 'answerKeys', qId), keyDoc);
  });

  batch.update(doc(db, 'exams', examId), {
    questionCount: items.length,
    updatedAt: nowIso(),
  });

  await batch.commit();

  if (revisionReason) {
    const revId = makeSafeId('rev');
    await setDoc(doc(db, 'exams', examId, 'revisions', revId), {
      questionId: 'BATCH_SOAL',
      summary: revisionReason,
      editorEmail: actorEmail,
      affectsActiveSessions: isExamPublished,
      createdAt: nowIso(),
    });
  }

  await logAudit(
    actorUid,
    actorEmail,
    'staff',
    revisionReason ? 'KOREKSI_SOAL_TERPOSTING' : 'SIMPAN_SOAL_UJIAN',
    `exams/${examId}`,
    `Total ${items.length} soal${revisionReason ? ` · ${revisionReason}` : ''}`
  );
}

export async function loadQuestionsForEditor(examId: string): Promise<QuestionEditorItem[]> {
  try {
    const [qSnap, kSnap] = await Promise.all([
      getDocs(query(collection(db, 'exams', examId, 'questions'), orderBy('order', 'asc'))),
      getDocs(collection(db, 'exams', examId, 'answerKeys')),
    ]);

    const keyMap = new Map<string, AnswerKeySecret>();
    kSnap.docs.forEach((d) => keyMap.set(d.id, d.data() as AnswerKeySecret));

    return qSnap.docs.map((d) => {
      const pub = d.data() as Omit<QuestionPublic, 'id'>;
      const key = keyMap.get(d.id);
      return {
        id: d.id,
        ...pub,
        correctOptionId: key?.correctOptionId || '',
        correctOptionIds: key?.correctOptionIds || [],
        essayKey: key?.essayKey || '',
        rubric: key?.rubric || '',
        explanation: key?.explanation || '',
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `exams/${examId}/questions`);
  }
}

export async function loadQuestionsForStudent(examId: string): Promise<QuestionPublic[]> {
  try {
    const qSnap = await getDocs(
      query(collection(db, 'exams', examId, 'questions'), where('isPublished', '==', true))
    );
    return qSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<QuestionPublic, 'id'>) }))
      .sort((a, b) => a.order - b.order);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `exams/${examId}/questions`);
  }
}

// --- Penilaian Otomatis (Hanya dijalankan oleh Admin / Guru yang memiliki izin baca answerKeys) ---
export async function autoGradeSession(
  session: ExamSession,
  graderEmail: string
): Promise<ExamResult> {
  const [keySnap, ansSnap] = await Promise.all([
    getDocs(collection(db, 'exams', session.examId, 'answerKeys')),
    getDocs(collection(db, 'exam_sessions', session.id, 'answers')),
  ]);

  const answerMap = new Map<string, StudentAnswer>();
  ansSnap.docs.forEach((d) => answerMap.set(d.id, d.data() as StudentAnswer));

  let correctCount = 0;
  let wrongCount = 0;
  let emptyCount = 0;
  let earnedPg = 0;
  let maxPg = 0;
  let earnedPgComplex = 0;
  let maxPgComplex = 0;
  let earnedEssay = 0;
  let maxEssay = 0;

  const essayItems: EssayGradingItem[] = [];

  for (const kDoc of keySnap.docs) {
    const key = kDoc.data() as AnswerKeySecret;
    const ans = answerMap.get(kDoc.id);
    const weight = Number(key.weight) || 1;

    if (key.type === 'PG') {
      maxPg += weight;
      if (!ans?.selectedOptionId) {
        emptyCount += 1;
      } else if (ans.selectedOptionId === key.correctOptionId) {
        correctCount += 1;
        earnedPg += weight;
      } else {
        wrongCount += 1;
      }
    } else if (key.type === 'PG_KOMPLEKS') {
      maxPgComplex += weight;
      const chosen = new Set(ans?.selectedOptionIds || []);
      const expected = new Set(key.correctOptionIds || []);
      if (chosen.size === 0) {
        emptyCount += 1;
      } else {
        const isExact =
          chosen.size === expected.size && Array.from(expected).every((item) => chosen.has(item));
        if (isExact) {
          correctCount += 1;
          earnedPgComplex += weight;
        } else {
          // Penilaian parsial proporsional tanpa penalti negatif
          let hits = 0;
          chosen.forEach((c) => {
            if (expected.has(c)) hits += 1;
          });
          const partial = expected.size > 0 ? Math.max(0, (hits - (chosen.size - hits) * 0.5) / expected.size) : 0;
          earnedPgComplex += Math.round(partial * weight * 10) / 10;
          if (hits === expected.size && chosen.size === expected.size) correctCount += 1;
          else wrongCount += 1;
        }
      }
    } else if (key.type === 'ESSAY') {
      maxEssay += weight;
      const studentText = ans?.essayText || '';
      if (!studentText.trim()) {
        emptyCount += 1;
      }
      const compared = gradeEssayAgainstKey(
        studentText,
        key.essayKey || '',
        key.rubric || '',
        weight
      );
      earnedEssay += compared.score;
      essayItems.push({
        questionId: kDoc.id,
        studentAnswer: studentText,
        answerKey: key.essayKey || '',
        rubric: key.rubric || '',
        maxWeight: weight,
        autoScore: compared.score,
        manualScore: compared.score,
        comment: compared.note,
      });
    }
  }

  const totalEarned = earnedPg + earnedPgComplex + earnedEssay;
  const totalMax = maxPg + maxPgComplex + maxEssay;
  const finalScore = totalMax > 0 ? Math.min(100, Math.round((totalEarned / totalMax) * 1000) / 10) : 0;

  const pgNorm = maxPg > 0 ? Math.round((earnedPg / maxPg) * 1000) / 10 : 0;
  const essayNorm = maxEssay > 0 ? Math.round((earnedEssay / maxEssay) * 1000) / 10 : 0;

  const durationTakenSeconds =
    session.serverStartTimeMs && session.finishedAt
      ? Math.max(1, Math.round((new Date(session.finishedAt).getTime() - session.serverStartTimeMs) / 1000))
      : 0;

  const resultId = `res_${session.id}`;
  const resultPayload: Omit<ExamResult, 'id'> = {
    sessionId: session.id,
    examId: session.examId,
    studentId: session.studentId || '',
    studentUid: session.studentUid,
    studentName: session.studentName,
    className: session.className,
    subjectName: session.subjectName,
    correctCount,
    wrongCount,
    emptyCount,
    pgScore: pgNorm,
    pgComplexScore: maxPgComplex > 0 ? Math.round((earnedPgComplex / maxPgComplex) * 1000) / 10 : 0,
    essayScore: essayNorm,
    finalScore,
    gradingStatus: 'TERPROSES_OTOMATIS',
    teacherNote: essayItems.length > 0 ? 'Skor essay dibandingkan otomatis terhadap pedoman kunci; dapat ditinjau guru.' : 'Dinilai otomatis oleh sistem.',
    durationTakenSeconds,
    gradedBy: graderEmail,
    locked: false,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };

  await setDoc(doc(db, 'exam_results', resultId), resultPayload, { merge: true });

  for (const eItem of essayItems) {
    await setDoc(doc(db, 'exam_results', resultId, 'essay_grading', eItem.questionId), eItem, {
      merge: true,
    });
  }

  return { id: resultId, ...resultPayload };
}

export async function recalculateResultWithManualEssays(
  result: ExamResult,
  essayItems: EssayGradingItem[],
  teacherNote: string,
  lockFinal: boolean,
  graderEmail: string
) {
  const keySnap = await getDocs(collection(db, 'exams', result.examId, 'answerKeys'));
  const ansSnap = await getDocs(collection(db, 'exam_sessions', result.sessionId, 'answers'));
  const answerMap = new Map<string, StudentAnswer>();
  ansSnap.docs.forEach((d) => answerMap.set(d.id, d.data() as StudentAnswer));

  const essayMap = new Map<string, EssayGradingItem>();
  essayItems.forEach((e) => essayMap.set(e.questionId, e));

  let earnedObj = 0;
  let maxObj = 0;
  let earnedEssay = 0;
  let maxEssay = 0;

  keySnap.docs.forEach((d) => {
    const key = d.data() as AnswerKeySecret;
    const ans = answerMap.get(d.id);
    const weight = Number(key.weight) || 1;
    if (key.type === 'PG') {
      maxObj += weight;
      if (ans?.selectedOptionId === key.correctOptionId) earnedObj += weight;
    } else if (key.type === 'PG_KOMPLEKS') {
      maxObj += weight;
      const chosen = new Set(ans?.selectedOptionIds || []);
      const expected = new Set(key.correctOptionIds || []);
      if (chosen.size === expected.size && Array.from(expected).every((x) => chosen.has(x))) {
        earnedObj += weight;
      }
    } else {
      maxEssay += weight;
      const graded = essayMap.get(d.id);
      earnedEssay += Math.min(weight, Math.max(0, Number(graded?.manualScore ?? 0)));
    }
  });

  const totalMax = maxObj + maxEssay;
  const finalScore = totalMax > 0 ? Math.min(100, Math.round(((earnedObj + earnedEssay) / totalMax) * 1000) / 10) : 0;
  const essayNorm = maxEssay > 0 ? Math.round((earnedEssay / maxEssay) * 1000) / 10 : 0;

  const batch = writeBatch(db);
  essayItems.forEach((item) => {
    batch.set(doc(db, 'exam_results', result.id, 'essay_grading', item.questionId), item, { merge: true });
  });
  batch.update(doc(db, 'exam_results', result.id), {
    essayScore: essayNorm,
    finalScore,
    teacherNote,
    locked: lockFinal,
    gradingStatus: lockFinal ? 'FINAL_TERKUNCI' : 'TERPROSES_OTOMATIS',
    gradedBy: graderEmail,
    updatedAt: nowIso(),
  });
  await batch.commit();
}

export async function deleteCollectionDoc(colName: string, id: string, actorUid: string, actorEmail: string) {
  try {
    await deleteDoc(doc(db, colName, id));
    if (colName === 'students') {
      await deleteDoc(doc(db, 'student_roster', id)).catch(() => {});
    }
    await logAudit(actorUid, actorEmail, 'super_admin', `HAPUS_${colName.toUpperCase()}`, `${colName}/${id}`, '');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${colName}/${id}`);
  }
}

export async function registerDeviceSession(
  studentUid: string,
  studentEmail: string,
  studentName: string,
  deviceId: string,
  deviceLabel: string,
  ipAddress: string,
  activeSessionId?: string
): Promise<{ deviceMismatch: boolean }> {
  const docId = `dev_${studentUid}`;
  const ref = doc(db, 'device_sessions', docId);
  let deviceMismatch = false;

  try {
    const existingDoc = await getDoc(ref);
    if (existingDoc.exists()) {
      const prev = existingDoc.data() as DeviceSession;
      if (prev.isActive && prev.deviceId && prev.deviceId !== deviceId) {
        deviceMismatch = true;
      }
    }
  } catch {
    // Abaikan bila belum ada sesi perangkat
  }

  try {
    await withFirestoreRetry(() =>
      setDoc(
        ref,
        {
          studentUid,
          studentEmail,
          studentName,
          deviceId,
          deviceLabel,
          ipAddress,
          activeSessionId: activeSessionId || '',
          isActive: true,
          deviceMismatchAlert: deviceMismatch,
          lastSeenAt: nowIso(),
        },
        { merge: true }
      )
    );
  } catch (err) {
    console.warn('Register device session skipped:', err);
  }

  return { deviceMismatch };
}

export async function fetchAllDataForBackup() {
  const cols = ['classes', 'subjects', 'students', 'teachers', 'exams', 'announcements', 'exam_results'];
  const out: Record<string, unknown[]> = {};
  for (const c of cols) {
    const snap = await getDocs(collection(db, c));
    out[c] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  const settings = await getSchoolSettings();
  return { exportedAt: nowIso(), settings, collections: out };
}

export async function restoreDataFromBackup(
  backup: {
    settings?: Partial<SchoolSettings>;
    collections?: Record<string, Array<{ id: string; [key: string]: unknown }>>;
  },
  actorUid: string,
  actorEmail: string
): Promise<number> {
  let restoredCount = 0;
  if (backup.settings && backup.settings.schoolName) {
    await saveSchoolSettings({ ...DEFAULT_SCHOOL_SETTINGS, ...backup.settings }, actorUid, actorEmail);
    restoredCount += 1;
  }
  const allowedCols = ['classes', 'subjects', 'students', 'teachers', 'exams', 'announcements'];
  for (const colName of allowedCols) {
    const rows = backup.collections?.[colName];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!row || typeof row.id !== 'string' || !row.id) continue;
      const { id, ...data } = row;
      await setDoc(doc(db, colName, id), { ...data, updatedAt: nowIso() }, { merge: true });
      restoredCount += 1;
    }
  }
  await logAudit(actorUid, actorEmail, 'super_admin', 'RESTORE_BACKUP_JSON', 'database', `${restoredCount} entri dipulihkan`);
  return restoredCount;
}

export async function setUserRoleWithSync(
  targetUid: string,
  targetEmail: string,
  targetName: string,
  nextRole: UserRole,
  actorUid: string,
  actorEmail: string
) {
  await updateDoc(doc(db, 'users', targetUid), { role: nextRole, updatedAt: nowIso() });
  if (nextRole === 'super_admin') {
    await setDoc(
      doc(db, 'admins', targetUid),
      { uid: targetUid, email: targetEmail.toLowerCase(), role: 'super_admin', createdAt: nowIso() },
      { merge: true }
    );
  } else {
    await deleteDoc(doc(db, 'admins', targetUid)).catch(() => {});
  }
  await setDoc(
    doc(db, 'userDirectory', emailToKey(targetEmail)),
    {
      email: targetEmail.toLowerCase(),
      role: nextRole,
      fullName: targetName || targetEmail,
      active: true,
      updatedAt: nowIso(),
    },
    { merge: true }
  );
  await logAudit(actorUid, actorEmail, 'super_admin', 'UBAH_PERAN_PENGGUNA', targetEmail, `Peran baru: ${nextRole}`);
}

