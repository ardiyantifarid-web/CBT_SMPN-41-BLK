import { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  setDoc,
} from 'firebase/firestore';
import mammoth from 'mammoth';
import {
  ArrowDown,
  ArrowUp,
  BookMarked,
  Copy,
  FileUp,
  ImagePlus,
  Plus,
  Save,
  Send,
  Sparkles,
  Table2,
  Trash2,
  History,
  CheckCircle2,
} from 'lucide-react';
import { auth, db } from '../../lib/firebase';
import { MathArabicRenderer } from '../MathArabicRenderer';
import {
  loadQuestionsForEditor,
  saveExamQuestions,
  upsertExam,
} from '../../services/cbtDb';
import { compressImageToDataUrl, makeSafeId } from '../../utils/cbtHelpers';
import type {
  Exam,
  QuestionEditorItem,
  QuestionType,
  UserAccount,
} from '../../types/cbt';

interface QuestionEditorPanelProps {
  exams: Exam[];
  userAccount: UserAccount;
  adminShortcutToken?: string | null;
  initialMode?: 'create' | 'drafts' | 'publish';
}

const MATH_SNIPPETS = [
  { label: 'Pecahan', code: '\\frac{a}{b}' },
  { label: 'Akar', code: '\\sqrt{x}' },
  { label: 'Pangkat', code: 'x^{2}' },
  { label: 'Derajat', code: '90^{\\circ}' },
  { label: 'Pi', code: '\\pi r^{2}' },
  { label: 'Reaksi', code: 'CO_{2} + H_{2}O \\rightarrow H_{2}CO_{3}' },
];

const ARABIC_SNIPPETS = [
  'بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيْمِ',
  'اَلسَّلَامُ عَلَيْكُمْ',
  'الْحَمْدُ لِلّٰهِ رَبِّ الْعَالَمِيْنَ',
  'مَا شَاءَ اللّٰهُ',
];

function createEmptyQuestion(order: number, type: QuestionType = 'PG'): QuestionEditorItem {
  return {
    id: makeSafeId('q'),
    order,
    type,
    prompt: '',
    mathFormula: '',
    arabicText: '',
    imageData: '',
    attachmentName: '',
    attachmentType: '',
    attachmentData: '',
    tableJson: '',
    options:
      type === 'ESSAY'
        ? []
        : [
            { id: 'A', label: 'A', text: '' },
            { id: 'B', label: 'B', text: '' },
            { id: 'C', label: 'C', text: '' },
            { id: 'D', label: 'D', text: '' },
          ],
    correctOptionId: type === 'PG' ? 'A' : '',
    correctOptionIds: type === 'PG_KOMPLEKS' ? ['A'] : [],
    essayKey: '',
    rubric: '',
    explanation: '',
    weight: type === 'ESSAY' ? 10 : 2,
    difficulty: 'SEDANG',
  };
}

export function QuestionEditorPanel({
  exams,
  userAccount,
  adminShortcutToken = null,
  initialMode = 'create',
}: QuestionEditorPanelProps) {
  const [mode, setMode] = useState<'create' | 'drafts' | 'publish'>(initialMode);

  const filteredExams = exams.filter((e) => {
    if (mode === 'drafts') return e.status === 'DRAF';
    if (mode === 'publish') {
      return (
        e.status === 'DRAF' ||
        e.status === 'TERJADWAL' ||
        e.status === 'DIPOSTING' ||
        e.status === 'SEDANG BERLANGSUNG'
      );
    }
    return true;
  });

  const [selectedExamId, setSelectedExamId] = useState<string>(filteredExams[0]?.id || exams[0]?.id || '');
  const selectedExam = exams.find((e) => e.id === selectedExamId) || filteredExams[0] || exams[0];

  const [questions, setQuestions] = useState<QuestionEditorItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [revisionNote, setRevisionNote] = useState('');
  const [revisions, setRevisions] = useState<Array<{ id: string; summary: string; editorEmail: string; createdAt: string }>>([]);

  // Upload dokumen soal state
  const [showUploadBox, setShowUploadBox] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [previewExtracted, setPreviewExtracted] = useState<QuestionEditorItem[]>([]);
  const [rawPasteText, setRawPasteText] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState('');

  // Bank soal modal
  const [showBankModal, setShowBankModal] = useState(false);
  const [bankItems, setBankItems] = useState<Array<QuestionEditorItem & { subjectName?: string }>>([]);

  useEffect(() => {
    if (!selectedExam && filteredExams.length > 0) {
      setSelectedExamId(filteredExams[0].id);
    }
  }, [filteredExams, selectedExam]);

  useEffect(() => {
    if (!selectedExam?.id || !auth.currentUser) {
      setQuestions([]);
      setRevisions([]);
      return;
    }
    setLoading(true);
    loadQuestionsForEditor(selectedExam.id)
      .then((list) => setQuestions(list))
      .catch(() => setQuestions([]))
      .finally(() => setLoading(false));

    const unsubRev = onSnapshot(
      collection(db, 'exams', selectedExam.id, 'revisions'),
      (snap) => {
        setRevisions(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as { summary: string; editorEmail: string; createdAt: string }) }))
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );
      },
      (err) => console.warn('Revisions listener:', err.message)
    );
    return () => unsubRev();
  }, [selectedExam?.id, userAccount.uid]);

  const updateQ = (idx: number, patch: Partial<QuestionEditorItem>) => {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };

  const addQuestion = (type: QuestionType = 'PG') => {
    setQuestions((prev) => [...prev, createEmptyQuestion(prev.length + 1, type)]);
  };

  const duplicateQuestion = (idx: number) => {
    setQuestions((prev) => {
      const target = prev[idx];
      const copy: QuestionEditorItem = {
        ...JSON.parse(JSON.stringify(target)),
        id: makeSafeId('q'),
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next.map((q, i) => ({ ...q, order: i + 1 }));
    });
  };

  const moveQuestion = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= questions.length) return;
    setQuestions((prev) => {
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next.map((q, i) => ({ ...q, order: i + 1 }));
    });
  };

  const removeQuestion = (idx: number) => {
    setQuestions((prev) => prev.filter((_, i) => i !== idx).map((q, i) => ({ ...q, order: i + 1 })));
  };

  const handleSave = async (targetStatus: 'DRAF' | 'DIPOSTING') => {
    if (!selectedExam) return;
    if (!auth.currentUser) {
      setStatusMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk menyimpan atau memposting soal ke Cloud Firestore.');
      return;
    }
    if (questions.some((q) => !q.prompt.trim())) {
      setStatusMsg('Semua butir soal wajib memiliki teks pertanyaan sebelum disimpan.');
      return;
    }
    const isAlreadyPosted = selectedExam.status === 'DIPOSTING' || selectedExam.status === 'SEDANG BERLANGSUNG';
    if (isAlreadyPosted && !revisionNote.trim() && targetStatus === 'DIPOSTING') {
      setStatusMsg('Untuk koreksi soal yang sudah diposting, isi catatan alasan koreksi agar tercatat di riwayat revisi.');
      return;
    }

    setSaving(true);
    setStatusMsg('');
    try {
      const isPub = targetStatus === 'DIPOSTING' || isAlreadyPosted;
      await upsertExam(
        {
          ...selectedExam,
          status: targetStatus === 'DIPOSTING' ? 'DIPOSTING' : selectedExam.status === 'DIPOSTING' ? 'DIPOSTING' : 'DRAF',
          questionCount: questions.length,
        },
        userAccount.uid,
        userAccount.email
      );

      await saveExamQuestions(
        selectedExam.id,
        questions,
        isPub,
        userAccount.uid,
        userAccount.email,
        isAlreadyPosted ? revisionNote.trim() : undefined
      );

      setRevisionNote('');
      setStatusMsg(
        targetStatus === 'DIPOSTING'
          ? `Berhasil! ${questions.length} soal diposting, Kode Ujian (${selectedExam.examCode}) dan QR Code aktif.`
          : `Draf berhasil disimpan (${questions.length} soal). Belum dapat diakses siswa.`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Gagal menyimpan soal.');
    } finally {
      setSaving(false);
    }
  };

  const saveToQuestionBank = async (q: QuestionEditorItem) => {
    if (!selectedExam || !q.prompt.trim()) return;
    if (!auth.currentUser) {
      setStatusMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk menyimpan ke Bank Soal.');
      return;
    }
    try {
      await setDoc(doc(db, 'questionBank', makeSafeId('bnk')), {
        subjectName: selectedExam.subjectName,
        type: q.type,
        prompt: q.prompt,
        mathFormula: q.mathFormula || '',
        arabicText: q.arabicText || '',
        options: q.options || [],
        correctOptionId: q.correctOptionId || '',
        correctOptionIds: q.correctOptionIds || [],
        essayKey: q.essayKey || '',
        rubric: q.rubric || '',
        weight: q.weight,
        difficulty: q.difficulty || 'SEDANG',
        createdBy: userAccount.email,
      });
      setStatusMsg('Soal disimpan ke Bank Soal mata pelajaran.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Gagal menyimpan ke Bank Soal.');
    }
  };

  const openBank = async () => {
    if (!auth.currentUser) {
      setStatusMsg('Sesi Pintasan Admin aktif. Hubungkan Akun Google Admin di banner atas untuk membuka Bank Soal.');
      return;
    }
    try {
      const snap = await getDocs(collection(db, 'questionBank'));
      setBankItems(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<QuestionEditorItem, 'id'> & { subjectName?: string }) })));
      setShowBankModal(true);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Gagal memuat Bank Soal.');
    }
  };

  const handleDocumentUpload = async (file: File) => {
    setExtracting(true);
    setStatusMsg('');
    setUploadedFileName(file.name);
    try {
      const token = (await auth.currentUser?.getIdToken().catch(() => undefined)) || adminShortcutToken || '';
      const lower = file.name.toLowerCase();
      let textContent = '';
      let fileBase64 = '';
      let mimeType = file.type || 'application/octet-stream';

      if (lower.endsWith('.docx') || lower.endsWith('.doc')) {
        const arrBuf = await file.arrayBuffer();
        const res = await mammoth.extractRawText({ arrayBuffer: arrBuf }).catch(() => ({ value: '' }));
        textContent = res.value;
      } else if (lower.endsWith('.txt')) {
        textContent = await file.text();
      } else {
        // PDF atau Gambar JPG/JPEG/PNG
        const dataUrl = await new Promise<string>((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result || ''));
          r.readAsDataURL(file);
        });
        fileBase64 = dataUrl.split(',')[1] || '';
        if (lower.endsWith('.pdf')) mimeType = 'application/pdf';
      }

      const resp = await fetch('/api/extract-questions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token || ''}`,
        },
        body: JSON.stringify({
          textContent,
          fileBase64,
          mimeType,
          subjectName: selectedExam?.subjectName || 'Umum',
        }),
      });
      const json = (await resp.json()) as {
        questions?: Array<Partial<QuestionEditorItem>>;
        notice?: string;
        error?: string;
      };

      if (json.error) {
        setStatusMsg(json.error);
      } else if (json.questions && json.questions.length > 0) {
        const mapped = json.questions.map((item, i) => ({
          ...createEmptyQuestion(i + 1, (item.type as QuestionType) || 'PG'),
          prompt: item.prompt || '',
          mathFormula: item.mathFormula || '',
          arabicText: item.arabicText || '',
          options:
            item.options && item.options.length > 0
              ? item.options
              : item.type === 'ESSAY'
              ? []
              : [
                  { id: 'A', label: 'A', text: '' },
                  { id: 'B', label: 'B', text: '' },
                  { id: 'C', label: 'C', text: '' },
                  { id: 'D', label: 'D', text: '' },
                ],
          correctOptionId: item.correctOptionId || 'A',
          correctOptionIds: item.correctOptionIds || [],
          essayKey: item.essayKey || '',
          rubric: item.rubric || '',
          weight: item.weight || (item.type === 'ESSAY' ? 10 : 2),
        }));
        setPreviewExtracted(mapped);
        setStatusMsg(`Berhasil mengekstrak ${mapped.length} soal dari "${file.name}". Periksa dan perbaiki pada pratinjau sebelum dimasukkan.`);
      } else {
        setStatusMsg(json.notice || 'Dokumen terbaca namun format soal belum terdeteksi otomatis. Anda dapat menempel teks soal di kotak pratinjau.');
      }
    } catch {
      setStatusMsg('Gagal memproses file dokumen soal.');
    } finally {
      setExtracting(false);
    }
  };

  const handleParsePastedText = async () => {
    if (!rawPasteText.trim()) return;
    setExtracting(true);
    try {
      const token = (await auth.currentUser?.getIdToken().catch(() => undefined)) || adminShortcutToken || '';
      const resp = await fetch('/api/extract-questions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token || ''}`,
        },
        body: JSON.stringify({
          textContent: rawPasteText,
          subjectName: selectedExam?.subjectName || 'Umum',
        }),
      });
      const json = (await resp.json()) as { questions?: Array<Partial<QuestionEditorItem>> };
      if (json.questions && json.questions.length > 0) {
        setPreviewExtracted(
          json.questions.map((item, i) => ({
            ...createEmptyQuestion(i + 1, (item.type as QuestionType) || 'PG'),
            prompt: item.prompt || '',
            options: item.options || [],
            correctOptionId: item.correctOptionId || 'A',
            essayKey: item.essayKey || '',
            weight: item.weight || 2,
          }))
        );
      }
    } finally {
      setExtracting(false);
    }
  };

  const draftCount = exams.filter((e) => e.status === 'DRAF').length;
  const postedCount = exams.filter((e) => e.status === 'DIPOSTING' || e.status === 'SEDANG BERLANGSUNG').length;

  return (
    <div className="space-y-5">
      {/* Sub-Menu Terpadu: Buat Soal, Draf Soal, Posting Soal */}
      <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-2 flex flex-wrap gap-2">
        {[
          { id: 'create' as const, label: `Buat / Edit Soal (${exams.length})` },
          { id: 'drafts' as const, label: `Draf Soal (${draftCount})` },
          { id: 'publish' as const, label: `Posting & Revisi Soal (${postedCount} Aktif)` },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setMode(item.id)}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
              mode === item.id
                ? 'bg-[#0057FF] text-white shadow-sm'
                : 'text-slate-600 dark:text-blue-200 hover:bg-slate-100 dark:hover:bg-blue-950'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Header Pemilihan Ujian & Aksi Utama */}
      <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-950 dark:text-white">
              {mode === 'drafts'
                ? 'Draf Soal Ujian'
                : mode === 'publish'
                ? 'Posting & Koreksi Soal Ujian'
                : 'Kelola & Bank Soal Fleksibel'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-blue-200">
              Tidak ada batasan jumlah soal tetap. Mendukung Pilihan Ganda, PG Kompleks, Essay, Rumus Matematika/IPA, dan Teks Bahasa Arab.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Pilih Ujian"
              value={selectedExam?.id || ''}
              onChange={(e) => setSelectedExamId(e.target.value)}
              className="px-3 py-2 text-xs sm:text-sm font-semibold border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white min-w-[240px]"
            >
              {filteredExams.length === 0 && <option value="">Belum ada ujian pada kategori ini</option>}
              {filteredExams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  [{ex.status}] {ex.subjectName} · {ex.className} ({ex.questionCount || 0} soal)
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowUploadBox((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 dark:hover:bg-blue-900 text-slate-800 dark:text-blue-100 text-xs font-semibold rounded-xl"
            >
              <FileUp className="w-4 h-4" />
              Upload Dokumen Soal
            </button>

            <button
              type="button"
              onClick={() => void openBank()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#F97316] hover:bg-orange-600 text-white text-xs font-semibold rounded-xl"
            >
              <BookMarked className="w-4 h-4" />
              Ambil dari Bank Soal
            </button>
          </div>
        </div>

        {statusMsg && (
          <div className="bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded-xl px-4 py-2.5 text-xs text-blue-900 dark:text-blue-100 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {/* Metode 2: Upload Dokumen Soal + Pratinjau */}
        {showUploadBox && (
          <div className="bg-slate-50 dark:bg-[#0A1933] border border-slate-200 dark:border-blue-900 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Metode 2: Unggah Dokumen Soal (PDF, DOC, DOCX, JPG, JPEG, PNG)
                </h3>
                <p className="text-xs text-slate-600 dark:text-blue-200">
                  Seluruh hasil ekstraksi wajib diperiksa dan diperbaiki pada pratinjau sebelum dimasukkan ke daftar soal.
                </p>
              </div>
              <label className="px-4 py-2 bg-[#0057FF] hover:bg-blue-700 text-white text-xs font-semibold rounded-xl cursor-pointer">
                {extracting ? 'Memproses...' : 'Pilih File Dokumen / Gambar'}
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.txt,.jpg,.jpeg,.png"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleDocumentUpload(f);
                  }}
                />
              </label>
            </div>

            {uploadedFileName && (
              <p className="text-xs text-slate-600 dark:text-blue-200">
                File aktif: <span className="font-semibold">{uploadedFileName}</span>
              </p>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-blue-200">
                Atau Tempel Teks Naskah Soal (Format: 1. Pertanyaan / A. Opsi / KUNCI: A):
              </label>
              <textarea
                rows={4}
                value={rawPasteText}
                onChange={(e) => setRawPasteText(e.target.value)}
                placeholder={'1. Hasil dari 2x + 4 = 10 adalah...\nA. 2\nB. 3\nC. 4\nD. 5\nKUNCI: B'}
                className="w-full p-3 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#071326] text-slate-900 dark:text-white font-mono"
              />
              <button
                type="button"
                onClick={() => void handleParsePastedText()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0C1F3F] dark:bg-[#F97316] text-white text-xs font-semibold rounded-xl"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Ekstrak ke Pratinjau
              </button>
            </div>

            {previewExtracted.length > 0 && (
              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-blue-900">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                    Pratinjau & Perbaikan Hasil Ekstraksi ({previewExtracted.length} Soal)
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      setQuestions((prev) =>
                        [...prev, ...previewExtracted].map((item, idx) => ({ ...item, order: idx + 1 }))
                      );
                      setPreviewExtracted([]);
                      setShowUploadBox(false);
                      setStatusMsg('Soal hasil pratinjau berhasil ditambahkan ke editor.');
                    }}
                    className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg"
                  >
                    Masukkan Semua ke Editor
                  </button>
                </div>

                {previewExtracted.map((pq, pIdx) => (
                  <div key={pq.id} className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-xl p-3 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold">Pratinjau #{pIdx + 1}</span>
                        <select
                          aria-label={`Tipe Pratinjau ${pIdx + 1}`}
                          value={pq.type}
                          onChange={(e) => {
                            const nextType = e.target.value as QuestionType;
                            setPreviewExtracted((prev) =>
                              prev.map((item, i) => (i === pIdx ? { ...item, type: nextType } : item))
                            );
                          }}
                          className="px-2 py-0.5 border border-slate-300 dark:border-blue-800 rounded bg-white dark:bg-[#0A1933] text-[11px] font-semibold"
                        >
                          <option value="PG">PG</option>
                          <option value="PG_KOMPLEKS">PG Kompleks</option>
                          <option value="ESSAY">Essay</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPreviewExtracted((p) => p.filter((_, i) => i !== pIdx))}
                        className="text-red-600 dark:text-red-400 hover:underline"
                      >
                        Hapus dari pratinjau
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={pq.prompt}
                      onChange={(e) =>
                        setPreviewExtracted((prev) =>
                          prev.map((item, i) => (i === pIdx ? { ...item, prompt: e.target.value } : item))
                        )
                      }
                      className="w-full p-2 border border-slate-300 dark:border-blue-800 rounded-lg bg-white dark:bg-[#0A1933]"
                    />
                    {pq.type !== 'ESSAY' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {(pq.options || []).map((opt, oIdx) => (
                          <div key={opt.id} className="flex items-center gap-1.5">
                            <input
                              type="radio"
                              name={`prev_key_${pq.id}`}
                              checked={pq.correctOptionId === opt.id}
                              onChange={() =>
                                setPreviewExtracted((prev) =>
                                  prev.map((item, i) => (i === pIdx ? { ...item, correctOptionId: opt.id } : item))
                                )
                              }
                            />
                            <span className="font-bold">{opt.label}.</span>
                            <input
                              type="text"
                              value={opt.text}
                              onChange={(e) =>
                                setPreviewExtracted((prev) =>
                                  prev.map((item, i) =>
                                    i === pIdx
                                      ? {
                                          ...item,
                                          options: (item.options || []).map((o, j) =>
                                            j === oIdx ? { ...o, text: e.target.value } : o
                                          ),
                                        }
                                      : item
                                  )
                                )
                              }
                              className="flex-1 px-2 py-1 border border-slate-300 dark:border-blue-800 rounded bg-white dark:bg-[#0A1933]"
                            />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={pq.essayKey || ''}
                        onChange={(e) =>
                          setPreviewExtracted((prev) =>
                            prev.map((item, i) => (i === pIdx ? { ...item, essayKey: e.target.value } : item))
                          )
                        }
                        placeholder="Pedoman kunci essay..."
                        className="w-full px-2 py-1.5 border border-slate-300 dark:border-blue-800 rounded-lg bg-white dark:bg-[#0A1933]"
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Daftar Butir Soal */}
      {selectedExam && (
        <div className="space-y-4">
          {loading ? (
            <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-blue-200">
              Memuat daftar soal...
            </div>
          ) : (
            questions.map((q, idx) => (
              <div key={q.id} className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-blue-900/60 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 bg-[#0C1F3F] dark:bg-[#F97316] text-white text-xs font-bold rounded-lg">
                      No. {idx + 1}
                    </span>
                    <select
                      aria-label={`Tipe Soal ${idx + 1}`}
                      value={q.type}
                      onChange={(e) => {
                        const nextType = e.target.value as QuestionType;
                        updateQ(idx, {
                          type: nextType,
                          options:
                            nextType === 'ESSAY'
                              ? []
                              : q.options && q.options.length > 0
                              ? q.options
                              : [
                                  { id: 'A', label: 'A', text: '' },
                                  { id: 'B', label: 'B', text: '' },
                                  { id: 'C', label: 'C', text: '' },
                                  { id: 'D', label: 'D', text: '' },
                                ],
                          weight: nextType === 'ESSAY' ? 10 : nextType === 'PG_KOMPLEKS' ? 3 : 2,
                        });
                      }}
                      className="px-2.5 py-1 text-xs font-semibold border border-slate-300 dark:border-blue-800 rounded-lg bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                    >
                      <option value="PG">Pilihan Ganda</option>
                      <option value="PG_KOMPLEKS">Pilihan Ganda Kompleks</option>
                      <option value="ESSAY">Essay / Uraian</option>
                    </select>
                    <select
                      aria-label="Tingkat Kesulitan"
                      value={q.difficulty || 'SEDANG'}
                      onChange={(e) => updateQ(idx, { difficulty: e.target.value as 'MUDAH' | 'SEDANG' | 'SULIT' })}
                      className="px-2.5 py-1 text-xs border border-slate-300 dark:border-blue-800 rounded-lg bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                    >
                      <option value="MUDAH">Mudah</option>
                      <option value="SEDANG">Sedang</option>
                      <option value="SULIT">Sulit</option>
                    </select>
                    <div className="flex items-center gap-1 text-xs">
                      <span className="text-slate-500 dark:text-blue-200">Bobot:</span>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={q.weight}
                        onChange={(e) => updateQ(idx, { weight: Number(e.target.value) || 1 })}
                        className="w-16 px-2 py-1 border border-slate-300 dark:border-blue-800 rounded-lg font-mono-tabular bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      title="Pindah ke atas"
                      onClick={() => moveQuestion(idx, -1)}
                      className="p-1.5 text-slate-600 dark:text-blue-200 hover:bg-slate-100 dark:hover:bg-blue-950 rounded-lg"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      title="Pindah ke bawah"
                      onClick={() => moveQuestion(idx, 1)}
                      className="p-1.5 text-slate-600 dark:text-blue-200 hover:bg-slate-100 dark:hover:bg-blue-950 rounded-lg"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      title="Duplikasi soal"
                      onClick={() => duplicateQuestion(idx)}
                      className="p-1.5 text-slate-600 dark:text-blue-200 hover:bg-slate-100 dark:hover:bg-blue-950 rounded-lg"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      title="Simpan ke Bank Soal"
                      onClick={() => void saveToQuestionBank(q)}
                      className="p-1.5 text-blue-600 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950 rounded-lg"
                    >
                      <BookMarked className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      title="Hapus soal"
                      onClick={() => removeQuestion(idx)}
                      className="p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Pertanyaan + Rumus + Arab */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="space-y-2.5">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-blue-200">
                      Pertanyaan (Gunakan $...$ untuk rumus inline Matematika/IPA):
                    </label>
                    <textarea
                      rows={3}
                      value={q.prompt}
                      onChange={(e) => updateQ(idx, { prompt: e.target.value })}
                      placeholder="Tulis pertanyaan soal di sini..."
                      className="w-full p-3 text-sm border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                    />

                    <div className="flex flex-wrap gap-1">
                      {MATH_SNIPPETS.map((m) => (
                        <button
                          key={m.label}
                          type="button"
                          onClick={() =>
                            updateQ(idx, {
                              mathFormula: `${q.mathFormula ? q.mathFormula + ' ' : ''}${m.code}`,
                            })
                          }
                          className="px-2 py-1 text-[11px] bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 rounded text-slate-700 dark:text-blue-200"
                        >
                          +{m.label}
                        </button>
                      ))}
                    </div>

                    <input
                      type="text"
                      value={q.mathFormula || ''}
                      onChange={(e) => updateQ(idx, { mathFormula: e.target.value })}
                      placeholder="Rumus Blok LaTeX (Opsional, misal: \frac{-b \pm \sqrt{b^2-4ac}}{2a})"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                    />

                    <div className="space-y-1">
                      <div className="flex flex-wrap gap-1">
                        {ARABIC_SNIPPETS.map((ar) => (
                          <button
                            key={ar}
                            type="button"
                            onClick={() => updateQ(idx, { arabicText: `${q.arabicText || ''} ${ar}`.trim() })}
                            className="px-2 py-0.5 text-xs font-arabic bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 rounded text-slate-800 dark:text-blue-100"
                          >
                            {ar}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        dir="rtl"
                        value={q.arabicText || ''}
                        onChange={(e) => updateQ(idx, { arabicText: e.target.value })}
                        placeholder="Teks Arab / Ayat / Hadis (Opsional - PAI / Bahasa Arab)"
                        className="w-full px-3 py-2 text-base font-arabic border border-slate-300 dark:border-blue-800 rounded-xl text-right bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  {/* Pratinjau Render Real-Time & Media Pendukung */}
                  <div className="space-y-3">
                    <div className="bg-slate-50 dark:bg-[#0A1933] border border-slate-200 dark:border-blue-900 rounded-xl p-3 min-h-[110px]">
                      <p className="text-[11px] font-semibold text-slate-400 dark:text-blue-300 mb-1">Pratinjau Tampilan Siswa:</p>
                      <MathArabicRenderer
                        text={q.prompt || '(Pertanyaan belum diisi)'}
                        mathFormula={q.mathFormula}
                        arabicText={q.arabicText}
                        className="text-sm text-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 rounded-lg text-xs font-semibold text-slate-700 dark:text-blue-100 cursor-pointer">
                        <ImagePlus className="w-3.5 h-3.5" />
                        Upload Gambar/Ilustrasi
                        <input
                          type="file"
                          accept="image/jpeg,image/jpg,image/png"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              const compressed = await compressImageToDataUrl(f, 800, 0.75);
                              updateQ(idx, { imageData: compressed });
                            }
                          }}
                        />
                      </label>

                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 rounded-lg text-xs font-semibold text-slate-700 dark:text-blue-100 cursor-pointer">
                        <FileUp className="w-3.5 h-3.5" />
                        Lampirkan PDF/Dokumen
                        <input
                          type="file"
                          accept=".pdf,.doc,.docx,.png,.jpg"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            const r = new FileReader();
                            r.onload = () => {
                              const res = String(r.result || '');
                              if (res.length > 380000) {
                                setStatusMsg('Ukuran lampiran terlalu besar untuk disematkan langsung (maks ~280KB). Kompres file terlebih dahulu.');
                                return;
                              }
                              updateQ(idx, {
                                attachmentName: f.name,
                                attachmentType: f.type,
                                attachmentData: res,
                              });
                            };
                            r.readAsDataURL(f);
                          }}
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() =>
                          updateQ(idx, {
                            tableJson: q.tableJson
                              ? ''
                              : JSON.stringify({
                                  headers: ['Kolom 1', 'Kolom 2'],
                                  rows: [
                                    ['Data A', '10'],
                                    ['Data B', '20'],
                                  ],
                                }),
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 rounded-lg text-xs font-semibold text-slate-700 dark:text-blue-100"
                      >
                        <Table2 className="w-3.5 h-3.5" />
                        {q.tableJson ? 'Hapus Tabel' : 'Tambah Tabel'}
                      </button>
                    </div>

                    {q.imageData && (
                      <div className="relative inline-block">
                        <img
                          src={q.imageData}
                          alt="Ilustrasi"
                          referrerPolicy="no-referrer"
                          className="max-h-32 rounded-lg border border-slate-200 dark:border-blue-800"
                        />
                        <button
                          type="button"
                          onClick={() => updateQ(idx, { imageData: '' })}
                          className="mt-1 text-[11px] text-red-600 dark:text-red-400 hover:underline block"
                        >
                          Hapus Gambar
                        </button>
                      </div>
                    )}

                    {q.tableJson && (
                      <textarea
                        rows={3}
                        value={q.tableJson}
                        onChange={(e) => updateQ(idx, { tableJson: e.target.value })}
                        className="w-full p-2 text-[11px] font-mono border border-slate-300 dark:border-blue-800 rounded-lg bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                      />
                    )}
                  </div>
                </div>

                {/* Pilihan Jawaban / Kunci Jawaban */}
                {q.type !== 'ESSAY' ? (
                  <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-blue-900/60">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700 dark:text-blue-200">
                        Pilihan Jawaban & Kunci Benar (Hanya tampil di akun Admin/Guru):
                      </span>
                      {(q.options?.length || 0) < 5 && (
                        <button
                          type="button"
                          onClick={() =>
                            updateQ(idx, {
                              options: [...(q.options || []), { id: 'E', label: 'E', text: '' }],
                            })
                          }
                          className="text-xs font-semibold text-[#0057FF] dark:text-[#FDBA74] hover:underline"
                        >
                          + Tambah Opsi E
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {(q.options || []).map((opt, oIdx) => {
                        const isChecked =
                          q.type === 'PG'
                            ? q.correctOptionId === opt.id
                            : (q.correctOptionIds || []).includes(opt.id);
                        return (
                          <div key={opt.id} className="flex items-center gap-2">
                            <input
                              type={q.type === 'PG' ? 'radio' : 'checkbox'}
                              name={`key_${q.id}`}
                              checked={isChecked}
                              onChange={() => {
                                if (q.type === 'PG') {
                                  updateQ(idx, { correctOptionId: opt.id });
                                } else {
                                  const prev = q.correctOptionIds || [];
                                  const next = prev.includes(opt.id)
                                    ? prev.filter((x) => x !== opt.id)
                                    : [...prev, opt.id];
                                  updateQ(idx, { correctOptionIds: next });
                                }
                              }}
                              title="Tandai sebagai kunci jawaban benar"
                              className="w-4 h-4 accent-emerald-600 shrink-0"
                            />
                            <span className="text-xs font-bold w-5 text-slate-700 dark:text-blue-200">{opt.label}.</span>
                            <input
                              type="text"
                              value={opt.text}
                              onChange={(e) => {
                                const nextOpts = (q.options || []).map((o, j) =>
                                  j === oIdx ? { ...o, text: e.target.value } : o
                                );
                                updateQ(idx, { options: nextOpts });
                              }}
                              placeholder={`Teks pilihan ${opt.label}`}
                              className="flex-1 px-3 py-1.5 text-sm border border-slate-300 dark:border-blue-800 rounded-lg bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                            />
                          </div>
                        );
                      })}
                    </div>

                    <input
                      type="text"
                      value={q.explanation || ''}
                      onChange={(e) => updateQ(idx, { explanation: e.target.value })}
                      placeholder="Pembahasan soal (Opsional - tidak tampil ke siswa saat ujian)"
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 dark:border-blue-900 rounded-lg bg-slate-50 dark:bg-[#0A1933] text-slate-900 dark:text-white"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-blue-900/60">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-blue-200 mb-1">
                        Kunci Jawaban / Pedoman Essay (Untuk Penilaian Otomatis & Guru):
                      </label>
                      <textarea
                        rows={3}
                        value={q.essayKey || ''}
                        onChange={(e) => updateQ(idx, { essayKey: e.target.value })}
                        placeholder="Tuliskan kata kunci / jawaban ideal..."
                        className="w-full p-2.5 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-blue-200 mb-1">
                        Rubrik Penilaian Essay:
                      </label>
                      <textarea
                        rows={3}
                        value={q.rubric || ''}
                        onChange={(e) => updateQ(idx, { rubric: e.target.value })}
                        placeholder="Misal: Skor penuh jika menyebut 3 komponen utama dan alasannya..."
                        className="w-full p-2.5 text-xs border border-slate-300 dark:border-blue-800 rounded-xl bg-white dark:bg-[#0A1933] text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            ))
          )}

          {/* Tombol Tambah Soal Dinamis & Simpan */}
          <div className="bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900/70 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => addQuestion('PG')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#0057FF] hover:bg-blue-700 text-white text-xs sm:text-sm font-bold rounded-xl"
                >
                  <Plus className="w-4 h-4" />
                  TAMBAH SOAL (PG)
                </button>
                <button
                  type="button"
                  onClick={() => addQuestion('PG_KOMPLEKS')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 text-slate-800 dark:text-blue-100 text-xs font-semibold rounded-xl"
                >
                  <Plus className="w-4 h-4" />
                  + PG Kompleks
                </button>
                <button
                  type="button"
                  onClick={() => addQuestion('ESSAY')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-slate-100 dark:bg-blue-950 hover:bg-slate-200 text-slate-800 dark:text-blue-100 text-xs font-semibold rounded-xl"
                >
                  <Plus className="w-4 h-4" />
                  + Essay
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave('DRAF')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 border border-slate-300 dark:border-blue-800 hover:bg-slate-50 dark:hover:bg-blue-950 text-slate-800 dark:text-blue-100 text-xs sm:text-sm font-semibold rounded-xl"
                >
                  <Save className="w-4 h-4" />
                  SIMPAN DRAF
                </button>
                <button
                  type="button"
                  disabled={saving || questions.length === 0}
                  onClick={() => void handleSave('DIPOSTING')}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs sm:text-sm font-bold rounded-xl"
                >
                  <Send className="w-4 h-4" />
                  {selectedExam.status === 'DIPOSTING' ? 'KOREKSI & SIMPAN REVISI' : 'POSTING SOAL & BUAT QR'}
                </button>
              </div>
            </div>

            {(selectedExam.status === 'DIPOSTING' || selectedExam.status === 'SEDANG BERLANGSUNG') && (
              <div className="pt-3 border-t border-slate-100 dark:border-blue-900/60 space-y-2">
                <label className="block text-xs font-bold text-amber-800 dark:text-amber-300">
                  Catatan Koreksi Soal (Wajib diisi bila mengedit soal setelah diposting):
                </label>
                <input
                  type="text"
                  value={revisionNote}
                  onChange={(e) => setRevisionNote(e.target.value)}
                  placeholder="Contoh: Perbaikan redaksi opsi B pada soal nomor 4"
                  className="w-full px-3 py-2 text-xs border border-amber-300 dark:border-amber-700 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-slate-900 dark:text-white"
                />
              </div>
            )}

            {revisions.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-blue-900/60 space-y-1.5">
                <p className="text-xs font-bold text-slate-700 dark:text-blue-200 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5" />
                  Riwayat Revisi Soal
                </p>
                {revisions.map((r) => (
                  <p key={r.id} className="text-xs text-slate-600 dark:text-blue-300">
                    {new Date(r.createdAt).toLocaleString('id-ID')} · {r.editorEmail} — {r.summary}
                  </p>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Bank Soal */}
      {showBankModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="max-w-2xl w-full bg-white dark:bg-[#0F2342] border border-slate-200 dark:border-blue-900 rounded-2xl p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-950 dark:text-white">Bank Soal Mata Pelajaran</h3>
              <button
                type="button"
                onClick={() => setShowBankModal(false)}
                className="text-xs font-semibold text-slate-600 dark:text-blue-200 hover:underline"
              >
                Tutup
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2.5">
              {bankItems.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-blue-200 py-6 text-center">Bank soal masih kosong.</p>
              ) : (
                bankItems.map((b) => (
                  <div key={b.id} className="border border-slate-200 dark:border-blue-900 rounded-xl p-3 flex items-start justify-between gap-3">
                    <div className="text-xs space-y-1">
                      <span className="font-bold text-blue-700 dark:text-[#FDBA74]">{b.subjectName} · {b.type}</span>
                      <p className="text-slate-800 dark:text-slate-100">{b.prompt}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setQuestions((prev) => [
                          ...prev,
                          { ...b, id: makeSafeId('q'), order: prev.length + 1 },
                        ]);
                        setShowBankModal(false);
                      }}
                      className="px-3 py-1.5 bg-[#0057FF] text-white text-xs font-semibold rounded-lg shrink-0"
                    >
                      Gunakan
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
