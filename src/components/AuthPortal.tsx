import { useEffect, useState } from 'react';
import {
  signInWithPopup,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { ArrowLeft, KeyRound, Lock, Mail, QrCode, ShieldAlert, ShieldCheck, UserCheck } from 'lucide-react';
import { auth, googleAuthProvider } from '../lib/firebase';
import { KopSekolah } from './KopSekolah';
import { ThemeToggle } from './ThemeToggle';
import { FloatingEduIcons } from './FloatingEduIcons';
import type { PendingQrIntent } from '../App';
import type { SchoolSettings, ThemeMode, UserAccount } from '../types/cbt';

interface AuthPortalProps {
  settings: SchoolSettings;
  initialTab?: 'student' | 'teacher' | 'admin';
  pendingQr?: PendingQrIntent | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAdminShortcutLogin: (token: string, account: UserAccount) => void;
  onBack: () => void;
}

export function AuthPortal({
  settings,
  initialTab = 'student',
  pendingQr,
  theme,
  onToggleTheme,
  onAdminShortcutLogin,
  onBack,
}: AuthPortalProps) {
  const [roleTab, setRoleTab] = useState<'student' | 'teacher' | 'admin'>(initialTab);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // State Pintasan Login Admin (Password Only)
  const [shortcutConfigured, setShortcutConfigured] = useState<boolean | null>(null);
  const [shortcutPasscode, setShortcutPasscode] = useState('');
  const [shortcutLoading, setShortcutLoading] = useState(false);

  useEffect(() => {
    setRoleTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (roleTab !== 'admin') return;
    let cancelled = false;
    fetch('/api/admin-shortcut/status')
      .then((r) => r.json())
      .then((data: { configured?: boolean }) => {
        if (!cancelled) {
          setShortcutConfigured(Boolean(data.configured));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setShortcutConfigured(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [roleTab]);

  const handleGoogleLogin = async () => {
    setErrorMsg('');
    setLoading(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk dengan akun Google.';
      if (msg.includes('popup-closed-by-user')) {
        setErrorMsg('Jendela login Google ditutup sebelum proses masuk selesai. Silakan coba lagi.');
      } else if (msg.includes('popup-blocked')) {
        setErrorMsg('Pop-up login Google diblokir oleh browser perangkat Anda. Izinkan pop-up untuk situs ini lalu klik tombol Google kembali.');
      } else if (msg.includes('cancelled-popup-request')) {
        setErrorMsg('Permintaan pop-up sebelumnya dibatalkan. Silakan klik tombol Masuk Google satu kali lagi.');
      } else if (msg.includes('network-request-failed')) {
        setErrorMsg('Koneksi jaringan terputus sementara saat menghubungi server autentikasi. Periksa Wi-Fi/data lalu coba lagi.');
      } else if (msg.includes('unauthorized-domain')) {
        setErrorMsg('Domain preview belum terdaftar pada Firebase Authorized Domains. Hubungi administrator atau gunakan Pintasan Admin di tab Admin.');
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEmailPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!email.trim() || !password) {
      setErrorMsg('Masukkan email terdaftar dan kata sandi.');
      return;
    }
    setLoading(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal login email.';
      if (msg.includes('operation-not-allowed')) {
        setErrorMsg(
          'Metode Email/Password belum diaktifkan pada proyek Firebase. Gunakan tombol "Masuk dengan Akun Google Terdaftar" di atas, atau gunakan Pintasan Admin pada tab Admin.'
        );
      } else if (msg.includes('invalid-credential') || msg.includes('wrong-password') || msg.includes('user-not-found')) {
        setErrorMsg('Email atau kata sandi tidak sesuai.');
      } else if (msg.includes('too-many-requests')) {
        setErrorMsg('Terlalu banyak percobaan login gagal dari perangkat ini. Tunggu beberapa saat lalu coba lagi.');
      } else if (msg.includes('network-request-failed')) {
        setErrorMsg('Koneksi jaringan sibuk atau terputus. Pastikan koneksi stabil lalu coba lagi.');
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleAdminShortcutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const clean = shortcutPasscode.trim();
    if (!clean) {
      setErrorMsg('Masukkan sandi pintasan admin terlebih dahulu.');
      return;
    }

    setShortcutLoading(true);
    try {
      const endpoint = shortcutConfigured === false ? '/api/admin-shortcut/setup' : '/api/admin-shortcut/login';
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: clean }),
      });
      const data = (await resp.json()) as {
        token?: string;
        account?: UserAccount;
        error?: string;
        needsSetup?: boolean;
      };

      if (!resp.ok) {
        if (data.needsSetup) {
          setShortcutConfigured(false);
          setErrorMsg('Sandi pintasan belum diaktifkan. Silakan tetapkan sandi pintasan admin pertama kali di form di bawah.');
        } else {
          setErrorMsg(data.error || 'Gagal memverifikasi sandi pintasan admin.');
        }
        return;
      }

      if (data.token && data.account) {
        setShortcutPasscode('');
        onAdminShortcutLogin(data.token, data.account);
      } else {
        setErrorMsg('Respons autentikasi pintasan tidak lengkap.');
      }
    } catch {
      setErrorMsg('Gagal menghubungi server pintasan admin. Periksa koneksi jaringan.');
    } finally {
      setShortcutLoading(false);
    }
  };

  const tabMeta = {
    student: {
      title: 'Login Peserta Didik (Siswa)',
      subtitle: 'Masuk untuk memilih Nama & Kelas Anda, Mata Pelajaran aktif, serta Token Ujian.',
    },
    teacher: {
      title: 'Login Guru Mata Pelajaran & Pengawas',
      subtitle: 'Kelola ujian, buat/unggah soal, QR Code & token, pemantauan ruang, dan nilai.',
    },
    admin: {
      title: 'Login Super Administrator',
      subtitle: 'Akses penuh pengelolaan sistem, pengguna, kelas, pengaturan sekolah, API Supabase, dan audit.',
    },
  }[roleTab];

  return (
    <div className="min-h-screen bg-gradient-to-br from-white via-blue-50/40 to-orange-50/30 dark:from-[#071326] dark:via-[#0A1A33] dark:to-[#0C1F3F] flex flex-col relative overflow-x-hidden">
      <FloatingEduIcons />

      <div className="relative z-10">
        <KopSekolah settings={settings} variant="exam" />
      </div>

      <div className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-white dark:bg-[#0F2342] border border-blue-100 dark:border-blue-800 rounded-2xl p-5 sm:p-7 space-y-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-blue-200 hover:text-[#0057FF] dark:hover:text-orange-400"
            >
              <ArrowLeft className="w-4 h-4" />
              Kembali ke Beranda
            </button>
            <div className="flex items-center gap-2">
              <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
            </div>
          </div>

          {(pendingQr?.examId || pendingQr?.token) && (
            <div className="bg-blue-50 dark:bg-blue-950/70 border border-blue-200 dark:border-blue-700 rounded-xl p-3 text-xs text-[#0C1F3F] dark:text-blue-100 flex items-start gap-2.5">
              <QrCode className="w-4 h-4 text-[#F97316] shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">QR Code Ujian Terdeteksi</p>
                <p className="mt-0.5 text-slate-600 dark:text-blue-200">
                  Silakan login terlebih dahulu. Token ujian{' '}
                  <span className="font-mono font-bold text-[#0057FF] dark:text-orange-400">
                    {pendingQr.token || pendingQr.examId}
                  </span>{' '}
                  akan langsung disiapkan setelah Anda masuk.
                </p>
              </div>
            </div>
          )}

          {/* Segmented Role Tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-[#071326] rounded-xl">
            {(
              [
                { id: 'student', label: 'Siswa' },
                { id: 'teacher', label: 'Guru Mapel' },
                { id: 'admin', label: 'Admin' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setRoleTab(t.id);
                  setErrorMsg('');
                }}
                className={`py-2 text-xs font-semibold rounded-lg transition-colors ${
                  roleTab === t.id
                    ? 'bg-[#0057FF] text-white'
                    : 'text-slate-600 dark:text-blue-200 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-lg sm:text-xl font-bold text-[#0C1F3F] dark:text-white">{tabMeta.title}</h1>
              <span className="text-[11px] font-mono-tabular font-semibold text-[#F97316] shrink-0">
                SAS {settings.academicYear}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{tabMeta.subtitle}</p>
          </div>

          {settings.maintenanceMode && roleTab === 'student' && (
            <div className="bg-orange-50 dark:bg-orange-950/60 border border-orange-200 dark:border-orange-800 rounded-xl p-3 text-xs text-orange-900 dark:text-orange-200 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#F97316]" />
              <span>Mode pemeliharaan sedang aktif. Login siswa sedang dibatasi sementara.</span>
            </div>
          )}

          {errorMsg && (
            <div className="bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 rounded-xl p-3 text-xs text-red-800 dark:text-red-200 leading-relaxed">
              {errorMsg}
            </div>
          )}

          {/* Pintasan Login Admin (Password Only) */}
          {roleTab === 'admin' && (
            <form
              onSubmit={handleAdminShortcutSubmit}
              className="bg-blue-50/80 dark:bg-[#071326] border border-blue-200 dark:border-blue-800 rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[#0057FF] dark:text-orange-400">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span className="text-xs font-bold">
                    {shortcutConfigured === false
                      ? 'Aktivasi Sandi Pintasan Admin Pertama Kali'
                      : 'Pintasan Login Admin (Cukup Masukkan Password)'}
                  </span>
                </div>
              </div>
              {shortcutConfigured === false && (
                <p className="text-[11px] text-slate-600 dark:text-blue-200 leading-relaxed">
                  Tetapkan sandi pintasan admin sekali di awal agar administrator dapat langsung masuk dengan password saja.
                </p>
              )}
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={shortcutPasscode}
                    onChange={(e) => setShortcutPasscode(e.target.value)}
                    placeholder={shortcutConfigured === false ? 'Buat sandi pintasan (min 4 karakter)' : 'Masukkan password admin'}
                    autoComplete="current-password"
                    className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-white dark:bg-[#0F2342] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0057FF]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={shortcutLoading}
                  className="px-4 py-2 bg-[#0C1F3F] hover:bg-blue-900 dark:bg-[#F97316] dark:hover:bg-orange-600 disabled:opacity-60 text-white text-xs font-bold rounded-xl shrink-0"
                >
                  {shortcutLoading
                    ? 'Memverifikasi...'
                    : shortcutConfigured === false
                    ? 'Aktifkan & Masuk'
                    : 'Masuk Cepat'}
                </button>
              </div>
            </form>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleLogin}
            className="w-full py-3 px-4 bg-[#0057FF] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2.5"
          >
            <UserCheck className="w-4 h-4" />
            {loading ? 'Memverifikasi Sesi...' : 'Masuk dengan Akun Google Terdaftar'}
          </button>

          <div className="relative flex items-center">
            <div className="flex-1 border-t border-slate-200 dark:border-blue-800" />
            <span className="px-3 text-[11px] font-medium text-slate-400 dark:text-blue-300">atau Email & Sandi</span>
            <div className="flex-1 border-t border-slate-200 dark:border-blue-800" />
          </div>

          <form onSubmit={handleEmailPasswordLogin} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-blue-100 mb-1">
                Email Terdaftar
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@smpn41bulukumba.sch.id"
                  className="w-full pl-9 pr-3 py-2.5 text-sm bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0057FF]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-blue-100 mb-1">
                Kata Sandi
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-3 py-2.5 text-sm bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0057FF]"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 bg-[#F97316] hover:bg-orange-600 disabled:opacity-60 text-white text-sm font-semibold rounded-xl transition-colors flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" />
              Masuk dengan Email
            </button>
          </form>

          <p className="text-[11px] text-slate-500 dark:text-blue-200/80 text-center leading-relaxed">
            Satu akun hanya dapat digunakan pada satu sesi ujian aktif. Perubahan perangkat dicatat dalam sistem pengawasan.
          </p>
        </div>
      </div>
    </div>
  );
}
