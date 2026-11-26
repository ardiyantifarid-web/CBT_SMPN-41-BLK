import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  getDocs,
  onSnapshot,
  query,
} from 'firebase/firestore';
import {
  Award,
  BarChart3,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Lock,
  MessageCircle,
  Printer,
  RefreshCw,
  Send,
} from 'lucide-react';
import { auth, db } from '../../lib/firebase';
import { KopSekolah } from '../KopSekolah';
import {
  autoGradeSession,
  recalculateResultWithManualEssays,
  saveWhatsappTemplateOnly,
} from '../../services/cbtDb';
import {
  exportResultsToExcel,
  exportResultsToPdf,
} from '../../services/exportService';
import type {
  EssayGradingItem,
  Exam,
  ExamResult,
  ExamSession,
  SchoolClass,
  SchoolSettings,
  Student,
  UserAccount,
  ViolationLog,
} from '../../types/cbt';

interface ResultsReportsPanelProps {
  initialTab?: 'results' | 'grading' | 'reports' | 'pdf' | 'whatsapp';
  hideMainTabs?: boolean;
  settings: SchoolSettings;
  exams: Exam[];
  classes: SchoolClass[];
  students: Student[];
  sessions: ExamSession[];
  results: ExamResult[];
  violations: ViolationLog[];
  userAccount: UserAccount;
}

export function ResultsReportsPanel({
  initialTab = 'results',
  hideMainTabs = false,
  settings,
  exams,
  classes,
  students,
  sessions,
  results,
  violations,
  userAccount,
}: ResultsReportsPanelProps) {
  const [tab, setTab] = useState<'results' | 'grading' | 'reports' | 'pdf' | 'whatsapp'>(initialTab);
  const [filterClass, setFilterClass] = useState('SEMUA');
  const [filterSubject, setFilterSubject] = useState('SEMUA');
  const [processingAuto, setProcessingAuto] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Modal Penilaian Essay
  const [editingResult, setEditingResult] = useState<ExamResult | null>(null);
  const [essayItems, setEssayItems] = useState<EssayGradingItem[]>([]);
  const [teacherNote, setTeacherNote] = useState('');
  const [lockFinal, setLockFinal] = useState(false);

  // WhatsApp Share Modal / Template
  const [waTemplate, setWaTemplate] = useState(settings.whatsappTemplate);
  const [waTargetResult, setWaTargetResult] = useState<ExamResult | null>(null);
  const [waRecipientType, setWaRecipientType] = useState<'Orang Tua/Wali' | 'Guru Mapel' | 'Wali Kelas' | 'Kepala Sekolah'>('Orang Tua/Wali');
  const [waPhone, setWaPhone] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setWaTemplate(settings.whatsappTemplate);
  }, [settings.whatsappTemplate]);

  // Otomatis proses penilaian sesi yang baru berstatus SELESAI dan belum ada exam_results
  useEffect(() => {
    if (!auth.currentUser) return;
    const resultSessionIds = new Set(results.map((r) => r.sessionId));
    const ungraded = sessions.filter((s) => s.status === 'SELESAI' && !resultSessionIds.has(s.id));
    if (ungraded.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const s of ungraded) {
        if (cancelled) break;
        try {
          await autoGradeSession(s, userAccount.email);
        } catch (err) {
          console.warn('Auto grade skipped for session:', s.id, err);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [results, sessions, userAccount.email, userAccount.uid]);

  const handleRunAutoGradeAll = async () => {
    if (!auth.currentUser) {
      setStatusMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk memproses nilai ke Cloud Firestore.');
      return;
    }
    setProcessingAuto(true);
    setStatusMsg('');
    try {
      const finished = sessions.filter((s) => s.status === 'SELESAI');
      for (const s of finished) {
        await autoGradeSession(s, userAccount.email);
      }
      setStatusMsg(`Penilaian otomatis diperbarui untuk ${finished.length} sesi selesai.`);
    } catch {
      setStatusMsg('Terjadi kendala saat memproses nilai otomatis.');
    } finally {
      setProcessingAuto(false);
    }
  };

  const filteredResults = useMemo(() => {
    return results
      .filter((r) => {
        if (filterClass !== 'SEMUA' && r.className !== filterClass) return false;
        if (filterSubject !== 'SEMUA' && r.subjectName !== filterSubject) return false;
        return true;
      })
      .sort((a, b) => b.finalScore - a.finalScore);
  }, [results, filterClass, filterSubject]);

  const uniqueSubjects = Array.from(new Set(exams.map((e) => e.subjectName)));

  const matchedSubjectTeacher = useMemo(() => {
    if (filterSubject !== 'SEMUA') {
      const match = exams.find(
        (e) =>
          e.subjectName === filterSubject &&
          (filterClass === 'SEMUA' || e.className === filterClass)
      );
      if (match?.teacherName) return match.teacherName;
    }
    return userAccount.displayName;
  }, [exams, filterClass, filterSubject, userAccount.displayName]);

  const classStats = useMemo(() => {
    const map = new Map<string, { total: number; count: number; max: number; min: number }>();
    filteredResults.forEach((r) => {
      const cur = map.get(r.className) || { total: 0, count: 0, max: 0, min: 100 };
      cur.total += r.finalScore;
      cur.count += 1;
      cur.max = Math.max(cur.max, r.finalScore);
      cur.min = Math.min(cur.min, r.finalScore);
      map.set(r.className, cur);
    });
    return Array.from(map.entries()).map(([className, st]) => ({
      className,
      avg: st.count > 0 ? Math.round((st.total / st.count) * 10) / 10 : 0,
      count: st.count,
      max: st.max,
      min: st.min,
    }));
  }, [filteredResults]);

  const openEssayEditor = async (res: ExamResult) => {
    if (!auth.currentUser) {
      setStatusMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk membuka pemeriksaan jawaban essay.');
      return;
    }
    setEditingResult(res);
    setTeacherNote(res.teacherNote || '');
    setLockFinal(Boolean(res.locked));
    try {
      const snap = await getDocs(collection(db, 'exam_results', res.id, 'essay_grading'));
      setEssayItems(snap.docs.map((d) => d.data() as EssayGradingItem));
    } catch {
      setEssayItems([]);
      setStatusMsg('Gagal memuat rincian jawaban essay.');
    }
  };

  const handleSaveManualGrading = async () => {
    if (!editingResult) return;
    if (!auth.currentUser) {
      setStatusMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk menyimpan nilai manual.');
      return;
    }
    try {
      await recalculateResultWithManualEssays(
        editingResult,
        essayItems,
        teacherNote,
        lockFinal,
        userAccount.email
      );
      setEditingResult(null);
      setStatusMsg(`Nilai akhir ${editingResult.studentName} berhasil diperbarui.`);
    } catch {
      setStatusMsg('Gagal menyimpan nilai akhir ke Cloud Firestore.');
    }
  };

  const buildWaMessage = (res: ExamResult | null) => {
    if (!res) return waTemplate;
    return waTemplate
      .replace(/\{penerima\}/g, waRecipientType)
      .replace(/\{tahun_pelajaran\}/g, settings.academicYear)
      .replace(/\{semester\}/g, settings.semester)
      .replace(/\{nama_siswa\}/g, res.studentName)
      .replace(/\{kelas\}/g, res.className)
      .replace(/\{mapel\}/g, res.subjectName)
      .replace(/\{nilai\}/g, res.finalScore.toFixed(1))
      .replace(/\{status\}/g, res.finalScore >= 75 ? 'TUNTAS' : 'PERLU BIMBINGAN');
  };

  const openWhatsAppShare = (res: ExamResult) => {
    setWaTargetResult(res);
    const matchedStudent = students.find(
      (s) =>
        (s.email && s.email.toLowerCase() === res.studentUid.toLowerCase()) ||
        (s.fullName === res.studentName && s.className === res.className)
    );
    setWaPhone(matchedStudent?.parentPhone || '');
  };

  // Analisis Tingkat Kesulitan Soal
  const [itemStats, setItemStats] = useState<Array<{ order: number; prompt: string; correctRate: number }>>([]);
  const [analysisExamId, setAnalysisExamId] = useState(exams[0]?.id || '');

  useEffect(() => {
    if (!analysisExamId && exams.length > 0) {
      setAnalysisExamId(exams[0].id);
    }
  }, [analysisExamId, exams]);

  useEffect(() => {
    if (tab !== 'reports' || !analysisExamId || !auth.currentUser) {
      setItemStats([]);
      return;
    }
    const unsub = onSnapshot(
      query(collection(db, 'exams', analysisExamId, 'questions')),
      async (qSnap) => {
        try {
          const kSnap = await getDocs(collection(db, 'exams', analysisExamId, 'answerKeys'));
          const keys = new Map<string, string>();
          kSnap.docs.forEach((d) => keys.set(d.id, String(d.data().correctOptionId || '')));

          const finishedSessions = sessions.filter((s) => s.examId === analysisExamId && s.status === 'SELESAI');
          const answerDocs = await Promise.all(
            finishedSessions.map((s) => getDocs(collection(db, 'exam_sessions', s.id, 'answers')))
          );

          const stats = qSnap.docs.map((qd) => {
            const qData = qd.data() as { order: number; prompt: string; type: string };
            const expected = keys.get(qd.id) || '';
            let totalAns = 0;
            let correctAns = 0;
            answerDocs.forEach((aSnap) => {
              const match = aSnap.docs.find((ad) => ad.id === qd.id);
              if (match) {
                totalAns += 1;
                if (qData.type === 'PG' && match.data().selectedOptionId === expected) {
                  correctAns += 1;
                }
              }
            });
            return {
              order: qData.order,
              prompt: qData.prompt,
              correctRate: totalAns > 0 ? Math.round((correctAns / totalAns) * 100) : 0,
            };
          });
          setItemStats(stats.sort((a, b) => a.order - b.order));
        } catch (err) {
          console.warn('Report item stats skipped:', err);
        }
      },
      (err) => console.warn('Report item stats listener:', err.message)
    );
    return () => unsub();
  }, [tab, analysisExamId, sessions, userAccount.uid]);

  const waModal = waTargetResult ? (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-950 dark:text-white">Kirim Laporan via WhatsApp</h3>
          <button
            type="button"
            onClick={() => setWaTargetResult(null)}
            className="text-xs font-semibold text-slate-600 dark:text-blue-200"
          >
            Tutup
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Tujuan Penerima</label>
            <select
              value={waRecipientType}
              onChange={(e) => setWaRecipientType(e.target.value as typeof waRecipientType)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
            >
              <option value="Orang Tua/Wali">Orang Tua/Wali</option>
              <option value="Guru Mapel">Guru Mapel</option>
              <option value="Wali Kelas">Wali Kelas</option>
              <option value="Kepala Sekolah">Kepala Sekolah</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 dark:text-blue-200 mb-1">Nomor WhatsApp (628...)</label>
            <input
              type="text"
              value={waPhone}
              onChange={(e) => setWaPhone(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="6281234567890"
              className="w-full px-3 py-2 border border-slate-300 dark:border-blue-800 rounded-xl font-mono bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-blue-200 mb-1">Pratinjau Pesan:</label>
          <pre className="p-3 bg-slate-50 dark:bg-[#0A1933] border border-slate-200 dark:border-blue-800 rounded-xl text-xs whitespace-pre-wrap font-sans text-slate-800 dark:text-slate-100">
            {buildWaMessage(waTargetResult)}
          </pre>
        </div>

        <div className="flex justify-end gap-2">
          <a
            href={`https://wa.me/${waPhone}?text=${encodeURIComponent(buildWaMessage(waTargetResult))}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl"
          >
            <Send className="w-3.5 h-3.5" />
            Buka & Kirim di WhatsApp
          </a>
        </div>
      </div>
    </div>
  ) : null;

  if (tab === 'whatsapp') {
    return (
      <div className="space-y-5">
        <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
            <MessageCircle className="w-5 h-5" />
            <div>
              <h2 className="text-lg font-bold text-slate-950 dark:text-white">Pengaturan & Berbagi Laporan WhatsApp</h2>
              <p className="text-xs text-slate-600 dark:text-blue-200">
                Sesuaikan templat pesan otomatis untuk Orang Tua/Wali, Guru Mapel, Wali Kelas, dan Kepala Sekolah.
              </p>
            </div>
          </div>

          <textarea
            rows={6}
            value={waTemplate}
            onChange={(e) => setWaTemplate(e.target.value)}
            className="w-full p-3 text-xs sm:text-sm border border-slate-300 dark:border-blue-800 rounded-xl font-mono bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500 dark:text-blue-200">
              Variabel tersedia: {'{penerima}'}, {'{tahun_pelajaran}'}, {'{semester}'}, {'{nama_siswa}'}, {'{kelas}'}, {'{mapel}'}, {'{nilai}'}, {'{status}'}
            </span>
            <button
              type="button"
              onClick={async () => {
                if (!auth.currentUser) {
                  setStatusMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk menyimpan templat WhatsApp.');
                  return;
                }
                try {
                  await saveWhatsappTemplateOnly(waTemplate, userAccount.uid, userAccount.email, userAccount.role);
                  setStatusMsg('Templat WhatsApp berhasil disimpan.');
                } catch {
                  setStatusMsg('Gagal menyimpan templat WhatsApp ke Cloud Firestore.');
                }
              }}
              className="px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-semibold rounded-xl"
            >
              Simpan Templat
            </button>
          </div>
          {statusMsg && <p className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold">{statusMsg}</p>}
        </div>

        <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Kirim Cepat Laporan Hasil Siswa</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0A1933] border-b border-slate-200 dark:border-blue-900 text-xs font-semibold text-slate-600 dark:text-blue-200">
                  <th className="py-2.5 px-3">Nama Siswa</th>
                  <th className="py-2.5 px-3">Kelas</th>
                  <th className="py-2.5 px-3">Mata Pelajaran</th>
                  <th className="py-2.5 px-3 text-right">Nilai Akhir</th>
                  <th className="py-2.5 px-3 text-right">Aksi WhatsApp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60">
                {filteredResults.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">{r.studentName}</td>
                    <td className="py-2.5 px-3">{r.className}</td>
                    <td className="py-2.5 px-3">{r.subjectName}</td>
                    <td className="py-2.5 px-3 text-right font-mono-tabular font-bold">{r.finalScore.toFixed(1)}</td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => openWhatsAppShare(r)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        Pratinjau & Kirim
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {waModal}
      </div>
    );
  }

  const todayFormatted = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Makassar',
  }).format(new Date());

  return (
    <div className="space-y-5">
      {/* Sub-Tabs Menu Terpadu Hasil, Nilai & Laporan */}
      {!hideMainTabs && (
        <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-2 flex flex-wrap gap-2 no-print-exam">
          {[
            { id: 'results' as const, label: 'Hasil & Ranking Nilai' },
            { id: 'grading' as const, label: 'Penilaian Essay & Kunci' },
            { id: 'reports' as const, label: 'Laporan Grafik & Analisis' },
            { id: 'pdf' as const, label: 'Pratinjau Cetak & Ekspor PDF/Excel' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
                tab === item.id
                  ? 'bg-[#0057FF] text-white shadow-sm'
                  : 'text-slate-600 dark:text-blue-200 hover:bg-slate-100 dark:hover:bg-blue-950'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Toolbar Filter & Ekspor */}
      <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print-exam">
        <div>
          <h2 className="text-lg font-bold text-slate-950 dark:text-white">
            {tab === 'grading'
              ? 'Pengelolaan Nilai & Penilaian Essay'
              : tab === 'pdf'
              ? 'Pratinjau Cetak Resmi & Ekspor PDF / Excel'
              : tab === 'reports'
              ? 'Laporan, Grafik Kelas & Analisis Soal'
              : 'Hasil Ujian & Ranking Nilai'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-blue-200">
            Rumus Nilai = (Skor Diperoleh / Skor Maksimal) × 100 · Tersinkron otomatis dengan rubrik guru.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter Kelas"
            value={filterClass}
            onChange={(e) => setFilterClass(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
          >
            <option value="SEMUA">Semua Kelas</option>
            {classes.map((c) => (
              <option key={c.id} value={c.name}>{c.name}</option>
            ))}
          </select>

          <select
            aria-label="Filter Mapel"
            value={filterSubject}
            onChange={(e) => setFilterSubject(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
          >
            <option value="SEMUA">Semua Mapel</option>
            {uniqueSubjects.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <button
            type="button"
            disabled={processingAuto}
            onClick={() => void handleRunAutoGradeAll()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-semibold rounded-xl"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${processingAuto ? 'animate-spin' : ''}`} />
            Proses Nilai Otomatis
          </button>

          <button
            type="button"
            onClick={() =>
              void exportResultsToPdf(filteredResults, settings, {
                className: filterClass === 'SEMUA' ? 'Semua Kelas' : filterClass,
                subjectName: filterSubject === 'SEMUA' ? 'Semua Mata Pelajaran' : filterSubject,
                teacherName: matchedSubjectTeacher,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-xl"
          >
            <FileText className="w-3.5 h-3.5" />
            Unduh PDF
          </button>

          <button
            type="button"
            onClick={() => exportResultsToExcel(filteredResults, violations, settings)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Unduh Excel
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 dark:border-blue-800 hover:bg-slate-50 dark:hover:bg-blue-950 text-slate-800 dark:text-blue-100 text-xs font-semibold rounded-xl"
          >
            <Printer className="w-3.5 h-3.5" />
            Cetak
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-xl px-4 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2 no-print-exam">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Printable Kop Sekolah Header for PDF/Reports */}
      {(tab === 'reports' || tab === 'pdf') && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden text-slate-900">
          <KopSekolah settings={settings} variant="report" />
          <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap justify-between gap-2 text-xs">
            <span className="font-bold text-slate-900">
              LAPORAN HASIL {settings.activityType.toUpperCase()} · TP {settings.academicYear} ({settings.semester})
            </span>
            <span className="text-slate-600">
              Kelas: <strong className="text-slate-900">{filterClass === 'SEMUA' ? 'Semua Kelas' : filterClass}</strong> · Mapel:{' '}
              <strong className="text-slate-900">{filterSubject === 'SEMUA' ? 'Semua Mata Pelajaran' : filterSubject}</strong>
            </span>
          </div>
        </div>
      )}

      {/* Grafik Performa Per Kelas & Analisis Tingkat Kesulitan */}
      {tab === 'reports' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 no-print-exam">
          <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#0057FF] dark:text-[#F97316]" />
              <h3 className="text-base font-bold text-slate-950 dark:text-white">Grafik Rata-Rata Nilai per Kelas</h3>
            </div>
            {classStats.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-blue-200">Belum ada data nilai untuk ditampilkan.</p>
            ) : (
              <div className="space-y-3">
                {classStats.map((cs) => (
                  <div key={cs.className} className="space-y-1">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>Kelas {cs.className} ({cs.count} siswa)</span>
                      <span className="font-mono-tabular text-[#0057FF] dark:text-[#FDBA74]">
                        Rata-rata: {cs.avg} · Max: {cs.max} · Min: {cs.min}
                      </span>
                    </div>
                    <div className="h-3 bg-slate-100 dark:bg-[#0A1933] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-[#0057FF] to-[#F97316] rounded-full"
                        style={{ width: `${Math.min(100, cs.avg)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-950 dark:text-white">Analisis Tingkat Kesulitan Butir Soal</h3>
              <select
                aria-label="Pilih Ujian Analisis"
                value={analysisExamId}
                onChange={(e) => setAnalysisExamId(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-blue-800 rounded-lg bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
              >
                {exams.map((ex) => (
                  <option key={ex.id} value={ex.id}>{ex.subjectName} ({ex.className})</option>
                ))}
              </select>
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {itemStats.map((st) => (
                <div key={st.order} className="text-xs border-b border-slate-100 dark:border-blue-900/60 pb-2 flex items-center justify-between gap-3">
                  <p className="truncate text-slate-700 dark:text-slate-200">
                    <span className="font-bold text-slate-900 dark:text-white">No. {st.order}:</span> {st.prompt}
                  </p>
                  <span className="font-mono-tabular font-semibold shrink-0 text-slate-800 dark:text-[#FDBA74]">
                    {st.correctRate}% Benar ({st.correctRate >= 70 ? 'Mudah' : st.correctRate >= 40 ? 'Sedang' : 'Sulit'})
                  </span>
                </div>
              ))}
              {itemStats.length === 0 && (
                <p className="text-xs text-slate-500 dark:text-blue-200">
                  Pilih ujian dengan peserta selesai untuk melihat analisis butir soal.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tabel Hasil & Ranking Nilai */}
      <div className="bg-white dark:bg-[#0F2342] print:bg-white print:text-slate-950 border border-slate-200 dark:border-blue-900/70 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-blue-900/70 flex items-center justify-between no-print-exam">
          <div className="flex items-center gap-2">
            <Award className="w-4 h-4 text-[#F97316]" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Daftar Hasil & Peringkat Nilai ({filteredResults.length} Peserta)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => exportResultsToExcel(filteredResults, violations, settings)}
            className="text-xs font-semibold text-[#0057FF] dark:text-[#FDBA74] hover:underline inline-flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" />
            Unduh Rekap Excel
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#0A1933] print:bg-slate-100 border-b border-slate-200 dark:border-blue-900 text-xs font-semibold text-slate-600 dark:text-blue-200 print:text-slate-800 whitespace-nowrap">
                <th className="py-2.5 px-3">Rank</th>
                <th className="py-2.5 px-3">Nama Siswa</th>
                <th className="py-2.5 px-3">Kelas</th>
                <th className="py-2.5 px-3">Mata Pelajaran</th>
                <th className="py-2.5 px-3 text-right">B / S / K</th>
                <th className="py-2.5 px-3 text-right">PG</th>
                <th className="py-2.5 px-3 text-right">Essay</th>
                <th className="py-2.5 px-3 text-right">Nilai Akhir</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right no-print-exam">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60 print:divide-slate-200">
              {filteredResults.map((r, idx) => (
                <tr key={r.id} className="hover:bg-slate-50/70 dark:hover:bg-blue-950/40 whitespace-nowrap">
                  <td className="py-2.5 px-3 font-mono-tabular font-bold text-slate-500 dark:text-blue-300">#{idx + 1}</td>
                  <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white print:text-slate-900">{r.studentName}</td>
                  <td className="py-2.5 px-3">{r.className}</td>
                  <td className="py-2.5 px-3">{r.subjectName}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">
                    {r.correctCount ?? 0} / {r.wrongCount ?? 0} / {r.emptyCount ?? 0}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{(r.pgScore ?? 0).toFixed(1)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular">{(r.essayScore ?? 0).toFixed(1)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular font-extrabold text-[#0057FF] dark:text-[#FDBA74] print:text-slate-950">
                    {r.finalScore.toFixed(1)}
                  </td>
                  <td className="py-2.5 px-3 text-xs font-semibold">
                    {r.locked ? (
                      <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                        <Lock className="w-3 h-3" /> Final
                      </span>
                    ) : (
                      <span className="text-slate-600 dark:text-blue-200">Otomatis</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right space-x-2 no-print-exam">
                    <button
                      type="button"
                      onClick={() => void openEssayEditor(r)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 text-slate-800 dark:text-blue-100 text-xs font-semibold rounded-lg"
                    >
                      <Edit3 className="w-3 h-3" />
                      Periksa & Nilai
                    </button>
                    <button
                      type="button"
                      onClick={() => openWhatsAppShare(r)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-300 text-xs font-semibold rounded-lg"
                    >
                      <MessageCircle className="w-3 h-3" />
                      WA
                    </button>
                  </td>
                </tr>
              ))}
              {filteredResults.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-sm text-slate-500 dark:text-blue-200">
                    Belum ada hasil ujian yang tersedia.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Tanda Tangan Resmi Sebelah Kanan (Guru Mapel + Mengetahui, Kepala Sekolah) */}
        {(tab === 'reports' || tab === 'pdf') && (
          <div className="p-6 sm:p-8 border-t border-slate-200 bg-white text-slate-900 flex justify-end">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-10 text-xs sm:text-sm min-w-[300px] sm:min-w-[440px]">
              <div className="space-y-14">
                <div>
                  <p className="text-slate-600">Bulukumba, {todayFormatted}</p>
                  <p className="font-semibold text-slate-900">Guru Mata Pelajaran</p>
                </div>
                <div>
                  <p className="font-bold underline text-slate-950">{matchedSubjectTeacher}</p>
                  <p className="text-xs text-slate-500">
                    {filterSubject === 'SEMUA' ? 'Pengampu Mata Pelajaran' : `Mapel ${filterSubject}`}
                  </p>
                </div>
              </div>

              <div className="space-y-14">
                <div>
                  <p className="text-slate-600">Mengetahui,</p>
                  <p className="font-semibold text-slate-900">Kepala Sekolah</p>
                </div>
                <div>
                  <p className="font-bold underline text-slate-950">{settings.principalName}</p>
                  <p className="text-xs text-slate-500">NIP. {settings.principalNip || '-'}</p>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Modal Penilaian Essay & Penguncian Nilai */}
      {editingResult && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="max-w-2xl w-full bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl p-6 space-y-4 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-blue-900/60 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-950 dark:text-white">
                  Pemeriksaan Jawaban & Essay: {editingResult.studentName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-blue-200">
                  {editingResult.subjectName} · Kelas {editingResult.className} · Nilai Saat Ini: {editingResult.finalScore.toFixed(1)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingResult(null)}
                className="text-xs font-semibold text-slate-600 dark:text-blue-200 hover:underline"
              >
                Tutup
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3">
              {essayItems.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-blue-200 py-4">
                  Ujian ini tidak memiliki soal essay, namun Anda tetap dapat menambahkan catatan guru atau mengunci nilai final.
                </p>
              ) : (
                essayItems.map((item, idx) => (
                  <div key={item.questionId} className="border border-slate-200 dark:border-blue-900 rounded-xl p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between font-bold text-slate-800 dark:text-white">
                      <span>Soal Essay #{idx + 1} (Bobot Maks: {item.maxWeight})</span>
                      <span className="text-blue-700 dark:text-blue-300 font-mono-tabular">Skor Sistem: {item.autoScore}</span>
                    </div>
                    <div className="bg-slate-50 dark:bg-[#0A1933] p-2.5 rounded-lg">
                      <p className="font-semibold text-slate-500 dark:text-blue-300 mb-0.5">Jawaban Siswa:</p>
                      <p className="text-slate-900 dark:text-white whitespace-pre-wrap">{item.studentAnswer || '(Kosong)'}</p>
                    </div>
                    <div className="bg-emerald-50/70 dark:bg-emerald-950/40 p-2.5 rounded-lg">
                      <p className="font-semibold text-emerald-800 dark:text-emerald-300 mb-0.5">Kunci / Pedoman Rubrik:</p>
                      <p className="text-emerald-950 dark:text-emerald-100">{item.answerKey || '-'} {item.rubric ? `(${item.rubric})` : ''}</p>
                    </div>
                    <div className="flex items-center gap-3 pt-1">
                      <label className="font-semibold text-slate-700 dark:text-blue-200">Nilai Manual Guru:</label>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={item.maxWeight}
                        value={item.manualScore}
                        onChange={(e) => {
                          const val = Math.min(item.maxWeight, Math.max(0, Number(e.target.value) || 0));
                          setEssayItems((prev) =>
                            prev.map((it, j) => (j === idx ? { ...it, manualScore: val } : it))
                          );
                        }}
                        className="w-24 px-2.5 py-1 border border-slate-300 dark:border-blue-800 rounded-lg font-mono-tabular font-bold bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                ))
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-blue-200 mb-1">Catatan Guru:</label>
                <input
                  type="text"
                  value={teacherNote}
                  onChange={(e) => setTeacherNote(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-blue-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lockFinal}
                  onChange={(e) => setLockFinal(e.target.checked)}
                />
                <span>Kunci Nilai Final (Status FINAL_TERKUNCI)</span>
              </label>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-blue-900/60 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingResult(null)}
                className="px-4 py-2 bg-slate-100 dark:bg-blue-950 text-slate-700 dark:text-blue-200 text-xs font-semibold rounded-xl"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleSaveManualGrading()}
                className="px-5 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-bold rounded-xl"
              >
                Simpan & Hitung Ulang Nilai Akhir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Pratinjau & Kirim WhatsApp */}
      {waModal}
    </div>
  );
}
