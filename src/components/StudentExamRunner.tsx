import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  ListChecks,
  Maximize2,
  RotateCcw,
  Send,
  ShieldAlert,
  Wifi,
  WifiOff,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { KopSekolah } from './KopSekolah';
import { ThemeToggle } from './ThemeToggle';
import { MathArabicRenderer } from './MathArabicRenderer';
import {
  formatDurationTimer,
  formatIndonesianDate,
  makeSafeId,
} from '../utils/cbtHelpers';
import type {
  Exam,
  ExamSession,
  QuestionPublic,
  SchoolSettings,
  StudentAnswer,
  ThemeMode,
} from '../types/cbt';

interface StudentExamRunnerProps {
  settings: SchoolSettings;
  exam: Exam;
  session: ExamSession;
  questions: QuestionPublic[];
  initialAnswers: Record<string, StudentAnswer>;
  serverOffsetMs: number;
  cameraStream: MediaStream | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onFinished: () => void;
}

const ZOOM_STEPS = [
  { label: '85%', promptClass: 'text-xs sm:text-sm', optionClass: 'text-xs sm:text-sm' },
  { label: '95%', promptClass: 'text-sm sm:text-base', optionClass: 'text-xs sm:text-sm' },
  { label: '100%', promptClass: 'text-base sm:text-lg', optionClass: 'text-sm sm:text-base' },
  { label: '115%', promptClass: 'text-lg sm:text-xl', optionClass: 'text-base sm:text-lg' },
  { label: '130%', promptClass: 'text-xl sm:text-2xl', optionClass: 'text-lg sm:text-xl' },
  { label: '145%', promptClass: 'text-2xl sm:text-[26px] leading-relaxed', optionClass: 'text-xl sm:text-2xl leading-relaxed' },
] as const;

export function StudentExamRunner({
  settings,
  exam,
  session: initialSession,
  questions,
  initialAnswers,
  serverOffsetMs,
  cameraStream,
  theme,
  onToggleTheme,
  onFinished,
}: StudentExamRunnerProps) {
  const [session, setSession] = useState<ExamSession>(initialSession);
  const [answers, setAnswers] = useState<Record<string, StudentAnswer>>(initialAnswers);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [zoomIdx, setZoomIdx] = useState(2); // Default 100%
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [syncStatus, setSyncStatus] = useState<'TERSINKRON' | 'MENYIMPAN' | 'ANTREAN_OFFLINE'>('TERSINKRON');
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [showFullscreenAlert, setShowFullscreenAlert] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [warningToast, setWarningToast] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(exam.durationMinutes * 60);
  const [isFullscreen, setIsFullscreen] = useState(Boolean(typeof document !== 'undefined' && document.fullscreenElement));

  const localQueueKey = `cbt_queue_${session.id}`;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const autoSubmittedRef = useRef(false);
  const wasFullscreenRef = useRef(Boolean(typeof document !== 'undefined' && document.fullscreenElement));
  const timeAlertRef = useRef<{ m15?: boolean; m5?: boolean; m1?: boolean }>({});
  const lastViolationAtRef = useRef(0);
  const answersRef = useRef(answers);
  answersRef.current = answers;

  const activeZoom = ZOOM_STEPS[zoomIdx] || ZOOM_STEPS[2];

  const orderedQuestions = useMemo(() => {
    if (!session.questionOrder || session.questionOrder.length === 0) return questions;
    const map = new Map(questions.map((q) => [q.id, q]));
    const ordered = session.questionOrder
      .map((id) => map.get(id))
      .filter((q): q is QuestionPublic => Boolean(q));
    return ordered.length === questions.length ? ordered : questions;
  }, [questions, session.questionOrder]);

  const currentQuestion = orderedQuestions[currentIdx];

  const currentOptions = useMemo(() => {
    if (!currentQuestion?.options) return [];
    const orderIds = session.optionOrders?.[currentQuestion.id];
    if (!orderIds || orderIds.length === 0) return currentQuestion.options;
    const map = new Map(currentQuestion.options.map((o) => [o.id, o]));
    const sorted = orderIds.map((id) => map.get(id)).filter((o): o is NonNullable<typeof o> => Boolean(o));
    return sorted.length === currentQuestion.options.length ? sorted : currentQuestion.options;
  }, [currentQuestion, session.optionOrders]);

  useEffect(() => {
    if (videoRef.current && cameraStream) {
      videoRef.current.srcObject = cameraStream;
    }
  }, [cameraStream]);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'exam_sessions', session.id),
      (snap) => {
        if (!snap.exists()) return;
        const updated = { id: snap.id, ...(snap.data() as Omit<ExamSession, 'id'>) };
        setSession(updated);
        if (updated.status === 'SELESAI') {
          onFinished();
        }
      },
      (err) => console.warn('Exam session listener:', err.message)
    );
    return () => unsub();
  }, [session.id, onFinished]);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'exams', exam.id),
      (snap) => {
        if (!snap.exists()) return;
        const ex = snap.data() as Exam;
        if (ex.status === 'DIBATALKAN') {
          setWarningToast('Ujian dibatalkan atau ditunda oleh administrator. Jawaban Anda tetap tersimpan.');
        }
      },
      (err) => console.warn('Exam status listener:', err.message)
    );
    return () => unsub();
  }, [exam.id]);

  const flushOfflineQueue = useCallback(async () => {
    if (!navigator.onLine) return;
    let queued: Record<string, StudentAnswer> = {};
    try {
      const raw = localStorage.getItem(localQueueKey);
      if (raw) queued = JSON.parse(raw);
    } catch {
      return;
    }
    const entries = Object.values(queued);
    if (entries.length === 0) return;

    setSyncStatus('MENYIMPAN');
    try {
      for (const ans of entries) {
        await setDoc(doc(db, 'exam_sessions', session.id, 'answers', ans.questionId), ans, { merge: true });
      }
      localStorage.removeItem(localQueueKey);
      setSyncStatus('TERSINKRON');
    } catch {
      setSyncStatus('ANTREAN_OFFLINE');
    }
  }, [localQueueKey, session.id]);

  const saveAnswer = useCallback(
    async (q: QuestionPublic, patch: Partial<StudentAnswer>) => {
      const prev = answersRef.current[q.id];
      const nextVersion = (prev?.version || 0) + 1;
      const nextAns: StudentAnswer = {
        questionId: q.id,
        studentUid: session.studentUid,
        type: q.type,
        selectedOptionId: patch.selectedOptionId ?? prev?.selectedOptionId ?? '',
        selectedOptionIds: patch.selectedOptionIds ?? prev?.selectedOptionIds ?? [],
        essayText: patch.essayText ?? prev?.essayText ?? '',
        version: nextVersion,
        updatedAt: new Date().toISOString(),
      };

      const nextMap = { ...answersRef.current, [q.id]: nextAns };
      setAnswers(nextMap);

      const answeredCount = orderedQuestions.filter((item) => {
        const a = nextMap[item.id];
        if (!a) return false;
        if (item.type === 'PG') return Boolean(a.selectedOptionId);
        if (item.type === 'PG_KOMPLEKS') return (a.selectedOptionIds?.length || 0) > 0;
        return Boolean(a.essayText && a.essayText.trim().length > 0);
      }).length;

      try {
        const raw = localStorage.getItem(localQueueKey);
        const qObj: Record<string, StudentAnswer> = raw ? JSON.parse(raw) : {};
        qObj[q.id] = nextAns;
        localStorage.setItem(localQueueKey, JSON.stringify(qObj));
      } catch {
        // Ignore storage quota issues
      }

      if (!navigator.onLine) {
        setSyncStatus('ANTREAN_OFFLINE');
        return;
      }

      setSyncStatus('MENYIMPAN');
      try {
        await setDoc(doc(db, 'exam_sessions', session.id, 'answers', q.id), nextAns, { merge: true });
        await updateDoc(doc(db, 'exam_sessions', session.id), {
          answeredCount,
          unansweredCount: Math.max(0, orderedQuestions.length - answeredCount),
          answerVersion: (session.answerVersion || 0) + 1,
          lastHeartbeatAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        try {
          const raw = localStorage.getItem(localQueueKey);
          if (raw) {
            const qObj = JSON.parse(raw);
            delete qObj[q.id];
            if (Object.keys(qObj).length === 0) localStorage.removeItem(localQueueKey);
            else localStorage.setItem(localQueueKey, JSON.stringify(qObj));
          }
        } catch {
          // ignore
        }
        setSyncStatus('TERSINKRON');
      } catch {
        setSyncStatus('ANTREAN_OFFLINE');
      }
    },
    [localQueueKey, orderedQuestions, session.answerVersion, session.id, session.studentUid]
  );

  const handleFinishExam = useCallback(
    async (isAutoTimeout = false) => {
      if (submitting) return;
      setSubmitting(true);
      try {
        wasFullscreenRef.current = false;
        await flushOfflineQueue();
        await updateDoc(doc(db, 'exam_sessions', session.id), {
          status: 'SELESAI',
          recoveryState: 'UJIAN_SELESAI',
          finishedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        try {
          localStorage.removeItem(localQueueKey);
        } catch {
          // ignore
        }
        if (document.fullscreenElement) {
          await document.exitFullscreen().catch(() => {});
        }
        if (isAutoTimeout) {
          setWarningToast('Waktu ujian habis. Jawaban yang tersimpan otomatis dikunci dan dikirim.');
        }
        onFinished();
      } catch {
        setWarningToast('Gagal mengirim akhir ujian. Pastikan koneksi internet aktif lalu klik ulang.');
      } finally {
        setSubmitting(false);
      }
    },
    [flushOfflineQueue, localQueueKey, onFinished, session.id, submitting]
  );

  // Server-anchored Countdown Timer
  useEffect(() => {
    const startMs = session.serverStartTimeMs || Date.now() + serverOffsetMs;
    const totalMs = (exam.durationMinutes + (session.extraMinutes || 0)) * 60 * 1000;

    const tick = () => {
      const serverNow = Date.now() + serverOffsetMs;
      const remainSec = Math.max(0, Math.floor((startMs + totalMs - serverNow) / 1000));
      setRemainingSeconds(remainSec);

      if (remainSec <= 900 && remainSec > 300 && !timeAlertRef.current.m15) {
        timeAlertRef.current.m15 = true;
        setWarningToast('Peringatan Waktu: Sisa waktu pengerjaan tinggal 15 menit.');
      } else if (remainSec <= 300 && remainSec > 60 && !timeAlertRef.current.m5) {
        timeAlertRef.current.m5 = true;
        setWarningToast('Peringatan Waktu: Sisa waktu pengerjaan tinggal 5 menit!');
      } else if (remainSec <= 60 && remainSec > 0 && !timeAlertRef.current.m1) {
        timeAlertRef.current.m1 = true;
        setWarningToast('Peringatan Kritis: Sisa waktu kurang dari 1 menit! Segera periksa jawaban Anda.');
      }

      if (remainSec === 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        void handleFinishExam(true);
      }
    };

    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [exam.durationMinutes, handleFinishExam, serverOffsetMs, session.extraMinutes, session.serverStartTimeMs]);

  useEffect(() => {
    const hb = window.setInterval(() => {
      if (navigator.onLine && session.status === 'SEDANG_MENGERJAKAN') {
        void updateDoc(doc(db, 'exam_sessions', session.id), {
          lastHeartbeatAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
    }, 30000);
    return () => window.clearInterval(hb);
  }, [session.id, session.status]);

  const logSuspiciousActivity = useCallback(
    async (type: string, description: string, severity: 'RINGAN' | 'SEDANG' | 'TINGGI' = 'SEDANG') => {
      if (session.status === 'SELESAI') return;
      const now = Date.now();
      if (now - lastViolationAtRef.current < 2000) return;
      lastViolationAtRef.current = now;
      const nextWarnings = (session.warningCount || 0) + 1;
      const maxWarnings = settings.maxWarnings || 3;
      const needsAdminCheck = nextWarnings >= maxWarnings;

      setWarningToast(
        needsAdminCheck
          ? `STATUS PERLU PEMERIKSAAN ADMIN: Terdeteksi ${description}. Sesi dijeda sementara menunggu izin pengawas.`
          : `PERINGATAN ${nextWarnings}: ${description}. Laporan telah dikirim ke Pengawas/Admin.`
      );

      try {
        await setDoc(doc(db, 'violation_logs', makeSafeId('vio')), {
          sessionId: session.id,
          examId: exam.id,
          studentId: session.studentId || '',
          studentUid: session.studentUid,
          studentName: session.studentName,
          className: session.className,
          subjectName: session.subjectName,
          type,
          severity,
          warningLevel: nextWarnings,
          description,
          resolved: false,
          resolutionAction: '',
          resolvedBy: '',
          createdAt: new Date().toISOString(),
        });

        await updateDoc(doc(db, 'exam_sessions', session.id), {
          warningCount: nextWarnings,
          status: needsAdminCheck ? 'PERLU_PEMERIKSAAN' : 'SEDANG_MENGERJAKAN',
          recoveryState: needsAdminCheck ? 'PELANGGARAN' : session.recoveryState || 'NORMAL',
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Offline saat gangguan dicatat
      }
    },
    [exam.id, session.className, session.id, session.recoveryState, session.status, session.studentId, session.studentName, session.studentUid, session.subjectName, session.warningCount, settings.maxWarnings]
  );

  const requestFullscreenMode = useCallback(async () => {
    try {
      await document.documentElement.requestFullscreen();
      wasFullscreenRef.current = true;
      setIsFullscreen(true);
      setShowFullscreenAlert(false);
    } catch {
      setWarningToast('Browser membatasi mode layar penuh otomatis. Lanjutkan ujian dengan tetap di tab ini.');
      setShowFullscreenAlert(false);
    }
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        void logSuspiciousActivity('PINDAH_TAB', 'Siswa meninggalkan tab atau meminimalkan browser', 'TINGGI');
      }
    };
    const onBlur = () => {
      void logSuspiciousActivity('HILANG_FOKUS', 'Browser kehilangan fokus (berpindah jendela/aplikasi)', 'SEDANG');
    };
    const onOnline = () => {
      setIsOnline(true);
      void flushOfflineQueue();
      void updateDoc(doc(db, 'exam_sessions', session.id), {
        status: session.status === 'TERPUTUS' ? 'SEDANG_MENGERJAKAN' : session.status,
        lastHeartbeatAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    };
    const onOffline = () => {
      setIsOnline(false);
      setSyncStatus('ANTREAN_OFFLINE');
      void updateDoc(doc(db, 'exam_sessions', session.id), {
        status: 'TERPUTUS',
        recoveryState: 'GANGGUAN_TEKNIS',
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ['c', 'x', 'p', 'u', 's'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        setWarningToast('Fungsi salin/cetak dinonaktifkan selama ujian berlangsung.');
      }
      if (e.key === 'PrintScreen') {
        void logSuspiciousActivity('PERCOBAAN_SCREENSHOT', 'Tombol PrintScreen terdeteksi ditekan', 'TINGGI');
      }
    };
    const onFsChange = () => {
      const activeFs = Boolean(document.fullscreenElement);
      setIsFullscreen(activeFs);
      if (activeFs) {
        wasFullscreenRef.current = true;
        setShowFullscreenAlert(false);
      } else if (wasFullscreenRef.current && session.status !== 'SELESAI') {
        setShowFullscreenAlert(true);
        void logSuspiciousActivity(
          'KELUAR_LAYAR_PENUH',
          'Siswa keluar dari halaman layar penuh ujian',
          'TINGGI'
        );
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFsChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, [flushOfflineQueue, logSuspiciousActivity, session.id, session.status]);

  const answeredSet = useMemo(() => {
    const set = new Set<string>();
    orderedQuestions.forEach((q) => {
      const a = answers[q.id];
      if (!a) return;
      if (q.type === 'PG' && a.selectedOptionId) set.add(q.id);
      if (q.type === 'PG_KOMPLEKS' && (a.selectedOptionIds?.length || 0) > 0) set.add(q.id);
      if (q.type === 'ESSAY' && a.essayText && a.essayText.trim().length > 0) set.add(q.id);
    });
    return set;
  }, [answers, orderedQuestions]);

  const pgCount = orderedQuestions.filter((q) => q.type !== 'ESSAY').length;
  const essayCount = orderedQuestions.filter((q) => q.type === 'ESSAY').length;

  if (session.status === 'PERLU_PEMERIKSAAN') {
    return (
      <div className="min-h-screen bg-slate-100 dark:bg-[#071326] flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-white dark:bg-[#0F2342] border border-red-200 dark:border-red-800 rounded-2xl p-6 space-y-4 text-center">
          <div className="w-12 h-12 rounded-full bg-red-50 dark:bg-red-950 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold text-slate-950 dark:text-white">STATUS PERLU PEMERIKSAAN ADMIN</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Sistem mencatat {session.warningCount || 3} kali peringatan aktivitas di luar halaman layar penuh ujian. Sesi Anda dijeda sementara tanpa menghapus jawaban yang telah tersimpan.
          </p>
          <p className="text-xs text-slate-500 dark:text-blue-200">
            Silakan lapor ke pengawas ruangan agar Administrator memberikan izin melanjutkan ujian secara langsung.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen bg-slate-100 dark:bg-[#071326] text-slate-900 dark:text-slate-100 flex flex-col exam-protected relative"
      onContextMenu={(e) => {
        e.preventDefault();
        setWarningToast('Menu klik kanan dinonaktifkan selama ujian.');
      }}
      onCopy={(e) => {
        e.preventDefault();
      }}
    >
      {/* Dynamic Watermark Pelindung Soal */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-10 overflow-hidden opacity-[0.045] dark:opacity-[0.06] select-none flex flex-wrap gap-16 p-10 rotate-[-18deg]"
      >
        {Array.from({ length: 12 }).map((_, i) => (
          <span key={i} className="text-xs font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
            {session.studentName} · {exam.examCode || exam.id} · {session.className}
          </span>
        ))}
      </div>

      {/* Kop Mini & Header Ujian */}
      <div className="sticky top-0 z-20 bg-white dark:bg-[#0C1F3F] border-b border-slate-200 dark:border-blue-900 shadow-xs">
        <KopSekolah settings={settings} variant="exam" />

        <div className="max-w-6xl mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-blue-200">
              <span className="font-bold text-[#0C1F3F] dark:text-white text-sm">{exam.subjectName}</span>
              <span aria-hidden="true">·</span>
              <span>Kelas {session.className}</span>
              <span aria-hidden="true">·</span>
              <span>Guru: {exam.teacherName}</span>
              <span aria-hidden="true">·</span>
              <span>{formatIndonesianDate(exam.examDate)}</span>
            </div>
            <p className="text-xs font-semibold text-[#0057FF] dark:text-orange-400 truncate">
              Peserta: {session.studentName}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-blue-200">
              {isOnline ? (
                <Wifi className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <WifiOff className="w-4 h-4 text-red-600 dark:text-red-400" />
              )}
              <span>
                {syncStatus === 'TERSINKRON'
                  ? 'Tersimpan'
                  : syncStatus === 'MENYIMPAN'
                  ? 'Menyimpan...'
                  : 'Mode Offline'}
              </span>
            </div>

            <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />

            {!isFullscreen && (
              <button
                type="button"
                onClick={() => void requestFullscreenMode()}
                className="px-2.5 py-1.5 text-xs font-semibold text-[#0C1F3F] dark:text-white bg-blue-50 dark:bg-blue-900/60 hover:bg-blue-100 rounded-lg inline-flex items-center gap-1"
              >
                <Maximize2 className="w-3.5 h-3.5 text-[#0057FF] dark:text-orange-400" />
                <span className="hidden sm:inline">Layar Penuh</span>
              </button>
            )}

            <div
              className={`px-3 py-1.5 rounded-lg font-mono-tabular text-sm font-bold flex items-center gap-1.5 ${
                remainingSeconds <= 300
                  ? 'bg-red-600 text-white'
                  : remainingSeconds <= 900
                  ? 'bg-[#F97316] text-white'
                  : 'bg-[#0C1F3F] dark:bg-[#0057FF] text-white'
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>{formatDurationTimer(remainingSeconds)}</span>
            </div>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="w-full h-1.5 bg-slate-100 dark:bg-blue-950">
          <div
            className="h-full bg-[#F97316] transition-all duration-200"
            style={{
              width: `${orderedQuestions.length > 0 ? Math.round((answeredSet.size / orderedQuestions.length) * 100) : 0}%`,
            }}
          />
        </div>
      </div>

      {/* Warning Banner */}
      {warningToast && (
        <div className="max-w-4xl mx-auto w-full px-4 pt-3 z-20">
          <div className="bg-orange-50 dark:bg-orange-950/80 border border-orange-300 dark:border-orange-700 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm text-orange-950 dark:text-orange-100">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#F97316] shrink-0" />
              <span>{warningToast}</span>
            </div>
            <button
              type="button"
              onClick={() => setWarningToast(null)}
              className="text-xs font-semibold text-orange-800 dark:text-orange-300 hover:underline shrink-0"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 relative z-10">
        {/* Question Card */}
        <section className="lg:col-span-8 bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-800 rounded-2xl p-5 sm:p-7 flex flex-col justify-between space-y-6">
          {currentQuestion ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-blue-900 pb-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-blue-200">
                  <span className="text-sm font-bold text-[#0057FF] dark:text-orange-400">
                    Soal Nomor {currentIdx + 1} dari {orderedQuestions.length}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {currentQuestion.type === 'PG'
                      ? 'Pilihan Ganda'
                      : currentQuestion.type === 'PG_KOMPLEKS'
                      ? 'Pilihan Ganda Kompleks'
                      : 'Uraian / Essay'}
                  </span>
                </div>

                {/* Zoom In / Zoom Out Controls for Question Text (#14) */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setZoomIdx((z) => Math.max(0, z - 1))}
                    disabled={zoomIdx <= 0}
                    title="Perkecil tampilan soal"
                    aria-label="Perkecil tampilan soal"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 dark:bg-[#071326] hover:bg-blue-50 dark:hover:bg-blue-900/60 disabled:opacity-40 text-slate-700 dark:text-blue-100 text-xs font-bold rounded-lg border border-slate-200 dark:border-blue-800"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                    <span>A-</span>
                  </button>
                  <span className="text-[11px] font-mono-tabular font-semibold text-slate-600 dark:text-blue-200 px-1.5">
                    {activeZoom.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoomIdx((z) => Math.min(ZOOM_STEPS.length - 1, z + 1))}
                    disabled={zoomIdx >= ZOOM_STEPS.length - 1}
                    title="Perbesar tampilan soal"
                    aria-label="Perbesar tampilan soal"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 dark:bg-[#071326] hover:bg-blue-50 dark:hover:bg-blue-900/60 disabled:opacity-40 text-slate-700 dark:text-blue-100 text-xs font-bold rounded-lg border border-slate-200 dark:border-blue-800"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                    <span>A+</span>
                  </button>
                  {zoomIdx !== 2 && (
                    <button
                      type="button"
                      onClick={() => setZoomIdx(2)}
                      title="Reset ukuran soal ke 100%"
                      className="p-1.5 text-slate-500 dark:text-blue-300 hover:bg-slate-100 dark:hover:bg-blue-900/50 rounded-lg"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <span className="hidden sm:inline text-xs font-mono-tabular text-slate-400 dark:text-blue-300 ml-1">
                    Bobot: {currentQuestion.weight}
                  </span>
                </div>
              </div>

              <div className={`${activeZoom.promptClass} text-slate-900 dark:text-white`}>
                <MathArabicRenderer
                  text={currentQuestion.prompt}
                  mathFormula={currentQuestion.mathFormula}
                  arabicText={currentQuestion.arabicText}
                />
              </div>

              {currentQuestion.imageData && (
                <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-blue-800 bg-slate-50 dark:bg-[#071326] p-2">
                  <img
                    src={currentQuestion.imageData}
                    alt={`Ilustrasi Soal ${currentIdx + 1}`}
                    referrerPolicy="no-referrer"
                    className="max-h-72 mx-auto object-contain rounded-lg"
                  />
                </div>
              )}

              {currentQuestion.attachmentData && (
                <div className="bg-slate-50 dark:bg-[#071326] border border-slate-200 dark:border-blue-800 rounded-xl p-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-blue-100 truncate">
                    <FileText className="w-4 h-4 text-[#0057FF] dark:text-orange-400 shrink-0" />
                    <span className="truncate font-medium">
                      Dokumen Pendukung: {currentQuestion.attachmentName || 'Lampiran Soal'}
                    </span>
                  </div>
                  <a
                    href={currentQuestion.attachmentData}
                    download={currentQuestion.attachmentName || 'lampiran_soal'}
                    className="px-3 py-1.5 bg-white dark:bg-[#0F2342] border border-slate-300 dark:border-blue-700 rounded-lg text-xs font-semibold text-slate-800 dark:text-white hover:bg-slate-100 shrink-0"
                  >
                    Buka Lampiran
                  </a>
                </div>
              )}

              {currentQuestion.tableJson && (
                <QuestionTableView tableJson={currentQuestion.tableJson} />
              )}

              {/* Answer Input Area */}
              {currentQuestion.type === 'PG' && (
                <div className="space-y-2.5 pt-2">
                  {currentOptions.map((opt, oIdx) => {
                    const displayLetter = String.fromCharCode(65 + oIdx);
                    const isSelected = answers[currentQuestion.id]?.selectedOptionId === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => void saveAnswer(currentQuestion, { selectedOptionId: opt.id })}
                        className={`w-full text-left p-3.5 sm:p-4 rounded-xl border transition-colors flex items-start gap-3 ${
                          isSelected
                            ? 'bg-blue-50 dark:bg-blue-900/50 border-[#0057FF] dark:border-orange-400 text-slate-950 dark:text-white'
                            : 'bg-white dark:bg-[#071326] border-slate-200 dark:border-blue-900 hover:bg-slate-50 dark:hover:bg-blue-950/60 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'bg-[#0057FF] text-white'
                              : 'bg-slate-100 dark:bg-[#0F2342] text-slate-700 dark:text-blue-200'
                          }`}
                        >
                          {displayLetter}
                        </span>
                        <div className={`flex-1 pt-0.5 ${activeZoom.optionClass}`}>
                          <MathArabicRenderer text={opt.text} />
                          {opt.imageData && (
                            <img
                              src={opt.imageData}
                              alt={`Opsi ${displayLetter}`}
                              referrerPolicy="no-referrer"
                              className="mt-2 max-h-36 rounded-lg border border-slate-200"
                            />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {currentQuestion.type === 'PG_KOMPLEKS' && (
                <div className="space-y-2.5 pt-2">
                  {currentOptions.map((opt, oIdx) => {
                    const displayLetter = String.fromCharCode(65 + oIdx);
                    const chosenList = answers[currentQuestion.id]?.selectedOptionIds || [];
                    const isSelected = chosenList.includes(opt.id);
                    const toggleOption = () => {
                      const next = isSelected
                        ? chosenList.filter((x) => x !== opt.id)
                        : [...chosenList, opt.id];
                      void saveAnswer(currentQuestion, { selectedOptionIds: next });
                    };
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={toggleOption}
                        className={`w-full text-left p-3.5 sm:p-4 rounded-xl border transition-colors flex items-start gap-3 ${
                          isSelected
                            ? 'bg-blue-50 dark:bg-blue-900/50 border-[#0057FF] dark:border-orange-400 text-slate-950 dark:text-white'
                            : 'bg-white dark:bg-[#071326] border-slate-200 dark:border-blue-900 hover:bg-slate-50 dark:hover:bg-blue-950/60 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 border ${
                            isSelected
                              ? 'bg-[#0057FF] border-[#0057FF] text-white'
                              : 'bg-white dark:bg-[#0F2342] border-slate-300 dark:border-blue-800 text-slate-700 dark:text-blue-200'
                          }`}
                        >
                          {isSelected ? '✓' : displayLetter}
                        </span>
                        <div className={`flex-1 pt-0.5 ${activeZoom.optionClass}`}>
                          <MathArabicRenderer text={opt.text} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {currentQuestion.type === 'ESSAY' && (
                <div className="space-y-2 pt-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-blue-100">
                    Jawaban Uraian / Essay Anda (Tersimpan Otomatis):
                  </label>
                  <textarea
                    rows={6}
                    dir="auto"
                    value={answers[currentQuestion.id]?.essayText || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      void saveAnswer(currentQuestion, { essayText: val });
                    }}
                    placeholder="Ketik jawaban lengkap Anda di sini..."
                    className={`w-full p-3.5 ${activeZoom.optionClass} bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0057FF]`}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-300">
              Soal belum tersedia untuk ujian ini.
            </div>
          )}

          {/* Bottom Controls */}
          <div className="pt-4 border-t border-slate-100 dark:border-blue-900 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              disabled={currentIdx === 0}
              onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-slate-100 dark:bg-[#071326] hover:bg-slate-200 disabled:opacity-40 text-slate-800 dark:text-white text-sm font-semibold rounded-xl"
            >
              <ChevronLeft className="w-4 h-4" />
              Sebelumnya
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowReviewModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 border border-slate-300 dark:border-blue-700 hover:bg-slate-50 dark:hover:bg-blue-900/40 text-slate-800 dark:text-white text-sm font-semibold rounded-xl"
              >
                <ListChecks className="w-4 h-4" />
                CEK JAWABAN
              </button>

              {currentIdx < orderedQuestions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setCurrentIdx((i) => Math.min(orderedQuestions.length - 1, i + 1))}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#0057FF] hover:bg-blue-700 text-white text-sm font-semibold rounded-xl"
                >
                  Selanjutnya
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowReviewModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#F97316] hover:bg-orange-600 text-white text-sm font-semibold rounded-xl"
                >
                  <Send className="w-4 h-4" />
                  SELESAIKAN UJIAN
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Navigator & Camera Panel */}
        <aside className="lg:col-span-4 space-y-4">
          {cameraStream && (
            <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-800 rounded-2xl p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-blue-100">
                <span className="inline-flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-emerald-600" />
                  Kamera Pengawasan Aktif
                </span>
                <span className="text-emerald-600 dark:text-emerald-400">Terverifikasi</span>
              </div>
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                className="w-full h-36 object-cover rounded-xl bg-slate-900"
              />
            </div>
          )}

          <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0C1F3F] dark:text-white">Navigasi Nomor Soal</h3>
              <span className="text-xs font-mono-tabular text-slate-500 dark:text-blue-200">
                {answeredSet.size}/{orderedQuestions.length} Dijawab
              </span>
            </div>

            <div className="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-5 gap-2">
              {orderedQuestions.map((q, idx) => {
                const isDone = answeredSet.has(q.id);
                const isActive = idx === currentIdx;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setCurrentIdx(idx)}
                    className={`h-10 rounded-lg text-xs font-mono-tabular font-bold border transition-colors ${
                      isActive
                        ? 'bg-[#0057FF] border-[#0057FF] text-white'
                        : isDone
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-500 text-emerald-800 dark:text-emerald-300'
                        : 'bg-slate-50 dark:bg-[#071326] border-slate-200 dark:border-blue-900 text-slate-700 dark:text-blue-200 hover:bg-slate-100'
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-blue-900 flex items-center justify-between text-xs text-slate-600 dark:text-blue-200">
              <span>Hijau: Sudah dijawab ({answeredSet.size})</span>
              <span>Belum ({orderedQuestions.length - answeredSet.size})</span>
            </div>

            <button
              type="button"
              onClick={() => setShowReviewModal(true)}
              className="w-full py-2.5 bg-[#F97316] hover:bg-orange-600 text-white text-sm font-semibold rounded-xl transition-colors"
            >
              SELESAIKAN UJIAN
            </button>

            <p className="text-[11px] text-slate-400 dark:text-blue-300/80 leading-relaxed">
              Catatan Keamanan: Sistem mendeteksi keluar dari layar penuh, perpindahan tab, kehilangan fokus, dan mencatat laporan ke Administrator secara otomatis.
            </p>
          </div>
        </aside>
      </main>

      {/* Modal Peringatan Keluar Layar Penuh (#13) */}
      {showFullscreenAlert && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white dark:bg-[#0F2342] border-2 border-[#F97316] rounded-2xl p-6 space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-orange-100 dark:bg-orange-950 text-[#F97316] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-extrabold text-[#0C1F3F] dark:text-white">
              PERINGATAN KELUAR LAYAR PENUH
            </h3>
            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              Anda baru saja meninggalkan halaman layar penuh ujian. Kejadian ini telah dicatat otomatis dan dilaporkan kepada Administrator / Pengawas Ujian.
            </p>
            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <button
                type="button"
                onClick={() => void requestFullscreenMode()}
                className="flex-1 py-2.5 px-4 bg-[#0057FF] hover:bg-blue-700 text-white text-xs sm:text-sm font-bold rounded-xl"
              >
                Kembali ke Layar Penuh
              </button>
              <button
                type="button"
                onClick={() => setShowFullscreenAlert(false)}
                className="py-2.5 px-4 bg-slate-100 dark:bg-[#071326] text-slate-700 dark:text-blue-200 text-xs font-semibold rounded-xl"
              >
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Cek Jawaban & Konfirmasi Selesai */}
      {showReviewModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-800 rounded-2xl p-6 space-y-5">
            <div className="flex items-center gap-2.5 text-[#0057FF] dark:text-orange-400">
              <CheckCircle2 className="w-6 h-6" />
              <h3 className="text-lg font-bold text-[#0C1F3F] dark:text-white">Pemeriksaan Jawaban Ujian</h3>
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm bg-slate-50 dark:bg-[#071326] border border-slate-200 dark:border-blue-900 rounded-xl p-4">
              <div>
                <p className="text-xs text-slate-500 dark:text-blue-200">Total Soal</p>
                <p className="font-mono-tabular font-bold text-[#0C1F3F] dark:text-white">{orderedQuestions.length}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-blue-200">Sudah Dijawab</p>
                <p className="font-mono-tabular font-bold text-emerald-600 dark:text-emerald-400">{answeredSet.size}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-blue-200">Belum Dijawab</p>
                <p className="font-mono-tabular font-bold text-red-600 dark:text-red-400">
                  {orderedQuestions.length - answeredSet.size}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-blue-200">PG / Essay</p>
                <p className="font-mono-tabular font-bold text-[#0C1F3F] dark:text-white">
                  {pgCount} PG · {essayCount} Essay
                </p>
              </div>
            </div>

            <div className="text-center py-2">
              <p className="text-sm font-extrabold text-[#0C1F3F] dark:text-white">
                APAKAH ANDA YAKIN INGIN MENYELESAIKAN UJIAN?
              </p>
              <p className="text-xs text-slate-500 dark:text-blue-200 mt-1">
                Setelah diselesaikan, sesi akan dikunci dan hasil dikirim ke sistem penilaian.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowReviewModal(false)}
                className="py-2.5 px-4 bg-slate-100 dark:bg-[#071326] hover:bg-slate-200 text-slate-900 dark:text-white text-xs sm:text-sm font-bold rounded-xl"
              >
                KEMBALI MENGERJAKAN
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleFinishExam(false)}
                className="py-2.5 px-4 bg-[#0057FF] hover:bg-blue-700 text-white text-xs sm:text-sm font-bold rounded-xl"
              >
                {submitting ? 'Mengirim...' : 'YA, SELESAIKAN UJIAN'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function QuestionTableView({ tableJson }: { tableJson: string }) {
  try {
    const parsed = JSON.parse(tableJson) as { headers?: string[]; rows?: string[][] };
    if (!parsed.headers && !parsed.rows) return null;
    return (
      <div className="overflow-x-auto border border-slate-200 dark:border-blue-800 rounded-xl">
        <table className="w-full text-xs sm:text-sm text-left border-collapse">
          {parsed.headers && parsed.headers.length > 0 && (
            <thead>
              <tr className="bg-slate-100 dark:bg-[#071326] border-b border-slate-200 dark:border-blue-800">
                {parsed.headers.map((h, i) => (
                  <th key={i} className="px-3 py-2 font-semibold text-slate-800 dark:text-white border-r last:border-r-0 border-slate-200 dark:border-blue-800">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody className="divide-y divide-slate-200 dark:divide-blue-800">
            {(parsed.rows || []).map((row, rIdx) => (
              <tr key={rIdx}>
                {row.map((cell, cIdx) => (
                  <td key={cIdx} className="px-3 py-2 text-slate-700 dark:text-slate-200 border-r last:border-r-0 border-slate-200 dark:border-blue-800">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  } catch {
    return null;
  }
}
