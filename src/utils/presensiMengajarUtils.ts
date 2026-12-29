import {
  AppSettings,
  DataCutiRecord,
  HariSekolah,
  JadwalSlot,
  LogPresensi,
  MasterGuruStaf,
  PresensiMengajarRecord,
  SesiMengajar
} from '../types';
import {
  ALL_ROSTER_CLASSES,
  KELOMPOK_PUTRA,
  cariKodeGuru,
  filterActiveTermSlots,
  formatClassCompact,
  normalizeSessionLabel,
  normalizeTeacherNameStrict,
  toTitleCaseMapel
} from './jadwalEngine';
import { findActiveCutiForTeacher } from './cutiUtils';
import { getHariFromDate } from './dateUtils';
import { normalizeWaPhone } from './qrAndGeoUtils';

export interface MengajarSessionMeta {
  sesi: SesiMengajar;
  label: string;
  jamMulai: string;
  jamSelesai: string;
}

export const MENGAJAR_SESSIONS: MengajarSessionMeta[] = [
  { sesi: 'Jam I-II', label: 'Jam I–II', jamMulai: '07:30', jamSelesai: '08:30' },
  { sesi: 'Jam III-IV', label: 'Jam III–IV', jamMulai: '08:30', jamSelesai: '09:30' },
  { sesi: 'Jam V-VI', label: 'Jam V–VI', jamMulai: '10:00', jamSelesai: '11:00' }
];

export function toMinutesHHMM(hhmm?: string | null): number {
  if (!hhmm) return -1;
  const parts = String(hhmm).trim().replace('.', ':').split(':');
  if (parts.length < 2) return -1;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m)) return -1;
  return h * 60 + m;
}

export function formatMinutesHHMM(totalMinutes: number): string {
  const clamped = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addMinutesHHMM(hhmm: string, delta: number): string {
  const mins = toMinutesHHMM(hhmm);
  if (mins < 0) return hhmm;
  return formatMinutesHHMM(mins + delta);
}

export function getSessionMeta(sesi?: string | null): MengajarSessionMeta {
  const norm = normalizeSessionLabel(sesi);
  return MENGAJAR_SESSIONS.find((s) => s.sesi === norm) || MENGAJAR_SESSIONS[0];
}

export function getReminderTimeForSession(sesi: SesiMengajar, leadMenit: number = 5): string {
  const meta = getSessionMeta(sesi);
  return addMinutesHHMM(meta.jamMulai, -Math.max(0, leadMenit));
}

export function getLateThresholdForSession(sesi: SesiMengajar, toleransiMenit: number = 15): string {
  const meta = getSessionMeta(sesi);
  return addMinutesHHMM(meta.jamMulai, Math.max(0, toleransiMenit));
}

export function detectActiveMengajarSession(hhmm?: string): SesiMengajar {
  const nowMins = toMinutesHHMM(
    hhmm ||
      new Date().toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      })
  );
  if (nowMins < 0) return 'Jam I-II';
  // 00:00 - 08:24 => Jam I-II; 08:25 - 09:54 => Jam III-IV; >= 09:55 => Jam V-VI
  if (nowMins < 8 * 60 + 25) return 'Jam I-II';
  if (nowMins < 9 * 60 + 55) return 'Jam III-IV';
  return 'Jam V-VI';
}

export function evaluateMengajarScanStatus(
  jamScan: string,
  jamMulai: string,
  toleransiMenit: number = 15
): { status: 'Tepat Waktu' | 'Terlambat'; batasTepatWaktu: string; selisihMenit: number } {
  const batasTepatWaktu = addMinutesHHMM(jamMulai, Math.max(0, toleransiMenit));
  const scanMins = toMinutesHHMM(jamScan);
  const batasMins = toMinutesHHMM(batasTepatWaktu);
  const startMins = toMinutesHHMM(jamMulai);
  if (scanMins < 0 || batasMins < 0 || startMins < 0) {
    return { status: 'Tepat Waktu', batasTepatWaktu, selisihMenit: 0 };
  }
  return {
    status: scanMins <= batasMins ? 'Tepat Waktu' : 'Terlambat',
    batasTepatWaktu,
    selisihMenit: Math.max(0, scanMins - startMins)
  };
}

export function isSameClass(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return formatClassCompact(a) === formatClassCompact(b);
}

export function findMasterForSlot(
  masterList: MasterGuruStaf[],
  namaGuru?: string,
  kodeGuru?: number
): MasterGuruStaf | undefined {
  if (kodeGuru && kodeGuru > 0) {
    const byCode = masterList.find((m) => cariKodeGuru(m) === kodeGuru);
    if (byCode) return byCode;
  }
  const targetNorm = normalizeTeacherNameStrict(namaGuru);
  if (!targetNorm) return undefined;
  return (
    masterList.find((m) => m.nama.trim().toLowerCase() === (namaGuru || '').trim().toLowerCase()) ||
    masterList.find((m) => normalizeTeacherNameStrict(m.nama) === targetNorm)
  );
}

export function getScheduledSlotForClassSession(params: {
  tanggal: string;
  hari?: HariSekolah;
  sesi: SesiMengajar;
  kelas: string;
  jadwalList?: JadwalSlot[];
  settings?: AppSettings;
}): JadwalSlot | undefined {
  const hari = (params.hari || (getHariFromDate(params.tanggal) as HariSekolah) || '').toLowerCase();
  const activeSlots = filterActiveTermSlots(
    params.jadwalList,
    params.settings?.jadwalTahunAjaran,
    params.settings?.jadwalSemester
  );
  return activeSlots.find(
    (s) =>
      (s.hari || '').trim().toLowerCase() === hari &&
      normalizeSessionLabel(s.sesi) === params.sesi &&
      isSameClass(s.kelas, params.kelas)
  );
}

export function getTeacherSlotsForDate(params: {
  teacher: MasterGuruStaf;
  tanggal: string;
  jadwalList?: JadwalSlot[];
  settings?: AppSettings;
}): JadwalSlot[] {
  const hari = (getHariFromDate(params.tanggal) as HariSekolah).toLowerCase();
  const activeSlots = filterActiveTermSlots(
    params.jadwalList,
    params.settings?.jadwalTahunAjaran,
    params.settings?.jadwalSemester
  );
  const kode = cariKodeGuru(params.teacher);
  const normName = normalizeTeacherNameStrict(params.teacher.nama);

  const slots = activeSlots.filter((s) => {
    if ((s.hari || '').trim().toLowerCase() !== hari) return false;
    if (kode !== null && s.kodeGuru === kode) return true;
    return normalizeTeacherNameStrict(s.namaGuru) === normName;
  });

  const order = (sesi: string) => {
    const norm = normalizeSessionLabel(sesi);
    if (norm === 'Jam I-II') return 1;
    if (norm === 'Jam III-IV') return 2;
    if (norm === 'Jam V-VI') return 3;
    return 9;
  };
  return slots.sort((a, b) => order(a.sesi) - order(b.sesi));
}

export interface ClassMonitorCard {
  kelas: string;
  kelompok: 'Putra' | 'Putri';
  sesi: SesiMengajar;
  jamMulai: string;
  jamSelesai: string;
  batasTepatWaktu: string;
  mapel: string;
  kodeGuruTerjadwal?: number;
  namaGuruTerjadwal: string;
  noWaGuru: string;
  state: 'terisi' | 'terlambat' | 'inval' | 'izin_cuti' | 'belum_scan' | 'kosong';
  stateLabel: string;
  record?: PresensiMengajarRecord;
  excuseReason?: string;
}

export interface ClassMonitorSummary {
  totalKelas: number;
  terisiCount: number;
  terlambatCount: number;
  invalCount: number;
  izinCutiCount: number;
  belumScanCount: number;
  kosongCount: number;
  cards: ClassMonitorCard[];
}

function findExcuseForTeacher(
  teacherName: string,
  tanggal: string,
  cutiList: DataCutiRecord[],
  dailyLogs: LogPresensi[]
): string | null {
  const normTarget = normalizeTeacherNameStrict(teacherName);
  const activeCuti = findActiveCutiForTeacher(teacherName, tanggal, cutiList, dailyLogs);
  if (activeCuti) {
    return `Cuti (${activeCuti.jenisCuti})`;
  }
  const todayLog = dailyLogs.find(
    (l) =>
      l.tanggal === tanggal &&
      (l.nama.trim().toLowerCase() === teacherName.trim().toLowerCase() ||
        normalizeTeacherNameStrict(l.nama) === normTarget)
  );
  if (!todayLog) return null;
  const st = (todayLog.status || '').trim();
  if (st === 'Cuti') return 'Cuti';
  if (st === 'Izin') return 'Izin';
  if (st === 'Sakit') return 'Sakit';
  if (st === 'Dinas Luar') return 'Dinas Luar';
  if (st.startsWith('Alpa')) return st;
  return null;
}

export function buildClassSessionMonitor(params: {
  tanggal: string;
  sesi: SesiMengajar;
  jadwalList?: JadwalSlot[];
  masterList: MasterGuruStaf[];
  cutiList?: DataCutiRecord[];
  dailyLogs?: LogPresensi[];
  mengajarLogs?: PresensiMengajarRecord[];
  settings?: AppSettings;
}): ClassMonitorSummary {
  const {
    tanggal,
    sesi,
    jadwalList,
    masterList,
    cutiList = [],
    dailyLogs = [],
    mengajarLogs = [],
    settings
  } = params;

  const meta = getSessionMeta(sesi);
  const toleransi = settings?.mengajarToleransiMenit ?? 15;
  const batasTepatWaktu = addMinutesHHMM(meta.jamMulai, toleransi);
  const hari = (getHariFromDate(tanggal) as HariSekolah).toLowerCase();

  const activeSlots = filterActiveTermSlots(
    jadwalList,
    settings?.jadwalTahunAjaran,
    settings?.jadwalSemester
  ).filter((s) => (s.hari || '').trim().toLowerCase() === hari && normalizeSessionLabel(s.sesi) === sesi);

  const sessionRecords = mengajarLogs.filter(
    (r) => r.tanggal === tanggal && normalizeSessionLabel(r.sesi) === sesi
  );

  let terisiCount = 0;
  let terlambatCount = 0;
  let invalCount = 0;
  let izinCutiCount = 0;
  let belumScanCount = 0;
  let kosongCount = 0;

  const cards: ClassMonitorCard[] = ALL_ROSTER_CLASSES.map((kelas) => {
    const kelompok: 'Putra' | 'Putri' = KELOMPOK_PUTRA.includes(kelas) ? 'Putra' : 'Putri';
    const slot = activeSlots.find((s) => isSameClass(s.kelas, kelas));
    const rec = sessionRecords.find((r) => isSameClass(r.kelas, kelas));

    if (!slot && !rec) {
      kosongCount++;
      return {
        kelas,
        kelompok,
        sesi,
        jamMulai: meta.jamMulai,
        jamSelesai: meta.jamSelesai,
        batasTepatWaktu,
        mapel: '-',
        namaGuruTerjadwal: 'Tidak ada jadwal',
        noWaGuru: '',
        state: 'kosong',
        stateLabel: 'Kosong'
      };
    }

    const masterMatch = findMasterForSlot(
      masterList,
      slot?.namaGuru || rec?.namaGuruTerjadwal,
      slot?.kodeGuru || rec?.kodeGuruTerjadwal
    );
    const namaGuruTerjadwal = masterMatch?.nama || slot?.namaGuru || rec?.namaGuruTerjadwal || '-';
    const mapel = toTitleCaseMapel(slot?.namaMapel || slot?.kodeMapel || rec?.mapel || '-');
    const noWaGuru = normalizeWaPhone(masterMatch?.noWa);
    const excuse = findExcuseForTeacher(namaGuruTerjadwal, tanggal, cutiList, dailyLogs);

    if (rec) {
      if (rec.isPengganti) {
        invalCount++;
        return {
          kelas,
          kelompok,
          sesi,
          jamMulai: meta.jamMulai,
          jamSelesai: meta.jamSelesai,
          batasTepatWaktu,
          mapel,
          kodeGuruTerjadwal: slot?.kodeGuru || rec.kodeGuruTerjadwal,
          namaGuruTerjadwal,
          noWaGuru,
          state: 'inval',
          stateLabel: 'Inval / Pengganti',
          record: rec,
          excuseReason: excuse || undefined
        };
      }
      if (rec.status === 'Izin/Cuti') {
        izinCutiCount++;
        return {
          kelas,
          kelompok,
          sesi,
          jamMulai: meta.jamMulai,
          jamSelesai: meta.jamSelesai,
          batasTepatWaktu,
          mapel,
          kodeGuruTerjadwal: slot?.kodeGuru || rec.kodeGuruTerjadwal,
          namaGuruTerjadwal,
          noWaGuru,
          state: 'izin_cuti',
          stateLabel: 'Izin / Cuti',
          record: rec,
          excuseReason: excuse || 'Izin/Cuti'
        };
      }
      if (rec.status === 'Terlambat') {
        terlambatCount++;
        return {
          kelas,
          kelompok,
          sesi,
          jamMulai: meta.jamMulai,
          jamSelesai: meta.jamSelesai,
          batasTepatWaktu,
          mapel,
          kodeGuruTerjadwal: slot?.kodeGuru || rec.kodeGuruTerjadwal,
          namaGuruTerjadwal,
          noWaGuru,
          state: 'terlambat',
          stateLabel: 'Terlambat',
          record: rec
        };
      }
      terisiCount++;
      return {
        kelas,
        kelompok,
        sesi,
        jamMulai: meta.jamMulai,
        jamSelesai: meta.jamSelesai,
        batasTepatWaktu,
        mapel,
        kodeGuruTerjadwal: slot?.kodeGuru || rec.kodeGuruTerjadwal,
        namaGuruTerjadwal,
        noWaGuru,
        state: 'terisi',
        stateLabel: 'Terisi',
        record: rec
      };
    }

    if (excuse) {
      izinCutiCount++;
      return {
        kelas,
        kelompok,
        sesi,
        jamMulai: meta.jamMulai,
        jamSelesai: meta.jamSelesai,
        batasTepatWaktu,
        mapel,
        kodeGuruTerjadwal: slot?.kodeGuru,
        namaGuruTerjadwal,
        noWaGuru,
        state: 'izin_cuti',
        stateLabel: excuse,
        excuseReason: excuse
      };
    }

    belumScanCount++;
    return {
      kelas,
      kelompok,
      sesi,
      jamMulai: meta.jamMulai,
      jamSelesai: meta.jamSelesai,
      batasTepatWaktu,
      mapel,
      kodeGuruTerjadwal: slot?.kodeGuru,
      namaGuruTerjadwal,
      noWaGuru,
      state: 'belum_scan',
      stateLabel: 'Belum Scan'
    };
  });

  return {
    totalKelas: ALL_ROSTER_CLASSES.length,
    terisiCount,
    terlambatCount,
    invalCount,
    izinCutiCount,
    belumScanCount,
    kosongCount,
    cards
  };
}

export interface WaPersonalRecipient {
  nama: string;
  kodeGuru?: number;
  noWa: string;
  kelas: string;
  mapel: string;
  sesi: SesiMengajar;
  jamMulai: string;
  jamSelesai: string;
  batasTepatWaktu: string;
  waktuKirim: string;
  pesan: string;
}

export interface WaPersonalExcluded {
  nama: string;
  kelas: string;
  mapel: string;
  alasan: string;
}

export function buildWaPersonalMessage(params: {
  nama: string;
  kelas: string;
  mapel: string;
  sesi: SesiMengajar;
  jamMulai: string;
  jamSelesai: string;
  batasTepatWaktu: string;
  leadMenit?: number;
  toleransiMenit?: number;
  appPublicUrl?: string;
  qrSecret?: string;
}): string {
  const lead = params.leadMenit ?? 5;
  const tol = params.toleransiMenit ?? 15;
  const baseUrl = (params.appPublicUrl || 'https://wibisono85.github.io/PRESENSI/').replace(/\/?$/, '/');
  const tokenPart = params.qrSecret ? `&token=${encodeURIComponent(params.qrSecret)}` : '';
  const directLink = `${baseUrl}?action=kelas&kelas=${encodeURIComponent(params.kelas)}${tokenPart}`;

  return [
    `Assalamu'alaikum Wr. Wb.`,
    `Yth. *${params.nama}*,`,
    ``,
    `Pengingat mengajar *${lead} menit lagi*:`,
    `• Sesi: *${params.sesi}* (${params.jamMulai}–${params.jamSelesai} WIB)`,
    `• Kelas: *${params.kelas}*`,
    `• Mapel: *${params.mapel}*`,
    `• Batas tepat waktu: *${params.batasTepatWaktu} WIB* (toleransi ${tol} menit)`,
    ``,
    `Saat tiba di kelas, silakan scan *QR Kelas ${params.kelas}* dan isi jurnal singkat melalui aplikasi:`,
    `${directLink}`,
    ``,
    `Terima kasih. _Sistem Presensi Mengajar SMP Nurul Abror Al-Robbaniyin_`
  ].join('\n');
}

export function evaluateWaPersonalRecipients(params: {
  tanggal: string;
  sesi: SesiMengajar;
  jadwalList?: JadwalSlot[];
  masterList: MasterGuruStaf[];
  cutiList?: DataCutiRecord[];
  dailyLogs?: LogPresensi[];
  mengajarLogs?: PresensiMengajarRecord[];
  settings?: AppSettings;
}): {
  eligible: WaPersonalRecipient[];
  excluded: WaPersonalExcluded[];
  waktuKirimIdeal: string;
  batasTepatWaktu: string;
} {
  const {
    tanggal,
    sesi,
    jadwalList,
    masterList,
    cutiList = [],
    dailyLogs = [],
    mengajarLogs = [],
    settings
  } = params;

  const meta = getSessionMeta(sesi);
  const leadMenit = settings?.waPersonalLeadMenit ?? 5;
  const toleransiMenit = settings?.mengajarToleransiMenit ?? 15;
  const waktuKirimIdeal = addMinutesHHMM(meta.jamMulai, -leadMenit);
  const batasTepatWaktu = addMinutesHHMM(meta.jamMulai, toleransiMenit);
  const hari = (getHariFromDate(tanggal) as HariSekolah).toLowerCase();

  const activeSlots = filterActiveTermSlots(
    jadwalList,
    settings?.jadwalTahunAjaran,
    settings?.jadwalSemester
  ).filter((s) => (s.hari || '').trim().toLowerCase() === hari && normalizeSessionLabel(s.sesi) === sesi);

  const sessionRecords = mengajarLogs.filter(
    (r) => r.tanggal === tanggal && normalizeSessionLabel(r.sesi) === sesi
  );

  const eligible: WaPersonalRecipient[] = [];
  const excluded: WaPersonalExcluded[] = [];
  const seenTeachers = new Set<string>();

  for (const slot of activeSlots) {
    const masterMatch = findMasterForSlot(masterList, slot.namaGuru, slot.kodeGuru);
    const nama = masterMatch?.nama || slot.namaGuru || '-';
    const teacherKey = normalizeTeacherNameStrict(nama) || String(slot.kodeGuru || nama);
    if (seenTeachers.has(teacherKey)) continue;
    seenTeachers.add(teacherKey);

    const mapel = toTitleCaseMapel(slot.namaMapel || slot.kodeMapel || '-');
    const kelas = slot.kelas;

    // 1. Cek apakah sudah scan masuk kelas di sesi ini
    const alreadyCheckedIn = sessionRecords.find(
      (r) =>
        isSameClass(r.kelas, kelas) ||
        normalizeTeacherNameStrict(r.namaGuruTerjadwal) === teacherKey ||
        normalizeTeacherNameStrict(r.namaGuruPengajar) === teacherKey
    );
    if (alreadyCheckedIn) {
      excluded.push({
        nama,
        kelas,
        mapel,
        alasan: `Sudah scan kelas (${alreadyCheckedIn.jamScan} WIB)`
      });
      continue;
    }

    // 2. Cek cuti / izin / sakit / dinas / alpa
    const excuse = findExcuseForTeacher(nama, tanggal, cutiList, dailyLogs);
    if (excuse) {
      excluded.push({ nama, kelas, mapel, alasan: excuse });
      continue;
    }

    // 3. Cek nomor WA aktif
    const noWa = normalizeWaPhone(masterMatch?.noWa);
    if (!noWa) {
      excluded.push({ nama, kelas, mapel, alasan: 'No. WA belum diisi di Master' });
      continue;
    }

    const pesan = buildWaPersonalMessage({
      nama,
      kelas,
      mapel,
      sesi,
      jamMulai: meta.jamMulai,
      jamSelesai: meta.jamSelesai,
      batasTepatWaktu,
      leadMenit,
      toleransiMenit,
      appPublicUrl: settings?.waAppPublicUrl,
      qrSecret: settings?.schoolQrSecret
    });

    eligible.push({
      nama,
      kodeGuru: slot.kodeGuru,
      noWa,
      kelas,
      mapel,
      sesi,
      jamMulai: meta.jamMulai,
      jamSelesai: meta.jamSelesai,
      batasTepatWaktu,
      waktuKirim: waktuKirimIdeal,
      pesan
    });
  }

  return { eligible, excluded, waktuKirimIdeal, batasTepatWaktu };
}
