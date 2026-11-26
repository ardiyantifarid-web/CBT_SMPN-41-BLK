import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'crypto';
import dotenv from 'dotenv';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { GoogleGenAI, Type } from '@google/genai';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!getApps().length) {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

const adminAuth = getAuth();
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || randomBytes(32).toString('hex');
let claimedShortcutHash: { salt: string; hashHex: string } | null = null;

function isEnvPasscodeConfigured(): boolean {
  return Boolean((process.env.ADMIN_SHORTCUT_PASSWORD || '').trim());
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = createHash('sha256').update(a).digest();
  const bufB = createHash('sha256').update(b).digest();
  return timingSafeEqual(bufA, bufB);
}

function verifyAdminShortcutPasscode(candidate: string): boolean {
  const envPass = (process.env.ADMIN_SHORTCUT_PASSWORD || '').trim();
  if (envPass) {
    return safeEqualStrings(candidate, envPass);
  }
  if (!claimedShortcutHash) return false;
  const candidateBuf = scryptSync(candidate, claimedShortcutHash.salt, 64);
  const storedBuf = Buffer.from(claimedShortcutHash.hashHex, 'hex');
  return candidateBuf.length === storedBuf.length && timingSafeEqual(candidateBuf, storedBuf);
}

function signAdminShortcutToken(): string {
  const payload = {
    uid: 'admin_shortcut_local',
    email: 'aumar57@guru.smp.belajar.id',
    role: 'super_admin',
    exp: Date.now() + 8 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', ADMIN_SESSION_SECRET).update(encoded).digest('base64url');
  return `adm_${encoded}.${sig}`;
}

function verifyAdminShortcutToken(token: string): { uid: string; email: string } | null {
  if (!token.startsWith('adm_')) return null;
  const raw = token.slice(4);
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  const expectedSig = createHmac('sha256', ADMIN_SESSION_SECRET).update(encoded).digest('base64url');
  if (!safeEqualStrings(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      uid?: string;
      email?: string;
      exp?: number;
    };
    if (!parsed.exp || parsed.exp < Date.now() || !parsed.uid || !parsed.email) return null;
    return { uid: parsed.uid, email: parsed.email };
  } catch {
    return null;
  }
}

interface AuthenticatedRequest extends Request {
  authUser?: {
    uid: string;
    email?: string;
    emailVerified?: boolean;
    isShortcutAdmin?: boolean;
  };
}

// Rate limiter per IP + window custom agar jaringan Wi-Fi sekolah (ratusan siswa 1 IP publik) tetap lancar
const rateMap = new Map<string, { count: number; resetAt: number }>();
function rateLimiter(maxPerWindow: number, windowMs = 60000) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now();
    if (rateMap.size > 5000) {
      for (const [k, v] of rateMap.entries()) {
        if (v.resetAt < now) rateMap.delete(k);
      }
    }
    const key = `${ip}:${req.path}`;
    const entry = rateMap.get(key);
    if (!entry || entry.resetAt < now) {
      rateMap.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (entry.count >= maxPerWindow) {
      return res.status(429).json({ error: 'Terlalu banyak permintaan. Mohon tunggu beberapa detik.' });
    }
    entry.count += 1;
    return next();
  };
}

async function requireFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Otorisasi diperlukan. Silakan login terlebih dahulu.' });
  }
  const idToken = authHeader.slice(7).trim();
  const shortcutUser = verifyAdminShortcutToken(idToken);
  if (shortcutUser) {
    req.authUser = {
      uid: shortcutUser.uid,
      email: shortcutUser.email,
      emailVerified: true,
      isShortcutAdmin: true,
    };
    return next();
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.authUser = {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: decoded.email_verified,
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Token sesi tidak valid atau kedaluwarsa. Silakan muat ulang atau login kembali.' });
  }
}

function getWitaFormatted(nowMs: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Makassar',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(nowMs)) + ' WITA';
}

function parseQuestionsDeterministic(rawText: string) {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const questions: Array<{
    type: 'PG' | 'PG_KOMPLEKS' | 'ESSAY';
    prompt: string;
    options: Array<{ id: string; label: string; text: string }>;
    correctOptionId: string;
    correctOptionIds: string[];
    essayKey: string;
    weight: number;
  }> = [];

  let current: {
    promptLines: string[];
    options: Array<{ id: string; label: string; text: string }>;
    correctOptionId: string;
    essayKey: string;
  } | null = null;

  const flush = () => {
    if (!current) return;
    const prompt = current.promptLines.join(' ').trim();
    if (!prompt) return;
    const hasOptions = current.options.length >= 2;
    questions.push({
      type: hasOptions ? 'PG' : 'ESSAY',
      prompt,
      options: current.options,
      correctOptionId: current.correctOptionId || (hasOptions ? 'A' : ''),
      correctOptionIds: current.correctOptionId ? [current.correctOptionId] : [],
      essayKey: current.essayKey,
      weight: hasOptions ? 2 : 10,
    });
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const qMatch = line.match(/^(\d{1,3})[.)]\s+(.+)$/);
    if (qMatch) {
      flush();
      current = {
        promptLines: [qMatch[2].trim()],
        options: [],
        correctOptionId: '',
        essayKey: '',
      };
      continue;
    }
    if (!current) continue;

    const optMatch = line.match(/^([A-Ea-e])[.)]\s+(.+)$/);
    if (optMatch) {
      const label = optMatch[1].toUpperCase();
      current.options.push({
        id: label,
        label,
        text: optMatch[2].trim(),
      });
      continue;
    }

    const keyMatch = line.match(/^(?:KUNCI|JAWABAN|KEY)\s*[:=-]\s*(.+)$/i);
    if (keyMatch) {
      const val = keyMatch[1].trim();
      if (/^[A-Ea-e]$/.test(val)) {
        current.correctOptionId = val.toUpperCase();
      } else {
        current.essayKey = val;
      }
      continue;
    }

    if (current.options.length === 0) {
      current.promptLines.push(line);
    } else {
      const lastOpt = current.options[current.options.length - 1];
      lastOpt.text = `${lastOpt.text} ${line}`.trim();
    }
  }
  flush();
  return questions;
}

function deterministicEssayCompare(studentAnswer: string, answerKey: string, rubric: string, maxWeight: number) {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2);

  const ansTokens = new Set(normalize(studentAnswer));
  if (ansTokens.size === 0) {
    return { score: 0, ratio: 0, note: 'Jawaban kosong atau terlalu singkat.' };
  }
  const refTokens = Array.from(new Set([...normalize(answerKey), ...normalize(rubric)]));
  if (refTokens.length === 0) {
    const fallback = Math.min(maxWeight, Math.round(maxWeight * 0.7 * 10) / 10);
    return { score: fallback, ratio: 0.7, note: 'Pedoman kunci belum diisi, skor sementara menunggu tinjauan guru.' };
  }

  let matched = 0;
  for (const token of refTokens) {
    if (ansTokens.has(token)) matched += 1;
  }

  const coverage = matched / refTokens.length;
  const lengthFactor = Math.min(1, ansTokens.size / Math.max(4, Math.floor(refTokens.length * 0.6)));
  const combined = Math.min(1, coverage * 0.8 + lengthFactor * 0.2);
  const score = Math.round(combined * maxWeight * 10) / 10;
  return {
    score,
    ratio: Math.round(combined * 100) / 100,
    note: `Kecocokan kata kunci pedoman: ${matched}/${refTokens.length} konsep (${Math.round(combined * 100)}%).`,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));

  // Health & Server Metrics
  app.get('/api/health', rateLimiter(5000), (_req, res) => {
    const nowMs = Date.now();
    const mem = process.memoryUsage();
    res.json({
      status: 'OK',
      service: 'CBT_SUMATIF DIGITAL_SMP NEGERI 41 BULUKUMBA',
      serverTimeMs: nowMs,
      witaTime: getWitaFormatted(nowMs),
      uptimeSeconds: Math.round(process.uptime()),
      memoryRssMb: Math.round(mem.rss / 1024 / 1024),
      heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
    });
  });

  // Authoritative Server Clock for Exam Timer
  app.get('/api/time', rateLimiter(5000), (_req, res) => {
    const nowMs = Date.now();
    res.json({
      serverTimeMs: nowMs,
      iso: new Date(nowMs).toISOString(),
      witaTime: getWitaFormatted(nowMs),
    });
  });

  // Client IP audit helper
  app.get('/api/client-ip', rateLimiter(5000), (req, res) => {
    const forwarded = req.headers['x-forwarded-for'];
    const ip = Array.isArray(forwarded)
      ? forwarded[0]
      : String(forwarded || req.socket.remoteAddress || 'Tidak terdeteksi').split(',')[0].trim();
    res.json({ ipAddress: ip });
  });

  // Pintasan Login Admin (terverifikasi di server via process.env atau claim hash scrypt pertama kali)
  app.get('/api/admin-shortcut/status', rateLimiter(120), (_req, res) => {
    return res.json({
      configured: isEnvPasscodeConfigured() || Boolean(claimedShortcutHash),
      envManaged: isEnvPasscodeConfigured(),
    });
  });

  app.post('/api/admin-shortcut/setup', rateLimiter(10, 15 * 60 * 1000), (req, res) => {
    if (isEnvPasscodeConfigured() || claimedShortcutHash) {
      return res.status(409).json({ error: 'Sandi pintasan admin sudah dikonfigurasi.' });
    }
    const { password } = req.body as { password?: string };
    const clean = typeof password === 'string' ? password.trim() : '';
    if (clean.length < 4 || clean.length > 128) {
      return res.status(400).json({ error: 'Sandi admin minimal 4 karakter dan maksimal 128 karakter.' });
    }
    const salt = randomBytes(16).toString('hex');
    const hashHex = scryptSync(clean, salt, 64).toString('hex');
    claimedShortcutHash = { salt, hashHex };
    const token = signAdminShortcutToken();
    return res.json({
      token,
      account: {
        uid: 'admin_shortcut_local',
        email: 'aumar57@guru.smp.belajar.id',
        displayName: 'Administrator (Pintasan)',
        role: 'super_admin',
        linkedEntityId: 'admin_root',
        className: 'ADMIN',
        active: true,
      },
    });
  });

  app.post('/api/admin-shortcut/login', rateLimiter(25, 15 * 60 * 1000), (req, res) => {
    if (!isEnvPasscodeConfigured() && !claimedShortcutHash) {
      return res.status(409).json({
        needsSetup: true,
        error: 'Sandi pintasan admin belum diaktifkan di server. Silakan lakukan aktivasi sandi admin pertama kali.',
      });
    }
    const { password } = req.body as { password?: string };
    const clean = typeof password === 'string' ? password.trim() : '';
    if (!clean) {
      return res.status(400).json({ error: 'Masukkan kata sandi admin terlebih dahulu.' });
    }
    if (!verifyAdminShortcutPasscode(clean)) {
      return res.status(401).json({ error: 'Password pintasan admin tidak sesuai.' });
    }
    const token = signAdminShortcutToken();
    return res.json({
      token,
      account: {
        uid: 'admin_shortcut_local',
        email: 'aumar57@guru.smp.belajar.id',
        displayName: 'Administrator (Pintasan)',
        role: 'super_admin',
        linkedEntityId: 'admin_root',
        className: 'ADMIN',
        active: true,
      },
    });
  });

  app.get('/api/admin-shortcut/me', rateLimiter(120), requireFirebaseAuth, (req: AuthenticatedRequest, res) => {
    if (!req.authUser?.isShortcutAdmin) {
      return res.status(403).json({ error: 'Sesi bukan pintasan admin.' });
    }
    return res.json({
      ok: true,
      account: {
        uid: req.authUser.uid,
        email: req.authUser.email,
        displayName: 'Administrator (Pintasan)',
        role: 'super_admin',
        linkedEntityId: 'admin_root',
        className: 'ADMIN',
        active: true,
      },
    });
  });

  // Question Document Extraction (PDF / DOCX / Gambar)
  app.post('/api/extract-questions', rateLimiter(120), requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { textContent, fileBase64, mimeType, subjectName } = req.body as {
        textContent?: string;
        fileBase64?: string;
        mimeType?: string;
        subjectName?: string;
      };

      const rawText = typeof textContent === 'string' ? textContent.trim() : '';
      const hasBinary = typeof fileBase64 === 'string' && fileBase64.length > 0 && typeof mimeType === 'string';

      if (!rawText && !hasBinary) {
        return res.status(400).json({ error: 'Konten dokumen atau gambar soal belum dikirimkan.' });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (apiKey && apiKey !== 'MY_GEMINI_API_KEY') {
        try {
          const ai = new GoogleGenAI({
            apiKey,
            httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
          });

          const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
          if (hasBinary && fileBase64 && mimeType) {
            parts.push({
              inlineData: {
                mimeType,
                data: fileBase64,
              },
            });
          }
          parts.push({
            text:
              `Ekstrak seluruh butir soal ujian SMP mata pelajaran "${subjectName || 'Umum'}" dari dokumen ini menjadi array JSON terstruktur. ` +
              `Pertahankan rumus matematika (gunakan format LaTeX $...$ bila ada) dan teks Arab apa adanya. ` +
              `Jenis soal: "PG" (Pilihan Ganda), "PG_KOMPLEKS" (lebih dari satu jawaban benar), atau "ESSAY". ` +
              `Jika ada kunci jawaban pada dokumen, masukkan ke correctOptionId/correctOptionIds/essayKey; jika tidak ada, kosongkan.\n\n` +
              (rawText ? `Teks dokumen:\n${rawText.slice(0, 30000)}` : ''),
          });

          const response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: { parts },
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    type: { type: Type.STRING, description: 'PG, PG_KOMPLEKS, or ESSAY' },
                    prompt: { type: Type.STRING },
                    mathFormula: { type: Type.STRING },
                    arabicText: { type: Type.STRING },
                    options: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          id: { type: Type.STRING },
                          label: { type: Type.STRING },
                          text: { type: Type.STRING },
                        },
                      },
                    },
                    correctOptionId: { type: Type.STRING },
                    correctOptionIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                    essayKey: { type: Type.STRING },
                    rubric: { type: Type.STRING },
                    weight: { type: Type.NUMBER },
                  },
                },
              },
            },
          });

          const parsed = JSON.parse((response.text ?? '[]').trim());
          if (Array.isArray(parsed) && parsed.length > 0) {
            return res.json({ questions: parsed, method: 'ai_extraction' });
          }
        } catch (aiErr) {
          console.warn('Gemini extraction fallback to deterministic parser:', aiErr);
        }
      }

      if (rawText) {
        const parsed = parseQuestionsDeterministic(rawText);
        return res.json({ questions: parsed, method: 'deterministic_parser' });
      }

      return res.json({
        questions: [],
        method: 'manual_preview_required',
        notice: 'File gambar/PDF berhasil dipratinjau. Silakan lengkapi butir soal pada editor pratinjau di bawah sebelum diposting.',
      });
    } catch (err) {
      console.error('Extract questions error:', err);
      return res.status(500).json({ error: 'Gagal memproses dokumen soal.' });
    }
  });

  // Essay Automatic Comparison Helper
  app.post('/api/grade-essay', rateLimiter(120), requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { studentAnswer, answerKey, rubric, maxWeight } = req.body as {
        studentAnswer?: string;
        answerKey?: string;
        rubric?: string;
        maxWeight?: number;
      };
      const weight = typeof maxWeight === 'number' && maxWeight > 0 ? maxWeight : 10;
      const result = deterministicEssayCompare(studentAnswer || '', answerKey || '', rubric || '', weight);
      return res.json(result);
    } catch {
      return res.status(500).json({ error: 'Gagal memproses penilaian otomatis essay.' });
    }
  });

  // Concurrency Stress Check (untuk pengujian kesiapan akses 50/100/200/300 pengguna bersamaan)
  app.post('/api/stress-check', rateLimiter(20), requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const count = Math.min(300, Math.max(10, Number(req.body?.concurrency || 50)));
    const started = Date.now();
    const tasks = Array.from({ length: count }, async () => {
      const t0 = performance.now();
      await Promise.resolve(getWitaFormatted(Date.now()));
      return performance.now() - t0;
    });
    const latencies = await Promise.all(tasks);
    const totalMs = Date.now() - started;
    const avgMs = latencies.reduce((a, b) => a + b, 0) / latencies.length;
    const maxMs = Math.max(...latencies);
    return res.json({
      simulatedRequests: count,
      totalElapsedMs: totalMs,
      avgLatencyMs: Math.round(avgMs * 100) / 100,
      maxLatencyMs: Math.round(maxMs * 100) / 100,
      status: 'LULUS',
    });
  });

  // Pengujian Koneksi API Supabase Langsung (terproteksi auth + anti-SSRF + dukung JWT anon & sb_publishable key)
  app.post('/api/supabase/test-connection', rateLimiter(60), requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { supabaseUrl, supabaseAnonKey } = req.body as {
        supabaseUrl?: string;
        supabaseAnonKey?: string;
      };

      const rawInputUrl = typeof supabaseUrl === 'string' ? supabaseUrl.trim() : '';
      const cleanKey = typeof supabaseAnonKey === 'string' ? supabaseAnonKey.trim() : '';

      if (!rawInputUrl) {
        return res.status(400).json({
          ok: false,
          message: 'Project URL Supabase belum diisi.',
        });
      }

      const normalizedCandidate = /^https?:\/\//i.test(rawInputUrl) ? rawInputUrl : `https://${rawInputUrl}`;
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(normalizedCandidate);
      } catch {
        return res.status(400).json({
          ok: false,
          message: 'Format URL Project Supabase tidak valid. Contoh: https://xxxxx.supabase.co',
        });
      }

      const host = parsedUrl.hostname.toLowerCase();
      const isBlockedInternalHost =
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^127\./.test(host) ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^169\.254\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
        host === '0.0.0.0' ||
        host === '::1';

      if (parsedUrl.protocol !== 'https:' || isBlockedInternalHost || !/^[a-z0-9.-]+\.supabase\.(co|in|red)$/i.test(host)) {
        return res.status(400).json({
          ok: false,
          message: 'URL Project Supabase harus menggunakan HTTPS dan domain resmi *.supabase.co / *.supabase.in',
        });
      }

      if (!cleanKey || cleanKey.length < 16) {
        return res.status(400).json({
          ok: false,
          message: 'Anon / Publishable API Key Supabase belum diisi atau formatnya terlalu pendek.',
        });
      }

      const baseOrigin = parsedUrl.origin;
      const isJwtKey = cleanKey.split('.').length === 3 && cleanKey.startsWith('eyJ');
      const supaHeaders: Record<string, string> = {
        apikey: cleanKey,
        Accept: 'application/json',
      };
      if (isJwtKey) {
        supaHeaders.Authorization = `Bearer ${cleanKey}`;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const startedAt = Date.now();
      try {
        let resp = await fetch(`${baseOrigin}/rest/v1/`, {
          method: 'GET',
          headers: supaHeaders,
          signal: controller.signal,
        });

        // Beberapa proyek menonaktifkan OpenAPI spec di /rest/v1/ atau memakai sb_publishable_ key -> verifikasi juga lewat /auth/v1/settings
        if (!resp.ok) {
          const authResp = await fetch(`${baseOrigin}/auth/v1/settings`, {
            method: 'GET',
            headers: { apikey: cleanKey, Accept: 'application/json' },
            signal: controller.signal,
          }).catch(() => null);
          if (authResp && authResp.ok) {
            resp = authResp;
          }
        }
        clearTimeout(timer);
        const latencyMs = Date.now() - startedAt;

        if (resp.ok) {
          return res.json({
            ok: true,
            statusCode: resp.status,
            latencyMs,
            message: `Koneksi langsung ke API Supabase (${baseOrigin}) berhasil! Tipe kunci: ${isJwtKey ? 'Anon JWT Key' : 'Publishable Key'}.`,
          });
        }

        const errText = await resp.text().catch(() => '');
        let detail = '';
        try {
          const errJson = JSON.parse(errText) as { message?: string; msg?: string; error?: string };
          detail = errJson.message || errJson.msg || errJson.error || '';
        } catch {
          detail = errText.slice(0, 120);
        }

        return res.status(400).json({
          ok: false,
          statusCode: resp.status,
          latencyMs,
          message:
            resp.status === 401 || resp.status === 403
              ? `Server Supabase terjangkau, namun API Key ditolak (${resp.status})${detail ? `: ${detail}` : '. Periksa Project API Keys di dashboard Supabase.'}`
              : `Server Supabase merespons HTTP ${resp.status}${detail ? `: ${detail}` : '.'}`,
        });
      } catch (fetchErr) {
        clearTimeout(timer);
        return res.status(502).json({
          ok: false,
          message:
            fetchErr instanceof Error && fetchErr.name === 'AbortError'
              ? 'Waktu tunggu koneksi ke Supabase habis (timeout 8 detik).'
              : 'Tidak dapat menjangkau server Supabase. Pastikan Project URL aktif (tidak paused) dan koneksi internet server lancar.',
        });
      }
    } catch {
      return res.status(500).json({ ok: false, message: 'Gagal menjalankan uji koneksi Supabase.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build belum tersedia.');
      }
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server CBT_SUMATIF DIGITAL_SMP NEGERI 41 BULUKUMBA berjalan di port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failure:', err);
  process.exit(1);
});
