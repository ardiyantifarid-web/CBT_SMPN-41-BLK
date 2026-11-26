import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { ExamResult, SchoolSettings, Student, Teacher, ViolationLog } from '../types/cbt';

async function loadImageAsDataUrl(url: string): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:image/')) return url;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 120;
        canvas.height = img.naturalHeight || 120;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

export async function exportResultsToPdf(
  results: ExamResult[],
  settings: SchoolSettings,
  filterMeta: { subjectName?: string; className?: string; teacherName?: string }
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Logo Sekolah di sebelah kiri Kop
  const logoDataUrl = await loadImageAsDataUrl(settings.logoUrl);
  if (logoDataUrl) {
    try {
      const fmt = logoDataUrl.startsWith('data:image/jpeg') ? 'JPEG' : 'PNG';
      doc.addImage(logoDataUrl, fmt, 14, 10, 21, 21);
    } catch {
      // Abaikan jika format gambar tidak didukung jsPDF
    }
  }

  // Kop Sekolah (terpusat sejajar kanan logo)
  const headerCenterX = logoDataUrl ? 113 : 105;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(settings.kopHeaderLine1, headerCenterX, 14, { align: 'center' });
  doc.setFontSize(12);
  doc.text(settings.kopHeaderLine2, headerCenterX, 19.5, { align: 'center' });
  doc.setFontSize(14);
  doc.text(settings.kopHeaderLine3 || settings.schoolName, headerCenterX, 25.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(settings.address, headerCenterX, 30.5, { align: 'center' });
  doc.setLineWidth(0.7);
  doc.line(14, 34.5, 196, 34.5);
  doc.setLineWidth(0.2);
  doc.line(14, 35.7, 196, 35.7);

  // Identitas Kegiatan
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`LAPORAN HASIL ${settings.activityType.toUpperCase()}`, 105, 42.5, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Tahun Pelajaran : ${settings.academicYear} (Semester ${settings.semester})`, 14, 49.5);
  doc.text(`Mata Pelajaran  : ${filterMeta.subjectName || 'Semua Mata Pelajaran'}`, 14, 54.5);
  doc.text(`Kelas           : ${filterMeta.className || 'Semua Kelas'}`, 125, 49.5);
  doc.text(`Guru Mapel      : ${filterMeta.teacherName || 'Guru Mata Pelajaran'}`, 125, 54.5);

  const avg =
    results.length > 0
      ? (results.reduce((acc, r) => acc + (r.finalScore || 0), 0) / results.length).toFixed(2)
      : '0';
  const highest = results.length > 0 ? Math.max(...results.map((r) => r.finalScore || 0)) : 0;
  const lowest = results.length > 0 ? Math.min(...results.map((r) => r.finalScore || 0)) : 0;

  autoTable(doc, {
    startY: 60.5,
    head: [['No', 'Nama Siswa', 'Kelas', 'Mata Pelajaran', 'Benar', 'Salah', 'Kosong', 'PG', 'Essay', 'Nilai Akhir', 'Status']],
    body: results.map((r, i) => [
      i + 1,
      r.studentName,
      r.className,
      r.subjectName,
      r.correctCount ?? 0,
      r.wrongCount ?? 0,
      r.emptyCount ?? 0,
      (r.pgScore ?? 0).toFixed(1),
      (r.essayScore ?? 0).toFixed(1),
      r.finalScore.toFixed(1),
      r.gradingStatus === 'FINAL_TERKUNCI' ? 'Final' : r.gradingStatus === 'TERPROSES_OTOMATIS' ? 'Otomatis' : 'Menunggu',
    ]),
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [12, 31, 63], textColor: 255 },
  });

  let finalY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 120) + 8;
  if (finalY > 245) {
    doc.addPage();
    finalY = 20;
  }

  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text(`Rekap Statistik: Peserta = ${results.length} · Rata-rata = ${avg} · Tertinggi = ${highest} · Terendah = ${lowest}`, 14, finalY);

  // Tanda Tangan di bagian kanan: Guru Mata Pelajaran & Mengetahui, Kepala Sekolah
  const signY = Math.min(252, finalY + 12);
  const dateText = `Bulukumba, ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  // Kolom Guru Mapel (posisi kanan-tengah)
  doc.text('Guru Mata Pelajaran,', 88, signY + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(filterMeta.teacherName || 'Guru Mata Pelajaran', 88, signY + 23);
  doc.setFont('helvetica', 'normal');
  doc.text('NIP. ..............................', 88, signY + 28);

  // Kolom Mengetahui, Kepala Sekolah (posisi kanan paling ujung)
  doc.text(dateText, 142, signY);
  doc.text('Mengetahui,', 142, signY + 5);
  doc.text('Kepala Sekolah,', 142, signY + 9.5);
  doc.setFont('helvetica', 'bold');
  doc.text(settings.principalName, 142, signY + 23);
  doc.setFont('helvetica', 'normal');
  doc.text(`NIP. ${settings.principalNip}`, 142, signY + 28);

  doc.save(`Laporan_SAS_${(filterMeta.subjectName || 'Semua').replace(/\s+/g, '_')}.pdf`);
}

export function exportResultsToExcel(
  results: ExamResult[],
  violations: ViolationLog[],
  settings: SchoolSettings
) {
  const wb = XLSX.utils.book_new();

  const nilaiRows = results.map((r, idx) => ({
    No: idx + 1,
    'Nama Siswa': r.studentName,
    Kelas: r.className,
    'Mata Pelajaran': r.subjectName,
    Benar: r.correctCount ?? 0,
    Salah: r.wrongCount ?? 0,
    Kosong: r.emptyCount ?? 0,
    'Skor PG': r.pgScore ?? 0,
    'Skor Essay': r.essayScore ?? 0,
    'Nilai Akhir': r.finalScore,
    'Status Penilaian': r.gradingStatus,
    'Catatan Guru': r.teacherNote || '-',
    'Durasi (Detik)': r.durationTakenSeconds ?? 0,
  }));
  const wsNilai = XLSX.utils.json_to_sheet(nilaiRows.length ? nilaiRows : [{ Info: 'Belum ada data hasil ujian' }]);
  XLSX.utils.book_append_sheet(wb, wsNilai, 'Daftar Nilai');

  const avg = results.length ? results.reduce((a, b) => a + b.finalScore, 0) / results.length : 0;
  const statsRows = [
    { Keterangan: 'Sekolah', Nilai: settings.schoolName },
    { Keterangan: 'Tahun Pelajaran', Nilai: `${settings.academicYear} (${settings.semester})` },
    { Keterangan: 'Total Peserta Dinilai', Nilai: results.length },
    { Keterangan: 'Rata-rata Nilai', Nilai: Number(avg.toFixed(2)) },
    { Keterangan: 'Nilai Tertinggi', Nilai: results.length ? Math.max(...results.map((r) => r.finalScore)) : 0 },
    { Keterangan: 'Nilai Terendah', Nilai: results.length ? Math.min(...results.map((r) => r.finalScore)) : 0 },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(statsRows), 'Statistik Nilai');

  const pelanggaranRows = violations.map((v, idx) => ({
    No: idx + 1,
    'Nama Siswa': v.studentName,
    Kelas: v.className || '-',
    'Mata Pelajaran': v.subjectName || '-',
    'Jenis Pelanggaran': v.type,
    'Peringatan Ke': v.warningLevel,
    Keterangan: v.description || '-',
    Status: v.resolved ? `Diselesaikan (${v.resolutionAction || 'OK'})` : 'Perlu Pemeriksaan',
    Waktu: v.createdAt || '-',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(pelanggaranRows.length ? pelanggaranRows : [{ Info: 'Tidak ada catatan pelanggaran' }]),
    'Rekap Pelanggaran'
  );

  XLSX.writeFile(wb, `Rekap_CBT_SMPN41_Bulukumba_${settings.semester}.xlsx`);
}

export function downloadStudentTemplateExcel() {
  const wb = XLSX.utils.book_new();
  const sample = [
    {
      NIS: '26001',
      NISN: '0123456789',
      NAMA_LENGKAP: 'ANDI MUHAMMAD RIZKY',
      KELAS: 'VII-A',
      JK: 'L',
      NO_HP_ORTU: '6281234567890',
    },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sample), 'Template_Siswa');
  XLSX.writeFile(wb, 'Template_Import_Siswa_SMPN41.xlsx');
}

export function downloadTeacherTemplateExcel() {
  const wb = XLSX.utils.book_new();
  const sample = [
    {
      NIP: '198805102015031002',
      NAMA_LENGKAP: 'Sitti Aminah, S.Pd.',
      EMAIL: 'sitti.aminah@guru.smp.belajar.id',
      PERAN_GURU: 'GURU_MAPEL',
      KELAS_BINAAN: '',
      MATA_PELAJARAN: 'Matematika',
      NO_HP: '6281234567891',
    },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sample), 'Template_Guru');
  XLSX.writeFile(wb, 'Template_Import_Guru_SMPN41.xlsx');
}

export async function parseStudentsExcel(file: File): Promise<Array<Omit<Student, 'id'>>> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf);
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);
  return rows
    .map((row) => ({
      nis: String(row.NIS || row.nis || '').trim(),
      nisn: String(row.NISN || row.nisn || '').trim(),
      fullName: String(row.NAMA_LENGKAP || row.NAMA || row.nama || '').trim().toUpperCase(),
      email: String(row.EMAIL || row.email || '').trim().toLowerCase(),
      className: String(row.KELAS || row.kelas || '').trim().toUpperCase(),
      gender: (String(row.JK || row.jk || 'L').trim().toUpperCase() === 'P' ? 'P' : 'L') as 'L' | 'P',
      parentPhone: String(row.NO_HP_ORTU || row.no_hp_ortu || '').trim(),
      status: 'AKTIF' as const,
    }))
    .filter((s) => s.fullName && s.className);
}

export async function parseTeachersExcel(file: File): Promise<Array<Omit<Teacher, 'id'>>> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf);
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);
  return rows
    .map((row) => {
      const rawRole = String(row.PERAN_GURU || row.PERAN || row.peran || 'GURU_MAPEL').trim().toUpperCase();
      const teacherRole = rawRole.includes('WALI') ? ('WALI_KELAS' as const) : ('GURU_MAPEL' as const);
      return {
        nip: String(row.NIP || row.nip || '').trim(),
        fullName: String(row.NAMA_LENGKAP || row.NAMA || row.nama || '').trim(),
        email: String(row.EMAIL || row.email || '').trim().toLowerCase(),
        teacherRole,
        homeroomClass: String(row.KELAS_BINAAN || row.WALI_KELAS || '').trim().toUpperCase(),
        subjectNames: String(row.MATA_PELAJARAN || row.MAPEL || row.mapel || '').trim(),
        phone: String(row.NO_HP || row.no_hp || '').trim(),
        active: true,
      };
    })
    .filter((t) => t.fullName && t.email);
}
