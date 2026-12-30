/**
 * Utility for QR Code generation, parsing, GPS Geofencing, Audio feedback, and Device Locking.
 */
import { MasterGuruStaf } from '../types';

export const DEFAULT_SCHOOL_COORDS = {
  latitude: -8.009330,
  longitude: 114.421731,
  radiusMeters: 100,
  secret: 'SMP-NA-PRESENSI-2026'
};

/**
 * Normalizes coordinate values against locale corruption (e.g. -80095497 or comma separators).
 * Checks valid geographic ranges:
 * - Latitude: -11 to 6 (Indonesia)
 * - Longitude: 95 to 141 (Indonesia)
 */
export function normalizeCoordinate(
  raw: any,
  type: 'lat' | 'lng',
  fallback: number
): number {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }

  const str = String(raw).trim().replace(',', '.');
  const val = parseFloat(str);

  if (isNaN(val)) {
    return fallback;
  }

  const inRange = (num: number): boolean => {
    return type === 'lat' ? num >= -11 && num <= 6 : num >= 95 && num <= 141;
  };

  if (inRange(val)) {
    return val;
  }

  // Coba bagi dengan 10, 100, ... sampai 10^9, dan ambil pembagian pertama yang jatuh di dalam rentang
  for (let exp = 1; exp <= 9; exp++) {
    const candidate = val / Math.pow(10, exp);
    if (inRange(candidate)) {
      return candidate;
    }
  }

  return fallback;
}

/**
 * Calculates geographical distance between two lat/lng coordinates in meters using the Haversine formula.
 */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // Earth's radius in meters
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

/**
 * Generates or retrieves the standard QR code string for a teacher/staff member.
 */
export function getTeacherQrCode(teacher: MasterGuruStaf): string {
  if (teacher.kodeUnik && teacher.kodeUnik.trim()) {
    return teacher.kodeUnik.trim();
  }
  const cleanNum = String(teacher.no || 1).padStart(3, '0');
  return `NA-GURU-${cleanNum}`;
}

export const CANONICAL_APP_URL = 'https://wibisono85.github.io/PRESENSI/';

function normalizeBaseUrlForQuery(customOrigin?: string): string {
  const candidate = (customOrigin || '').trim();
  const isPreviewOrLocal =
    !candidate ||
    candidate.includes('ais-dev-') ||
    candidate.includes('ais-pre-') ||
    candidate.includes('localhost') ||
    candidate.includes('127.0.0.1');
  const chosen = isPreviewOrLocal ? CANONICAL_APP_URL : candidate;
  if (!chosen) return '';
  if (chosen.endsWith('/') || /\.html?$/i.test(chosen)) return chosen;
  return `${chosen}/`;
}

/**
 * Generates the direct URL encoded in QR codes for scanning via Google Search Lens / Phone Camera.
 * When a teacher scans this with Google Lens, it directly opens the browser to confirm attendance!
 */
export function getTeacherDirectUrl(teacher: MasterGuruStaf, customOrigin?: string): string {
  const baseWithSlash = normalizeBaseUrlForQuery(customOrigin);
  const code = getTeacherQrCode(teacher);
  return `${baseWithSlash}?action=presensi&kode=${encodeURIComponent(code)}&nama=${encodeURIComponent(teacher.nama)}`;
}

/**
 * Generates direct URL for School Gate poster scannable with Google Lens.
 */
export function getSchoolGateDirectUrl(secret: string = DEFAULT_SCHOOL_COORDS.secret, customOrigin?: string): string {
  const baseWithSlash = normalizeBaseUrlForQuery(customOrigin);
  const token = secret || DEFAULT_SCHOOL_COORDS.secret;
  return `${baseWithSlash}?action=gerbang&token=${encodeURIComponent(token)}`;
}

/**
 * Generates direct URL encoded inside each classroom's QR code poster (16 rombel: VII A - IX H).
 * Example: https://wibisono85.github.io/PRESENSI/?action=kelas&kelas=VII+A&token=...
 */
export function getClassQrUrl(
  kelas: string,
  secret: string = DEFAULT_SCHOOL_COORDS.secret,
  customOrigin?: string
): string {
  const baseWithSlash = normalizeBaseUrlForQuery(customOrigin);
  const token = secret || DEFAULT_SCHOOL_COORDS.secret;
  return `${baseWithSlash}?action=kelas&kelas=${encodeURIComponent(kelas.trim().toUpperCase())}&token=${encodeURIComponent(token)}`;
}

/**
 * Validates and parses a classroom QR payload (URL, query string, or JSON).
 */
export function parseClassQrPayload(
  scannedText: string,
  expectedSecret: string = DEFAULT_SCHOOL_COORDS.secret
): { valid: boolean; kelas?: string; reason?: string } {
  if (!scannedText || !scannedText.trim()) {
    return { valid: false, reason: 'QR kosong' };
  }
  const trimmed = scannedText.trim();
  const secret = (expectedSecret || DEFAULT_SCHOOL_COORDS.secret).trim();

  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.includes('kelas=')) {
      const url = new URL(
        trimmed.startsWith('http')
          ? trimmed
          : `https://dummy.app/${trimmed.startsWith('?') ? trimmed : '?' + trimmed}`
      );
      const kelasParam = (url.searchParams.get('kelas') || '').trim().toUpperCase();
      const tokenParam = (url.searchParams.get('token') || '').trim();
      if (!kelasParam) {
        return { valid: false, reason: 'QR tidak memuat identitas kelas.' };
      }
      if (tokenParam && tokenParam !== secret) {
        return { valid: false, kelas: kelasParam, reason: 'Token keamanan QR kelas tidak cocok.' };
      }
      return { valid: true, kelas: kelasParam };
    }
  } catch (e) {
    // fallback below
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && parsed.kelas) {
      if (parsed.token && parsed.token !== secret) {
        return { valid: false, kelas: String(parsed.kelas).toUpperCase(), reason: 'Token keamanan QR kelas tidak cocok.' };
      }
      return { valid: true, kelas: String(parsed.kelas).trim().toUpperCase() };
    }
  } catch (e) {
    // not JSON
  }

  return { valid: false, reason: 'Format QR bukan QR Kelas resmi sekolah.' };
}

/**
 * Normalizes Indonesian phone numbers for WhatsApp gateways (08xx -> 628xx).
 * Returns empty string if invalid.
 */
export function normalizeWaPhone(raw?: string | null): string {
  if (!raw) return '';
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = '62' + digits.slice(1);
  } else if (digits.startsWith('8')) {
    digits = '62' + digits;
  } else if (!digits.startsWith('62') && digits.length >= 9 && digits.length <= 13) {
    digits = '62' + digits;
  }
  if (digits.length < 10 || digits.length > 16) return '';
  return digits;
}

/**
 * Normalizes teacher name by stripping academic and religious degrees for robust matching.
 * e.g. "Ahmad Zaini, M.Pd" and "Ahmad Zaini, S.Pd.I, M.Pd" both reduce to "ahmadzaini"
 */
export function cleanTeacherName(name: string): string {
  if (!name) return '';
  return name
    .toLowerCase()
    .replace(/\b(s\.pd\.i|s\.pd|m\.pd|s\.kom|s\.mat|ss|s\.fil|drs|dr|ust|h|hj|sh|se|ba)\b/gi, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

/**
 * Finds a teacher from master list based on a scanned QR text, URL or code.
 */
export function findTeacherByQrCode(
  scannedText: string,
  masterList: MasterGuruStaf[]
): MasterGuruStaf | undefined {
  if (!scannedText) return undefined;
  const trimmed = scannedText.trim();

  // 1. Try parsing if it is a full URL (e.g. from Google Lens / QR with URL)
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.includes('?')) {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://dummy.app/${trimmed.startsWith('?') ? trimmed : '?' + trimmed}`);
      const kodeParam = url.searchParams.get('kode');
      const namaParam = url.searchParams.get('nama') || url.searchParams.get('guru');

      if (kodeParam) {
        const match = masterList.find(m => getTeacherQrCode(m).toLowerCase() === kodeParam.toLowerCase());
        if (match) return match;
      }
      if (namaParam) {
        const match = masterList.find(m => m.nama.trim().toLowerCase() === namaParam.trim().toLowerCase()) ||
          masterList.find(m => cleanTeacherName(m.nama) === cleanTeacherName(namaParam));
        if (match) return match;
      }
    }
  } catch (e) {
    // Not a valid URL, continue
  }

  // 2. Try matching JSON format
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed.kodeUnik) {
      const match = masterList.find(m => getTeacherQrCode(m).toLowerCase() === parsed.kodeUnik.toLowerCase());
      if (match) return match;
    }
    if (parsed.nama) {
      const match = masterList.find(m => m.nama.trim().toLowerCase() === parsed.nama.trim().toLowerCase()) ||
        masterList.find(m => cleanTeacherName(m.nama) === cleanTeacherName(parsed.nama));
      if (match) return match;
    }
  } catch (e) {
    // Not JSON
  }

  // 3. Try direct matching kodeUnik or generated code
  const matchByCode = masterList.find(m => {
    const code = getTeacherQrCode(m).toLowerCase();
    return code === trimmed.toLowerCase();
  });
  if (matchByCode) return matchByCode;

  // 4. Try matching full name (exact then degree-tolerant)
  const matchByName = masterList.find(m => m.nama.trim().toLowerCase() === trimmed.toLowerCase()) ||
    masterList.find(m => cleanTeacherName(m.nama) === cleanTeacherName(trimmed));
  if (matchByName) return matchByName;

  // 5. Try matching partial code inside text
  const matchBySubstring = masterList.find(m => {
    const code = getTeacherQrCode(m);
    return trimmed.includes(code);
  });
  if (matchBySubstring) return matchBySubstring;

  return undefined;
}

/**
 * Creates the encoded content for the Official School QR Poster.
 */
export function getSchoolQrContent(secret: string = DEFAULT_SCHOOL_COORDS.secret): string {
  return getSchoolGateDirectUrl(secret);
}

/**
 * Validates whether the scanned code belongs to the official school QR poster.
 */
export function validateSchoolQr(scannedText: string, expectedSecret: string): boolean {
  if (!scannedText) return false;
  const trimmed = scannedText.trim();
  const secret = expectedSecret || DEFAULT_SCHOOL_COORDS.secret;

  // Direct string match
  if (trimmed === secret) return true;

  // URL match
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.includes('token=')) {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://dummy.app/?${trimmed}`);
      const token = url.searchParams.get('token');
      if (token === secret) return true;
    }
  } catch (e) {
    // Not URL
  }

  try {
    const json = JSON.parse(trimmed);
    if (json.type === 'SMP_NA_GATE_QR' || json.secret === secret || json.school?.includes('SMP Nurul Abror')) {
      return true;
    }
  } catch (e) {
    // Not JSON
  }

  if (trimmed.includes('SMP-NA') || trimmed.includes(secret)) {
    return true;
  }

  return false;
}

/**
 * Plays a pleasant audio chime when presensi is successfully scanned.
 */
export function playSuccessChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();

    // 1st note (C6 ~ 1046 Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(880, ctx.currentTime);
    osc1.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.15);

    gain1.gain.setValueAtTime(0.3, ctx.currentTime);
    gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);

    osc1.connect(gain1);
    gain1.connect(ctx.destination);

    osc1.start(ctx.currentTime);
    osc1.stop(ctx.currentTime + 0.35);
  } catch (e) {
    console.log('Audio playback error (ignored):', e);
  }
}

/**
 * Plays a soft alert tone on scan failure or rejected geofence.
 */
export function playErrorBeep() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(220, ctx.currentTime + 0.25);

    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.3);
  } catch (e) {
    console.log('Audio error:', e);
  }
}

/**
 * Device Lock / Anti-Titip Absen helper:
 * Verifies if this device was already used by another teacher today.
 */
const DEVICE_LOCK_KEY_PREFIX = 'smp_na_device_lock_';

export function checkDeviceLock(
  todayISO: string,
  teacherNama: string
): { allowed: boolean; lockedToName?: string } {
  const key = `${DEVICE_LOCK_KEY_PREFIX}${todayISO}`;
  const stored = localStorage.getItem(key);

  if (!stored) {
    return { allowed: true };
  }

  const cleanCurrent = teacherNama.trim().toLowerCase();
  const cleanStored = stored.trim().toLowerCase();

  if (cleanCurrent === cleanStored) {
    return { allowed: true, lockedToName: stored };
  }

  return { allowed: false, lockedToName: stored };
}

export function recordDeviceLock(todayISO: string, teacherNama: string): void {
  const key = `${DEVICE_LOCK_KEY_PREFIX}${todayISO}`;
  localStorage.setItem(key, teacherNama.trim());
}

/**
 * Saved active profile on this mobile phone (so teacher doesn't have to select name every morning).
 */
const SAVED_PROFILE_KEY = 'smp_na_my_teacher_profile';

export function getSavedTeacherProfile(): string {
  return localStorage.getItem(SAVED_PROFILE_KEY) || '';
}

export function saveTeacherProfile(nama: string): void {
  localStorage.setItem(SAVED_PROFILE_KEY, nama.trim());
}

/**
 * Permanent Device Binding (Device_ID stored in browser localStorage + Google Sheets Master_Guru_Staf).
 * Used for both Presensi Mengajar (QR Kelas) and Presensi Hadir/Datang ke Sekolah.
 */
export const DEVICE_ID_STORAGE_KEY = 'smp_na_permanent_device_id_v1';

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim().length >= 8) {
      return existing.trim();
    }
    let nextId = '';
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      nextId = `DEV-${crypto.randomUUID()}`;
    } else {
      const rand = () => Math.random().toString(16).slice(2, 10);
      nextId = `DEV-${Date.now().toString(16)}-${rand()}-${rand()}`;
    }
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, nextId);
    return nextId;
  } catch {
    return 'DEV-FALLBACK-NO-STORAGE';
  }
}

export function getShortDeviceInfo(): string {
  if (typeof navigator === 'undefined') return 'Perangkat';
  const ua = navigator.userAgent || '';
  let os = 'HP/PC';
  if (/android/i.test(ua)) os = 'Android';
  else if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'Mac';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/EdgA?|EdgiOS/i.test(ua)) browser = 'Edge';
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/OPR|Opera/i.test(ua)) browser = 'Opera';
  else if (/CriOS|Chrome/i.test(ua)) browser = 'Chrome';
  else if (/FxiOS|Firefox/i.test(ua)) browser = 'Firefox';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  return `${os} · ${browser}`;
}

export function findTeacherByDeviceId(
  deviceId: string,
  masterList: MasterGuruStaf[]
): MasterGuruStaf | undefined {
  const cleanId = (deviceId || '').trim();
  if (!cleanId) return undefined;
  return masterList.find(m => (m.deviceId || '').trim() === cleanId);
}

export type DeviceBindingStatus =
  | 'matched'
  | 'unregistered_both'
  | 'phone_bound_other'
  | 'teacher_bound_other'
  | 'no_teacher';

export interface DeviceBindingCheckResult {
  status: DeviceBindingStatus;
  allowed: boolean;
  boundTeacher?: MasterGuruStaf;
  teacherBoundInfo?: string;
  message?: string;
}

export function evaluateDeviceBinding(params: {
  deviceId: string;
  selectedTeacher?: MasterGuruStaf | null;
  masterList: MasterGuruStaf[];
}): DeviceBindingCheckResult {
  const cleanId = (params.deviceId || '').trim();
  const phoneOwner = findTeacherByDeviceId(cleanId, params.masterList);
  const target = params.selectedTeacher || undefined;

  if (!target) {
    return {
      status: 'no_teacher',
      allowed: false,
      boundTeacher: phoneOwner,
      message: phoneOwner
        ? `Perangkat ini terdaftar atas nama ${phoneOwner.nama}.`
        : 'Pilih nama guru/staf terlebih dahulu.'
    };
  }

  const targetDeviceId = (target.deviceId || '').trim();

  // Case 1: Phone already belongs to someone else
  if (phoneOwner && phoneOwner.nama.trim().toLowerCase() !== target.nama.trim().toLowerCase()) {
    return {
      status: 'phone_bound_other',
      allowed: false,
      boundTeacher: phoneOwner,
      message: `HP ini sudah terdaftar permanen untuk ${phoneOwner.nama}. Tidak dapat digunakan atas nama ${target.nama}.`
    };
  }

  // Case 2: Both match
  if (targetDeviceId && targetDeviceId === cleanId) {
    return {
      status: 'matched',
      allowed: true,
      boundTeacher: target
    };
  }

  // Case 3: Target teacher is bound to a DIFFERENT phone
  if (targetDeviceId && targetDeviceId !== cleanId) {
    const info = target.deviceInfo ? ` (${target.deviceInfo})` : '';
    return {
      status: 'teacher_bound_other',
      allowed: false,
      boundTeacher: phoneOwner,
      teacherBoundInfo: target.deviceInfo,
      message: `Akun ${target.nama} sudah terdaftar di perangkat lain${info}. Jika ganti HP/browser, hubungi Admin untuk Reset HP.`
    };
  }

  // Case 4: Neither phone nor teacher is bound yet
  return {
    status: 'unregistered_both',
    allowed: false,
    boundTeacher: undefined,
    message: `HP ini belum terdaftar. Daftarkan HP Anda untuk akun ${target.nama} sekali saja.`
  };
}

