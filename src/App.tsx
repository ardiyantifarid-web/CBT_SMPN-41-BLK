import { useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth, testFirestoreConnection } from './lib/firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingHome } from './components/LandingHome';
import { AuthPortal } from './components/AuthPortal';
import { StudentPortal } from './components/StudentPortal';
import { AdminDashboard } from './components/AdminDashboard';
import {
  resolveOrCreateUserAccount,
  subscribeClasses,
  subscribePublicAnnouncements,
  subscribePublicExams,
  subscribePublicPhotos,
  subscribePublicSettings,
  subscribeSubjects,
} from './services/cbtDb';
import { DEFAULT_SCHOOL_SETTINGS } from './utils/cbtHelpers';
import type {
  Announcement,
  Exam,
  SchoolClass,
  SchoolPhoto,
  SchoolSettings,
  Student,
  Subject,
  ThemeMode,
  UserAccount,
} from './types/cbt';

export interface PendingQrIntent {
  examId?: string;
  token?: string;
}

function CbtApplication() {
  const [settings, setSettings] = useState<SchoolSettings>(DEFAULT_SCHOOL_SETTINGS);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [publicExams, setPublicExams] = useState<Exam[]>([]);
  const [publicPhotos, setPublicPhotos] = useState<SchoolPhoto[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('cbt_theme_mode');
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [pendingQr, setPendingQr] = useState<PendingQrIntent | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const examId = params.get('exam') || '';
      const token = params.get('token') || '';
      if (examId || token) {
        const intent = { examId, token };
        sessionStorage.setItem('cbt_pending_qr', JSON.stringify(intent));
        return intent;
      }
      const saved = sessionStorage.getItem('cbt_pending_qr');
      return saved ? (JSON.parse(saved) as PendingQrIntent) : null;
    } catch {
      return null;
    }
  });

  const [authReady, setAuthReady] = useState(false);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [studentProfile, setStudentProfile] = useState<Student | undefined>(undefined);
  // Token sesi pintasan admin hanya disimpan di memori React (tidak pernah di localStorage/sessionStorage)
  const [adminShortcutSession, setAdminShortcutSession] = useState<{
    token: string;
    account: UserAccount;
  } | null>(null);
  const [showLoginPage, setShowLoginPage] = useState<boolean>(() => Boolean(pendingQr?.examId || pendingQr?.token));
  const [loginTab, setLoginTab] = useState<'student' | 'teacher' | 'admin'>('student');
  const [resolvingProfile, setResolvingProfile] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('cbt_theme_mode', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    if (window.location.search.includes('exam=') || window.location.search.includes('token=')) {
      try {
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, document.title, cleanUrl);
      } catch {
        // ignore
      }
    }
  }, []);

  const loadProfileForCurrentUser = async (
    uid: string,
    email: string,
    displayName: string,
    emailVerified = true
  ) => {
    setResolvingProfile(true);
    setAuthError(null);
    try {
      const resolved = await resolveOrCreateUserAccount(uid, email, displayName, emailVerified);
      setUserAccount(resolved.account);
      setStudentProfile(resolved.studentProfile);
      setAdminShortcutSession(null);
      setShowLoginPage(false);
    } catch (err) {
      console.error('Gagal memuat profil pengguna:', err);
      let msg = err instanceof Error ? err.message : 'Gagal memuat profil pengguna dari database.';
      try {
        const parsed = JSON.parse(msg) as { error?: string; path?: string };
        if (parsed?.error) {
          msg = `${parsed.error}${parsed.path ? ` (Path: ${parsed.path})` : ''}`;
        }
      } catch {
        // bukan JSON
      }
      setAuthError(msg);
    } finally {
      setResolvingProfile(false);
      setAuthReady(true);
    }
  };

  useEffect(() => {
    void testFirestoreConnection();

    const unsubs = [
      subscribePublicSettings(setSettings),
      subscribePublicAnnouncements(setAnnouncements),
      subscribePublicExams(setPublicExams),
      subscribePublicPhotos(setPublicPhotos),
      subscribeClasses(setClasses),
      subscribeSubjects(setSubjects),
    ];

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser || !fbUser.email) {
        setUserAccount(null);
        setStudentProfile(undefined);
        setAuthError(null);
        setAuthReady(true);
        return;
      }

      await loadProfileForCurrentUser(
        fbUser.uid,
        fbUser.email,
        fbUser.displayName || fbUser.email.split('@')[0],
        fbUser.emailVerified
      );
    });

    return () => {
      unsubs.forEach((u) => u());
      unsubAuth();
    };
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const clearPendingQr = () => {
    setPendingQr(null);
    try {
      sessionStorage.removeItem('cbt_pending_qr');
    } catch {
      // ignore
    }
  };

  const handleLogout = async () => {
    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }
    setAdminShortcutSession(null);
    setUserAccount(null);
    setStudentProfile(undefined);
    setAuthError(null);
    setShowLoginPage(false);
    clearPendingQr();
  };

  const retryProfileLoad = async () => {
    const fbUser = auth.currentUser;
    if (fbUser && fbUser.email) {
      await loadProfileForCurrentUser(
        fbUser.uid,
        fbUser.email,
        fbUser.displayName || fbUser.email.split('@')[0],
        fbUser.emailVerified
      );
    } else {
      window.location.reload();
    }
  };

  if (!authReady || resolvingProfile) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#071326] flex items-center justify-center p-6">
        <div className="text-center space-y-2.5">
          <div className="w-9 h-9 border-3 border-[#0057FF] border-t-[#F97316] rounded-full animate-spin mx-auto" />
          <p className="text-xs font-semibold text-slate-600 dark:text-blue-200">
            Menyiapkan Sistem CBT_SUMATIF DIGITAL_SMP NEGERI 41 BULUKUMBA...
          </p>
        </div>
      </div>
    );
  }

  if (authError) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#071326] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-[#0F2342] border border-red-200 dark:border-red-800 rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold text-red-900 dark:text-red-300">Gagal Memuat Profil Pengguna</h2>
          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed break-words">
            Terjadi kendala izin akses atau koneksi saat memuat profil akun Anda. Silakan coba muat ulang profil atau keluar lalu masuk kembali.
          </p>
          <p className="text-[11px] font-mono text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 rounded-lg p-2 break-words">
            {authError}
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="px-4 py-2 border border-slate-300 dark:border-blue-800 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-xl"
            >
              Keluar Akun
            </button>
            <button
              type="button"
              onClick={() => void retryProfileLoad()}
              className="px-4 py-2 bg-[#0057FF] text-white text-xs font-semibold rounded-xl"
            >
              Coba Lagi
            </button>
          </div>
        </div>
      </div>
    );
  }

  const effectiveAccount = userAccount || adminShortcutSession?.account || null;

  if (effectiveAccount) {
    if (effectiveAccount.role === 'super_admin' || effectiveAccount.role === 'teacher') {
      return (
        <AdminDashboard
          settings={settings}
          userAccount={effectiveAccount}
          adminShortcutToken={userAccount ? null : adminShortcutSession?.token || null}
          classes={classes}
          subjects={subjects}
          announcements={announcements}
          theme={theme}
          onToggleTheme={toggleTheme}
          onLogout={() => void handleLogout()}
        />
      );
    }

    return (
      <StudentPortal
        settings={settings}
        userAccount={effectiveAccount}
        studentProfile={studentProfile}
        classes={classes}
        pendingQr={pendingQr}
        onClearPendingQr={clearPendingQr}
        theme={theme}
        onToggleTheme={toggleTheme}
        onLogout={() => void handleLogout()}
      />
    );
  }

  if (showLoginPage) {
    return (
      <AuthPortal
        settings={settings}
        initialTab={loginTab}
        pendingQr={pendingQr}
        theme={theme}
        onToggleTheme={toggleTheme}
        onAdminShortcutLogin={(token, account) => {
          setAdminShortcutSession({ token, account });
          setShowLoginPage(false);
        }}
        onBack={() => {
          clearPendingQr();
          setShowLoginPage(false);
        }}
      />
    );
  }

  return (
    <LandingHome
      settings={settings}
      announcements={announcements}
      exams={publicExams}
      classes={classes}
      photos={publicPhotos}
      theme={theme}
      onToggleTheme={toggleTheme}
      onOpenLogin={(tab = 'student') => {
        setLoginTab(tab);
        setShowLoginPage(true);
      }}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <CbtApplication />
    </ErrorBoundary>
  );
}
