import { useEffect, useMemo, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { collection, onSnapshot } from 'firebase/firestore';
import {
  Activity,
  Award,
  BookOpen,
  CalendarClock,
  Camera,
  Database,
  FileCheck2,
  FilePlus2,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  MonitorCheck,
  QrCode,
  School,
  Settings,
  UserCheck,
  X,
} from 'lucide-react';
import { auth, db, googleAuthProvider } from '../lib/firebase';
import { subscribeAllPhotos, subscribePublicExams, subscribePublicPhotos } from '../services/cbtDb';
import { ThemeToggle } from './ThemeToggle';
import { QuestionEditorPanel } from './admin/QuestionEditorPanel';
import { MonitoringPanel } from './admin/MonitoringPanel';
import { ResultsReportsPanel } from './admin/ResultsReportsPanel';
import { MasterDataPanel } from './admin/MasterDataPanel';
import type {
  Announcement,
  Exam,
  ExamResult,
  ExamSession,
  SchoolClass,
  SchoolPhoto,
  SchoolSettings,
  Student,
  Subject,
  Teacher,
  ThemeMode,
  UserAccount,
  ViolationLog,
} from '../types/cbt';

type AdminMenuId =
  | 'dashboard'
  | 'students'
  | 'teachers'
  | 'classes'
  | 'subjects'
  | 'exams'
  | 'questions'
  | 'qrcodes'
  | 'monitoring'
  | 'results_reports'
  | 'photos'
  | 'whatsapp'
  | 'settings'
  | 'system'
  | 'audit'
  | 'users';

interface AdminDashboardProps {
  settings: SchoolSettings;
  userAccount: UserAccount;
  adminShortcutToken?: string | null;
  classes: SchoolClass[];
  subjects: Subject[];
  announcements: Announcement[];
  theme: ThemeMode;
  onToggleTheme: () => void;
  onLogout: () => void;
}

export function AdminDashboard({
  settings,
  userAccount,
  adminShortcutToken = null,
  classes,
  subjects,
  announcements,
  theme,
  onToggleTheme,
  onLogout,
}: AdminDashboardProps) {
  const isSuperAdmin = userAccount.role === 'super_admin';
  const [activeMenu, setActiveMenu] = useState<AdminMenuId>('dashboard');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [linkingCloud, setLinkingCloud] = useState(false);
  const [linkError, setLinkError] = useState('');

  const [monitoringSubTab, setMonitoringSubTab] = useState<'progress' | 'login' | 'timer' | 'camera' | 'violations'>('progress');
  const [resultsSubTab, setResultsSubTab] = useState<'results' | 'grading' | 'reports' | 'pdf'>('results');

  const [students, setStudents] = useState<Student[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [sessions, setSessions] = useState<ExamSession[]>([]);
  const [violations, setViolations] = useState<ViolationLog[]>([]);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [photos, setPhotos] = useState<SchoolPhoto[]>([]);

  useEffect(() => {
    if (!auth.currentUser) {
      setStudents([]);
      setTeachers([]);
      setSessions([]);
      setViolations([]);
      setResults([]);
      const publicUnsubs = [
        subscribePublicExams(setExams),
        subscribePublicPhotos(setPhotos),
      ];
      return () => publicUnsubs.forEach((u) => u());
    }

    const unsubs = [
      onSnapshot(
        collection(db, 'students'),
        (s) => setStudents(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Student, 'id'>) }))),
        (err) => console.warn('Students listener:', err.message)
      ),
      onSnapshot(
        collection(db, 'teachers'),
        (s) => setTeachers(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Teacher, 'id'>) }))),
        (err) => console.warn('Teachers listener:', err.message)
      ),
      onSnapshot(
        collection(db, 'exams'),
        (s) => setExams(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Exam, 'id'>) }))),
        (err) => console.warn('Exams listener:', err.message)
      ),
      onSnapshot(
        collection(db, 'exam_sessions'),
        (s) => setSessions(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExamSession, 'id'>) }))),
        (err) => console.warn('Sessions listener:', err.message)
      ),
      onSnapshot(
        collection(db, 'violation_logs'),
        (s) =>
          setViolations(
            s.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<ViolationLog, 'id'>) }))
              .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
          ),
        (err) => console.warn('Violations listener:', err.message)
      ),
      onSnapshot(
        collection(db, 'exam_results'),
        (s) => setResults(s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExamResult, 'id'>) }))),
        (err) => console.warn('Results listener:', err.message)
      ),
      subscribeAllPhotos(setPhotos),
    ];
    return () => unsubs.forEach((u) => u());
  }, [userAccount.uid, adminShortcutToken]);

  // 10 Kartu Informasi Real-Time
  const kpi = useMemo(() => {
    const activeKeys = new Set(
      sessions.map((s) => ((s.studentEmail || '') || `${s.studentName}_${s.className}`).toLowerCase())
    );
    const activeNames = new Set(
      sessions.map((s) => `${(s.studentName || '').toLowerCase()}__${(s.className || '').toLowerCase()}`)
    );
    const belumLogin = students.filter((s) => {
      const emailKey = (s.email || '').toLowerCase();
      const nameKey = `${(s.fullName || '').toLowerCase()}__${(s.className || '').toLowerCase()}`;
      return !(emailKey && activeKeys.has(emailKey)) && !activeNames.has(nameKey);
    }).length;

    const sedangMengerjakan = sessions.filter((s) => s.status === 'SEDANG_MENGERJAKAN').length;
    const sudahSelesai = sessions.filter((s) => s.status === 'SELESAI').length;
    const terindikasiPelanggaran = sessions.filter(
      (s) => (s.warningCount || 0) > 0 || s.status === 'PERLU_PEMERIKSAAN'
    ).length;
    const avgScore =
      results.length > 0
        ? (results.reduce((a, b) => a + b.finalScore, 0) / results.length).toFixed(1)
        : '0.0';

    return [
      { label: 'Total Siswa', val: students.length },
      { label: 'Total Guru', val: teachers.length },
      { label: 'Total Kelas', val: classes.length },
      { label: 'Total Mata Pelajaran', val: subjects.length },
      { label: 'Total Ujian', val: exams.length },
      { label: 'Siswa Belum Login', val: belumLogin },
      { label: 'Sedang Mengerjakan', val: sedangMengerjakan },
      { label: 'Siswa Sudah Selesai', val: sudahSelesai },
      { label: 'Terindikasi Pelanggaran', val: terindikasiPelanggaran },
      { label: 'Rata-rata Nilai', val: avgScore },
    ];
  }, [classes.length, exams.length, results, sessions, students, subjects.length, teachers.length]);

  const menuItems: Array<{ id: AdminMenuId; label: string; icon: typeof LayoutDashboard; superOnly?: boolean }> = [
    { id: 'dashboard', label: 'Dashboard Utama', icon: LayoutDashboard },
    { id: 'students', label: 'Data Siswa', icon: UsersIconPlaceholder, superOnly: true },
    { id: 'teachers', label: 'Data Guru', icon: GraduationCap, superOnly: true },
    { id: 'classes', label: 'Data Kelas', icon: School, superOnly: true },
    { id: 'subjects', label: 'Mata Pelajaran', icon: BookOpen, superOnly: true },
    { id: 'exams', label: 'Manajemen Ujian', icon: CalendarClock },
    { id: 'questions', label: 'Kelola & Bank Soal', icon: FilePlus2 },
    { id: 'qrcodes', label: 'QR Code & Token Ujian', icon: QrCode },
    { id: 'monitoring', label: 'Monitoring Ujian', icon: MonitorCheck },
    { id: 'results_reports', label: 'Hasil, Nilai & Laporan', icon: Award },
    { id: 'photos', label: 'Galeri & Tambah Foto', icon: Camera },
    { id: 'whatsapp', label: 'Pengaturan WhatsApp', icon: MessageCircle },
    { id: 'settings', label: 'Pengaturan Aplikasi', icon: Settings, superOnly: true },
    { id: 'system', label: 'Manajemen Sistem & Supabase', icon: Database },
    { id: 'audit', label: 'Riwayat Aktivitas', icon: Activity },
    { id: 'users', label: 'Manajemen Pengguna', icon: FileCheck2, superOnly: true },
  ];

  const visibleMenus = menuItems.filter((m) => isSuperAdmin || !m.superOnly);

  const selectMenu = (id: AdminMenuId) => {
    setActiveMenu(id);
    setMobileOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#071326] text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row transition-colors">
      {/* Sidebar Desktop + Mobile Drawer */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-68 bg-[#0C1F3F] dark:bg-[#050E1E] text-slate-200 flex flex-col border-r border-blue-950 transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } no-print-exam`}
      >
        <div className="px-4 py-4 border-b border-blue-900/60 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={settings.logoUrl}
              alt="Logo SMPN 41"
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-lg object-contain bg-white p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-white truncate">CBT SUMATIF DIGITAL</p>
              <p className="text-[11px] text-[#F97316] font-semibold truncate">{settings.schoolName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden text-slate-300 p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-1">
          {visibleMenus.map((m) => {
            const active = activeMenu === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => selectMenu(m.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-left transition-colors ${
                  active
                    ? 'bg-gradient-to-r from-[#0057FF] to-[#0044CC] text-white font-semibold shadow-sm border-l-4 border-[#F97316]'
                    : 'text-slate-300 hover:bg-blue-900/40 hover:text-white'
                }`}
              >
                <m.icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#FDBA74]' : 'text-blue-300'}`} />
                <span className="truncate">{m.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-blue-900/60 text-xs">
          <p className="font-semibold text-white truncate">{userAccount.displayName}</p>
          <p className="text-[11px] text-blue-300 truncate">
            {isSuperAdmin ? 'Super Administrator' : 'Admin / Guru Mapel'} · {userAccount.email}
          </p>
          <p className="text-[10px] text-slate-400 mt-1.5">@2025_mifthafarid_smpn41bulukumba</p>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 bg-white dark:bg-[#0B1B36] border-b border-slate-200 dark:border-blue-900/70 px-4 sm:px-6 h-16 flex items-center justify-between gap-4 no-print-exam">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-blue-800 text-slate-700 dark:text-blue-200"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-xs text-[#0057FF] dark:text-[#F97316] font-semibold truncate">
                {settings.activityType} · TP {settings.academicYear} ({settings.semester})
              </p>
              <h1 className="text-sm sm:text-base font-bold text-slate-950 dark:text-white truncate">
                {visibleMenus.find((m) => m.id === activeMenu)?.label || 'Dashboard Utama'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 dark:border-blue-800 hover:bg-slate-50 dark:hover:bg-blue-900/40 text-slate-800 dark:text-slate-100 text-xs font-semibold rounded-xl"
            >
              <LogOut className="w-4 h-4" />
              Keluar
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-6">
          {adminShortcutToken && !auth.currentUser && (
            <div className="bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs">
                <p className="font-bold text-[#0C1F3F] dark:text-white">
                  Mode Pintasan Admin Aktif (Uji Koneksi Supabase &amp; Server Siap)
                </p>
                <p className="text-slate-600 dark:text-blue-200">
                  Untuk menyimpan perubahan data master, foto galeri, atau soal ke Cloud Firestore, hubungkan akun Google Admin Anda.
                </p>
                {linkError && <p className="text-red-600 dark:text-red-300 font-semibold">{linkError}</p>}
              </div>
              <button
                type="button"
                disabled={linkingCloud}
                onClick={async () => {
                  setLinkError('');
                  setLinkingCloud(true);
                  try {
                    await signInWithPopup(auth, googleAuthProvider);
                  } catch (err) {
                    setLinkError(err instanceof Error ? err.message : 'Gagal menghubungkan akun Google.');
                  } finally {
                    setLinkingCloud(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0057FF] hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl shrink-0"
              >
                <UserCheck className="w-4 h-4" />
                {linkingCloud ? 'Menghubungkan...' : 'Hubungkan Akun Google Admin (Sinkron Cloud)'}
              </button>
            </div>
          )}

          {activeMenu === 'dashboard' && (
            <div className="space-y-6">
              {/* 10 Kartu Informasi Real-Time */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
                {kpi.map((card, i) => (
                  <div
                    key={card.label}
                    className={`bg-white dark:bg-[#0F2342] border rounded-2xl p-4 space-y-1 transition-colors ${
                      i % 2 === 0
                        ? 'border-blue-100 dark:border-blue-900/70'
                        : 'border-orange-100 dark:border-orange-900/40'
                    }`}
                  >
                    <p className="text-xs font-medium text-slate-500 dark:text-blue-200 truncate">{card.label}</p>
                    <p className="text-2xl font-extrabold font-mono-tabular text-slate-950 dark:text-white">
                      {card.val}
                    </p>
                  </div>
                ))}
              </div>

              {/* Aksi Cepat Guru & Admin */}
              <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-950 dark:text-white">Aksi Cepat Pengelolaan Ujian</h2>
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() => setActiveMenu('exams')}
                    className="px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-semibold rounded-xl"
                  >
                    + Jadwal Ujian Baru
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveMenu('questions')}
                    className="px-4 py-2 bg-[#F97316] hover:bg-orange-600 text-white text-xs font-semibold rounded-xl"
                  >
                    Buat / Kelola Soal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMonitoringSubTab('progress');
                      setActiveMenu('monitoring');
                    }}
                    className="px-4 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 dark:hover:bg-blue-900 text-slate-900 dark:text-blue-100 text-xs font-semibold rounded-xl"
                  >
                    Pantau Siswa Langsung
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMonitoringSubTab('violations');
                      setActiveMenu('monitoring');
                    }}
                    className="px-4 py-2 bg-red-50 dark:bg-red-950/60 hover:bg-red-100 text-red-700 dark:text-red-300 text-xs font-semibold rounded-xl border border-red-200 dark:border-red-800"
                  >
                    Pelanggaran ({violations.filter((v) => !v.resolved).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setResultsSubTab('results');
                      setActiveMenu('results_reports');
                    }}
                    className="px-4 py-2 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-300 text-xs font-semibold rounded-xl border border-emerald-200 dark:border-emerald-800"
                  >
                    Hasil & Ekspor Nilai
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveMenu('system')}
                    className="px-4 py-2 bg-blue-50 dark:bg-blue-950/70 hover:bg-blue-100 text-[#0057FF] dark:text-blue-300 text-xs font-semibold rounded-xl border border-blue-200 dark:border-blue-800"
                  >
                    Koneksi Supabase & Sistem
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveMenu('photos')}
                    className="px-4 py-2 bg-orange-50 dark:bg-orange-950/60 hover:bg-orange-100 text-[#F97316] dark:text-orange-300 text-xs font-semibold rounded-xl border border-orange-200 dark:border-orange-800"
                  >
                    Galeri &amp; Tambah Foto
                  </button>
                </div>
              </div>

              {/* Ringkasan Ujian Terkini */}
              <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-3">
                <h2 className="text-base font-bold text-slate-950 dark:text-white">Ujian Terbaru</h2>
                {exams.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-blue-200">
                    Belum ada ujian dibuat. Klik &ldquo;+ Jadwal Ujian Baru&rdquo; untuk memulai.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-blue-900/60 text-xs sm:text-sm">
                    {exams.slice(0, 6).map((ex) => (
                      <div key={ex.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">
                            {ex.subjectName} · Kelas {ex.className}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-blue-200">
                            {ex.examDate} ({ex.startTime}-{ex.endTime}) · {ex.questionCount || 0} Soal · Token: {ex.examCode || '-'}
                          </p>
                        </div>
                        <span className="text-xs font-bold text-[#0057FF] dark:text-[#FDBA74]">{ex.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeMenu === 'questions' && (
            <QuestionEditorPanel
              exams={exams}
              userAccount={userAccount}
              adminShortcutToken={adminShortcutToken}
              initialMode="create"
            />
          )}

          {activeMenu === 'monitoring' && (
            <MonitoringPanel
              initialTab={monitoringSubTab}
              exams={exams}
              classes={classes}
              students={students}
              sessions={sessions}
              violations={violations}
              userAccount={userAccount}
            />
          )}

          {(activeMenu === 'results_reports' || activeMenu === 'whatsapp') && (
            <ResultsReportsPanel
              initialTab={activeMenu === 'whatsapp' ? 'whatsapp' : resultsSubTab}
              hideMainTabs={activeMenu === 'whatsapp'}
              settings={settings}
              exams={exams}
              classes={classes}
              students={students}
              sessions={sessions}
              results={results}
              violations={violations}
              userAccount={userAccount}
            />
          )}

          {(activeMenu === 'students' ||
            activeMenu === 'teachers' ||
            activeMenu === 'classes' ||
            activeMenu === 'subjects' ||
            activeMenu === 'exams' ||
            activeMenu === 'qrcodes' ||
            activeMenu === 'photos' ||
            activeMenu === 'settings' ||
            activeMenu === 'system' ||
            activeMenu === 'audit' ||
            activeMenu === 'users') && (
            <MasterDataPanel
              tab={activeMenu}
              settings={settings}
              students={students}
              teachers={teachers}
              classes={classes}
              subjects={subjects}
              exams={exams}
              announcements={announcements}
              photos={photos}
              userAccount={userAccount}
              adminShortcutToken={adminShortcutToken}
            />
          )}
        </main>
      </div>
    </div>
  );
}

// Re-export Users icon cleanly from lucide-react
import { Users as UsersIconPlaceholder } from 'lucide-react';
