import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  setDoc,
} from 'firebase/firestore';
import QRCode from 'qrcode';
import {
  Activity,
  Camera,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Edit2,
  FileSpreadsheet,
  KeyRound,
  Link2,
  Plus,
  Printer,
  QrCode,
  RotateCcw,
  Save,
  Search,
  Server,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Wifi,
} from 'lucide-react';
import { auth, db } from '../../lib/firebase';
import {
  deleteCollectionDoc,
  fetchAllDataForBackup,
  getSupabaseConfig,
  loadQuestionsForEditor,
  logAudit,
  restoreDataFromBackup,
  saveExamQuestions,
  saveHeroImageOnly,
  saveSchoolSettings,
  saveSupabaseConfig,
  setUserRoleWithSync,
  upsertExam,
  upsertSchoolPhoto,
  upsertStudent,
  upsertTeacher,
} from '../../services/cbtDb';
import {
  downloadStudentTemplateExcel,
  downloadTeacherTemplateExcel,
  parseStudentsExcel,
  parseTeachersExcel,
} from '../../services/exportService';
import {
  compressImageToDataUrl,
  emailToKey,
  getAcademicYearOptions,
  getIndonesianDayName,
  makeSafeId,
  SEMESTER_OPTIONS,
} from '../../utils/cbtHelpers';
import type {
  Announcement,
  AuditLog,
  CameraMode,
  Exam,
  ExamStatus,
  PhotoCategory,
  SchoolClass,
  SchoolPhoto,
  SchoolSettings,
  Student,
  Subject,
  SystemSupabaseConfig,
  Teacher,
  TeacherRole,
  UserAccount,
  UserRole,
} from '../../types/cbt';

const SUPABASE_SCHEMA_SQL = `-- 1. Tabel Master Kelas & Mata Pelajaran
CREATE TABLE IF NOT EXISTS public.classes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  grade_level TEXT NOT NULL,
  homeroom_teacher TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.subjects (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  supports_math BOOLEAN DEFAULT FALSE,
  supports_arabic BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Tabel Induk Siswa & Guru
CREATE TABLE IF NOT EXISTS public.students (
  id TEXT PRIMARY KEY,
  nis TEXT,
  full_name TEXT NOT NULL,
  class_name TEXT NOT NULL,
  parent_phone TEXT,
  status TEXT DEFAULT 'AKTIF',
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.teachers (
  id TEXT PRIMARY KEY,
  nip TEXT,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  teacher_role TEXT DEFAULT 'GURU_MAPEL',
  homeroom_class TEXT,
  subject_names TEXT,
  active BOOLEAN DEFAULT TRUE,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Tabel Ujian, Hasil & Pelanggaran
CREATE TABLE IF NOT EXISTS public.exams (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  class_name TEXT NOT NULL,
  semester TEXT NOT NULL,
  academic_year TEXT NOT NULL,
  teacher_name TEXT NOT NULL,
  exam_date DATE NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  duration_minutes INT DEFAULT 90,
  exam_code TEXT NOT NULL,
  status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.exam_results (
  id TEXT PRIMARY KEY,
  exam_id TEXT REFERENCES public.exams(id) ON DELETE CASCADE,
  student_name TEXT NOT NULL,
  class_name TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  pg_score NUMERIC(5,2) DEFAULT 0,
  essay_score NUMERIC(5,2) DEFAULT 0,
  final_score NUMERIC(5,2) DEFAULT 0,
  locked BOOLEAN DEFAULT FALSE,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.violation_logs (
  id TEXT PRIMARY KEY,
  student_name TEXT NOT NULL,
  class_name TEXT,
  subject_name TEXT,
  violation_type TEXT NOT NULL,
  severity TEXT,
  description TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Aktifkan Row Level Security (RLS)
ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.violation_logs ENABLE ROW LEVEL SECURITY;`;

interface MasterDataPanelProps {
  tab:
    | 'students'
    | 'teachers'
    | 'classes'
    | 'subjects'
    | 'exams'
    | 'qrcodes'
    | 'photos'
    | 'settings'
    | 'system'
    | 'audit'
    | 'users';
  settings: SchoolSettings;
  students: Student[];
  teachers: Teacher[];
  classes: SchoolClass[];
  subjects: Subject[];
  exams: Exam[];
  announcements: Announcement[];
  photos?: SchoolPhoto[];
  userAccount: UserAccount;
  adminShortcutToken?: string | null;
}

export function MasterDataPanel({
  tab,
  settings,
  students,
  teachers,
  classes,
  subjects,
  exams,
  announcements,
  photos = [],
  userAccount,
  adminShortcutToken = null,
}: MasterDataPanelProps) {
  const [statusMsg, setStatusMsg] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const getAuthBearer = async () => {
    const idToken = await auth.currentUser?.getIdToken().catch(() => undefined);
    return idToken || adminShortcutToken || '';
  };

  const ensureCloudAuth = () => {
    if (!auth.currentUser) {
      setStatusMsg(
        'Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk membaca atau menyimpan data ke Cloud Firestore.'
      );
      return false;
    }
    return true;
  };

  const safeDelete = async (colName: string, id: string, label: string) => {
    if (!ensureCloudAuth()) return;
    try {
      await deleteCollectionDoc(colName, id, userAccount.uid, userAccount.email);
      setStatusMsg(`${label} berhasil dihapus.`);
    } catch {
      setStatusMsg(`Gagal menghapus ${label}. Pastikan akun Anda memiliki peran Super Admin.`);
    }
  };

  // Student form (tanpa email sesuai permintaan #4)
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [stuName, setStuName] = useState('');
  const [stuClass, setStuClass] = useState(classes[0]?.name || 'VII-A');
  const [stuNis, setStuNis] = useState('');
  const [stuParentWa, setStuParentWa] = useState('');

  // Teacher form (#5 tambah, ubah, hapus, peran guru mapel / wali kelas)
  const [editingTeacherId, setEditingTeacherId] = useState<string | null>(null);
  const [tchName, setTchName] = useState('');
  const [tchEmail, setTchEmail] = useState('');
  const [tchNip, setTchNip] = useState('');
  const [tchSubjects, setTchSubjects] = useState('');
  const [tchRole, setTchRole] = useState<TeacherRole>('GURU_MAPEL');
  const [tchHomeroomClass, setTchHomeroomClass] = useState(classes[0]?.name || '');

  // Class & Subject forms (#6 ubah mapel & kelas)
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  const [clsName, setClsName] = useState('');
  const [clsGrade, setClsGrade] = useState('VII');
  const [clsWali, setClsWali] = useState('');

  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(null);
  const [subCode, setSubCode] = useState('');
  const [subName, setSubName] = useState('');
  const [subMath, setSubMath] = useState(false);
  const [subArabic, setSubArabic] = useState(false);

  // Exam form
  const [exTitle, setExTitle] = useState('');
  const [exSubject, setExSubject] = useState(subjects[0]?.name || 'Matematika');
  const [exClass, setExClass] = useState(classes[0]?.name || 'VII-A');
  const [exSemester, setExSemester] = useState<'Ganjil' | 'Genap'>(settings.semester);
  const [exYear, setExYear] = useState(settings.academicYear);
  const [exTeacher, setExTeacher] = useState(userAccount.displayName);
  const [exDate, setExDate] = useState(new Date().toISOString().slice(0, 10));
  const [exDay, setExDay] = useState(getIndonesianDayName(new Date().toISOString().slice(0, 10)));
  const [exStart, setExStart] = useState('08:00');
  const [exEnd, setExEnd] = useState('09:30');
  const [exDuration, setExDuration] = useState(settings.defaultDuration || 90);
  const [exStatus, setExStatus] = useState<ExamStatus>('TERJADWAL');
  const [exInstructions, setExInstructions] = useState(
    'Bacalah basmalah/doa sebelum memulai, kerjakan soal secara jujur dan mandiri.'
  );
  const [exRandQ, setExRandQ] = useState(true);
  const [exRandO, setExRandO] = useState(true);
  const [exCamMode, setExCamMode] = useState<CameraMode>('INITIAL_PHOTO');

  // Announcements
  const [annTitle, setAnnTitle] = useState('');
  const [annContent, setAnnContent] = useState('');

  // QR Codes
  const [qrImages, setQrImages] = useState<Record<string, string>>({});

  // Settings & System / Supabase
  const [cfg, setCfg] = useState<SchoolSettings>(settings);
  const [healthInfo, setHealthInfo] = useState<{ status: string; witaTime: string; uptimeSeconds: number; memoryRssMb: number } | null>(null);
  const [stressResult, setStressResult] = useState<{ simulatedRequests: number; totalElapsedMs: number; avgLatencyMs: number; status: string } | null>(null);

  const [supaCfg, setSupaCfg] = useState<SystemSupabaseConfig>({
    supabaseUrl: '',
    supabaseAnonKey: '',
    enabled: false,
    syncNotes: '',
  });
  const [supaTesting, setSupaTesting] = useState(false);
  const [supaTestResult, setSupaTestResult] = useState<{ ok: boolean; message: string; latencyMs?: number } | null>(null);
  const [sqlCopied, setSqlCopied] = useState(false);

  // Audit & Users
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditRoleFilter, setAuditRoleFilter] = useState<'ALL' | 'STUDENT' | 'ADMIN'>('ALL');
  const [userAccounts, setUserAccounts] = useState<UserAccount[]>([]);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('teacher');

  // Photos / Galeri
  const [photoTitle, setPhotoTitle] = useState('');
  const [photoCategory, setPhotoCategory] = useState<PhotoCategory>('KEGIATAN');
  const [photoCaption, setPhotoCaption] = useState('');
  const [photoData, setPhotoData] = useState('');
  const [photoPublic, setPhotoPublic] = useState(true);
  const [photoSaving, setPhotoSaving] = useState(false);

  useEffect(() => {
    setCfg(settings);
  }, [settings]);

  useEffect(() => {
    setStatusMsg('');
  }, [tab]);

  useEffect(() => {
    if (tab !== 'qrcodes') return;
    exams.forEach((ex) => {
      const tokenVal = ex.examCode || ex.id;
      const qrLoginUrl = `${window.location.origin}/?exam=${encodeURIComponent(ex.id)}&token=${encodeURIComponent(tokenVal)}`;
      QRCode.toDataURL(qrLoginUrl, { width: 280, margin: 2 })
        .then((url) => setQrImages((prev) => ({ ...prev, [ex.id]: url })))
        .catch(() => {});
    });
  }, [tab, exams]);

  useEffect(() => {
    if (tab === 'audit') {
      if (!auth.currentUser) {
        setAuditLogs([]);
        return;
      }
      const unsub = onSnapshot(
        collection(db, 'audit_logs'),
        (snap) => {
          setAuditLogs(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
              .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
              .slice(0, 200)
          );
        },
        (err) => console.warn('Audit logs listener:', err.message)
      );
      return () => unsub();
    }
    if (tab === 'users') {
      if (!auth.currentUser) {
        setUserAccounts([]);
        return;
      }
      const unsub = onSnapshot(
        collection(db, 'users'),
        (snap) => {
          setUserAccounts(snap.docs.map((d) => d.data() as UserAccount));
        },
        (err) => console.warn('Users listener:', err.message)
      );
      return () => unsub();
    }
    if (tab === 'settings' || tab === 'system') {
      fetch('/api/health')
        .then((r) => r.json())
        .then((d) => setHealthInfo(d))
        .catch(() => {});
      if (tab === 'system' && auth.currentUser) {
        getSupabaseConfig()
          .then((loaded) => {
            if (loaded) setSupaCfg(loaded);
          })
          .catch(() => {});
      }
    }
  }, [tab, userAccount.uid]);

  const inputCls =
    'px-3 py-2 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white';
  const cardCls =
    'bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5';

  // 1. DATA SISWA (TANPA EMAIL - #4)
  if (tab === 'students') {
    const filtered = students.filter((s) => {
      const q = search.trim().toLowerCase();
      return (
        !q ||
        s.fullName.toLowerCase().includes(q) ||
        (s.nis || '').toLowerCase().includes(q) ||
        s.className.toLowerCase().includes(q)
      );
    });
    const paged = filtered.slice((page - 1) * 20, page * 20);

    return (
      <div className="space-y-5">
        <div className={`${cardCls} space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-950 dark:text-white">Data Induk Siswa ({students.length})</h2>
              <p className="text-xs text-slate-600 dark:text-blue-200">
                Daftar induk siswa berdasarkan NIS, Nama Lengkap, dan Kelas untuk pilihan login peserta ujian.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={downloadStudentTemplateExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 text-slate-800 dark:text-blue-100 text-xs font-semibold rounded-xl"
              >
                <Download className="w-3.5 h-3.5" />
                Template Excel
              </button>
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl cursor-pointer">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Import Excel Siswa
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f || !ensureCloudAuth()) return;
                    try {
                      const parsed = await parseStudentsExcel(f);
                      for (const item of parsed) {
                        await upsertStudent(item, userAccount.uid, userAccount.email);
                      }
                      setStatusMsg(`Berhasil mengimpor ${parsed.length} data siswa dari Excel.`);
                    } catch {
                      setStatusMsg('Gagal mengimpor data siswa ke Cloud Firestore.');
                    }
                  }}
                />
              </label>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!stuName.trim() || !ensureCloudAuth()) return;
              try {
                await upsertStudent(
                  {
                    id: editingStudentId || undefined,
                    nis: stuNis,
                    fullName: stuName.toUpperCase(),
                    className: stuClass || classes[0]?.name || 'VII-A',
                    parentPhone: stuParentWa,
                    status: 'AKTIF',
                  },
                  userAccount.uid,
                  userAccount.email
                );
                setEditingStudentId(null);
                setStuName('');
                setStuNis('');
                setStuParentWa('');
                setStatusMsg(editingStudentId ? 'Data siswa berhasil diperbarui.' : 'Data siswa berhasil ditambahkan.');
              } catch {
                setStatusMsg('Gagal menyimpan data siswa ke Cloud Firestore.');
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100 dark:border-blue-900/60"
          >
            <input
              type="text"
              placeholder="NIS"
              value={stuNis}
              onChange={(e) => setStuNis(e.target.value)}
              className={inputCls}
            />
            <input
              type="text"
              required
              placeholder="NAMA LENGKAP SISWA *"
              value={stuName}
              onChange={(e) => setStuName(e.target.value.toUpperCase())}
              className={`${inputCls} uppercase`}
            />
            <select
              value={stuClass}
              onChange={(e) => setStuClass(e.target.value)}
              className={inputCls}
            >
              {classes.map((c) => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="No WA Ortu (628...)"
              value={stuParentWa}
              onChange={(e) => setStuParentWa(e.target.value)}
              className={inputCls}
            />
            <div className="flex gap-1.5">
              <button
                type="submit"
                className="flex-1 px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-bold rounded-xl inline-flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                {editingStudentId ? 'Simpan Ubah' : 'Tambah Siswa'}
              </button>
              {editingStudentId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingStudentId(null);
                    setStuName('');
                    setStuNis('');
                    setStuParentWa('');
                  }}
                  className="px-3 py-2 border border-slate-300 dark:border-blue-800 text-xs font-semibold rounded-xl"
                >
                  Batal
                </button>
              )}
            </div>
          </form>

          {statusMsg && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{statusMsg}</p>}
        </div>

        <div className={`${cardCls} space-y-3`}>
          <div className="relative max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nama, NIS, atau kelas..."
              className={`w-full pl-9 pr-3 ${inputCls}`}
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0A1933] border-b border-slate-200 dark:border-blue-900 text-xs font-semibold text-slate-600 dark:text-blue-200">
                  <th className="py-2.5 px-3">NIS</th>
                  <th className="py-2.5 px-3">Nama Lengkap</th>
                  <th className="py-2.5 px-3">Kelas</th>
                  <th className="py-2.5 px-3">WA Ortu</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60">
                {paged.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2.5 px-3 font-mono-tabular text-xs">{s.nis || '-'}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">{s.fullName}</td>
                    <td className="py-2.5 px-3 font-semibold">{s.className}</td>
                    <td className="py-2.5 px-3 font-mono text-xs">{s.parentPhone || '-'}</td>
                    <td className="py-2.5 px-3 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingStudentId(s.id);
                          setStuNis(s.nis || '');
                          setStuName(s.fullName);
                          setStuClass(s.className);
                          setStuParentWa(s.parentPhone || '');
                        }}
                        className="text-[#0057FF] dark:text-[#FDBA74] hover:underline p-1 inline-flex items-center gap-1 text-xs font-semibold"
                        title="Ubah data siswa"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        Ubah
                      </button>
                      <button
                        type="button"
                        onClick={() => void safeDelete('students', s.id, 'Data siswa')}
                        className="text-red-600 dark:text-red-400 hover:text-red-800 p-1 inline-flex items-center"
                        title="Hapus siswa"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {filtered.length > 20 && (
            <div className="flex justify-end gap-2 text-xs">
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1 border dark:border-blue-800 rounded-lg">Prev</button>
              <button disabled={page * 20 >= filtered.length} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 border dark:border-blue-800 rounded-lg">Next</button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 2. DATA GURU (TAMBAH, UBAH, HAPUS & PERAN GURU MAPEL / WALI KELAS - #5)
  if (tab === 'teachers') {
    return (
      <div className="space-y-5">
        <div className={`${cardCls} space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-950 dark:text-white">Data Guru ({teachers.length})</h2>
              <p className="text-xs text-slate-600 dark:text-blue-200">
                Kelola tambah, ubah, hapus data guru beserta peran sebagai Guru Mata Pelajaran atau Wali Kelas.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={downloadTeacherTemplateExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 text-slate-800 dark:text-blue-100 text-xs font-semibold rounded-xl"
              >
                <Download className="w-3.5 h-3.5" />
                Template Guru
              </button>
              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl cursor-pointer">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Import Excel Guru
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f || !ensureCloudAuth()) return;
                    try {
                      const parsed = await parseTeachersExcel(f);
                      for (const item of parsed) {
                        await upsertTeacher(item, userAccount.uid, userAccount.email);
                      }
                      setStatusMsg(`Berhasil mengimpor ${parsed.length} data guru.`);
                    } catch {
                      setStatusMsg('Gagal mengimpor data guru ke Cloud Firestore.');
                    }
                  }}
                />
              </label>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!tchName.trim() || !tchEmail.trim() || !ensureCloudAuth()) return;
              try {
                await upsertTeacher(
                  {
                    id: editingTeacherId || undefined,
                    nip: tchNip,
                    fullName: tchName,
                    email: tchEmail,
                    subjectNames: tchSubjects,
                    teacherRole: tchRole,
                    homeroomClass: tchRole === 'WALI_KELAS' ? tchHomeroomClass : '',
                    active: true,
                  },
                  userAccount.uid,
                  userAccount.email
                );
                const wasEdit = Boolean(editingTeacherId);
                setEditingTeacherId(null);
                setTchName('');
                setTchEmail('');
                setTchNip('');
                setTchSubjects('');
                setTchRole('GURU_MAPEL');
                setTchHomeroomClass(classes[0]?.name || '');
                setStatusMsg(wasEdit ? 'Data guru berhasil diperbarui.' : 'Data guru berhasil ditambahkan.');
              } catch {
                setStatusMsg('Gagal menyimpan data guru ke Cloud Firestore.');
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 pt-2 border-t border-slate-100 dark:border-blue-900/60"
          >
            <input type="text" placeholder="NIP" value={tchNip} onChange={(e) => setTchNip(e.target.value)} className={inputCls} />
            <input type="text" required placeholder="Nama Lengkap & Gelar *" value={tchName} onChange={(e) => setTchName(e.target.value)} className={inputCls} />
            <input type="email" required placeholder="Email Guru *" value={tchEmail} onChange={(e) => setTchEmail(e.target.value)} className={inputCls} />
            <select
              value={tchRole}
              onChange={(e) => setTchRole(e.target.value as TeacherRole)}
              className={inputCls}
            >
              <option value="GURU_MAPEL">Peran: Guru Mapel</option>
              <option value="WALI_KELAS">Peran: Wali Kelas</option>
            </select>
            {tchRole === 'WALI_KELAS' ? (
              <select
                value={tchHomeroomClass}
                onChange={(e) => setTchHomeroomClass(e.target.value)}
                className={inputCls}
              >
                <option value="">-- Pilih Kelas Binaan --</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.name}>Kelas {c.name}</option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                placeholder="Mata Pelajaran Diampu"
                value={tchSubjects}
                onChange={(e) => setTchSubjects(e.target.value)}
                className={inputCls}
              />
            )}
            <div className="flex gap-1.5">
              <button type="submit" className="flex-1 px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-bold rounded-xl">
                {editingTeacherId ? 'Simpan Ubah' : '+ Tambah Guru'}
              </button>
              {editingTeacherId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingTeacherId(null);
                    setTchName('');
                    setTchEmail('');
                    setTchNip('');
                    setTchSubjects('');
                    setTchRole('GURU_MAPEL');
                    setTchHomeroomClass(classes[0]?.name || '');
                  }}
                  className="px-3 py-2 border border-slate-300 dark:border-blue-800 text-xs font-semibold rounded-xl"
                >
                  Batal
                </button>
              )}
            </div>
            {tchRole === 'WALI_KELAS' && (
              <input
                type="text"
                placeholder="Mata Pelajaran Diampu (Opsional)"
                value={tchSubjects}
                onChange={(e) => setTchSubjects(e.target.value)}
                className={`${inputCls} sm:col-span-2 lg:col-span-3`}
              />
            )}
          </form>
          {statusMsg && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{statusMsg}</p>}
        </div>

        <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0A1933] border-b border-slate-200 dark:border-blue-900 text-xs font-semibold text-slate-600 dark:text-blue-200">
                  <th className="py-2.5 px-3">NIP</th>
                  <th className="py-2.5 px-3">Nama Guru</th>
                  <th className="py-2.5 px-3">Email</th>
                  <th className="py-2.5 px-3">Peran Guru</th>
                  <th className="py-2.5 px-3">Mapel</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60">
                {teachers.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 px-3 font-mono text-xs">{t.nip || '-'}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">{t.fullName}</td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-blue-200">{t.email}</td>
                    <td className="py-2.5 px-3 text-xs font-semibold">
                      {t.teacherRole === 'WALI_KELAS' ? (
                        <span className="text-[#F97316]">
                          Wali Kelas {t.homeroomClass ? `(${t.homeroomClass})` : ''}
                        </span>
                      ) : (
                        <span className="text-[#0057FF] dark:text-blue-300">Guru Mapel</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3">{t.subjectNames || '-'}</td>
                    <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTeacherId(t.id);
                          setTchNip(t.nip || '');
                          setTchName(t.fullName);
                          setTchEmail(t.email);
                          setTchSubjects(t.subjectNames || '');
                          setTchRole(t.teacherRole || 'GURU_MAPEL');
                          setTchHomeroomClass(t.homeroomClass || classes[0]?.name || '');
                        }}
                        className="text-[#0057FF] dark:text-[#FDBA74] hover:underline p-1 inline-flex items-center gap-1 text-xs font-semibold"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        Ubah
                      </button>
                      <button
                        type="button"
                        onClick={() => void safeDelete('teachers', t.id, 'Data guru')}
                        className="text-red-600 dark:text-red-400 p-1 inline-flex items-center"
                        title="Hapus guru"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // 3. DATA KELAS
  if (tab === 'classes') {
    return (
      <div className={`${cardCls} space-y-4`}>
        <h2 className="text-lg font-bold text-slate-950 dark:text-white">Data Kelas ({classes.length})</h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!clsName.trim() || !ensureCloudAuth()) return;
            try {
              const id = editingClassId || makeSafeId('cls');
              await setDoc(
                doc(db, 'classes', id),
                {
                  name: clsName.trim().toUpperCase(),
                  gradeLevel: clsGrade,
                  homeroomTeacher: clsWali.trim(),
                  ...(editingClassId ? {} : { createdAt: new Date().toISOString() }),
                  updatedAt: new Date().toISOString(),
                },
                { merge: true }
              );
              setEditingClassId(null);
              setClsName('');
              setClsWali('');
              setStatusMsg(editingClassId ? 'Data kelas berhasil diperbarui.' : 'Kelas baru berhasil ditambahkan.');
            } catch {
              setStatusMsg('Gagal menyimpan data kelas ke Cloud Firestore.');
            }
          }}
          className="grid grid-cols-1 sm:grid-cols-4 gap-2.5"
        >
          <input type="text" required placeholder="Nama Kelas (cth: VII-C)" value={clsName} onChange={(e) => setClsName(e.target.value.toUpperCase())} className={inputCls} />
          <select value={clsGrade} onChange={(e) => setClsGrade(e.target.value)} className={inputCls}>
            <option value="VII">Tingkat VII</option>
            <option value="VIII">Tingkat VIII</option>
            <option value="IX">Tingkat IX</option>
          </select>
          <input type="text" placeholder="Wali Kelas" value={clsWali} onChange={(e) => setClsWali(e.target.value)} className={inputCls} />
          <div className="flex gap-1.5">
            <button type="submit" className="flex-1 px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-bold rounded-xl">
              {editingClassId ? 'Simpan Ubah' : '+ Tambah Kelas'}
            </button>
            {editingClassId && (
              <button
                type="button"
                onClick={() => {
                  setEditingClassId(null);
                  setClsName('');
                  setClsWali('');
                }}
                className="px-3 py-2 border border-slate-300 dark:border-blue-800 text-xs rounded-xl"
              >
                Batal
              </button>
            )}
          </div>
        </form>

        {statusMsg && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{statusMsg}</p>}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
          {classes.map((c) => (
            <div key={c.id} className="border border-slate-200 dark:border-blue-900/70 rounded-xl p-4 flex items-center justify-between">
              <div>
                <p className="font-bold text-slate-900 dark:text-white">Kelas {c.name}</p>
                <p className="text-xs text-slate-500 dark:text-blue-200">Tingkat {c.gradeLevel} · Wali: {c.homeroomTeacher || '-'}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingClassId(c.id);
                    setClsName(c.name);
                    setClsGrade(c.gradeLevel);
                    setClsWali(c.homeroomTeacher || '');
                  }}
                  className="text-[#0057FF] dark:text-[#FDBA74] text-xs font-semibold hover:underline"
                >
                  Ubah
                </button>
                <button type="button" onClick={() => void safeDelete('classes', c.id, 'Data kelas')} className="text-red-600 dark:text-red-400 p-1">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 4. MATA PELAJARAN (+ FITUR UBAH - #6)
  if (tab === 'subjects') {
    return (
      <div className={`${cardCls} space-y-4`}>
        <h2 className="text-lg font-bold text-slate-950 dark:text-white">Mata Pelajaran ({subjects.length})</h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!subCode.trim() || !subName.trim() || !ensureCloudAuth()) return;
            try {
              const id = editingSubjectId || makeSafeId('sub');
              await setDoc(
                doc(db, 'subjects', id),
                {
                  code: subCode.trim().toUpperCase(),
                  name: subName.trim(),
                  supportsMath: subMath,
                  supportsArabic: subArabic,
                  ...(editingSubjectId ? {} : { createdAt: new Date().toISOString() }),
                  updatedAt: new Date().toISOString(),
                },
                { merge: true }
              );
              await logAudit(
                userAccount.uid,
                userAccount.email,
                userAccount.role,
                editingSubjectId ? 'UBAH_MAPEL' : 'TAMBAH_MAPEL',
                subName.trim(),
                `Kode: ${subCode.trim().toUpperCase()}`
              );
              setStatusMsg(editingSubjectId ? 'Mata pelajaran berhasil diperbarui.' : 'Mata pelajaran berhasil ditambahkan.');
              setEditingSubjectId(null);
              setSubCode('');
              setSubName('');
              setSubMath(false);
              setSubArabic(false);
            } catch {
              setStatusMsg('Gagal menyimpan mata pelajaran ke Cloud Firestore.');
            }
          }}
          className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 items-center"
        >
          <input type="text" required placeholder="Kode (cth: MTK)" value={subCode} onChange={(e) => setSubCode(e.target.value.toUpperCase())} className={inputCls} />
          <input type="text" required placeholder="Nama Mata Pelajaran" value={subName} onChange={(e) => setSubName(e.target.value)} className={inputCls} />
          <label className="text-xs flex items-center gap-1.5">
            <input type="checkbox" checked={subMath} onChange={(e) => setSubMath(e.target.checked)} />
            Rumus Math/IPA
          </label>
          <label className="text-xs flex items-center gap-1.5">
            <input type="checkbox" checked={subArabic} onChange={(e) => setSubArabic(e.target.checked)} />
            Tulisan Arab
          </label>
          <div className="flex gap-1.5">
            <button type="submit" className="flex-1 px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-bold rounded-xl">
              {editingSubjectId ? 'Simpan Ubah' : '+ Tambah Mapel'}
            </button>
            {editingSubjectId && (
              <button
                type="button"
                onClick={() => {
                  setEditingSubjectId(null);
                  setSubCode('');
                  setSubName('');
                  setSubMath(false);
                  setSubArabic(false);
                }}
                className="px-3 py-2 border border-slate-300 dark:border-blue-800 text-xs font-semibold rounded-xl"
              >
                Batal
              </button>
            )}
          </div>
        </form>

        {statusMsg && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{statusMsg}</p>}

        <div className="divide-y divide-slate-100 dark:divide-blue-900/60 border border-slate-200 dark:border-blue-900/70 rounded-xl">
          {subjects.map((s) => (
            <div key={s.id} className="p-3.5 flex items-center justify-between text-xs sm:text-sm">
              <div>
                <span className="font-mono font-bold text-[#0057FF] dark:text-[#FDBA74] mr-2">[{s.code}]</span>
                <span className="font-semibold text-slate-900 dark:text-white">{s.name}</span>
                <span className="text-xs text-slate-500 dark:text-blue-200 ml-2">
                  {s.supportsMath ? '· Rumus LaTeX' : ''} {s.supportsArabic ? '· Bahasa Arab RTL' : ''}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setEditingSubjectId(s.id);
                    setSubCode(s.code);
                    setSubName(s.name);
                    setSubMath(Boolean(s.supportsMath));
                    setSubArabic(Boolean(s.supportsArabic));
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0057FF] dark:text-[#FDBA74] hover:underline"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  Ubah
                </button>
                <button type="button" onClick={() => void safeDelete('subjects', s.id, 'Mata pelajaran')} className="text-red-600 dark:text-red-400 p-1">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 5. MANAJEMEN JADWAL & UJIAN
  if (tab === 'exams') {
    return (
      <div className="space-y-5">
        <div className={`${cardCls} space-y-4`}>
          <h2 className="text-lg font-bold text-slate-950 dark:text-white">Manajemen Jadwal & Informasi Ujian</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!ensureCloudAuth()) return;
              try {
                await upsertExam(
                  {
                    title: exTitle || `SAS ${exSubject} ${exClass}`,
                    subjectName: exSubject,
                    className: exClass,
                    semester: exSemester,
                    academicYear: exYear,
                    teacherEmail: userAccount.email,
                    teacherName: exTeacher,
                    dayName: exDay,
                    examDate: exDate,
                    startTime: exStart,
                    endTime: exEnd,
                    durationMinutes: exDuration,
                    status: exStatus,
                    instructions: exInstructions,
                    randomizeQuestions: exRandQ,
                    randomizeOptions: exRandO,
                    cameraMode: exCamMode,
                  },
                  userAccount.uid,
                  userAccount.email
                );
                setExTitle('');
                setStatusMsg('Ujian & jadwal berhasil disimpan. Lanjutkan ke menu Kelola & Bank Soal untuk mengisi butir soal.');
              } catch {
                setStatusMsg('Gagal menyimpan jadwal ujian ke Cloud Firestore.');
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
          >
            <input type="text" placeholder="Judul Ujian (opsional)" value={exTitle} onChange={(e) => setExTitle(e.target.value)} className={inputCls} />
            <select value={exSubject} onChange={(e) => setExSubject(e.target.value)} className={inputCls}>
              {subjects.map((s) => (
                <option key={s.id} value={s.name}>{s.name}</option>
              ))}
            </select>
            <select value={exClass} onChange={(e) => setExClass(e.target.value)} className={inputCls}>
              {classes.map((c) => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
              <option value="SEMUA">SEMUA KELAS</option>
            </select>
            <select value={exSemester} onChange={(e) => setExSemester(e.target.value as 'Ganjil' | 'Genap')} className={inputCls}>
              {SEMESTER_OPTIONS.map((sem) => (
                <option key={sem} value={sem}>Semester {sem}</option>
              ))}
            </select>

            <select aria-label="Tahun Pelajaran Ujian" value={exYear} onChange={(e) => setExYear(e.target.value)} className={inputCls}>
              {getAcademicYearOptions(exYear).map((yr) => (
                <option key={yr} value={yr}>TP {yr}</option>
              ))}
            </select>
            <input type="text" required value={exTeacher} onChange={(e) => setExTeacher(e.target.value)} placeholder="Nama Guru Mapel *" className={inputCls} />
            <input
              type="date"
              required
              value={exDate}
              onChange={(e) => {
                setExDate(e.target.value);
                setExDay(getIndonesianDayName(e.target.value));
              }}
              className={inputCls}
            />
            <input type="text" value={exDay} onChange={(e) => setExDay(e.target.value)} placeholder="Hari (otomatis/manual)" className={inputCls} />

            <input type="time" required value={exStart} onChange={(e) => setExStart(e.target.value)} className={inputCls} />
            <input type="time" required value={exEnd} onChange={(e) => setExEnd(e.target.value)} className={inputCls} />
            <input type="number" min={10} max={240} value={exDuration} onChange={(e) => setExDuration(Number(e.target.value) || 90)} placeholder="Durasi (Menit)" className={inputCls} />
            <select value={exStatus} onChange={(e) => setExStatus(e.target.value as ExamStatus)} className={inputCls}>
              <option value="DRAF">DRAF</option>
              <option value="TERJADWAL">TERJADWAL</option>
              <option value="DIPOSTING">DIPOSTING</option>
              <option value="SEDANG BERLANGSUNG">SEDANG BERLANGSUNG</option>
              <option value="SELESAI">SELESAI</option>
              <option value="DIBATALKAN">DIBATALKAN</option>
            </select>

            <select value={exCamMode} onChange={(e) => setExCamMode(e.target.value as CameraMode)} className={inputCls}>
              <option value="NONE">Kamera: Tanpa Kamera</option>
              <option value="INITIAL_PHOTO">Kamera: Dokumentasi Foto Awal</option>
              <option value="CONTINUOUS">Kamera: Pengawasan Aktif</option>
            </select>
            <label className="text-xs flex items-center gap-1.5 px-2">
              <input type="checkbox" checked={exRandQ} onChange={(e) => setExRandQ(e.target.checked)} />
              Acak Urutan Soal
            </label>
            <label className="text-xs flex items-center gap-1.5 px-2">
              <input type="checkbox" checked={exRandO} onChange={(e) => setExRandO(e.target.checked)} />
              Acak Pilihan Jawaban
            </label>
            <button type="submit" className="px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-bold rounded-xl">
              + Simpan Jadwal Ujian
            </button>

            <textarea
              rows={2}
              value={exInstructions}
              onChange={(e) => setExInstructions(e.target.value)}
              placeholder="Petunjuk pengerjaan..."
              className={`sm:col-span-2 lg:col-span-4 ${inputCls}`}
            />
          </form>
          {statusMsg && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{statusMsg}</p>}
        </div>

        <div className={`${cardCls} space-y-3`}>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Daftar Ujian Terdaftar ({exams.length})</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0A1933] border-b border-slate-200 dark:border-blue-900 text-xs font-semibold text-slate-600 dark:text-blue-200">
                  <th className="py-2.5 px-3">Mapel & Kelas</th>
                  <th className="py-2.5 px-3">Tanggal & Jam (WITA)</th>
                  <th className="py-2.5 px-3">Token Ujian</th>
                  <th className="py-2.5 px-3">Soal</th>
                  <th className="py-2.5 px-3">Ubah Status</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60">
                {exams.map((ex) => (
                  <tr key={ex.id}>
                    <td className="py-2.5 px-3">
                      <p className="font-bold text-slate-900 dark:text-white">{ex.subjectName} · {ex.className}</p>
                      <p className="text-xs text-slate-500 dark:text-blue-200">{ex.semester} {ex.academicYear} · {ex.teacherName}</p>
                    </td>
                    <td className="py-2.5 px-3 text-xs font-mono-tabular">
                      {ex.dayName}, {ex.examDate} ({ex.startTime}-{ex.endTime})
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-[#0057FF] dark:text-[#FDBA74]">{ex.examCode || '-'}</td>
                    <td className="py-2.5 px-3 font-mono-tabular">{ex.questionCount || 0}</td>
                    <td className="py-2.5 px-3">
                      <select
                        value={ex.status}
                        onChange={async (e) => {
                          if (!ensureCloudAuth()) return;
                          try {
                            await upsertExam({ ...ex, status: e.target.value as ExamStatus }, userAccount.uid, userAccount.email);
                            setStatusMsg(`Status ujian "${ex.subjectName}" diperbarui.`);
                          } catch {
                            setStatusMsg('Gagal mengubah status ujian.');
                          }
                        }}
                        className="px-2 py-1 text-xs border border-slate-300 dark:border-blue-800 rounded-lg bg-white dark:bg-[#0A1933] font-semibold"
                      >
                        <option value="DRAF">DRAF</option>
                        <option value="TERJADWAL">TERJADWAL</option>
                        <option value="DIPOSTING">DIPOSTING</option>
                        <option value="SEDANG BERLANGSUNG">SEDANG BERLANGSUNG</option>
                        <option value="SELESAI">SELESAI</option>
                        <option value="DIBATALKAN">DIBATALKAN</option>
                      </select>
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        title="Perpanjang durasi ujian +15 menit"
                        onClick={async () => {
                          if (!ensureCloudAuth()) return;
                          try {
                            await upsertExam(
                              { ...ex, durationMinutes: Math.min(300, (ex.durationMinutes || 90) + 15) },
                              userAccount.uid,
                              userAccount.email
                            );
                            setStatusMsg(`Durasi ujian "${ex.subjectName}" ditambah +15 menit.`);
                          } catch {
                            setStatusMsg('Gagal menambah durasi ujian.');
                          }
                        }}
                        className="px-2.5 py-1 bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-200 text-xs font-semibold rounded-lg inline-flex items-center gap-1"
                      >
                        +15m
                      </button>
                      <button
                        type="button"
                        title="Duplikasi ujian beserta soalnya"
                        onClick={async () => {
                          if (!ensureCloudAuth()) return;
                          try {
                            const newId = await upsertExam(
                              {
                                ...ex,
                                id: undefined,
                                examCode: undefined,
                                status: 'DRAF',
                                title: `${ex.title} (Salinan)`,
                              },
                              userAccount.uid,
                              userAccount.email
                            );
                            const oldQs = await loadQuestionsForEditor(ex.id);
                            if (oldQs.length > 0) {
                              await saveExamQuestions(
                                newId,
                                oldQs.map((q) => ({ ...q, id: makeSafeId('q') })),
                                false,
                                userAccount.uid,
                                userAccount.email
                              );
                            }
                            setStatusMsg(`Ujian "${ex.subjectName}" beserta ${oldQs.length} soal berhasil diduplikasi sebagai DRAF.`);
                          } catch {
                            setStatusMsg('Gagal menduplikasi ujian.');
                          }
                        }}
                        className="px-2.5 py-1 bg-slate-100 dark:bg-blue-950 text-slate-800 dark:text-blue-100 text-xs font-semibold rounded-lg inline-flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        Duplikasi
                      </button>
                      <button
                        type="button"
                        onClick={() => void safeDelete('exams', ex.id, 'Jadwal ujian')}
                        className="text-red-600 dark:text-red-400 p-1 align-middle"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className={`${cardCls} space-y-3`}>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Pengumuman Ujian Beranda ({announcements.length})</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input type="text" placeholder="Judul Pengumuman" value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} className={inputCls} />
            <input type="text" placeholder="Isi Pengumuman" value={annContent} onChange={(e) => setAnnContent(e.target.value)} className={inputCls} />
            <button
              type="button"
              onClick={async () => {
                if (!annTitle.trim() || !annContent.trim() || !ensureCloudAuth()) return;
                try {
                  await setDoc(doc(db, 'announcements', makeSafeId('ann')), {
                    title: annTitle.trim(),
                    content: annContent.trim(),
                    priority: 'PENTING',
                    isPublic: true,
                    createdAt: new Date().toISOString(),
                  });
                  setAnnTitle('');
                  setAnnContent('');
                  setStatusMsg('Pengumuman berhasil dipublikasikan.');
                } catch {
                  setStatusMsg('Gagal mempublikasikan pengumuman.');
                }
              }}
              className="px-4 py-2 bg-[#0C1F3F] dark:bg-[#F97316] text-white text-xs font-bold rounded-xl"
            >
              + Publikasikan Pengumuman
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 6. QR CODE & TOKEN PER MAPEL PER KELAS (#8 & #16)
  if (tab === 'qrcodes') {
    return (
      <div className="space-y-4">
        <div className={`${cardCls} flex flex-wrap items-center justify-between gap-3 no-print-exam`}>
          <div>
            <h2 className="text-lg font-bold text-slate-950 dark:text-white">QR Code & Token Ujian per Mata Pelajaran & Kelas</h2>
            <p className="text-xs text-slate-600 dark:text-blue-200">
              Setiap QR Code mengarahkan perangkat murid langsung ke halaman Login, lalu menampilkan ujian berstatus DIPOSTING / SEDANG BERLANGSUNG sesuai Mapel &amp; Token kelasnya.
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0C1F3F] dark:bg-[#F97316] text-white text-xs font-semibold rounded-xl"
          >
            <Printer className="w-4 h-4" />
            Cetak Kartu QR
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {exams.map((ex) => {
            const tokenVal = ex.examCode || ex.id;
            const qrLoginUrl = `${window.location.origin}/?exam=${encodeURIComponent(ex.id)}&token=${encodeURIComponent(tokenVal)}`;
            const isPosted = ex.status === 'DIPOSTING' || ex.status === 'SEDANG BERLANGSUNG';

            return (
              <div key={ex.id} className={`${cardCls} text-center space-y-3`}>
                <div className="flex items-center justify-between text-[11px] font-bold">
                  <span className="text-[#0057FF] dark:text-[#FDBA74]">{settings.schoolName}</span>
                  <span className={isPosted ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-300'}>
                    {ex.status}
                  </span>
                </div>
                <h3 className="text-base font-extrabold text-slate-950 dark:text-white">{ex.subjectName}</h3>
                <p className="text-xs text-slate-600 dark:text-blue-200">
                  Kelas <strong className="text-slate-900 dark:text-white">{ex.className}</strong> · {ex.examDate} ({ex.startTime}-{ex.endTime} WITA)
                </p>

                {qrImages[ex.id] ? (
                  <img
                    src={qrImages[ex.id]}
                    alt={`QR ${ex.subjectName} ${ex.className}`}
                    className="w-48 h-48 mx-auto border border-slate-200 dark:border-blue-800 rounded-xl p-2 bg-white"
                  />
                ) : (
                  <div className="w-48 h-48 mx-auto bg-slate-100 dark:bg-[#0A1933] rounded-xl flex items-center justify-center">
                    <QrCode className="w-10 h-10 text-slate-400" />
                  </div>
                )}

                <div className="bg-blue-50 dark:bg-[#0A1933] border border-blue-200 dark:border-blue-800 rounded-xl px-3 py-2">
                  <p className="text-[11px] text-slate-500 dark:text-blue-300">Token Login ({ex.subjectName} · {ex.className})</p>
                  <p className="font-mono font-extrabold text-base text-[#0057FF] dark:text-[#F97316] tracking-wider">
                    {tokenVal}
                  </p>
                </div>

                <div className="flex flex-wrap justify-center gap-2 no-print-exam">
                  {qrImages[ex.id] && (
                    <a
                      href={qrImages[ex.id]}
                      download={`QR_${ex.subjectName}_${ex.className}_${tokenVal}.png`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 text-slate-800 dark:text-blue-100 text-xs font-semibold rounded-xl"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Unduh PNG
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(`Link Login Ujian: ${qrLoginUrl}\nToken: ${tokenVal}`).catch(() => {});
                      setStatusMsg(`Link QR & Token ${ex.subjectName} (${ex.className}) disalin: ${tokenVal}`);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-semibold rounded-xl"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    Salin Link & Token
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {statusMsg && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{statusMsg}</p>}
      </div>
    );
  }

  // 7. RIWAYAT AKTIVITAS SISWA VS ADMIN / SUPER ADMIN (#11)
  if (tab === 'audit') {
    const filteredAudit = auditLogs.filter((log) => {
      const role = (log.actorRole || '').toLowerCase();
      if (auditRoleFilter === 'STUDENT' && role !== 'student') return false;
      if (auditRoleFilter === 'ADMIN' && role === 'student') return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          (log.actorEmail || '').toLowerCase().includes(q) ||
          (log.action || '').toLowerCase().includes(q) ||
          (log.target || '').toLowerCase().includes(q) ||
          (log.detail || '').toLowerCase().includes(q)
        );
      }
      return true;
    });

    const studentLogsCount = auditLogs.filter((l) => (l.actorRole || '').toLowerCase() === 'student').length;
    const adminLogsCount = auditLogs.filter((l) => (l.actorRole || '').toLowerCase() !== 'student').length;

    return (
      <div className={`${cardCls} space-y-4`}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-[#0057FF] dark:text-[#F97316]" />
            <div>
              <h2 className="text-lg font-bold text-slate-950 dark:text-white">Riwayat Aktivitas & Audit Log Sistem</h2>
              <p className="text-xs text-slate-600 dark:text-blue-200">
                Pisahkan pemantauan riwayat aktivitas akun Siswa dan akun Admin / Guru / Super Admin.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1.5 bg-slate-100 dark:bg-[#0A1933] p-1 rounded-xl">
              {[
                { id: 'ALL' as const, label: `Semua (${auditLogs.length})` },
                { id: 'STUDENT' as const, label: `User Siswa (${studentLogsCount})` },
                { id: 'ADMIN' as const, label: `Admin / Guru / Super Admin (${adminLogsCount})` },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setAuditRoleFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    auditRoleFilter === f.id
                      ? 'bg-[#0057FF] text-white'
                      : 'text-slate-600 dark:text-blue-200 hover:bg-white/70 dark:hover:bg-blue-950'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari aktivitas..."
                className={`pl-9 pr-3 ${inputCls}`}
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#0A1933] border-b border-slate-200 dark:border-blue-900 font-semibold text-slate-600 dark:text-blue-200">
                <th className="py-2.5 px-3">Waktu</th>
                <th className="py-2.5 px-3">Pengguna</th>
                <th className="py-2.5 px-3">Peran</th>
                <th className="py-2.5 px-3">Aksi</th>
                <th className="py-2.5 px-3">Target & Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60">
              {filteredAudit.map((log) => (
                <tr key={log.id}>
                  <td className="py-2 px-3 font-mono-tabular text-slate-500 dark:text-blue-200 whitespace-nowrap">
                    {log.createdAt ? new Date(log.createdAt).toLocaleString('id-ID') : '-'}
                  </td>
                  <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">{log.actorEmail}</td>
                  <td className="py-2 px-3">
                    <span
                      className={`font-bold ${
                        log.actorRole === 'student'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : log.actorRole === 'super_admin'
                          ? 'text-[#F97316]'
                          : 'text-[#0057FF] dark:text-blue-300'
                      }`}
                    >
                      {log.actorRole}
                    </span>
                  </td>
                  <td className="py-2 px-3 font-semibold text-[#0057FF] dark:text-[#FDBA74]">{log.action}</td>
                  <td className="py-2 px-3 text-slate-700 dark:text-slate-200">{log.target} · {log.detail}</td>
                </tr>
              ))}
              {filteredAudit.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500 dark:text-blue-200">
                    Tidak ada riwayat aktivitas pada kategori ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // 8. MANAJEMEN PENGGUNA
  if (tab === 'users') {
    return (
      <div className="space-y-5">
        <div className={`${cardCls} space-y-4`}>
          <div className="flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-[#0057FF] dark:text-[#F97316]" />
            <h2 className="text-lg font-bold text-slate-950 dark:text-white">Manajemen Pengguna & Hak Akses</h2>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newUserEmail.trim() || !newUserName.trim() || !ensureCloudAuth()) return;
              const email = newUserEmail.trim().toLowerCase();
              try {
                await setDoc(
                  doc(db, 'userDirectory', emailToKey(email)),
                  {
                    email,
                    role: newUserRole,
                    fullName: newUserName.trim(),
                    className: newUserRole === 'student' ? 'VII-A' : 'STAFF',
                    active: true,
                    updatedAt: new Date().toISOString(),
                  },
                  { merge: true }
                );
                await logAudit(userAccount.uid, userAccount.email, 'super_admin', 'OTORISASI_PENGGUNA', email, `Role: ${newUserRole}`);
                setNewUserEmail('');
                setNewUserName('');
                setStatusMsg(`Email ${email} terdaftar sebagai ${newUserRole}.`);
              } catch {
                setStatusMsg('Gagal mendaftarkan otorisasi pengguna.');
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2.5"
          >
            <input type="email" required placeholder="Email Pengguna *" value={newUserEmail} onChange={(e) => setNewUserEmail(e.target.value)} className={inputCls} />
            <input type="text" required placeholder="Nama Lengkap *" value={newUserName} onChange={(e) => setNewUserName(e.target.value)} className={inputCls} />
            <select value={newUserRole} onChange={(e) => setNewUserRole(e.target.value as UserRole)} className={inputCls}>
              <option value="super_admin">Super Admin</option>
              <option value="teacher">Admin / Guru Mapel</option>
              <option value="student">Siswa</option>
            </select>
            <button type="submit" className="px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-bold rounded-xl">
              + Daftarkan Hak Akses
            </button>
          </form>
          {statusMsg && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{statusMsg}</p>}
        </div>

        <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl overflow-hidden">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#0A1933] border-b border-slate-200 dark:border-blue-900 text-xs font-semibold text-slate-600 dark:text-blue-200">
                <th className="py-2.5 px-3">Nama</th>
                <th className="py-2.5 px-3">Email</th>
                <th className="py-2.5 px-3">Peran</th>
                <th className="py-2.5 px-3">Ubah Peran</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60">
              {userAccounts.map((u) => (
                <tr key={u.uid}>
                  <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">{u.displayName}</td>
                  <td className="py-2.5 px-3 text-slate-600 dark:text-blue-200">{u.email}</td>
                  <td className="py-2.5 px-3 font-mono text-xs">{u.role}</td>
                  <td className="py-2.5 px-3">
                    <select
                      value={u.role}
                      onChange={async (e) => {
                        if (!ensureCloudAuth()) return;
                        const r = e.target.value as UserRole;
                        try {
                          await setUserRoleWithSync(u.uid, u.email, u.displayName, r, userAccount.uid, userAccount.email);
                          setStatusMsg(`Peran ${u.email} diubah menjadi ${r}.`);
                        } catch {
                          setStatusMsg('Gagal mengubah peran pengguna.');
                        }
                      }}
                      className="px-2 py-1 text-xs border border-slate-300 dark:border-blue-800 rounded-lg bg-white dark:bg-[#0A1933]"
                    >
                      <option value="super_admin">super_admin</option>
                      <option value="teacher">teacher</option>
                      <option value="student">student</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // 8B. GALERI & TAMBAH FOTO BERANDA / KEGIATAN
  if (tab === 'photos') {
    const compressPhotoSmart = async (file: File, maxWidth = 1100, quality = 0.8) => {
      let dataUrl = await compressImageToDataUrl(file, maxWidth, quality);
      if (dataUrl.length > 420000) {
        dataUrl = await compressImageToDataUrl(file, 820, 0.7);
      }
      return dataUrl;
    };

    return (
      <div className="space-y-5">
        {/* Pengaturan Cepat Gambar Utama Beranda */}
        <div className={`${cardCls} space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950 flex items-center justify-center text-[#0057FF] dark:text-[#F97316]">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-950 dark:text-white">
                  Gambar Utama Halaman Beranda
                </h2>
                <p className="text-xs text-slate-600 dark:text-blue-200">
                  Unggah gambar sekolah sendiri untuk menggantikan ilustrasi utama pada halaman depan aplikasi.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-bold rounded-xl cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Upload Gambar Utama Beranda
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setPhotoSaving(true);
                    setStatusMsg('');
                    try {
                      const url = await compressPhotoSmart(f, 1200, 0.8);
                      await saveHeroImageOnly(url, userAccount.uid, userAccount.email, userAccount.role);
                      setStatusMsg('Gambar utama beranda berhasil diperbarui!');
                    } catch {
                      setStatusMsg('Gagal menyimpan ke Cloud Firestore. Jika login via Pintasan, hubungkan akun Google Admin di banner atas.');
                    } finally {
                      setPhotoSaving(false);
                    }
                  }}
                />
              </label>

              {settings.heroImageUrl && (
                <button
                  type="button"
                  disabled={photoSaving}
                  onClick={async () => {
                    setPhotoSaving(true);
                    setStatusMsg('');
                    try {
                      await saveHeroImageOnly('', userAccount.uid, userAccount.email, userAccount.role);
                      setStatusMsg('Gambar utama beranda dikembalikan ke gambar bawaan.');
                    } catch {
                      setStatusMsg('Gagal mereset gambar utama. Hubungkan akun Google Admin jika menggunakan Pintasan.');
                    } finally {
                      setPhotoSaving(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 dark:border-blue-800 hover:bg-slate-100 dark:hover:bg-blue-950 text-xs font-semibold rounded-xl"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Bawaan
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-blue-900 max-h-64 bg-slate-100 dark:bg-[#0A1933]">
            <img
              src={settings.heroImageUrl || '/src/assets/images/exam_digital_illustration_1795695618225.jpg'}
              alt="Pratinjau Gambar Utama Beranda"
              referrerPolicy="no-referrer"
              className="w-full h-56 object-cover"
            />
          </div>
        </div>

        {/* Form Tambah Foto ke Galeri */}
        <div className={`${cardCls} space-y-4`}>
          <div className="flex items-center gap-2">
            <Camera className="w-5 h-5 text-[#F97316]" />
            <div>
              <h3 className="text-base font-bold text-slate-950 dark:text-white">Tambah Foto Galeri Sekolah</h3>
              <p className="text-xs text-slate-600 dark:text-blue-200">
                Tambahkan foto kegiatan ujian, fasilitas, atau prestasi agar tampil di halaman beranda dan dapat dipilih sebagai gambar utama.
              </p>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!photoTitle.trim() || !photoData) {
                setStatusMsg('Pilih file foto dan isi judul foto terlebih dahulu.');
                return;
              }
              setPhotoSaving(true);
              setStatusMsg('');
              try {
                await upsertSchoolPhoto(
                  {
                    title: photoTitle.trim(),
                    category: photoCategory,
                    caption: photoCaption.trim(),
                    imageData: photoData,
                    uploadedBy: userAccount.email,
                    isPublic: photoPublic,
                  },
                  userAccount.uid,
                  userAccount.email,
                  userAccount.role
                );
                setPhotoTitle('');
                setPhotoCaption('');
                setPhotoData('');
                setStatusMsg('Foto berhasil ditambahkan ke Galeri Sekolah.');
              } catch {
                setStatusMsg('Gagal menyimpan foto ke Cloud Firestore. Jika login via Pintasan, hubungkan akun Google Admin di banner atas.');
              } finally {
                setPhotoSaving(false);
              }
            }}
            className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs"
          >
            <div>
              <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Judul Foto *</label>
              <input
                type="text"
                required
                value={photoTitle}
                onChange={(e) => setPhotoTitle(e.target.value)}
                placeholder="Contoh: Ruang Lab Komputer SAS 2026"
                className={`w-full ${inputCls}`}
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Kategori</label>
              <select
                value={photoCategory}
                onChange={(e) => setPhotoCategory(e.target.value as PhotoCategory)}
                className={`w-full ${inputCls}`}
              >
                <option value="KEGIATAN">Kegiatan Ujian</option>
                <option value="BERANDA">Banner / Beranda</option>
                <option value="FASILITAS">Fasilitas Sekolah</option>
                <option value="PRESTASI">Prestasi Siswa</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Keterangan / Deskripsi Singkat</label>
              <input
                type="text"
                value={photoCaption}
                onChange={(e) => setPhotoCaption(e.target.value)}
                placeholder="Deskripsi singkat foto yang tampil di galeri..."
                className={`w-full ${inputCls}`}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 rounded-xl cursor-pointer font-semibold">
                <Upload className="w-3.5 h-3.5" />
                {photoData ? 'Ganti File Foto' : 'Pilih File Foto (JPG/PNG)'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      const compressed = await compressPhotoSmart(f, 1100, 0.8);
                      setPhotoData(compressed);
                    }
                  }}
                />
              </label>

              <label className="flex items-center gap-2 font-semibold text-slate-800 dark:text-blue-100">
                <input
                  type="checkbox"
                  checked={photoPublic}
                  onChange={(e) => setPhotoPublic(e.target.checked)}
                />
                Tampilkan di Halaman Beranda
              </label>
            </div>

            <div className="flex justify-end items-center">
              <button
                type="submit"
                disabled={photoSaving || !photoData}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-[#F97316] hover:bg-orange-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl"
              >
                <Plus className="w-4 h-4" />
                {photoSaving ? 'Menyimpan...' : 'Simpan Foto ke Galeri'}
              </button>
            </div>

            {photoData && (
              <div className="md:col-span-2">
                <img
                  src={photoData}
                  alt="Pratinjau foto baru"
                  className="max-h-48 rounded-xl border border-slate-200 dark:border-blue-800"
                />
              </div>
            )}
          </form>

          {statusMsg && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{statusMsg}</p>}
        </div>

        {/* Daftar Foto Tersimpan */}
        <div className={`${cardCls} space-y-4`}>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Daftar Foto Tersimpan ({photos.length})</h3>
          {photos.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-blue-200">
              Belum ada foto di galeri. Unggah foto melalui formulir di atas.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {photos.map((p) => {
                const isCurrentHero = Boolean(settings.heroImageUrl && settings.heroImageUrl === p.imageData);
                return (
                  <div key={p.id} className="border border-slate-200 dark:border-blue-900 rounded-2xl overflow-hidden flex flex-col">
                    <img
                      src={p.imageData}
                      alt={p.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-44 object-cover bg-slate-100 dark:bg-[#0A1933]"
                    />
                    <div className="p-3.5 space-y-2 flex-1 flex flex-col justify-between text-xs">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#F97316]">{p.category}</span>
                          <span className={p.isPublic ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-slate-400'}>
                            {p.isPublic ? 'Publik' : 'Tersembunyi'}
                          </span>
                        </div>
                        <p className="font-bold text-sm text-slate-900 dark:text-white mt-0.5">{p.title}</p>
                        {p.caption && <p className="text-slate-600 dark:text-blue-200 mt-0.5">{p.caption}</p>}
                      </div>

                      <div className="pt-2 border-t border-slate-100 dark:border-blue-900/60 flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={isCurrentHero || photoSaving}
                          onClick={async () => {
                            setPhotoSaving(true);
                            try {
                              await saveHeroImageOnly(p.imageData, userAccount.uid, userAccount.email, userAccount.role);
                              setStatusMsg(`Foto "${p.title}" ditetapkan sebagai Gambar Utama Beranda.`);
                            } catch {
                              setStatusMsg('Gagal menetapkan gambar utama beranda.');
                            } finally {
                              setPhotoSaving(false);
                            }
                          }}
                          className="px-2.5 py-1.5 bg-[#0057FF] disabled:bg-emerald-600 text-white text-[11px] font-bold rounded-lg"
                        >
                          {isCurrentHero ? 'Gambar Utama Aktif' : 'Jadikan Utama Beranda'}
                        </button>

                        <button
                          type="button"
                          onClick={() => void safeDelete('school_photos', p.id, 'Foto galeri')}
                          className="text-red-600 dark:text-red-400 p-1 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg"
                          title="Hapus foto"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 9. MANAJEMEN SISTEM & KONEKSI LANGSUNG DATABASE SUPABASE (#17)
  if (tab === 'system') {
    const handleTestSupabase = async () => {
      const anonKey = (supaCfg.supabaseAnonKey || '').trim();
      if (!supaCfg.supabaseUrl.trim() || !anonKey) {
        setSupaTestResult({ ok: false, message: 'Masukkan Project URL dan Anon Public Key Supabase terlebih dahulu.' });
        return;
      }
      setSupaTesting(true);
      setSupaTestResult(null);
      try {
        const token = await getAuthBearer();
        const resp = await fetch('/api/supabase/test-connection', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            supabaseUrl: supaCfg.supabaseUrl.trim(),
            supabaseAnonKey: anonKey,
          }),
        });
        const text = await resp.text();
        let json: { ok?: boolean; message?: string; error?: string; latencyMs?: number } = {};
        try {
          json = JSON.parse(text) as { ok?: boolean; message?: string; error?: string; latencyMs?: number };
        } catch {
          json = { ok: false, error: text || `HTTP ${resp.status}` };
        }
        if (resp.ok && json.ok) {
          setSupaTestResult({
            ok: true,
            message: json.message || 'Koneksi API Supabase berhasil terhubung.',
            latencyMs: json.latencyMs,
          });
        } else {
          setSupaTestResult({
            ok: false,
            message: json.error || json.message || `Koneksi gagal diverifikasi (HTTP ${resp.status}).`,
          });
        }
      } catch {
        setSupaTestResult({ ok: false, message: 'Gagal menghubungi endpoint uji koneksi server.' });
      } finally {
        setSupaTesting(false);
      }
    };

    return (
      <div className="space-y-5">
        {/* Konfigurasi API Supabase */}
        <div className={`${cardCls} space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-blue-900/60 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950 flex items-center justify-center text-[#0057FF] dark:text-[#F97316]">
                <Database className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-950 dark:text-white">
                  Pengaturan Koneksi API Supabase (Admin & Super Admin)
                </h2>
                <p className="text-xs text-slate-600 dark:text-blue-200">
                  Konfigurasikan URL Project dan Anon Public Key Supabase untuk integrasi langsung database PostgreSQL eksternal.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={supaTesting}
                onClick={() => void handleTestSupabase()}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#F97316] hover:bg-orange-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl"
              >
                <Wifi className="w-3.5 h-3.5" />
                {supaTesting ? 'Menguji Koneksi...' : 'Uji Koneksi API Supabase'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!ensureCloudAuth()) return;
                  try {
                    const saved: SystemSupabaseConfig = {
                      supabaseUrl: supaCfg.supabaseUrl,
                      supabaseAnonKey: supaCfg.supabaseAnonKey || '',
                      enabled: supaCfg.enabled,
                      syncNotes: supaCfg.syncNotes || '',
                    };
                    await saveSupabaseConfig(saved, userAccount.uid, userAccount.email, userAccount.role);
                    setStatusMsg('Konfigurasi API Supabase berhasil disimpan ke Cloud.');
                  } catch {
                    setStatusMsg('Gagal menyimpan ke Cloud Firestore. Jika menggunakan Pintasan Admin, klik Hubungkan Akun Google Admin di atas.');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-bold rounded-xl"
              >
                <Save className="w-3.5 h-3.5" />
                Simpan Konfigurasi
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">
                Supabase Project URL *
              </label>
              <input
                type="url"
                value={supaCfg.supabaseUrl}
                onChange={(e) => setSupaCfg({ ...supaCfg, supabaseUrl: e.target.value })}
                placeholder="https://xyzcompany.supabase.co"
                className={`w-full font-mono ${inputCls}`}
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">
                Supabase Anon Public Key *
              </label>
              <input
                type="text"
                value={supaCfg.supabaseAnonKey || ''}
                onChange={(e) => setSupaCfg({ ...supaCfg, supabaseAnonKey: e.target.value })}
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                className={`w-full font-mono ${inputCls}`}
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">
                Catatan Integrasi / Lingkungan Server (Opsional)
              </label>
              <input
                type="text"
                value={supaCfg.syncNotes || ''}
                onChange={(e) => setSupaCfg({ ...supaCfg, syncNotes: e.target.value })}
                placeholder="Contoh: Sinkronisasi backup nilai SAS ke database PostgreSQL sekolah"
                className={`w-full ${inputCls}`}
              />
            </div>
            <label className="flex items-center gap-2 font-semibold text-slate-800 dark:text-blue-100 cursor-pointer">
              <input
                type="checkbox"
                checked={supaCfg.enabled}
                onChange={(e) => setSupaCfg({ ...supaCfg, enabled: e.target.checked })}
              />
              <span>Aktifkan Status Koneksi Supabase di Sistem</span>
            </label>
          </div>

          {supaTestResult && (
            <div
              className={`rounded-xl px-4 py-3 text-xs font-semibold flex items-center gap-2 border ${
                supaTestResult.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {supaTestResult.message}
                {supaTestResult.latencyMs !== undefined ? ` (Latensi: ${supaTestResult.latencyMs}ms)` : ''}
              </span>
            </div>
          )}

          {statusMsg && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{statusMsg}</p>}
        </div>

        {/* Petunjuk Tahapan Detail Koneksi Langsung Supabase */}
        <div className={`${cardCls} space-y-4`}>
          <div>
            <h3 className="text-base font-bold text-slate-950 dark:text-white">
              Petunjuk & Tahapan Detail Koneksi Langsung ke Database Supabase
            </h3>
            <p className="text-xs text-slate-600 dark:text-blue-200">
              Ikuti langkah-langkah terstruktur berikut untuk menghubungkan CBT SMP Negeri 41 Bulukumba dengan PostgreSQL Supabase:
            </p>
          </div>

          <ol className="space-y-3 text-xs sm:text-sm text-slate-700 dark:text-slate-200 list-decimal pl-5">
            <li>
              <strong className="text-slate-950 dark:text-white">Buat Project Baru di Supabase:</strong> Buka{' '}
              <span className="font-mono text-[#0057FF] dark:text-[#FDBA74]">https://supabase.com/dashboard</span>, login, klik{' '}
              <strong>New Project</strong>, pilih wilayah terdekat (mis. Singapore), lalu simpan password database dengan aman.
            </li>
            <li>
              <strong className="text-slate-950 dark:text-white">Salin Project URL &amp; Anon Public Key:</strong> Masuk ke menu{' '}
              <strong>Project Settings &rarr; Data API / API Keys</strong>, salin nilai{' '}
              <span className="font-mono">Project URL</span> (<span className="font-mono">https://xxxxx.supabase.co</span>) dan{' '}
              <span className="font-mono">anon public key</span>. Jangan pernah menempelkan <span className="font-mono">service_role</span> key di browser/frontend.
            </li>
            <li>
              <strong className="text-slate-950 dark:text-white">Buat Tabel &amp; Row Level Security (RLS) di SQL Editor:</strong> Buka menu{' '}
              <strong>SQL Editor &rarr; New Query</strong> pada dashboard Supabase, salin skrip SQL skema CBT di bawah ini lalu klik <strong>Run</strong>.
            </li>
            <li>
              <strong className="text-slate-950 dark:text-white">Masukkan Kredensial ke Panel Konfigurasi:</strong> Tempel{' '}
              <strong>Supabase Project URL</strong> dan <strong>Anon Public Key</strong> ke form di atas, centang aktifkan, lalu klik{' '}
              <strong>Simpan Konfigurasi</strong>.
            </li>
            <li>
              <strong className="text-slate-950 dark:text-white">Verifikasi Koneksi Langsung:</strong> Klik tombol{' '}
              <strong>Uji Koneksi API Supabase</strong>. Server backend akan menguji endpoint REST <span className="font-mono">/rest/v1/</span> secara aman dan menampilkan status latensi.
            </li>
            <li>
              <strong className="text-slate-950 dark:text-white">Keamanan Server-Side Penuh (Opsional):</strong> Jika membutuhkan penulisan langsung dari server backend tanpa batas RLS publik, tambahkan{' '}
              <span className="font-mono">SUPABASE_URL</span> dan <span className="font-mono">SUPABASE_SERVICE_ROLE_KEY</span> di panel Secrets / <span className="font-mono">.env</span> server.
            </li>
          </ol>

          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-blue-200">
                Skrip SQL Skema Tabel CBT + RLS untuk Supabase SQL Editor:
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(SUPABASE_SCHEMA_SQL).catch(() => {});
                  setSqlCopied(true);
                  window.setTimeout(() => setSqlCopied(false), 2500);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0C1F3F] dark:bg-[#0057FF] text-white text-xs font-semibold rounded-lg"
              >
                <Copy className="w-3.5 h-3.5" />
                {sqlCopied ? 'Skrip SQL Disalin!' : 'Salin Skrip SQL'}
              </button>
            </div>
            <pre className="p-3.5 bg-slate-950 text-blue-100 rounded-xl text-[11px] font-mono overflow-x-auto max-h-64 leading-relaxed">
              {SUPABASE_SCHEMA_SQL}
            </pre>
          </div>
        </div>

        {/* Kesehatan Server & Uji Beban Siswa */}
        <div className={`${cardCls} space-y-3`}>
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
            <Server className="w-5 h-5" />
            <h3 className="text-base font-bold text-slate-950 dark:text-white">Status Server & Uji Beban Bersamaan</h3>
          </div>
          {healthInfo && (
            <div className="text-xs text-slate-700 dark:text-blue-100 space-y-1 font-mono-tabular bg-slate-50 dark:bg-[#0A1933] p-3 rounded-xl border border-slate-200 dark:border-blue-900">
              <p>Status: {healthInfo.status} · Memori: {healthInfo.memoryRssMb} MB · Uptime: {healthInfo.uptimeSeconds}s</p>
              <p>Waktu Server: {healthInfo.witaTime}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {[50, 100, 200, 300].map((n) => (
              <button
                key={n}
                type="button"
                onClick={async () => {
                  const token = await getAuthBearer();
                  const r = await fetch('/api/stress-check', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body: JSON.stringify({ concurrency: n }),
                  });
                  setStressResult(await r.json());
                }}
                className="px-3 py-1.5 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 text-xs font-semibold rounded-lg inline-flex items-center gap-1"
              >
                <KeyRound className="w-3 h-3" />
                Uji {n} Siswa
              </button>
            ))}
          </div>
          {stressResult && (
            <p className="text-xs font-mono-tabular text-emerald-700 dark:text-emerald-400 font-semibold">
              Simulasi {stressResult.simulatedRequests} request bersamaan: {stressResult.status} (Total {stressResult.totalElapsedMs}ms · Rata-rata {stressResult.avgLatencyMs}ms)
            </p>
          )}
        </div>
      </div>
    );
  }

  // 10. PENGATURAN APLIKASI LENGKAP (IDENTITAS, KOP SEKOLAH, KEAMANAN, BACKUP)
  return (
    <div className="space-y-5">
      <div className={`${cardCls} sm:p-6 space-y-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-blue-900/60 pb-3">
          <div>
            <h2 className="text-lg font-bold text-slate-950 dark:text-white">Pengaturan Identitas & Sistem Aplikasi</h2>
            <p className="text-xs text-slate-600 dark:text-blue-200">
              Kelola kop sekolah, logo, tahun pelajaran, semester, tema warna, keamanan ujian, dan pemeliharaan.
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              if (!ensureCloudAuth()) return;
              try {
                await saveSchoolSettings(cfg, userAccount.uid, userAccount.email);
                setStatusMsg('Seluruh pengaturan aplikasi berhasil disimpan.');
              } catch {
                setStatusMsg('Gagal menyimpan pengaturan aplikasi ke Cloud Firestore.');
              }
            }}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-[#0057FF] hover:bg-blue-700 text-white text-xs sm:text-sm font-bold rounded-xl"
          >
            <Save className="w-4 h-4" />
            Simpan Pengaturan
          </button>
        </div>

        {statusMsg && <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{statusMsg}</p>}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Nama Aplikasi</label>
            <input type="text" value={cfg.appName} onChange={(e) => setCfg({ ...cfg, appName: e.target.value })} className={`w-full ${inputCls}`} />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Nama Sekolah</label>
            <input type="text" value={cfg.schoolName} onChange={(e) => setCfg({ ...cfg, schoolName: e.target.value })} className={`w-full ${inputCls}`} />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Tahun Pelajaran</label>
            <select
              aria-label="Tahun Pelajaran Aplikasi"
              value={cfg.academicYear}
              onChange={(e) => setCfg({ ...cfg, academicYear: e.target.value })}
              className={`w-full ${inputCls}`}
            >
              {getAcademicYearOptions(cfg.academicYear).map((yr) => (
                <option key={yr} value={yr}>{yr}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Semester Aktif</label>
            <select value={cfg.semester} onChange={(e) => setCfg({ ...cfg, semester: e.target.value as 'Ganjil' | 'Genap' })} className={`w-full ${inputCls}`}>
              {SEMESTER_OPTIONS.map((sem) => (
                <option key={sem} value={sem}>{sem}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Zona Waktu</label>
            <input type="text" value={cfg.timezone} onChange={(e) => setCfg({ ...cfg, timezone: e.target.value })} className={`w-full ${inputCls}`} />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Tagline Aplikasi</label>
            <input type="text" value={cfg.tagline} onChange={(e) => setCfg({ ...cfg, tagline: e.target.value })} className={`w-full ${inputCls}`} />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Redaksi Kop Baris 1</label>
            <input type="text" value={cfg.kopHeaderLine1} onChange={(e) => setCfg({ ...cfg, kopHeaderLine1: e.target.value })} className={`w-full ${inputCls}`} />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Redaksi Kop Baris 2</label>
            <input type="text" value={cfg.kopHeaderLine2} onChange={(e) => setCfg({ ...cfg, kopHeaderLine2: e.target.value })} className={`w-full ${inputCls}`} />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Nama Kepala Sekolah</label>
            <input type="text" value={cfg.principalName} onChange={(e) => setCfg({ ...cfg, principalName: e.target.value })} className={`w-full ${inputCls}`} />
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">NIP Kepala Sekolah</label>
            <input type="text" value={cfg.principalNip} onChange={(e) => setCfg({ ...cfg, principalNip: e.target.value })} className={`w-full ${inputCls}`} />
          </div>
          <div className="md:col-span-2">
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Alamat Sekolah</label>
            <input type="text" value={cfg.address} onChange={(e) => setCfg({ ...cfg, address: e.target.value })} className={`w-full ${inputCls}`} />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 rounded-xl cursor-pointer font-semibold">
              <Upload className="w-3.5 h-3.5" />
              Upload Logo Sekolah
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    const url = await compressImageToDataUrl(f, 360, 0.85);
                    setCfg({ ...cfg, logoUrl: url });
                  }
                }}
              />
            </label>
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 rounded-xl cursor-pointer font-semibold">
              <Upload className="w-3.5 h-3.5" />
              Upload Gambar Kop Sekolah
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    const url = await compressImageToDataUrl(f, 1100, 0.82);
                    setCfg({ ...cfg, kopImageUrl: url });
                  }
                }}
              />
            </label>
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 rounded-xl cursor-pointer font-semibold">
              <Upload className="w-3.5 h-3.5" />
              Upload Gambar Utama Beranda
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    const url = await compressImageToDataUrl(f, 1200, 0.8);
                    setCfg({ ...cfg, heroImageUrl: url });
                  }
                }}
              />
            </label>
            {cfg.kopImageUrl && (
              <button type="button" onClick={() => setCfg({ ...cfg, kopImageUrl: '' })} className="text-red-600 dark:text-red-400 font-semibold">
                Gunakan Kop Teks Manual
              </button>
            )}
            {cfg.heroImageUrl && (
              <button type="button" onClick={() => setCfg({ ...cfg, heroImageUrl: '' })} className="text-red-600 dark:text-red-400 font-semibold">
                Reset Gambar Utama
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={cfg.requireFullscreen} onChange={(e) => setCfg({ ...cfg, requireFullscreen: e.target.checked })} />
              Wajibkan Layar Penuh
            </label>
            <label className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-300">
              <input type="checkbox" checked={cfg.maintenanceMode} onChange={(e) => setCfg({ ...cfg, maintenanceMode: e.target.checked })} />
              Mode Pemeliharaan
            </label>
            <div className="flex items-center gap-1.5">
              <span>Batas Peringatan:</span>
              <input type="number" min={1} max={10} value={cfg.maxWarnings} onChange={(e) => setCfg({ ...cfg, maxWarnings: Number(e.target.value) || 3 })} className={`w-16 ${inputCls}`} />
            </div>
          </div>
        </div>
      </div>

      {/* Backup & Kesehatan Server */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className={`${cardCls} space-y-3`}>
          <div className="flex items-center gap-2 text-[#0057FF] dark:text-[#F97316]">
            <Shield className="w-5 h-5" />
            <h3 className="text-base font-bold text-slate-950 dark:text-white">Backup & Restore Data Sekolah</h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-blue-200">
            Unduh salinan lengkap JSON seluruh data kelas, mapel, siswa, guru, jadwal, pengumuman, dan nilai.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                if (!ensureCloudAuth()) return;
                try {
                  const data = await fetchAllDataForBackup();
                  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `Backup_CBT_SMPN41_${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                } catch {
                  setStatusMsg('Gagal mengunduh backup database dari Cloud Firestore.');
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0C1F3F] dark:bg-[#0057FF] text-white text-xs font-semibold rounded-xl"
            >
              <Download className="w-4 h-4" />
              Unduh Backup Lengkap (JSON)
            </button>
            <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 text-slate-800 dark:text-blue-100 text-xs font-semibold rounded-xl cursor-pointer">
              <Upload className="w-4 h-4" />
              Pulihkan Backup (JSON)
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f || !ensureCloudAuth()) return;
                  try {
                    const parsed = JSON.parse(await f.text());
                    const count = await restoreDataFromBackup(parsed, userAccount.uid, userAccount.email);
                    setStatusMsg(`Berhasil memulihkan ${count} data dari file backup JSON.`);
                  } catch {
                    setStatusMsg('File backup JSON tidak valid atau izin akses ditolak.');
                  }
                }}
              />
            </label>
          </div>
        </div>

        <div className={`${cardCls} space-y-3`}>
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
            <Server className="w-5 h-5" />
            <h3 className="text-base font-bold text-slate-950 dark:text-white">Status Server & Uji Beban Bersamaan</h3>
          </div>
          {healthInfo && (
            <div className="text-xs text-slate-700 dark:text-blue-100 space-y-1 font-mono-tabular bg-slate-50 dark:bg-[#0A1933] p-3 rounded-xl border border-slate-200 dark:border-blue-900">
              <p>Status: {healthInfo.status} · Memori: {healthInfo.memoryRssMb} MB · Uptime: {healthInfo.uptimeSeconds}s</p>
              <p>Waktu Server: {healthInfo.witaTime}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {[50, 100, 200, 300].map((n) => (
              <button
                key={n}
                type="button"
                onClick={async () => {
                  const token = await getAuthBearer();
                  const r = await fetch('/api/stress-check', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body: JSON.stringify({ concurrency: n }),
                  });
                  setStressResult(await r.json());
                }}
                className="px-3 py-1.5 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 text-xs font-semibold rounded-lg inline-flex items-center gap-1"
              >
                <KeyRound className="w-3 h-3" />
                Uji {n} Siswa
              </button>
            ))}
          </div>
          {stressResult && (
            <p className="text-xs font-mono-tabular text-emerald-700 dark:text-emerald-400 font-semibold">
              Simulasi {stressResult.simulatedRequests} request bersamaan: {stressResult.status} (Total {stressResult.totalElapsedMs}ms · Rata-rata {stressResult.avgLatencyMs}ms)
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
