import type { SchoolSettings } from '../types/cbt';

export const BOOT_ADMIN_EMAIL = 'aumar57@guru.smp.belajar.id';

export const SEMESTER_OPTIONS: Array<'Ganjil' | 'Genap'> = ['Ganjil', 'Genap'];

// Tahun pelajaran saat ini (2026/2027) sampai 6 tahun berikutnya (2032/2033)
export const ACADEMIC_YEAR_OPTIONS: string[] = Array.from({ length: 7 }, (_, i) => {
  const start = 2026 + i;
  return `${start}/${start + 1}`;
});

export function getAcademicYearOptions(currentValue?: string): string[] {
  if (currentValue && !ACADEMIC_YEAR_OPTIONS.includes(currentValue)) {
    return [currentValue, ...ACADEMIC_YEAR_OPTIONS];
  }
  return ACADEMIC_YEAR_OPTIONS;
}

export const DEFAULT_SCHOOL_SETTINGS: SchoolSettings = {
  appName: 'CBT_SUMATIF DIGITAL_SMP NEGERI 41 BULUKUMBA',
  schoolName: 'SMP NEGERI 41 BULUKUMBA',
  academicYear: '2026/2027',
  semester: 'Ganjil',
  activityType: 'Sumatif Akhir Semester',
  timezone: 'Asia/Makassar',
  tagline: 'Berilmu, Berakhlak, dan Berprestasi — Evaluasi Digital Jujur & Terpercaya',
  address: 'Jl. Pendidikan No. 41, Kabupaten Bulukumba, Sulawesi Selatan',
  kopHeaderLine1: 'PEMERINTAH KABUPATEN BULUKUMBA',
  kopHeaderLine2: 'DINAS PENDIDIKAN DAN KEBUDAYAAN',
  kopHeaderLine3: 'SMP NEGERI 41 BULUKUMBA',
  kopSubtext: 'Website: www.smpn41bulukumba.sch.id · Email: info@smpn41bulukumba.sch.id · Zona Waktu: WITA',
  principalName: 'H. Muhammad Farid, S.Pd., M.Pd.',
  principalNip: '19750412 200312 1 004',
  logoUrl: '/src/assets/images/school_logo_smp41_1795695617918.jpg',
  kopImageUrl: '',
  heroImageUrl: '',
  primaryColor: '#0057FF',
  secondaryColor: '#0C1F3F',
  accentColor: '#F97316',
  dateFormat: 'DD MMMM YYYY',
  defaultDuration: 90,
  allowDeviceSwitchVerify: true,
  cameraRetentionDays: 30,
  cameraPrivacyNotice:
    'Dokumentasi foto awal dan status kamera hanya digunakan untuk verifikasi identitas peserta Sumatif Akhir Semester SMP Negeri 41 Bulukumba dan otomatis dihapus setelah masa retensi berakhir.',
  requireFullscreen: true,
  maxWarnings: 3,
  maintenanceMode: false,
  whatsappTemplate:
    'Yth. Bapak/Ibu {penerima},\nBerikut laporan hasil Sumatif Akhir Semester (SAS) {tahun_pelajaran} Semester {semester} SMP Negeri 41 Bulukumba:\n\nNama Siswa: {nama_siswa}\nKelas: {kelas}\nMata Pelajaran: {mapel}\nNilai Akhir: {nilai}\nStatus: {status}\n\nTerima kasih atas perhatian dan kerja samanya.',
};

export function emailToKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function getIndonesianDayName(dateStr: string): string {
  if (!dateStr) return '';
  const parsed = new Date(`${dateStr}T12:00:00+08:00`);
  if (Number.isNaN(parsed.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Makassar',
    weekday: 'long',
  }).format(parsed);
}

export function formatIndonesianDate(dateStr: string): string {
  if (!dateStr) return '-';
  const parsed = new Date(`${dateStr}T00:00:00+08:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Makassar',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(parsed);
}

export function formatWitaClock(ms: number): string {
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Makassar',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(ms)) + ' WITA'
  );
}

export function formatDurationTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

// Fisher-Yates deterministik berbasis seed agar urutan soal/opsi konsisten saat reload
export function seededShuffle<T>(items: T[], seedText: string): T[] {
  const arr = [...items];
  let seed = 2166136261;
  for (let i = 0; i < seedText.length; i += 1) {
    seed ^= seedText.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const nextRand = () => {
    seed += 0x6d2b79f5;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function getOrCreateDeviceId(): string {
  const key = 'cbt_smpn41_device_fingerprint_v1';
  let existing = '';
  try {
    existing = localStorage.getItem(key) || '';
  } catch {
    existing = '';
  }
  if (existing) return existing;
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const raw = `${nav?.platform || 'web'}_${nav?.language || 'id'}_${screen?.width || 0}x${screen?.height || 0}_${Math.random().toString(36).slice(2, 10)}`;
  const cleaned = `dev_${raw.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 48)}`;
  try {
    localStorage.setItem(key, cleaned);
  } catch {
    // Abaikan bila storage terbatas
  }
  return cleaned;
}

export function getDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Perangkat Web';
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Smartphone Android';
  if (/iPhone|iPad/i.test(ua)) return 'Perangkat iOS';
  if (/Windows/i.test(ua)) return 'Komputer / Laptop Windows';
  if (/Mac/i.test(ua)) return 'Komputer Mac';
  return 'Browser Desktop / Mobile';
}

export function gradeEssayAgainstKey(
  studentAnswer: string,
  answerKey: string,
  rubric: string,
  maxWeight: number
): { score: number; note: string } {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2);

  const ansTokens = new Set(normalize(studentAnswer));
  if (ansTokens.size === 0) {
    return { score: 0, note: 'Tidak ada jawaban tertulis.' };
  }

  const refTokens = Array.from(new Set([...normalize(answerKey), ...normalize(rubric)]));
  if (refTokens.length === 0) {
    const provisional = Math.round(maxWeight * 0.7 * 10) / 10;
    return { score: provisional, note: 'Menunggu verifikasi rubrik guru.' };
  }

  let matched = 0;
  for (const t of refTokens) {
    if (ansTokens.has(t)) matched += 1;
  }

  const keywordRatio = matched / refTokens.length;
  const lengthRatio = Math.min(1, ansTokens.size / Math.max(3, Math.ceil(refTokens.length * 0.55)));
  const combined = Math.min(1, keywordRatio * 0.8 + lengthRatio * 0.2);
  const score = Math.round(combined * maxWeight * 10) / 10;
  return {
    score,
    note: `Kecocokan otomatis: ${matched}/${refTokens.length} kata kunci (${Math.round(combined * 100)}%).`,
  };
}

export async function compressImageToDataUrl(
  file: File,
  maxWidth = 960,
  quality = 0.78
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak valid.'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function playWarningAlarmSound() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(660, ctx.currentTime + 0.14);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.28);
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.46);
  } catch {
    // Browser autoplay policy mungkin menahan suara sebelum interaksi
  }
}
