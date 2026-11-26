import { useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Clock,
  LogIn,
  Megaphone,
  QrCode,
  ShieldCheck,
  UserCheck,
  CheckCircle2,
  ArrowRight,
  Wrench,
  Camera,
  X,
} from 'lucide-react';
import { KopSekolah } from './KopSekolah';
import { ThemeToggle } from './ThemeToggle';
import { FloatingEduIcons } from './FloatingEduIcons';
import { formatIndonesianDate } from '../utils/cbtHelpers';
import type { Announcement, Exam, SchoolClass, SchoolPhoto, SchoolSettings, ThemeMode } from '../types/cbt';

interface LandingHomeProps {
  settings: SchoolSettings;
  announcements: Announcement[];
  exams: Exam[];
  classes: SchoolClass[];
  photos?: SchoolPhoto[];
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenLogin: (preferredTab?: 'student' | 'teacher' | 'admin') => void;
}

export function LandingHome({
  settings,
  announcements,
  exams,
  classes,
  photos = [],
  theme,
  onToggleTheme,
  onOpenLogin,
}: LandingHomeProps) {
  const [selectedClass, setSelectedClass] = useState<string>('SEMUA');
  const [selectedStatus, setSelectedStatus] = useState<string>('SEMUA');
  const [previewPhoto, setPreviewPhoto] = useState<SchoolPhoto | null>(null);

  const filteredExams = useMemo(() => {
    return exams.filter((e) => {
      if (selectedClass !== 'SEMUA' && e.className !== selectedClass) return false;
      if (selectedStatus !== 'SEMUA' && e.status !== selectedStatus) return false;
      return true;
    });
  }, [exams, selectedClass, selectedStatus]);

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-[#071326] text-slate-900 dark:text-slate-100 relative overflow-x-hidden">
      <FloatingEduIcons />

      {/* Top Bar Contract: 3 Zones */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0C1F3F]/95 backdrop-blur border-b border-slate-200 dark:border-blue-900/70">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a
            href="#beranda"
            className="text-base sm:text-lg font-extrabold tracking-tight text-[#0C1F3F] dark:text-white whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <span className="w-2.5 h-2.5 rounded-full bg-[#F97316] inline-block" />
            CBT Sumatif Digital
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-blue-200">
            <a href="#beranda" className="hover:text-[#0057FF] dark:hover:text-orange-400 transition-colors whitespace-nowrap shrink-0">
              Beranda
            </a>
            <a href="#pengumuman" className="hover:text-[#0057FF] dark:hover:text-orange-400 transition-colors whitespace-nowrap shrink-0">
              Pengumuman
            </a>
            <a href="#jadwal" className="hover:text-[#0057FF] dark:hover:text-orange-400 transition-colors whitespace-nowrap shrink-0">
              Jadwal Ujian
            </a>
            <a href="#galeri" className="hover:text-[#0057FF] dark:hover:text-orange-400 transition-colors whitespace-nowrap shrink-0">
              Galeri
            </a>
            <a href="#panduan" className="hover:text-[#0057FF] dark:hover:text-orange-400 transition-colors whitespace-nowrap shrink-0">
              Panduan
            </a>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
            <button
              type="button"
              onClick={() => onOpenLogin('student')}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="w-4 h-4" />
              Masuk Portal
            </button>
          </div>
        </div>
      </header>

      {/* Kop Sekolah Resmi */}
      <div className="relative z-10">
        <KopSekolah settings={settings} variant="home" />
      </div>

      {settings.maintenanceMode && (
        <div className="relative z-10 bg-orange-50 dark:bg-orange-950/60 border-b border-orange-200 dark:border-orange-800 px-4 py-3">
          <div className="max-w-5xl mx-auto flex items-center justify-center gap-2 text-xs sm:text-sm font-medium text-orange-900 dark:text-orange-200">
            <Wrench className="w-4 h-4 shrink-0 text-[#F97316]" />
            <span>
              Mode Pemeliharaan Sedang Aktif: Akses ujian siswa ditutup sementara. Administrator tetap dapat masuk untuk konfigurasi.
            </span>
          </div>
        </div>
      )}

      <main className="flex-1 relative z-10">
        {/* Hero Section */}
        <section id="beranda" className="bg-gradient-to-br from-white via-blue-50/40 to-orange-50/40 dark:from-[#0A1A33] dark:via-[#0C1F3F] dark:to-[#071326] border-b border-slate-200 dark:border-blue-900/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-center space-y-5">
              <div className="text-xs sm:text-sm font-medium text-slate-600 dark:text-blue-200 flex flex-wrap items-center gap-2">
                <span className="font-bold text-[#0057FF] dark:text-orange-400">{settings.schoolName}</span>
                <span aria-hidden="true">·</span>
                <span>{settings.activityType}</span>
                <span aria-hidden="true">·</span>
                <span>TP {settings.academicYear}</span>
                <span aria-hidden="true">·</span>
                <span>Semester {settings.semester}</span>
              </div>

              <h1 className="text-2xl sm:text-4xl lg:text-[42px] font-extrabold tracking-tight text-[#0C1F3F] dark:text-white leading-[1.15] [text-wrap:balance]">
                {settings.appName}
              </h1>

              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                {settings.tagline}. Platform evaluasi digital terintegrasi untuk pelaksanaan {settings.activityType} Semester {settings.semester} Tahun Pelajaran {settings.academicYear} dengan sinkronisasi waktu server {settings.timezone} (WITA).
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onOpenLogin('student')}
                  className="inline-flex items-center gap-2 px-5 py-3 bg-[#0057FF] hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors"
                >
                  <QrCode className="w-4 h-4" />
                  Masuk Siswa & Scan QR
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLogin('teacher')}
                  className="inline-flex items-center gap-2 px-4 py-3 bg-[#F97316] hover:bg-orange-600 text-white text-sm font-semibold rounded-xl transition-colors"
                >
                  Portal Guru & Pengawas
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLogin('admin')}
                  className="inline-flex items-center gap-2 px-4 py-3 bg-white dark:bg-[#0F2342] border border-blue-200 dark:border-blue-700 hover:bg-blue-50 dark:hover:bg-blue-900/40 text-[#0C1F3F] dark:text-white text-sm font-semibold rounded-xl transition-colors"
                >
                  Administrator
                </button>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="h-full min-h-[240px] max-h-[340px] rounded-2xl overflow-hidden border-2 border-blue-100 dark:border-blue-800 bg-white dark:bg-[#0F2342] relative">
                <img
                  src={settings.heroImageUrl || '/src/assets/images/exam_digital_illustration_1795695618225.jpg'}
                  alt={`Pelaksanaan Asesmen Sumatif Digital ${settings.schoolName}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0C1F3F]/95 via-[#0C1F3F]/60 to-transparent p-5 text-white">
                  <p className="text-xs font-semibold text-[#F97316]">Zona Waktu Resmi: Asia/Makassar (WITA)</p>
                  <p className="text-sm font-bold mt-0.5 text-white">
                    Auto-Save Real-Time · Acak Soal · Penilaian Terintegrasi
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Pengumuman & Jadwal */}
        <section id="pengumuman" className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-10">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <Megaphone className="w-5 h-5 text-[#F97316]" />
                <h2 className="text-xl font-bold text-[#0C1F3F] dark:text-white">Pengumuman Ujian</h2>
              </div>
              <span className="text-xs font-medium text-slate-500 dark:text-blue-200">
                Informasi Resmi Panitia SAS
              </span>
            </div>

            {announcements.length === 0 ? (
              <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl p-6 text-sm text-slate-500 dark:text-slate-300">
                Belum ada pengumuman aktif saat ini.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {announcements.map((ann) => (
                  <article
                    key={ann.id}
                    className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl p-5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-blue-200">
                      <span className={ann.priority === 'PENTING' ? 'font-semibold text-[#F97316]' : 'font-semibold text-[#0057FF] dark:text-blue-400'}>
                        {ann.priority === 'PENTING' ? 'Pengumuman Penting' : 'Informasi Ujian'}
                      </span>
                      <span>{ann.createdAt ? new Date(ann.createdAt).toLocaleDateString('id-ID') : 'Terbaru'}</span>
                    </div>
                    <h3 className="text-base font-bold text-[#0C1F3F] dark:text-white">{ann.title}</h3>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                      {ann.content}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Jadwal Pelaksanaan */}
          <div id="jadwal" className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Calendar className="w-5 h-5 text-[#0057FF] dark:text-blue-400" />
                <div>
                  <h2 className="text-xl font-bold text-[#0C1F3F] dark:text-white">Jadwal Pelaksanaan Ujian</h2>
                  <p className="text-xs text-slate-500 dark:text-blue-200">
                    Semester {settings.semester} · Tahun Pelajaran {settings.academicYear}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter Kelas"
                  value={selectedClass}
                  onChange={(e) => setSelectedClass(e.target.value)}
                  className="px-3 py-2 bg-white dark:bg-[#0F2342] border border-slate-300 dark:border-blue-800 rounded-lg text-xs font-medium text-slate-700 dark:text-white"
                >
                  <option value="SEMUA">Semua Kelas</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.name}>
                      Kelas {c.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter Status"
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  className="px-3 py-2 bg-white dark:bg-[#0F2342] border border-slate-300 dark:border-blue-800 rounded-lg text-xs font-medium text-slate-700 dark:text-white"
                >
                  <option value="SEMUA">Semua Status</option>
                  <option value="TERJADWAL">Terjadwal</option>
                  <option value="DIPOSTING">Diposting</option>
                  <option value="SEDANG BERLANGSUNG">Sedang Berlangsung</option>
                  <option value="SELESAI">Selesai</option>
                </select>
              </div>
            </div>

            <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl overflow-hidden">
              {filteredExams.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-300">
                  Belum ada jadwal ujian yang dipublikasikan untuk filter ini.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-blue-900 bg-blue-50/60 dark:bg-[#0C1F3F] text-xs font-semibold text-[#0C1F3F] dark:text-blue-200">
                        <th className="py-3 px-4">Hari / Tanggal</th>
                        <th className="py-3 px-4">Waktu (WITA)</th>
                        <th className="py-3 px-4">Mata Pelajaran</th>
                        <th className="py-3 px-4">Kelas</th>
                        <th className="py-3 px-4">Guru Mapel</th>
                        <th className="py-3 px-4 text-right">Durasi & Soal</th>
                        <th className="py-3 px-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60 text-sm">
                      {filteredExams.map((ex) => (
                        <tr key={ex.id} className="hover:bg-blue-50/40 dark:hover:bg-blue-900/30">
                          <td className="py-3 px-4 whitespace-nowrap text-slate-800 dark:text-slate-200">
                            {formatIndonesianDate(ex.examDate)}
                          </td>
                          <td className="py-3 px-4 font-mono-tabular whitespace-nowrap text-slate-700 dark:text-blue-200">
                            {ex.startTime} - {ex.endTime}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#0C1F3F] dark:text-white">
                            {ex.subjectName}
                          </td>
                          <td className="py-3 px-4 text-slate-700 dark:text-slate-200 whitespace-nowrap">{ex.className}</td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{ex.teacherName}</td>
                          <td className="py-3 px-4 text-right font-mono-tabular text-slate-700 dark:text-blue-200 whitespace-nowrap">
                            {ex.durationMinutes} mnt · {ex.questionCount || 0} soal
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                            <span
                              className={
                                ex.status === 'SEDANG BERLANGSUNG'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : ex.status === 'DIPOSTING'
                                  ? 'text-[#0057FF] dark:text-blue-400'
                                  : ex.status === 'DIBATALKAN'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-[#F97316]'
                              }
                            >
                              {ex.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Galeri Foto Sekolah & Kegiatan */}
          <div id="galeri" className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Camera className="w-5 h-5 text-[#F97316]" />
                <div>
                  <h2 className="text-xl font-bold text-[#0C1F3F] dark:text-white">Galeri Foto Sekolah</h2>
                  <p className="text-xs text-slate-500 dark:text-blue-200">
                    Dokumentasi kegiatan akademik, fasilitas, dan pelaksanaan Sumatif Akhir Semester {settings.schoolName}.
                  </p>
                </div>
              </div>
            </div>

            {photos.length === 0 ? (
              <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl p-6 text-sm text-slate-500 dark:text-slate-300">
                Belum ada foto galeri yang dipublikasikan. Admin / Guru dapat menambahkan foto melalui menu Galeri &amp; Tambah Foto.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {photos.map((photo) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => setPreviewPhoto(photo)}
                    className="text-left bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl overflow-hidden hover:border-[#0057FF] dark:hover:border-orange-400 transition-colors group"
                  >
                    <div className="h-48 w-full overflow-hidden bg-slate-100 dark:bg-[#071326]">
                      <img
                        src={photo.imageData}
                        alt={photo.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                      />
                    </div>
                    <div className="p-4 space-y-1">
                      <span className="text-[11px] font-bold text-[#F97316] uppercase">{photo.category}</span>
                      <h3 className="text-sm font-bold text-[#0C1F3F] dark:text-white line-clamp-1">{photo.title}</h3>
                      {photo.caption && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{photo.caption}</p>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Panduan Mengikuti Ujian */}
          <div id="panduan" className="space-y-4">
            <div className="flex items-center gap-2.5">
              <BookOpen className="w-5 h-5 text-[#0057FF] dark:text-orange-400" />
              <h2 className="text-xl font-bold text-[#0C1F3F] dark:text-white">Panduan Mengikuti Ujian Siswa</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  num: '01',
                  icon: UserCheck,
                  title: 'Login Portal Siswa',
                  desc: 'Masuk ke portal CBT atau langsung pindai QR Code ujian yang dibagikan pengawas ruang.',
                },
                {
                  num: '02',
                  icon: QrCode,
                  title: 'Pilih Nama, Kelas & Token',
                  desc: 'Pilih Nama dan Kelas Anda dari daftar terdaftar lalu pilih Mata Pelajaran dan Token Login ujian.',
                },
                {
                  num: '03',
                  icon: ShieldCheck,
                  title: 'Mode Layar Penuh & Kamera',
                  desc: 'Aktifkan izin kamera bila diwajibkan dan tetap berada pada mode layar penuh selama mengerjakan.',
                },
                {
                  num: '04',
                  icon: CheckCircle2,
                  title: 'Kerjakan & Cek Jawaban',
                  desc: 'Gunakan fitur perbesar/perkecil teks soal bila perlu. Jawaban tersimpan otomatis hingga dikirim.',
                },
              ].map((step) => (
                <div
                  key={step.num}
                  className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl p-5 space-y-2.5"
                >
                  <div className="flex items-center justify-between text-xs font-mono-tabular text-slate-400">
                    <span className="font-bold text-[#F97316]">LANGKAH {step.num}</span>
                    <step.icon className="w-4 h-4 text-[#0057FF] dark:text-blue-400" />
                  </div>
                  <h3 className="text-base font-bold text-[#0C1F3F] dark:text-white">{step.title}</h3>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{step.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="max-w-3xl w-full bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-800 rounded-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-blue-900">
              <div>
                <span className="text-[11px] font-bold text-[#F97316] uppercase">{previewPhoto.category}</span>
                <h3 className="text-sm font-bold text-[#0C1F3F] dark:text-white">{previewPhoto.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-blue-200 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={previewPhoto.imageData}
              alt={previewPhoto.title}
              referrerPolicy="no-referrer"
              className="w-full max-h-[70vh] object-contain bg-slate-950"
            />
            {previewPhoto.caption && (
              <p className="px-4 py-3 text-xs sm:text-sm text-slate-700 dark:text-slate-200">
                {previewPhoto.caption}
              </p>
            )}
          </div>
        </div>
      )}

      <footer className="relative z-10 bg-[#0C1F3F] text-slate-200 border-t border-blue-900">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs sm:text-sm">
          <div className="flex items-center gap-2 text-slate-300">
            <Clock className="w-4 h-4 text-[#F97316] shrink-0" />
            <span>{settings.schoolName} · {settings.address}</span>
          </div>
          <p className="font-semibold text-[#F97316]">
            @2025_mifthafarid_smpn41bulukumba
          </p>
        </div>
      </footer>
    </div>
  );
}
