import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  updateDoc,
} from 'firebase/firestore';
import {
  BellRing,
  Camera,
  CheckCircle2,
  Clock,
  Laptop,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  StopCircle,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { auth, db } from '../../lib/firebase';
import { logAudit } from '../../services/cbtDb';
import { formatDurationTimer, playWarningAlarmSound } from '../../utils/cbtHelpers';
import type {
  DeviceSession,
  Exam,
  ExamSession,
  SchoolClass,
  Student,
  UserAccount,
  ViolationLog,
} from '../../types/cbt';

interface MonitoringPanelProps {
  initialTab?: 'login' | 'progress' | 'timer' | 'camera' | 'violations';
  exams: Exam[];
  classes: SchoolClass[];
  students: Student[];
  sessions: ExamSession[];
  violations: ViolationLog[];
  userAccount: UserAccount;
}

export function MonitoringPanel({
  initialTab = 'progress',
  exams,
  classes,
  students,
  sessions,
  violations,
  userAccount,
}: MonitoringPanelProps) {
  const [tab, setTab] = useState<'login' | 'progress' | 'timer' | 'camera' | 'violations'>(initialTab);
  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState('SEMUA');
  const [filterSubject, setFilterSubject] = useState('SEMUA');
  const [filterStatus, setFilterStatus] = useState('SEMUA');
  const [page, setPage] = useState(1);
  const [alarmEnabled, setAlarmEnabled] = useState(true);
  const [deviceSessions, setDeviceSessions] = useState<DeviceSession[]>([]);
  const [cameraRecords, setCameraRecords] = useState<Array<{ id: string; studentName: string; examId: string; photoData: string; capturedAt: string }>>([]);
  const [nowMs, setNowMs] = useState(Date.now());
  const [actionMsg, setActionMsg] = useState('');
  const prevViolationCountRef = useRef(violations.length);

  const pageSize = 25;

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (violations.length > prevViolationCountRef.current && alarmEnabled) {
      playWarningAlarmSound();
    }
    prevViolationCountRef.current = violations.length;
  }, [violations.length, alarmEnabled]);

  useEffect(() => {
    if (!auth.currentUser) {
      setDeviceSessions([]);
      setCameraRecords([]);
      return;
    }
    const unsubDev = onSnapshot(
      collection(db, 'device_sessions'),
      (snap) => {
        setDeviceSessions(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DeviceSession, 'id'>) })));
      },
      (err) => console.warn('Device sessions listener:', err.message)
    );
    const unsubCam = onSnapshot(
      collection(db, 'camera_records'),
      (snap) => {
        setCameraRecords(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as { studentName: string; examId: string; photoData: string; capturedAt: string }) }))
            .sort((a, b) => (b.capturedAt || '').localeCompare(a.capturedAt || ''))
        );
      },
      (err) => console.warn('Camera records listener:', err.message)
    );
    return () => {
      unsubDev();
      unsubCam();
    };
  }, [userAccount.uid]);

  // Gabungkan daftar siswa + sesi ujian agar siswa BELUM LOGIN juga terlihat
  const monitoringRows = useMemo(() => {
    const sessByEmail = new Map<string, ExamSession>();
    const sessByNameClass = new Map<string, ExamSession>();
    sessions.forEach((s) => {
      const emailKey = (s.studentEmail || '').toLowerCase();
      if (emailKey) {
        const existing = sessByEmail.get(emailKey);
        if (!existing || (s.updatedAt || '') > (existing.updatedAt || '')) {
          sessByEmail.set(emailKey, s);
        }
      }
      const nameKey = `${(s.studentName || '').toLowerCase()}__${(s.className || '').toLowerCase()}`;
      const existingByName = sessByNameClass.get(nameKey);
      if (!existingByName || (s.updatedAt || '') > (existingByName.updatedAt || '')) {
        sessByNameClass.set(nameKey, s);
      }
    });

    const rowsFromSessions = sessions.map((s) => ({
      key: s.id,
      name: s.studentName,
      className: s.className,
      email: s.studentEmail || '-',
      subjectName: s.subjectName,
      loginStatus: 'SUDAH LOGIN',
      qrStatus: s.qrVerified ? 'TERVERIFIKASI' : 'BELUM',
      cameraStatus: s.cameraStatus || 'TIDAK_AKTIF',
      answered: s.answeredCount || 0,
      unanswered: s.unansweredCount ?? Math.max(0, (s.totalQuestions || 0) - (s.answeredCount || 0)),
      total: s.totalQuestions || 0,
      status: s.status,
      warningCount: s.warningCount || 0,
      startedAt: s.startedAt || '',
      finishedAt: s.finishedAt || '',
      session: s,
    }));

    const unloggedRows = students
      .filter((st) => {
        const stEmail = (st.email || '').toLowerCase();
        const stNameKey = `${(st.fullName || '').toLowerCase()}__${(st.className || '').toLowerCase()}`;
        return !(stEmail && sessByEmail.has(stEmail)) && !sessByNameClass.has(stNameKey);
      })
      .map((st) => ({
        key: `un_${st.id}`,
        name: st.fullName,
        className: st.className,
        email: st.email || '-',
        subjectName: '-',
        loginStatus: 'BELUM LOGIN',
        qrStatus: 'BELUM',
        cameraStatus: 'TIDAK_AKTIF',
        answered: 0,
        unanswered: 0,
        total: 0,
        status: 'BELUM_LOGIN' as const,
        warningCount: 0,
        startedAt: '',
        finishedAt: '',
        session: null as ExamSession | null,
      }));

    return [...rowsFromSessions, ...unloggedRows].filter((r) => {
      if (filterClass !== 'SEMUA' && r.className !== filterClass) return false;
      if (filterSubject !== 'SEMUA' && r.subjectName !== filterSubject) return false;
      if (filterStatus !== 'SEMUA' && r.status !== filterStatus) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (!r.name.toLowerCase().includes(q) && !r.email.toLowerCase().includes(q) && !r.className.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [sessions, students, filterClass, filterSubject, filterStatus, search]);

  const totalPages = Math.max(1, Math.ceil(monitoringRows.length / pageSize));
  const pagedRows = monitoringRows.slice((page - 1) * pageSize, page * pageSize);

  const uniqueSubjects = Array.from(new Set(exams.map((e) => e.subjectName)));

  const handleApproveResume = async (sess: ExamSession) => {
    if (!auth.currentUser) {
      setActionMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk mengelola sesi ujian.');
      return;
    }
    try {
      await updateDoc(doc(db, 'exam_sessions', sess.id), {
        status: 'SEDANG_MENGERJAKAN',
        recoveryState: 'LOGIN_ULANG',
        resumeApprovedBy: userAccount.email,
        updatedAt: new Date().toISOString(),
      });
      await logAudit(userAccount.uid, userAccount.email, userAccount.role, 'IZIN_MELANJUTKAN_UJIAN', sess.studentName, sess.subjectName);
      setActionMsg(`Izin melanjutkan ujian diberikan kepada ${sess.studentName}.`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Gagal memperbarui izin sesi ujian.');
    }
  };

  const handleExtendMinutes = async (sess: ExamSession, mins: number) => {
    if (!auth.currentUser) {
      setActionMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk memperpanjang waktu siswa.');
      return;
    }
    try {
      await updateDoc(doc(db, 'exam_sessions', sess.id), {
        extraMinutes: (sess.extraMinutes || 0) + mins,
        updatedAt: new Date().toISOString(),
      });
      await logAudit(userAccount.uid, userAccount.email, userAccount.role, 'PERPANJANG_WAKTU_SISWA', sess.studentName, `+${mins} menit`);
      setActionMsg(`Waktu ${sess.studentName} diperpanjang +${mins} menit.`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Gagal memperpanjang waktu ujian.');
    }
  };

  const handleStopSession = async (sess: ExamSession) => {
    if (!auth.currentUser) {
      setActionMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk menghentikan sesi ujian.');
      return;
    }
    try {
      await updateDoc(doc(db, 'exam_sessions', sess.id), {
        status: 'SELESAI',
        recoveryState: 'UJIAN_SELESAI',
        finishedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      await logAudit(userAccount.uid, userAccount.email, userAccount.role, 'HENTIKAN_SESI_UJIAN', sess.studentName, sess.subjectName);
      setActionMsg(`Sesi ujian ${sess.studentName} telah dihentikan.`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Gagal menghentikan sesi ujian.');
    }
  };

  const handleResetTechnicalSession = async (sess: ExamSession) => {
    if (!auth.currentUser) {
      setActionMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk membuka sesi gangguan teknis.');
      return;
    }
    try {
      await updateDoc(doc(db, 'exam_sessions', sess.id), {
        status: 'SEDANG_MENGERJAKAN',
        recoveryState: 'GANGGUAN_TEKNIS',
        finishedAt: '',
        resumeApprovedBy: userAccount.email,
        updatedAt: new Date().toISOString(),
      });
      await logAudit(userAccount.uid, userAccount.email, userAccount.role, 'RESET_GANGGUAN_TEKNIS', sess.studentName, 'Izin lanjut ujian dibuka kembali');
      setActionMsg(`Izin gangguan teknis dibuka kembali untuk ${sess.studentName}.`);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Gagal mereset gangguan teknis.');
    }
  };

  const resolveViolation = async (v: ViolationLog, action: 'IZINKAN' | 'HENTIKAN') => {
    if (!auth.currentUser) {
      setActionMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk menindak pelanggaran.');
      return;
    }
    try {
      await updateDoc(doc(db, 'violation_logs', v.id), {
        resolved: true,
        resolutionAction: action,
        resolvedBy: userAccount.email,
      });
      const sess = sessions.find((s) => s.id === v.sessionId);
      if (sess) {
        if (action === 'IZINKAN') {
          await handleApproveResume(sess);
        } else {
          await handleStopSession(sess);
        }
      }
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Gagal memproses tindakan pelanggaran.');
    }
  };

  const getRemainingForSession = (sess: ExamSession | null) => {
    if (!sess || !sess.serverStartTimeMs) return '-';
    if (sess.status === 'SELESAI') return '00:00';
    const ex = exams.find((e) => e.id === sess.examId);
    const totalMs = ((ex?.durationMinutes || 90) + (sess.extraMinutes || 0)) * 60 * 1000;
    const remSec = Math.max(0, Math.floor((sess.serverStartTimeMs + totalMs - nowMs) / 1000));
    return formatDurationTimer(remSec);
  };

  const unresolvedCount = violations.filter((v) => !v.resolved).length;

  const subTabsBar = (
    <div className="space-y-2">
      <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-2 flex flex-wrap gap-2">
        {[
          { id: 'progress' as const, label: 'Pengerjaan Siswa' },
          { id: 'login' as const, label: `Login & Perangkat (${deviceSessions.length})` },
          { id: 'timer' as const, label: 'Timer Server' },
          { id: 'camera' as const, label: `Kamera Pengawas (${cameraRecords.length})` },
          { id: 'violations' as const, label: `Pelanggaran (${unresolvedCount})` },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
              tab === item.id
                ? item.id === 'violations' && unresolvedCount > 0
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'bg-[#0057FF] text-white shadow-sm'
                : 'text-slate-600 dark:text-blue-200 hover:bg-slate-100 dark:hover:bg-blue-950'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {actionMsg && (
        <p className="text-xs font-semibold text-[#0057FF] dark:text-[#FDBA74] px-1">{actionMsg}</p>
      )}
    </div>
  );

  if (tab === 'login') {
    return (
      <div className="space-y-4">
        {subTabsBar}
        <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-950 dark:text-white">Monitoring Login & Perangkat Siswa</h2>
              <p className="text-xs text-slate-600 dark:text-blue-200">
                Deteksi sesi aktif tunggal, identitas perangkat, alamat IP audit, dan peringatan pergantian perangkat.
              </p>
            </div>
            <span className="text-xs font-mono-tabular text-slate-500 dark:text-blue-200">
              {deviceSessions.length} Perangkat Terdaftar
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0A1933] border-b border-slate-200 dark:border-blue-900 text-xs font-semibold text-slate-600 dark:text-blue-200">
                  <th className="py-2.5 px-3">Nama Siswa</th>
                  <th className="py-2.5 px-3">Email</th>
                  <th className="py-2.5 px-3">Perangkat</th>
                  <th className="py-2.5 px-3">ID Perangkat</th>
                  <th className="py-2.5 px-3">IP Audit</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60">
                {deviceSessions.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">{d.studentName || '-'}</td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-blue-200">{d.studentEmail}</td>
                    <td className="py-2.5 px-3 text-slate-700 dark:text-slate-200">
                      <span className="inline-flex items-center gap-1">
                        <Laptop className="w-3.5 h-3.5 text-slate-400" />
                        {d.deviceLabel}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-500 dark:text-blue-300">{d.deviceId}</td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-600 dark:text-blue-200">{d.ipAddress || '-'}</td>
                    <td className="py-2.5 px-3 text-xs font-semibold">
                      {d.deviceMismatchAlert ? (
                        <span className="text-red-600 dark:text-red-400">Pergantian Perangkat</span>
                      ) : d.isActive ? (
                        <span className="text-emerald-700 dark:text-emerald-400">Aktif</span>
                      ) : (
                        <span className="text-slate-500 dark:text-slate-400">Nonaktif</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          if (!auth.currentUser) {
                            setActionMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk mereset kunci perangkat.');
                            return;
                          }
                          try {
                            await updateDoc(doc(db, 'device_sessions', d.id), {
                              isActive: false,
                              deviceMismatchAlert: false,
                            });
                            setActionMsg(`Kunci perangkat ${d.studentName || d.studentEmail} direset.`);
                          } catch (err) {
                            setActionMsg(err instanceof Error ? err.message : 'Gagal mereset kunci perangkat.');
                          }
                        }}
                        className="text-xs font-semibold text-[#0057FF] dark:text-[#FDBA74] hover:underline"
                      >
                        Reset Kunci Perangkat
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

  if (tab === 'camera') {
    return (
      <div className="space-y-4">
        {subTabsBar}
        <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-950 dark:text-white">Monitoring Kamera & Dokumentasi Awal</h2>
            <p className="text-xs text-slate-600 dark:text-blue-200">
              Status izin kamera peserta dan foto verifikasi awal sesi ujian.
            </p>
          </div>
          <span className="text-xs font-mono-tabular text-slate-500 dark:text-blue-200">
            <Camera className="w-4 h-4 inline mr-1" />
            {cameraRecords.length} Dokumentasi
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {cameraRecords.map((rec) => (
            <div key={rec.id} className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl overflow-hidden">
              <img
                src={rec.photoData}
                alt={`Dokumentasi ${rec.studentName}`}
                referrerPolicy="no-referrer"
                className="w-full h-44 object-cover bg-slate-900"
              />
              <div className="p-3 text-xs space-y-0.5">
                <p className="font-bold text-slate-900 dark:text-white truncate">{rec.studentName}</p>
                <p className="text-slate-500 dark:text-blue-200 font-mono-tabular">
                  {rec.capturedAt ? new Date(rec.capturedAt).toLocaleString('id-ID') : '-'}
                </p>
              </div>
            </div>
          ))}
          {cameraRecords.length === 0 && (
            <div className="col-span-full bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-blue-200">
              Belum ada dokumentasi kamera peserta yang tersimpan.
            </div>
          )}
        </div>
      </div>
    );
  }

  if (tab === 'violations') {
    return (
      <div className="space-y-4">
        {subTabsBar}
        <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-red-600" />
              <div>
                <h2 className="text-lg font-bold text-slate-950 dark:text-white">Monitoring Pelanggaran & Anti-Kecurangan</h2>
                <p className="text-xs text-slate-600 dark:text-blue-200">
                  Mencatat keluar layar penuh, perpindahan tab, kehilangan fokus, koneksi terputus, beserta kontrol pengawas.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setAlarmEnabled((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border ${
                alarmEnabled
                  ? 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                  : 'bg-slate-100 dark:bg-blue-950 border-slate-200 dark:border-blue-800 text-slate-600 dark:text-blue-200'
              }`}
            >
              {alarmEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              Alarm Suara: {alarmEnabled ? 'Aktif' : 'Mati'}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0A1933] border-b border-slate-200 dark:border-blue-900 text-xs font-semibold text-slate-600 dark:text-blue-200">
                  <th className="py-2.5 px-3">Waktu</th>
                  <th className="py-2.5 px-3">Nama Siswa</th>
                  <th className="py-2.5 px-3">Kelas</th>
                  <th className="py-2.5 px-3">Mata Pelajaran</th>
                  <th className="py-2.5 px-3">Jenis Pelanggaran</th>
                  <th className="py-2.5 px-3">Peringatan</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Tindakan Pengawas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60">
                {violations.map((v) => (
                  <tr key={v.id}>
                    <td className="py-2.5 px-3 font-mono-tabular text-xs text-slate-500 dark:text-blue-200 whitespace-nowrap">
                      {v.createdAt ? new Date(v.createdAt).toLocaleTimeString('id-ID') : '-'}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">{v.studentName}</td>
                    <td className="py-2.5 px-3 text-slate-700 dark:text-slate-200">{v.className || '-'}</td>
                    <td className="py-2.5 px-3 text-slate-700 dark:text-slate-200">{v.subjectName || '-'}</td>
                    <td className="py-2.5 px-3 text-red-700 dark:text-red-400 font-medium">
                      {v.type === 'KELUAR_LAYAR_PENUH' ? '[Keluar Layar Penuh] ' : ''}
                      {v.description || v.type}
                    </td>
                    <td className="py-2.5 px-3 font-mono-tabular font-bold">Ke-{v.warningLevel}</td>
                    <td className="py-2.5 px-3 text-xs font-semibold">
                      {v.resolved ? (
                        <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Selesai ({v.resolutionAction})
                        </span>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-300 flex items-center gap-1">
                          <BellRing className="w-3.5 h-3.5" />
                          Perlu Pemeriksaan
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                      {!v.resolved && (
                        <>
                          <button
                            type="button"
                            onClick={() => void resolveViolation(v, 'IZINKAN')}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg"
                          >
                            Izinkan Lanjut
                          </button>
                          <button
                            type="button"
                            onClick={() => void resolveViolation(v, 'HENTIKAN')}
                            className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg"
                          >
                            Hentikan Sesi
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
                {violations.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-sm text-slate-500 dark:text-blue-200">
                      Tidak ada aktivitas mencurigakan yang tercatat.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // Default: Monitoring Pengerjaan & Monitoring Timer
  return (
    <div className="space-y-4">
      {subTabsBar}
      <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-950 dark:text-white">
              {tab === 'timer' ? 'Monitoring Timer Ujian Server' : 'Monitoring Pengerjaan Siswa Langsung'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-blue-200">
              Pantau status login, QR Code, kamera, progres soal, sisa waktu server, koneksi, dan pelanggaran.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari nama / kelas..."
                className="pl-9 pr-3 py-2 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
              />
            </div>

            <select
              aria-label="Filter Kelas"
              value={filterClass}
              onChange={(e) => setFilterClass(e.target.value)}
              className="px-2.5 py-2 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
            >
              <option value="SEMUA">Semua Kelas</option>
              {classes.map((c) => (
                <option key={c.id} value={c.name}>{c.name}</option>
              ))}
            </select>

            <select
              aria-label="Filter Mata Pelajaran"
              value={filterSubject}
              onChange={(e) => setFilterSubject(e.target.value)}
              className="px-2.5 py-2 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
            >
              <option value="SEMUA">Semua Mapel</option>
              {uniqueSubjects.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>

            <select
              aria-label="Filter Status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="px-2.5 py-2 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
            >
              <option value="SEMUA">Semua Status</option>
              <option value="BELUM_LOGIN">BELUM LOGIN</option>
              <option value="SUDAH_LOGIN">SUDAH LOGIN</option>
              <option value="MENUNGGU_MULAI">MENUNGGU MULAI</option>
              <option value="SEDANG_MENGERJAKAN">SEDANG MENGERJAKAN</option>
              <option value="TERPUTUS">TERPUTUS</option>
              <option value="PERLU_PEMERIKSAAN">PERLU PEMERIKSAAN</option>
              <option value="SELESAI">SUDAH SELESAI</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#0A1933] border-b border-slate-200 dark:border-blue-900 font-semibold text-slate-600 dark:text-blue-200 whitespace-nowrap">
                <th className="py-2.5 px-2.5">No</th>
                <th className="py-2.5 px-2.5">Nama Lengkap</th>
                <th className="py-2.5 px-2.5">Kelas</th>
                <th className="py-2.5 px-2.5">Mapel</th>
                <th className="py-2.5 px-2.5">Login</th>
                <th className="py-2.5 px-2.5">QR</th>
                <th className="py-2.5 px-2.5">Kamera</th>
                <th className="py-2.5 px-2.5">Progres</th>
                <th className="py-2.5 px-2.5 text-right">Dijawab</th>
                <th className="py-2.5 px-2.5 text-right">Belum</th>
                <th className="py-2.5 px-2.5">Sisa Waktu</th>
                <th className="py-2.5 px-2.5">Koneksi</th>
                <th className="py-2.5 px-2.5">Pelanggaran</th>
                <th className="py-2.5 px-2.5">Mulai / Selesai</th>
                <th className="py-2.5 px-2.5 text-right">Kontrol Pengawas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-blue-900/60">
              {pagedRows.map((row, idx) => {
                const pct = row.total > 0 ? Math.round((row.answered / row.total) * 100) : 0;
                return (
                  <tr key={row.key} className="hover:bg-slate-50/70 dark:hover:bg-blue-950/40 whitespace-nowrap">
                    <td className="py-2.5 px-2.5 font-mono-tabular text-slate-500 dark:text-blue-300">
                      {(page - 1) * pageSize + idx + 1}
                    </td>
                    <td className="py-2.5 px-2.5 font-semibold text-slate-900 dark:text-white">{row.name}</td>
                    <td className="py-2.5 px-2.5">{row.className}</td>
                    <td className="py-2.5 px-2.5">{row.subjectName}</td>
                    <td className="py-2.5 px-2.5">{row.loginStatus}</td>
                    <td className="py-2.5 px-2.5">{row.qrStatus}</td>
                    <td className="py-2.5 px-2.5">{row.cameraStatus}</td>
                    <td className="py-2.5 px-2.5 font-mono-tabular">{pct}%</td>
                    <td className="py-2.5 px-2.5 text-right font-mono-tabular text-emerald-700 dark:text-emerald-400 font-semibold">{row.answered}</td>
                    <td className="py-2.5 px-2.5 text-right font-mono-tabular text-slate-600 dark:text-blue-200">{row.unanswered}</td>
                    <td className="py-2.5 px-2.5 font-mono-tabular font-bold text-[#0057FF] dark:text-[#FDBA74]">
                      {getRemainingForSession(row.session)}
                    </td>
                    <td className="py-2.5 px-2.5 font-semibold">
                      {row.status === 'TERPUTUS' ? (
                        <span className="text-red-600 dark:text-red-400">TERPUTUS</span>
                      ) : row.status === 'BELUM_LOGIN' ? (
                        <span className="text-slate-400">-</span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400">TERHUBUNG</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 font-mono-tabular">
                      {row.warningCount > 0 ? (
                        <span className="text-red-600 dark:text-red-400 font-bold">{row.warningCount}x</span>
                      ) : (
                        '0'
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 font-mono-tabular text-slate-500 dark:text-blue-200">
                      {row.startedAt ? new Date(row.startedAt).toLocaleTimeString('id-ID') : '-'} /{' '}
                      {row.finishedAt ? new Date(row.finishedAt).toLocaleTimeString('id-ID') : '-'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right space-x-1.5">
                      {row.session && (
                        <>
                          {row.status === 'PERLU_PEMERIKSAAN' && (
                            <button
                              type="button"
                              onClick={() => void handleApproveResume(row.session!)}
                              className="px-2 py-1 bg-emerald-600 text-white rounded text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <Play className="w-3 h-3" />
                              Izinkan
                            </button>
                          )}
                          {row.status === 'SELESAI' && (
                            <button
                              type="button"
                              onClick={() => void handleResetTechnicalSession(row.session!)}
                              className="px-2 py-1 bg-amber-600 text-white rounded text-[11px] font-semibold inline-flex items-center gap-1"
                              title="Buka kembali sesi akibat gangguan teknis"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Pemulihan
                            </button>
                          )}
                          {row.status !== 'SELESAI' && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleExtendMinutes(row.session!, 10)}
                                className="px-2 py-1 bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-200 border border-blue-200 dark:border-blue-800 rounded text-[11px] font-semibold inline-flex items-center gap-1"
                              >
                                <Clock className="w-3 h-3" />
                                +10m
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleStopSession(row.session!)}
                                className="px-2 py-1 bg-red-50 dark:bg-red-950 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 rounded text-[11px] font-semibold inline-flex items-center gap-1"
                              >
                                <StopCircle className="w-3 h-3" />
                                Selesai
                              </button>
                            </>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
              {pagedRows.length === 0 && (
                <tr>
                  <td colSpan={15} className="py-8 text-center text-sm text-slate-500 dark:text-blue-200">
                    Tidak ada peserta yang cocok dengan filter pencarian.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 text-xs text-slate-600 dark:text-blue-200">
            <span>
              Halaman {page} dari {totalPages} ({monitoringRows.length} data)
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1 border border-slate-300 dark:border-blue-800 rounded-lg disabled:opacity-40"
              >
                Sebelumnya
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1 border border-slate-300 dark:border-blue-800 rounded-lg disabled:opacity-40"
              >
                Berikutnya
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
