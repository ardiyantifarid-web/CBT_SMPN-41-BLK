export type UserRole = 'super_admin' | 'teacher' | 'student';
export type ThemeMode = 'light' | 'dark';
export type TeacherRole = 'GURU_MAPEL' | 'WALI_KELAS';

export type ExamStatus =
  | 'DRAF'
  | 'TERJADWAL'
  | 'DIPOSTING'
  | 'SEDANG BERLANGSUNG'
  | 'SELESAI'
  | 'DIBATALKAN';

export type SessionStatus =
  | 'BELUM_LOGIN'
  | 'SUDAH_LOGIN'
  | 'MENUNGGU_MULAI'
  | 'SEDANG_MENGERJAKAN'
  | 'TERPUTUS'
  | 'PERLU_PEMERIKSAAN'
  | 'SELESAI';

export type RecoveryState =
  | 'NORMAL'
  | 'GANGGUAN_TEKNIS'
  | 'LOGIN_ULANG'
  | 'PELANGGARAN'
  | 'UJIAN_SELESAI';

export type QuestionType = 'PG' | 'PG_KOMPLEKS' | 'ESSAY';
export type CameraMode = 'NONE' | 'INITIAL_PHOTO' | 'CONTINUOUS';

export interface UserAccount {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  linkedEntityId?: string;
  className?: string;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface Student {
  id: string;
  nis?: string;
  nisn?: string;
  fullName: string;
  email?: string;
  classId?: string;
  className: string;
  gender?: 'L' | 'P';
  parentPhone?: string;
  activeDeviceId?: string;
  lastIp?: string;
  status: 'AKTIF' | 'NONAKTIF';
  createdAt?: string;
  updatedAt?: string;
}

export interface StudentRosterItem {
  id: string;
  fullName: string;
  className: string;
  status: 'AKTIF' | 'NONAKTIF';
  updatedAt?: string;
}

export interface Teacher {
  id: string;
  nip?: string;
  fullName: string;
  email: string;
  teacherRole?: TeacherRole;
  homeroomClass?: string;
  subjectNames?: string;
  phone?: string;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SchoolClass {
  id: string;
  name: string;
  gradeLevel: string;
  homeroomTeacher?: string;
  createdAt?: string;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  supportsMath?: boolean;
  supportsArabic?: boolean;
  createdAt?: string;
}

export interface QuestionOption {
  id: string;
  label: string;
  text: string;
  imageData?: string;
}

export interface QuestionPublic {
  id: string;
  order: number;
  type: QuestionType;
  prompt: string;
  mathFormula?: string;
  arabicText?: string;
  imageData?: string;
  attachmentName?: string;
  attachmentType?: string;
  attachmentData?: string;
  tableJson?: string;
  options?: QuestionOption[];
  weight: number;
  difficulty?: 'MUDAH' | 'SEDANG' | 'SULIT';
  isPublished?: boolean;
  updatedAt?: string;
}

export interface AnswerKeySecret {
  questionId: string;
  type: QuestionType;
  correctOptionId?: string;
  correctOptionIds?: string[];
  essayKey?: string;
  rubric?: string;
  explanation?: string;
  weight: number;
  updatedAt?: string;
}

export interface QuestionEditorItem extends QuestionPublic {
  correctOptionId?: string;
  correctOptionIds?: string[];
  essayKey?: string;
  rubric?: string;
  explanation?: string;
}

export interface Exam {
  id: string;
  title: string;
  subjectId?: string;
  subjectName: string;
  classId?: string;
  className: string;
  semester: 'Ganjil' | 'Genap';
  academicYear: string;
  teacherEmail?: string;
  teacherName: string;
  dayName?: string;
  examDate: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  questionCount?: number;
  status: ExamStatus;
  instructions?: string;
  examCode?: string;
  randomizeQuestions?: boolean;
  randomizeOptions?: boolean;
  cameraMode?: CameraMode;
  pgWeight?: number;
  pgComplexWeight?: number;
  essayWeight?: number;
  isLocked?: boolean;
  isPublic?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ExamQrCode {
  id: string;
  examId: string;
  examCode: string;
  subjectName: string;
  className: string;
  examDate: string;
  expiresAt: string;
  active: boolean;
}

export interface ExamSession {
  id: string;
  examId: string;
  examCode?: string;
  studentId?: string;
  studentUid: string;
  studentEmail: string;
  studentName: string;
  className: string;
  subjectName: string;
  teacherName?: string;
  biodataVerified?: boolean;
  biodataSnapshot?: {
    namaLengkap: string;
    kelas: string;
    mataPelajaran: string;
    hariTanggal: string;
  };
  qrVerified?: boolean;
  cameraStatus?: 'TIDAK_AKTIF' | 'AKTIF' | 'DITOLAK';
  cameraConsent?: boolean;
  initialPhotoUrl?: string;
  deviceId?: string;
  ipAddress?: string;
  status: SessionStatus;
  recoveryState?: RecoveryState;
  questionOrder?: string[];
  optionOrders?: Record<string, string[]>;
  answeredCount?: number;
  unansweredCount?: number;
  totalQuestions?: number;
  warningCount?: number;
  serverStartTimeMs?: number;
  extraMinutes?: number;
  startedAt?: string;
  finishedAt?: string;
  lastHeartbeatAt?: string;
  answerVersion?: number;
  resumeApprovedBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface StudentAnswer {
  questionId: string;
  studentUid: string;
  type: QuestionType;
  selectedOptionId?: string;
  selectedOptionIds?: string[];
  essayText?: string;
  version: number;
  updatedAt?: string;
}

export interface ExamResult {
  id: string;
  sessionId: string;
  examId: string;
  studentId?: string;
  studentUid: string;
  studentName: string;
  className: string;
  subjectName: string;
  correctCount?: number;
  wrongCount?: number;
  emptyCount?: number;
  pgScore?: number;
  pgComplexScore?: number;
  essayScore?: number;
  finalScore: number;
  gradingStatus: 'MENUNGGU_PENILAIAN' | 'TERPROSES_OTOMATIS' | 'FINAL_TERKUNCI';
  teacherNote?: string;
  durationTakenSeconds?: number;
  gradedBy?: string;
  locked?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface EssayGradingItem {
  questionId: string;
  studentAnswer: string;
  answerKey?: string;
  rubric?: string;
  maxWeight: number;
  autoScore: number;
  manualScore: number;
  comment?: string;
}

export interface ViolationLog {
  id: string;
  sessionId: string;
  examId: string;
  studentId?: string;
  studentUid: string;
  studentName: string;
  className?: string;
  subjectName?: string;
  type: string;
  severity?: 'RINGAN' | 'SEDANG' | 'TINGGI';
  warningLevel: number;
  description?: string;
  resolved: boolean;
  resolutionAction?: string;
  resolvedBy?: string;
  createdAt?: string;
}

export interface DeviceSession {
  id: string;
  studentUid: string;
  studentEmail: string;
  studentName?: string;
  deviceId: string;
  deviceLabel?: string;
  ipAddress?: string;
  activeSessionId?: string;
  isActive: boolean;
  deviceMismatchAlert?: boolean;
  lastSeenAt?: string;
}

export interface Announcement {
  id: string;
  title: string;
  content: string;
  priority?: 'INFO' | 'PENTING';
  isPublic: boolean;
  createdAt?: string;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole?: string;
  action: string;
  target?: string;
  detail?: string;
  createdAt?: string;
}

export interface SchoolSettings {
  appName: string;
  schoolName: string;
  academicYear: string;
  semester: 'Ganjil' | 'Genap';
  activityType: string;
  timezone: string;
  tagline: string;
  address: string;
  kopHeaderLine1: string;
  kopHeaderLine2: string;
  kopHeaderLine3: string;
  kopSubtext: string;
  principalName: string;
  principalNip: string;
  logoUrl: string;
  kopImageUrl: string;
  heroImageUrl?: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  dateFormat: string;
  defaultDuration: number;
  allowDeviceSwitchVerify: boolean;
  cameraRetentionDays: number;
  cameraPrivacyNotice: string;
  requireFullscreen: boolean;
  maxWarnings: number;
  maintenanceMode: boolean;
  whatsappTemplate: string;
  updatedAt?: string;
}

export type PhotoCategory = 'BERANDA' | 'KEGIATAN' | 'FASILITAS' | 'PRESTASI';

export interface SchoolPhoto {
  id: string;
  title: string;
  caption?: string;
  category: PhotoCategory;
  imageData: string;
  uploadedBy?: string;
  isPublic: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SystemSupabaseConfig {
  supabaseUrl: string;
  supabaseAnonKey?: string;
  enabled: boolean;
  syncNotes?: string;
  updatedBy?: string;
  updatedAt?: string;
}


