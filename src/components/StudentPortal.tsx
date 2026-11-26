import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertCircle,
  Award,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  KeyRound,
  LogOut,
  Play,
  QrCode,
  RefreshCw,
  ShieldCheck,
  SwitchCamera,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { KopSekolah } from './KopSekolah';
import { ThemeToggle } from './ThemeToggle';
import { StudentExamRunner } from './StudentExamRunner';
import {
  loadQuestionsForStudent,
  logAudit,
  registerDeviceSession,
  subscribeStudentRoster,
} from '../services/cbtDb';
import {
  formatIndonesianDate,
  getDeviceLabel,
  getOrCreateDeviceId,
  makeSafeId,
  seededShuffle,
} from '../utils/cbtHelpers';
import type { PendingQrIntent } from '../App';
import type {
  Exam,
  ExamQrCode,
  ExamResult,
  ExamSession,
  QuestionPublic,
  SchoolClass,
  SchoolSettings,
  Student,
  StudentAnswer,
  StudentRosterItem,
  ThemeMode,
  UserAccount,
} from '../types/cbt';

interface StudentPortalProps {
  settings: SchoolSettings;
  userAccount: UserAccount;
  studentProfile?: Student;
  classes: SchoolClass[];
  pendingQr?: PendingQrIntent | null;
  onClearPendingQr?: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onLogout: () => void;
}

type StudentStep = 'DASHBOARD' | 'SCAN_QR' | 'BIODATA' | 'CONFIRM_CAMERA' | 'RUNNING' | 'COMPLETED';

function parseQrOrTokenPayload(raw: string): { examId?: string; token?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.includes('?')) {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://dummy.local/${trimmed.replace(/^\/+/, '')}`);
      const examId = url.searchParams.get('exam') || undefined;
      const token = (url.searchParams.get('token') || url.searchParams.get('code') || '').trim().toUpperCase() || undefined;
      if (examId || token) return { examId, token };
    }
  } catch {
    // ignore URL parse failure
  }
  try {
    const json = JSON.parse(trimmed) as { examId?: string; examCode?: string; token?: string };
    return {
      examId: json.examId,
      token: (json.examCode || json.token || '').trim().toUpperCase() || undefined,
    };
  } catch {
    return { token: trimmed.toUpperCase() };
  }
}

export function StudentPortal({
  settings,
  userAccount,
  studentProfile,
  classes,
  pendingQr,
  onClearPendingQr,
  theme,
  onToggleTheme,
  onLogout,
}: StudentPortalProps) {
  const [step, setStep] = useState<StudentStep>('DASHBOARD');
  const [exams, setExams] = useState<Exam[]>([]);
  const [studentRoster, setStudentRoster] = useState<StudentRosterItem[]>([]);
  const [mySessions, setMySessions] = useState<ExamSession[]>([]);
  const [myResults, setMyResults] = useState<ExamResult[]>([]);
  const [selectedExam, setSelectedExam] = useState<Exam | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [scanError, setScanError] = useState('');
  const [isScanning, setIsScanning] = useState(false);

  // Biodata & Login Ujian Terverifikasi (Dropdown Nama & Kelas + Mapel + Token Login)
  const [bioKelas, setBioKelas] = useState((studentProfile?.className || userAccount.className || '').toUpperCase());
  const [bioNama, setBioNama] = useState((studentProfile?.fullName || '').toUpperCase());
  const [selectedRosterId, setSelectedRosterId] = useState(studentProfile?.id || '');
  const [bioExamId, setBioExamId] = useState('');
  const [bioToken, setBioToken] = useState('');
  const [bioConfirmed, setBioConfirmed] = useState(false);

  // Kamera & Izin
  const [cameraConsent, setCameraConsent] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [capturedPhoto, setCapturedPhoto] = useState<string>('');
  const [cameraError, setCameraError] = useState('');
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const qrScannerRef = useRef<Html5Qrcode | null>(null);

  // Running Session
  const [activeSession, setActiveSession] = useState<ExamSession | null>(null);
  const [activeQuestions, setActiveQuestions] = useState<QuestionPublic[]>([]);
  const [initialAnswers, setInitialAnswers] = useState<Record<string, StudentAnswer>>({});
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [startingExam, setStartingExam] = useState(false);

  // Sync authoritative server time offset
  useEffect(() => {
    fetch('/api/time')
      .then((r) => r.json())
      .then((data: { serverTimeMs?: number }) => {
        if (typeof data.serverTimeMs === 'number') {
          setServerOffsetMs(data.serverTimeMs - Date.now());
        }
      })
      .catch(() => {});
  }, []);

  // Register device & IP audit on mount
  useEffect(() => {
    const devId = getOrCreateDeviceId();
    const devLabel = getDeviceLabel();
    fetch('/api/client-ip')
      .then((r) => r.json())
      .then((d: { ipAddress?: string }) => d.ipAddress || 'Tidak terdeteksi')
      .catch(() => 'Tidak terdeteksi')
      .then((ip) => {
        void registerDeviceSession(
          userAccount.uid,
          userAccount.email,
          studentProfile?.fullName || userAccount.displayName,
          devId,
          devLabel,
          ip
        ).then(({ deviceMismatch }) => {
          if (deviceMismatch) {
            void logAudit(
              userAccount.uid,
              userAccount.email,
              'student',
              'PERINGATAN_PERGANTIAN_PERANGKAT',
              `device_sessions/dev_${userAccount.uid}`,
              `Perangkat baru terdeteksi: ${devLabel} (${devId})`
            );
          }
        });
      });
  }, [studentProfile?.fullName, userAccount.displayName, userAccount.email, userAccount.uid]);

  // Real-time posted exams ONLY (DIPOSTING / SEDANG BERLANGSUNG), student roster, sessions, results
  useEffect(() => {
    const unsubRoster = subscribeStudentRoster(setStudentRoster);

    const unsubExams = onSnapshot(
      query(collection(db, 'exams'), where('isPublic', '==', true)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Exam, 'id'>) }))
          .filter((e) => e.status === 'DIPOSTING' || e.status === 'SEDANG BERLANGSUNG');
        setExams(list);
      },
      (err) => console.warn('Student exams listener:', err.message)
    );

    const unsubSessions = onSnapshot(
      query(collection(db, 'exam_sessions'), where('studentUid', '==', userAccount.uid)),
      (snap) => {
        setMySessions(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExamSession, 'id'>) })));
      },
      (err) => console.warn('Student sessions listener:', err.message)
    );

    const unsubResults = onSnapshot(
      query(collection(db, 'exam_results'), where('studentUid', '==', userAccount.uid)),
      (snap) => {
        setMyResults(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExamResult, 'id'>) })));
      },
      (err) => console.warn('Student results listener:', err.message)
    );

    return () => {
      unsubRoster();
      unsubExams();
      unsubSessions();
      unsubResults();
    };
  }, [userAccount.uid]);

  // Cleanup QR scanner when unmounting
  useEffect(() => {
    return () => {
      if (qrScannerRef.current) {
        qrScannerRef.current.stop().catch(() => {});
      }
    };
  }, []);

  const stopCameraStream = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      setCameraStream(null);
    }
  };

  // Filter daftar nama siswa berdasarkan kelas yang dipilih di dropdown
  const filteredRosterNames = useMemo(() => {
    if (!bioKelas) return studentRoster;
    return studentRoster.filter((s) => s.className.toUpperCase() === bioKelas.toUpperCase());
  }, [bioKelas, studentRoster]);

  // Filter ujian yang sudah diposting berdasarkan kelas yang dipilih (atau tampilkan semua jika belum dipilih)
  const visiblePostedExams = useMemo(() => {
    const activeClass = bioKelas || studentProfile?.className || '';
    if (!activeClass) return exams;
    return exams.filter((e) => e.className === activeClass || e.className === 'SEMUA');
  }, [bioKelas, exams, studentProfile?.className]);

  const verifyAndSelectExam = useCallback(
    async (codeOrPayload: string) => {
      setScanError('');
      const { examId: parsedExamId, token: parsedCode } = parseQrOrTokenPayload(codeOrPayload);

      const found = exams.find(
        (e) =>
          (parsedExamId && e.id === parsedExamId) ||
          (parsedCode && e.examCode && e.examCode.toUpperCase() === parsedCode)
      );

      if (!found) {
        setScanError('QR Code atau Token Ujian tidak ditemukan pada daftar ujian yang sudah diposting.');
        return;
      }

      if (found.status !== 'DIPOSTING' && found.status !== 'SEDANG BERLANGSUNG') {
        setScanError(`Ujian "${found.subjectName}" berstatus ${found.status} dan belum dibuka untuk pengerjaan.`);
        return;
      }

      // Validasi masa berlaku QR Code di Firestore
      let qr: ExamQrCode | null = null;
      try {
        const qrDoc = await getDoc(doc(db, 'exam_qr_codes', `qr_${found.id}`));
        if (qrDoc.exists()) {
          qr = qrDoc.data() as ExamQrCode;
        } else {
          const qrSnap = await getDocs(
            query(collection(db, 'exam_qr_codes'), where('examId', '==', found.id), where('active', '==', true))
          );
          if (!qrSnap.empty) {
            qr = qrSnap.docs[0].data() as ExamQrCode;
          }
        }
      } catch (qrErr) {
        console.warn('Validasi QR metadata dilewati:', qrErr);
      }

      if (qr) {
        if (!qr.active) {
          setScanError('QR Code ujian ini sudah dinonaktifkan oleh pengawas.');
          return;
        }
        if (qr.expiresAt && new Date(qr.expiresAt).getTime() < Date.now() + serverOffsetMs) {
          setScanError('Masa berlaku QR Code ujian ini telah berakhir.');
          return;
        }
      }

      // Cek apakah sesi ujian sudah selesai sebelumnya
      const existingSession = mySessions.find((s) => s.examId === found.id);
      if (existingSession && existingSession.status === 'SELESAI') {
        setScanError('Anda sudah menyelesaikan ujian ini. Hubungi administrator jika terjadi gangguan teknis dan perlu izin lanjut.');
        return;
      }

      if (qrScannerRef.current) {
        await qrScannerRef.current.stop().catch(() => {});
        setIsScanning(false);
      }

      setSelectedExam(found);
      if (found.className !== 'SEMUA') {
        setBioKelas(found.className.toUpperCase());
      } else if (studentProfile?.className) {
        setBioKelas(studentProfile.className.toUpperCase());
      }
      setBioExamId(found.id);
      setBioToken((parsedCode || found.examCode || '').toUpperCase());
      setBioConfirmed(false);
      setStep('BIODATA');
    },
    [exams, mySessions, serverOffsetMs, studentProfile?.className]
  );

  // Otomatis proses QR intent dari URL kamera luar setelah murid login
  useEffect(() => {
    if (!pendingQr || exams.length === 0) return;
    if (!pendingQr.examId && !pendingQr.token) return;
    const payload = JSON.stringify({ examId: pendingQr.examId, examCode: pendingQr.token });
    void verifyAndSelectExam(payload).finally(() => {
      onClearPendingQr?.();
    });
  }, [exams, onClearPendingQr, pendingQr, verifyAndSelectExam]);

  const startQrScanner = async () => {
    setScanError('');
    setIsScanning(true);
    try {
      const scanner = new Html5Qrcode('cbt-qr-reader');
      qrScannerRef.current = scanner;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          void verifyAndSelectExam(decodedText);
        },
        () => {}
      );
    } catch {
      setIsScanning(false);
      setScanError('Kamera tidak tersedia atau izin kamera ditolak. Gunakan pilihan Mata Pelajaran & Token Login di halaman utama.');
    }
  };

  const startCameraPreview = async (mode: 'user' | 'environment') => {
    setCameraError('');
    stopCameraStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: mode, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      setCameraStream(stream);
      if (videoPreviewRef.current) {
        videoPreviewRef.current.srcObject = stream;
      }
    } catch {
      setCameraError('Tidak dapat mengakses kamera perangkat. Pastikan izin kamera diizinkan pada browser.');
    }
  };

  const captureInitialPhoto = () => {
    if (!videoPreviewRef.current) return;
    const video = videoPreviewRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    setCapturedPhoto(dataUrl);
  };

  const chosenExamForForm = exams.find((e) => e.id === bioExamId) || selectedExam;
  const expectedToken = (chosenExamForForm?.examCode || chosenExamForForm?.id || '').trim().toUpperCase();
  const isTokenMatch = Boolean(chosenExamForForm && bioToken.trim().toUpperCase() === expectedToken);
  const isClassMatchForExam =
    !chosenExamForForm ||
    chosenExamForForm.className === 'SEMUA' ||
    chosenExamForForm.className.toUpperCase() === bioKelas.trim().toUpperCase();

  const isBiodataValid =
    Boolean(bioNama.trim()) &&
    Boolean(bioKelas.trim()) &&
    Boolean(chosenExamForForm) &&
    isTokenMatch &&
    isClassMatchForExam;

  const handleLaunchExam = async () => {
    const targetExam = chosenExamForForm || selectedExam;
    if (!targetExam) return;
    setStartingExam(true);
    try {
      const questions = await loadQuestionsForStudent(targetExam.id);
      if (questions.length === 0) {
        setScanError('Soal untuk ujian ini belum tersedia. Hubungi guru mata pelajaran.');
        setStartingExam(false);
        return;
      }

      const sessionId = `ses_${targetExam.id}_${userAccount.uid}`.slice(0, 120);
      const existing = mySessions.find((s) => s.id === sessionId || s.examId === targetExam.id);

      let questionOrder = existing?.questionOrder || [];
      let optionOrders = existing?.optionOrders || {};

      if (questionOrder.length !== questions.length) {
        const seed = `${userAccount.uid}_${targetExam.id}`;
        const ordered = targetExam.randomizeQuestions ? seededShuffle(questions, seed) : questions;
        questionOrder = ordered.map((q) => q.id);

        optionOrders = {};
        ordered.forEach((q) => {
          if (q.options && q.options.length > 0) {
            const opts = targetExam.randomizeOptions
              ? seededShuffle(q.options, `${seed}_${q.id}`)
              : q.options;
            optionOrders[q.id] = opts.map((o) => o.id);
          }
        });
      }

      const serverNow = Date.now() + serverOffsetMs;
      const startTimeMs =
        existing?.serverStartTimeMs && existing.serverStartTimeMs > 0
          ? existing.serverStartTimeMs
          : serverNow;

      const devId = getOrCreateDeviceId();
      const hariTanggal = `${(targetExam.dayName || '').toUpperCase()}${targetExam.dayName ? ', ' : ''}${formatIndonesianDate(targetExam.examDate).toUpperCase()}`;
      const sessionPayload: ExamSession = {
        id: sessionId,
        examId: targetExam.id,
        examCode: targetExam.examCode || '',
        studentId: selectedRosterId || studentProfile?.id || '',
        studentUid: userAccount.uid,
        studentEmail: userAccount.email,
        studentName: bioNama.trim().toUpperCase(),
        className: bioKelas.trim().toUpperCase(),
        subjectName: targetExam.subjectName,
        teacherName: targetExam.teacherName,
        biodataVerified: true,
        biodataSnapshot: {
          namaLengkap: bioNama.trim().toUpperCase(),
          kelas: bioKelas.trim().toUpperCase(),
          mataPelajaran: targetExam.subjectName.toUpperCase(),
          hariTanggal,
        },
        qrVerified: true,
        cameraStatus: cameraStream ? 'AKTIF' : targetExam.cameraMode === 'NONE' ? 'TIDAK_AKTIF' : 'DITOLAK',
        cameraConsent,
        initialPhotoUrl: capturedPhoto ? 'TERSIMPAN' : '',
        deviceId: devId,
        ipAddress: '',
        status: existing?.status === 'PERLU_PEMERIKSAAN' ? 'PERLU_PEMERIKSAAN' : 'SEDANG_MENGERJAKAN',
        recoveryState: existing ? 'LOGIN_ULANG' : 'NORMAL',
        questionOrder,
        optionOrders,
        answeredCount: existing?.answeredCount || 0,
        unansweredCount: existing?.unansweredCount ?? questions.length,
        totalQuestions: questions.length,
        warningCount: existing?.warningCount || 0,
        serverStartTimeMs: startTimeMs,
        extraMinutes: existing?.extraMinutes || 0,
        startedAt: existing?.startedAt || new Date(startTimeMs).toISOString(),
        finishedAt: '',
        lastHeartbeatAt: new Date(serverNow).toISOString(),
        answerVersion: existing?.answerVersion || 0,
        resumeApprovedBy: existing?.resumeApprovedBy || '',
        createdAt: existing?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const { id: _ignoreId, ...toWrite } = sessionPayload;
      if (existing) {
        await updateDoc(doc(db, 'exam_sessions', sessionId), {
          studentId: toWrite.studentId,
          studentName: toWrite.studentName,
          className: toWrite.className,
          biodataVerified: toWrite.biodataVerified,
          biodataSnapshot: toWrite.biodataSnapshot,
          qrVerified: toWrite.qrVerified,
          cameraStatus: toWrite.cameraStatus,
          cameraConsent: toWrite.cameraConsent,
          initialPhotoUrl: toWrite.initialPhotoUrl,
          deviceId: toWrite.deviceId,
          ipAddress: toWrite.ipAddress,
          status: toWrite.status,
          recoveryState: toWrite.recoveryState,
          questionOrder: toWrite.questionOrder,
          optionOrders: toWrite.optionOrders,
          answeredCount: toWrite.answeredCount,
          unansweredCount: toWrite.unansweredCount,
          totalQuestions: toWrite.totalQuestions,
          warningCount: toWrite.warningCount,
          serverStartTimeMs: toWrite.serverStartTimeMs,
          startedAt: toWrite.startedAt,
          finishedAt: toWrite.finishedAt,
          lastHeartbeatAt: toWrite.lastHeartbeatAt,
          answerVersion: toWrite.answerVersion,
          updatedAt: toWrite.updatedAt,
        });
      } else {
        await setDoc(doc(db, 'exam_sessions', sessionId), toWrite);
      }

      if (targetExam.cameraMode !== 'NONE') {
        await setDoc(
          doc(db, 'camera_permissions', `perm_${sessionId}`),
          {
            studentUid: userAccount.uid,
            sessionId,
            granted: Boolean(cameraStream),
            policyAccepted: cameraConsent,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        if (capturedPhoto) {
          await setDoc(doc(db, 'camera_records', makeSafeId('cam')), {
            studentUid: userAccount.uid,
            studentName: bioNama.trim().toUpperCase(),
            sessionId,
            examId: targetExam.id,
            photoData: capturedPhoto,
            capturedAt: new Date().toISOString(),
          });
        }
      }

      const ansSnap = await getDocs(
        query(collection(db, 'exam_sessions', sessionId, 'answers'), where('studentUid', '==', userAccount.uid))
      );
      const savedMap: Record<string, StudentAnswer> = {};
      ansSnap.docs.forEach((d) => {
        savedMap[d.id] = d.data() as StudentAnswer;
      });

      try {
        const localRaw = localStorage.getItem(`cbt_queue_${sessionId}`);
        if (localRaw) {
          const localMap = JSON.parse(localRaw) as Record<string, StudentAnswer>;
          Object.entries(localMap).forEach(([qId, lAns]) => {
            if (!savedMap[qId] || lAns.version > savedMap[qId].version) {
              savedMap[qId] = lAns;
            }
          });
        }
      } catch {
        // ignore
      }

      if (targetExam.cameraMode !== 'CONTINUOUS') {
        stopCameraStream();
      }

      setSelectedExam(targetExam);
      setActiveSession(sessionPayload);
      setActiveQuestions(questions);
      setInitialAnswers(savedMap);
      setStep('RUNNING');
    } catch (err) {
      console.error(err);
      setScanError('Gagal memulai sesi ujian. Silakan periksa koneksi dan coba lagi.');
    } finally {
      setStartingExam(false);
    }
  };

  if (settings.maintenanceMode) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#071326] flex flex-col">
        <KopSekolah settings={settings} variant="exam" />
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white dark:bg-[#0F2342] border border-orange-200 dark:border-orange-800 rounded-2xl p-6 text-center space-y-4">
            <AlertCircle className="w-10 h-10 text-[#F97316] mx-auto" />
            <h2 className="text-lg font-bold text-[#0C1F3F] dark:text-white">Sistem Dalam Pemeliharaan</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Administrator sedang melakukan pemeliharaan sistem. Silakan tunggu pengumuman pengawas untuk masuk kembali.
            </p>
            <button
              type="button"
              onClick={onLogout}
              className="px-4 py-2 bg-[#0C1F3F] text-white text-sm font-semibold rounded-xl"
            >
              Keluar
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (step === 'RUNNING' && selectedExam && activeSession) {
    return (
      <StudentExamRunner
        settings={settings}
        exam={selectedExam}
        session={activeSession}
        questions={activeQuestions}
        initialAnswers={initialAnswers}
        serverOffsetMs={serverOffsetMs}
        cameraStream={selectedExam.cameraMode === 'CONTINUOUS' ? cameraStream : null}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onFinished={() => {
          stopCameraStream();
          setStep('COMPLETED');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#071326] text-slate-900 dark:text-slate-100 flex flex-col">
      <KopSekolah settings={settings} variant="exam" />

      <header className="bg-white dark:bg-[#0C1F3F] border-b border-slate-200 dark:border-blue-900 px-4 sm:px-6 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#0C1F3F] dark:text-white truncate">
              {bioNama || studentProfile?.fullName || userAccount.displayName}
            </p>
            <p className="text-xs text-slate-500 dark:text-blue-200 truncate">
              {userAccount.email} · Kelas {bioKelas || studentProfile?.className || 'Pilih Kelas'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle theme={theme} onToggle={onToggleTheme} compact />
            <button
              type="button"
              onClick={() => {
                stopCameraStream();
                onLogout();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 dark:border-blue-700 hover:bg-slate-100 dark:hover:bg-blue-900/50 text-slate-700 dark:text-white text-xs font-semibold rounded-xl shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {step === 'COMPLETED' && (
          <div className="bg-white dark:bg-[#0F2342] border border-emerald-200 dark:border-emerald-800 rounded-2xl p-6 sm:p-8 text-center space-y-4">
            <div className="w-14 h-14 rounded-full bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h2 className="text-xl font-extrabold text-[#0C1F3F] dark:text-white">Ujian Berhasil Dikirim</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
              Seluruh jawaban Anda untuk mata pelajaran <span className="font-semibold">{selectedExam?.subjectName}</span> telah dikunci dan tersimpan aman di server sekolah.
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedExam(null);
                setStep('DASHBOARD');
              }}
              className="px-5 py-2.5 bg-[#0057FF] hover:bg-blue-700 text-white text-sm font-semibold rounded-xl"
            >
              Kembali ke Dashboard Siswa
            </button>
          </div>
        )}

        {step === 'DASHBOARD' && (
          <>
            <div className="bg-white dark:bg-[#0F2342] border border-blue-100 dark:border-blue-800 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-lg sm:text-xl font-bold text-[#0C1F3F] dark:text-white">
                  Portal Peserta Ujian SAS {settings.academicYear}
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-blue-200 mt-1">
                  Hanya ujian berstatus <span className="font-semibold text-[#0057FF] dark:text-orange-400">DIPOSTING / BERLANGSUNG</span> yang ditampilkan di bawah ini.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep('SCAN_QR')}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 bg-[#0057FF] hover:bg-blue-700 text-white text-sm font-semibold rounded-xl shrink-0"
              >
                <QrCode className="w-4 h-4" />
                Scan QR Code Ujian
              </button>
            </div>

            {/* Form Ringkas Identitas & Token Login (Nama & Kelas Dropdown dari Database + Mapel + Token) */}
            <section className="bg-white dark:bg-[#0F2342] border border-blue-100 dark:border-blue-800 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 text-[#0057FF] dark:text-orange-400">
                <KeyRound className="w-5 h-5" />
                <h2 className="text-base font-bold text-[#0C1F3F] dark:text-white">
                  Masuk Ujian Cepat (Pilih Nama, Kelas, Mapel & Token Login)
                </h2>
              </div>

              {scanError && (
                <div className="bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 rounded-xl p-3 text-xs text-red-800 dark:text-red-200">
                  {scanError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-blue-100 mb-1">
                    1. Kelas (Daftar Tersimpan)
                  </label>
                  <select
                    value={bioKelas}
                    onChange={(e) => {
                      const nextClass = e.target.value;
                      setBioKelas(nextClass);
                      setBioNama('');
                      setSelectedRosterId('');
                      setBioExamId('');
                    }}
                    className="w-full px-3 py-2.5 text-xs sm:text-sm font-semibold bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl"
                  >
                    <option value="">-- Pilih Kelas --</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.name.toUpperCase()}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-blue-100 mb-1">
                    2. Nama Siswa (Daftar Tersimpan)
                  </label>
                  <select
                    value={selectedRosterId || bioNama}
                    onChange={(e) => {
                      const chosen = studentRoster.find(
                        (s) => s.id === e.target.value || s.fullName === e.target.value
                      );
                      if (chosen) {
                        setSelectedRosterId(chosen.id);
                        setBioNama(chosen.fullName.toUpperCase());
                        if (!bioKelas) setBioKelas(chosen.className.toUpperCase());
                      } else {
                        setSelectedRosterId('');
                        setBioNama(e.target.value);
                      }
                    }}
                    className="w-full px-3 py-2.5 text-xs sm:text-sm font-semibold bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl"
                  >
                    <option value="">-- Pilih Nama Anda --</option>
                    {filteredRosterNames.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.fullName} ({s.className})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-blue-100 mb-1">
                    3. Mata Pelajaran Diposting
                  </label>
                  <select
                    value={bioExamId}
                    onChange={(e) => {
                      const ex = exams.find((item) => item.id === e.target.value);
                      setBioExamId(e.target.value);
                      setSelectedExam(ex || null);
                    }}
                    className="w-full px-3 py-2.5 text-xs sm:text-sm font-semibold bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl"
                  >
                    <option value="">-- Pilih Mapel --</option>
                    {visiblePostedExams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.subjectName} ({ex.className})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-blue-100 mb-1">
                    4. Token Login Mapel
                  </label>
                  <input
                    type="text"
                    value={bioToken}
                    onChange={(e) => setBioToken(e.target.value.toUpperCase())}
                    placeholder="CONTOH: SAS-XXXXX"
                    className="w-full px-3 py-2.5 text-xs sm:text-sm font-mono font-bold uppercase bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-[11px] text-slate-500 dark:text-blue-200">
                  {studentRoster.length === 0
                    ? 'Menunggu daftar nama siswa dari administrator...'
                    : `${filteredRosterNames.length} nama siswa tersedia · Token diperoleh dari QR Code atau pengawas ruang.`}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setScanError('');
                    if (!bioKelas || !bioNama) {
                      setScanError('Silakan pilih Kelas dan Nama Lengkap Anda terlebih dahulu dari daftar.');
                      return;
                    }
                    if (!chosenExamForForm) {
                      setScanError('Silakan pilih Mata Pelajaran yang sudah diposting.');
                      return;
                    }
                    if (!isTokenMatch) {
                      setScanError(`Token Login tidak sesuai untuk ${chosenExamForForm.subjectName} (${chosenExamForForm.className}).`);
                      return;
                    }
                    const existingSess = mySessions.find((s) => s.examId === chosenExamForForm.id);
                    if (existingSess && existingSess.status === 'SELESAI') {
                      setScanError('Anda sudah menyelesaikan ujian ini.');
                      return;
                    }
                    setSelectedExam(chosenExamForForm);
                    setBioConfirmed(true);
                    setStep('BIODATA');
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#F97316] hover:bg-orange-600 text-white text-xs sm:text-sm font-bold rounded-xl"
                >
                  <Play className="w-4 h-4" />
                  Masuk Ujian dengan Token
                </button>
              </div>
            </section>

            {/* Daftar Ujian Diposting */}
            <section className="space-y-3">
              <h2 className="text-base font-bold text-[#0C1F3F] dark:text-white">
                Daftar Ujian Diposting ({visiblePostedExams.length})
              </h2>
              {visiblePostedExams.length === 0 ? (
                <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl p-6 text-sm text-slate-500 dark:text-slate-300">
                  Belum ada ujian atau mata pelajaran yang berstatus Diposting / Sedang Berlangsung.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {visiblePostedExams.map((ex) => {
                    const sess = mySessions.find((s) => s.examId === ex.id);
                    const isFinished = sess?.status === 'SELESAI';
                    const isResume = sess && !isFinished;
                    return (
                      <div
                        key={ex.id}
                        className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl p-5 space-y-3"
                      >
                        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-blue-200">
                          <span className="font-bold text-[#0057FF] dark:text-blue-400">Kelas {ex.className}</span>
                          <span className="font-semibold text-[#F97316]">{ex.status}</span>
                        </div>
                        <div>
                          <h3 className="text-base font-bold text-[#0C1F3F] dark:text-white">{ex.subjectName}</h3>
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                            {formatIndonesianDate(ex.examDate)} · {ex.startTime} - {ex.endTime} WITA · {ex.durationMinutes} menit
                          </p>
                          <p className="text-xs text-slate-500 dark:text-blue-200 mt-0.5">Guru: {ex.teacherName}</p>
                        </div>
                        <div className="pt-2 flex items-center justify-between gap-2">
                          <span className="text-xs font-mono-tabular text-slate-500 dark:text-blue-300">
                            Token: {ex.examCode || '-'}
                          </span>
                          {isFinished ? (
                            <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">Sudah Selesai</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void verifyAndSelectExam(ex.examCode || ex.id)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0C1F3F] dark:bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-semibold rounded-xl"
                            >
                              {isResume ? (
                                <>
                                  <RefreshCw className="w-3.5 h-3.5" />
                                  Lanjutkan Sesi
                                </>
                              ) : (
                                <>
                                  <Play className="w-3.5 h-3.5" />
                                  Pilih Ujian
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Riwayat Nilai Siswa */}
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <Award className="w-5 h-5 text-[#F97316]" />
                <h2 className="text-base font-bold text-[#0C1F3F] dark:text-white">Riwayat Nilai Ujian</h2>
              </div>
              <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl overflow-hidden">
                {myResults.length === 0 ? (
                  <div className="p-6 text-sm text-slate-500 dark:text-slate-300">
                    Belum ada hasil ujian yang dinilai.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-blue-50/60 dark:bg-[#0C1F3F] border-b border-slate-200 dark:border-blue-900 text-xs font-semibold text-[#0C1F3F] dark:text-blue-200">
                          <th className="py-3 px-4">Mata Pelajaran</th>
                          <th className="py-3 px-4">Kelas</th>
                          <th className="py-3 px-4 text-right">Benar / Salah / Kosong</th>
                          <th className="py-3 px-4 text-right">Nilai Akhir</th>
                          <th className="py-3 px-4">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60">
                        {myResults.map((res) => (
                          <tr key={res.id}>
                            <td className="py-3 px-4 font-semibold text-[#0C1F3F] dark:text-white">{res.subjectName}</td>
                            <td className="py-3 px-4 text-slate-700 dark:text-slate-200">{res.className}</td>
                            <td className="py-3 px-4 text-right font-mono-tabular text-slate-700 dark:text-blue-200">
                              {res.correctCount ?? 0} / {res.wrongCount ?? 0} / {res.emptyCount ?? 0}
                            </td>
                            <td className="py-3 px-4 text-right font-mono-tabular font-bold text-[#0057FF] dark:text-orange-400">
                              {res.finalScore.toFixed(1)}
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                              {res.gradingStatus === 'FINAL_TERKUNCI' ? 'Final' : 'Diproses'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        {step === 'SCAN_QR' && (
          <div className="max-w-lg mx-auto bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-800 rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#0C1F3F] dark:text-white">Scan QR Code Ujian</h2>
              <button
                type="button"
                onClick={() => {
                  if (qrScannerRef.current) void qrScannerRef.current.stop().catch(() => {});
                  setIsScanning(false);
                  setStep('DASHBOARD');
                }}
                className="text-xs font-semibold text-[#0057FF] dark:text-orange-400 hover:underline"
              >
                Kembali
              </button>
            </div>

            {scanError && (
              <div className="bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 rounded-xl p-3 text-xs text-red-800 dark:text-red-200">
                {scanError}
              </div>
            )}

            <div className="space-y-3">
              <div
                id="cbt-qr-reader"
                className="w-full min-h-[220px] bg-slate-900 rounded-xl overflow-hidden flex items-center justify-center text-xs text-slate-400"
              >
                {!isScanning && 'Tekan tombol di bawah untuk mengaktifkan kamera pemindai QR'}
              </div>

              <button
                type="button"
                onClick={() => void startQrScanner()}
                className="w-full py-2.5 bg-[#0057FF] hover:bg-blue-700 text-white text-sm font-semibold rounded-xl flex items-center justify-center gap-2"
              >
                <QrCode className="w-4 h-4" />
                {isScanning ? 'Kamera Pemindai Aktif...' : 'Aktifkan Kamera Scan QR'}
              </button>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-blue-900 space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-blue-100">
                Atau Masukkan Token Ujian dari Pengawas:
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value.toUpperCase())}
                  placeholder="CONTOH: SAS-MTK7A"
                  className="flex-1 px-3 py-2 text-sm uppercase font-mono bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl"
                />
                <button
                  type="button"
                  onClick={() => void verifyAndSelectExam(manualCode)}
                  className="px-4 py-2 bg-[#F97316] hover:bg-orange-600 text-white text-sm font-semibold rounded-xl"
                >
                  Verifikasi
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 'BIODATA' && (selectedExam || chosenExamForForm) && (
          <div className="max-w-lg mx-auto bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-800 rounded-2xl p-6 space-y-5">
            <div className="flex items-center gap-2 text-[#0057FF] dark:text-orange-400">
              <ClipboardCheck className="w-5 h-5" />
              <h2 className="text-lg font-bold text-[#0C1F3F] dark:text-white">
                Verifikasi Peserta & Token Ujian
              </h2>
            </div>

            <p className="text-xs text-slate-600 dark:text-blue-200">
              Pilih Kelas dan Nama Anda sesuai daftar siswa terdaftar, lalu pastikan Mata Pelajaran dan Token Login sudah sesuai.
            </p>

            <div className="space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-blue-100 mb-1">1. KELAS *</label>
                <select
                  value={bioKelas}
                  onChange={(e) => {
                    setBioKelas(e.target.value);
                    setBioNama('');
                    setSelectedRosterId('');
                  }}
                  className="w-full px-3 py-2.5 text-sm font-semibold bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl"
                >
                  <option value="">-- Pilih Kelas --</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.name.toUpperCase()}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {chosenExamForForm && !isClassMatchForExam && bioKelas && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    Ujian ini khusus untuk kelas {chosenExamForForm.className}.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-blue-100 mb-1">2. NAMA LENGKAP *</label>
                <select
                  value={selectedRosterId || bioNama}
                  onChange={(e) => {
                    const chosen = studentRoster.find(
                      (s) => s.id === e.target.value || s.fullName === e.target.value
                    );
                    if (chosen) {
                      setSelectedRosterId(chosen.id);
                      setBioNama(chosen.fullName.toUpperCase());
                    } else {
                      setSelectedRosterId('');
                      setBioNama(e.target.value);
                    }
                  }}
                  className="w-full px-3 py-2.5 text-sm font-semibold bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl"
                >
                  <option value="">-- Pilih Nama Peserta --</option>
                  {filteredRosterNames.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName} ({s.className})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-blue-100 mb-1">3. MATA PELAJARAN *</label>
                <select
                  value={chosenExamForForm?.id || ''}
                  onChange={(e) => {
                    const ex = exams.find((x) => x.id === e.target.value);
                    setBioExamId(e.target.value);
                    setSelectedExam(ex || null);
                  }}
                  className="w-full px-3 py-2.5 text-sm font-semibold bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl"
                >
                  {visiblePostedExams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.subjectName} · Kelas {ex.className}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-blue-100 mb-1">4. TOKEN LOGIN UJIAN *</label>
                <input
                  type="text"
                  value={bioToken}
                  onChange={(e) => setBioToken(e.target.value.toUpperCase())}
                  placeholder="MASUKKAN TOKEN UJIAN"
                  className="w-full px-3 py-2.5 text-sm uppercase font-mono font-bold bg-white dark:bg-[#071326] text-slate-900 dark:text-white border border-slate-300 dark:border-blue-800 rounded-xl"
                />
                {!isTokenMatch && bioToken && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    Token tidak cocok dengan ujian yang dipilih.
                  </p>
                )}
              </div>
            </div>

            {!bioConfirmed ? (
              <div className="flex items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStep('DASHBOARD')}
                  className="px-4 py-2.5 bg-slate-100 dark:bg-blue-950 text-slate-700 dark:text-blue-200 text-xs sm:text-sm font-semibold rounded-xl"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={!isBiodataValid}
                  onClick={() => setBioConfirmed(true)}
                  className="px-5 py-2.5 bg-[#0057FF] hover:bg-blue-700 disabled:opacity-40 text-white text-xs sm:text-sm font-bold rounded-xl"
                >
                  LANJUTKAN UJIAN
                </button>
              </div>
            ) : (
              <div className="bg-blue-50 dark:bg-[#071326] border border-blue-200 dark:border-blue-800 rounded-xl p-4 space-y-3">
                <p className="text-xs font-bold text-[#0C1F3F] dark:text-orange-400">KONFIRMASI IDENTITAS PESERTA</p>
                <div className="text-xs text-blue-950 dark:text-slate-200 space-y-1">
                  <p>NAMA: <span className="font-bold">{bioNama}</span></p>
                  <p>KELAS: <span className="font-bold">{bioKelas}</span></p>
                  <p>MAPEL: <span className="font-bold">{chosenExamForForm?.subjectName}</span></p>
                  <p>TOKEN: <span className="font-bold font-mono">{bioToken}</span></p>
                  <p>DURASI: <span className="font-bold">{chosenExamForForm?.durationMinutes} MENIT</span></p>
                </div>
                {chosenExamForForm?.instructions && (
                  <p className="text-xs text-slate-700 dark:text-slate-300 bg-white dark:bg-[#0F2342] border border-blue-100 dark:border-blue-800 rounded-lg p-2.5">
                    Petunjuk: {chosenExamForForm.instructions}
                  </p>
                )}
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setBioConfirmed(false)}
                    className="px-3 py-2 text-xs font-semibold text-slate-700 dark:text-blue-200"
                  >
                    Ubah Pilihan
                  </button>
                  <button
                    type="button"
                    disabled={startingExam}
                    onClick={() => {
                      if (chosenExamForForm?.cameraMode === 'NONE') {
                        void handleLaunchExam();
                      } else {
                        setStep('CONFIRM_CAMERA');
                      }
                    }}
                    className="px-4 py-2 bg-[#F97316] hover:bg-orange-600 text-white text-xs font-bold rounded-xl"
                  >
                    {chosenExamForForm?.cameraMode === 'NONE' ? 'MULAI UJIAN' : 'AKTIVASI KAMERA'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {step === 'CONFIRM_CAMERA' && (selectedExam || chosenExamForForm) && (
          <div className="max-w-lg mx-auto bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#0057FF] dark:text-orange-400">
              <Camera className="w-5 h-5" />
              <h2 className="text-lg font-bold text-[#0C1F3F] dark:text-white">Aktivasi & Dokumentasi Kamera</h2>
            </div>

            <div className="bg-slate-50 dark:bg-[#071326] border border-slate-200 dark:border-blue-900 rounded-xl p-3.5 text-xs text-slate-700 dark:text-slate-300 space-y-2">
              <p className="font-bold text-[#0C1F3F] dark:text-white">Pemberitahuan Privasi & Kebijakan Sekolah</p>
              <p>{settings.cameraPrivacyNotice}</p>
              <p className="text-slate-500 dark:text-blue-200">
                Masa penyimpanan dokumentasi: {settings.cameraRetentionDays} hari · Akses terbatas hanya untuk pengawas & administrator.
              </p>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={cameraConsent}
                onChange={(e) => setCameraConsent(e.target.checked)}
                className="mt-0.5 rounded border-slate-300"
              />
              <span>
                Saya menyetujui aktivasi kamera untuk verifikasi kehadiran dan dokumentasi awal ujian sesuai kebijakan SMP Negeri 41 Bulukumba.
              </span>
            </label>

            {cameraError && (
              <div className="bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 rounded-xl p-3 text-xs text-red-700 dark:text-red-200">
                {cameraError}
              </div>
            )}

            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!cameraConsent}
                  onClick={() => void startCameraPreview(facingMode)}
                  className="px-4 py-2 bg-[#0057FF] hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" />
                  Buka Pratinjau Kamera
                </button>
                <button
                  type="button"
                  disabled={!cameraConsent}
                  onClick={() => {
                    const next = facingMode === 'user' ? 'environment' : 'user';
                    setFacingMode(next);
                    if (cameraStream) void startCameraPreview(next);
                  }}
                  className="px-3 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 disabled:opacity-40 text-slate-800 dark:text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5"
                >
                  <SwitchCamera className="w-4 h-4" />
                  {facingMode === 'user' ? 'Kamera Depan' : 'Kamera Belakang'}
                </button>
                {cameraStream && (
                  <button
                    type="button"
                    onClick={captureInitialPhoto}
                    className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl"
                  >
                    Ambil Foto Verifikasi Awal
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <video
                  ref={videoPreviewRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-40 bg-slate-900 rounded-xl object-cover"
                />
                {capturedPhoto ? (
                  <img
                    src={capturedPhoto}
                    alt="Foto verifikasi awal peserta"
                    referrerPolicy="no-referrer"
                    className="w-full h-40 rounded-xl object-cover border border-emerald-400"
                  />
                ) : (
                  <div className="w-full h-40 rounded-xl border border-dashed border-slate-300 dark:border-blue-800 flex items-center justify-center text-xs text-slate-400 p-4 text-center">
                    Foto verifikasi awal akan tampil di sini setelah diambil
                  </div>
                )}
              </div>
            </div>

            <div className="pt-2 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setStep('BIODATA');
                }}
                className="px-4 py-2.5 bg-slate-100 dark:bg-blue-950 text-slate-700 dark:text-blue-200 text-xs font-semibold rounded-xl"
              >
                Kembali
              </button>
              <button
                type="button"
                disabled={startingExam || ((selectedExam || chosenExamForForm)?.cameraMode === 'INITIAL_PHOTO' && !capturedPhoto && !cameraError)}
                onClick={() => void handleLaunchExam()}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#F97316] hover:bg-orange-600 disabled:opacity-40 text-white text-xs sm:text-sm font-bold rounded-xl"
              >
                <ShieldCheck className="w-4 h-4" />
                {startingExam ? 'Menyiapkan Soal...' : 'MULAI UJIAN SEKARANG'}
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
