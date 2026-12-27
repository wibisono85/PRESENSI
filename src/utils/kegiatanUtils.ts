import {
  AppSettings,
  DataCutiRecord,
  HariSekolah,
  KegiatanConfig,
  KegiatanLogRecord,
  KegiatanPanitiaItem,
  KegiatanPengawasSlot,
  MasterGuruStaf,
  StatusPresensi
} from '../types';
import { formatDateISO, formatLongDateIndonesian, getHariFromDate, isSchoolHolidayDate } from './dateUtils';
import { cleanTeacherName } from './qrAndGeoUtils';
import { minutesToTime, parseAndFormat24hTime, timeToMinutes } from './timeUtils';

/**
 * Normalizes person names across ASAS tables and Master_Guru_Staf
 * (handles academic titles, "Ust. Mukarrom" vs "Al Mukarrom", "Syaiful" vs "Saiful", double letters, etc.).
 */
export function normalizeKegiatanPersonKey(name: string): string {
  if (!name) return '';
  let base = cleanTeacherName(name)
    .toLowerCase()
    .replace(/\bkepala\s+sekolah\b/g, ' ')
    .replace(/\b(?:al|ust|ustadz|ustadzah|ibu|bapak|bpk)\b/g, ' ')
    .replace(/\bmd\b/g, ' ')
    .replace(/['"`’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Phonetic/spelling alignment between official timetable & Master_Guru_Staf
  base = base
    .replace(/syaiful/g, 'saiful')
    .replace(/qurroul/g, 'qurrotul')
    .replace(/hos\s+saimah/g, 'hossaimah')
    .replace(/ariyantini/g, 'ariantini')
    .replace(/qomariyah/g, 'qomariah')
    .replace(/zakki/g, 'zaki')
    .replace(/habibuddin/g, 'habibudin')
    .replace(/mukarrom/g, 'mukarom')
    .replace(/\s+/g, ' ')
    .trim();

  return base;
}

export function isSameKegiatanPerson(a: string, b: string): boolean {
  const na = (a || '').trim().toLowerCase();
  const nb = (b || '').trim().toLowerCase();
  if (!na || !nb) return false;
  if (na === nb) return true;
  const ka = normalizeKegiatanPersonKey(a);
  const kb = normalizeKegiatanPersonKey(b);
  return Boolean(ka && kb && ka === kb);
}

export function findMasterForKegiatanPerson(
  nama: string,
  masterList: MasterGuruStaf[]
): MasterGuruStaf | undefined {
  if (!nama || masterList.length === 0) return undefined;
  const exact = masterList.find((m) => m.nama.trim().toLowerCase() === nama.trim().toLowerCase());
  if (exact) return exact;
  const targetKey = normalizeKegiatanPersonKey(nama);
  if (!targetKey) return undefined;
  return masterList.find((m) => normalizeKegiatanPersonKey(m.nama) === targetKey);
}

export function isKegiatanActiveOnDate(
  tanggalISO: string,
  config?: KegiatanConfig | null,
  hariLibur?: string[]
): boolean {
  if (!config || !config.aktif || !tanggalISO) return false;
  if (!config.tanggalMulai || !config.tanggalSelesai) return false;
  const t = tanggalISO.trim();
  if (t < config.tanggalMulai.trim() || t > config.tanggalSelesai.trim()) return false;
  if (isSchoolHolidayDate(t, hariLibur)) return false;
  return true;
}

export interface DailyKegiatanDuty {
  personKey: string;
  nama: string; // Canonical name (prefers Master_Guru_Staf name when matched)
  aliasNames: string[];
  masterTeacher?: MasterGuruStaf;
  panitiaInfo?: KegiatanPanitiaItem;
  pengawasSlots: KegiatanPengawasSlot[];
  peranKegiatan: 'Panitia' | 'Pengawas' | 'Panitia & Pengawas';
  detailTugas: string;
  batasHadir: string; // HH:mm
}

export function getDailyKegiatanDuties(params: {
  tanggalISO: string;
  config?: KegiatanConfig | null;
  panitiaList: KegiatanPanitiaItem[];
  pengawasList: KegiatanPengawasSlot[];
  masterList: MasterGuruStaf[];
  hariLibur?: string[];
}): DailyKegiatanDuty[] {
  const { tanggalISO, config, panitiaList, pengawasList, masterList, hariLibur } = params;
  if (!config || !tanggalISO || isSchoolHolidayDate(tanggalISO, hariLibur)) return [];

  const dutyMap = new Map<string, DailyKegiatanDuty>();
  const defaultPanitiaJam = (config.jamHadirPanitia || '07:00').trim() || '07:00';
  const defaultPengawasJam = (config.jamHadirPengawas || '07:20').trim() || '07:20';

  const ensureEntry = (rawName: string): DailyKegiatanDuty => {
    const master = findMasterForKegiatanPerson(rawName, masterList);
    const canonicalName = master ? master.nama : rawName.trim();
    const key = normalizeKegiatanPersonKey(canonicalName) || canonicalName.toLowerCase();
    let entry = dutyMap.get(key);
    if (!entry) {
      entry = {
        personKey: key,
        nama: canonicalName,
        aliasNames: [rawName.trim()],
        masterTeacher: master,
        pengawasSlots: [],
        peranKegiatan: 'Panitia',
        detailTugas: '',
        batasHadir: defaultPengawasJam
      };
      dutyMap.set(key, entry);
    } else if (!entry.aliasNames.includes(rawName.trim())) {
      entry.aliasNames.push(rawName.trim());
    }
    return entry;
  };

  // 1. Panitia (wajib hadir setiap hari pelaksanaan kegiatan)
  for (const pan of panitiaList) {
    if (pan.aktif === false || !pan.nama || !pan.nama.trim()) continue;
    const entry = ensureEntry(pan.nama);
    entry.panitiaInfo = pan;
  }

  // 2. Pengawas (sesuai tanggal ujian)
  const slotsToday = pengawasList
    .filter((s) => s.tanggal === tanggalISO && s.namaPengawas && s.namaPengawas.trim())
    .sort((a, b) => a.jamKe - b.jamKe || a.ruang.localeCompare(b.ruang, undefined, { numeric: true }));

  for (const slot of slotsToday) {
    const entry = ensureEntry(slot.namaPengawas);
    entry.pengawasSlots.push(slot);
  }

  // 3. Finalize role, detailTugas, and batasHadir
  const results: DailyKegiatanDuty[] = [];
  for (const entry of dutyMap.values()) {
    const hasPan = Boolean(entry.panitiaInfo);
    const hasPeng = entry.pengawasSlots.length > 0;
    if (!hasPan && !hasPeng) continue;

    if (hasPan && hasPeng) {
      entry.peranKegiatan = 'Panitia & Pengawas';
    } else if (hasPan) {
      entry.peranKegiatan = 'Panitia';
    } else {
      entry.peranKegiatan = 'Pengawas';
    }

    const detailParts: string[] = [];
    if (entry.panitiaInfo) {
      detailParts.push(`Panitia: ${entry.panitiaInfo.jabatanPanitia}`);
    }
    if (entry.pengawasSlots.length > 0) {
      const slotTxt = entry.pengawasSlots
        .map((s) => `Jam ${s.jamKe} ${s.ruang} (${s.mataPelajaran}, ${s.waktuMulai}-${s.waktuSelesai})`)
        .join(' • ');
      detailParts.push(`Pengawas ${slotTxt}`);
    }
    entry.detailTugas = detailParts.join(' | ');

    // Compute batasHadir
    let panitiaMins: number | null = null;
    if (entry.panitiaInfo) {
      const jamPan = (entry.panitiaInfo.jamHadirKhusus || defaultPanitiaJam).trim();
      panitiaMins = timeToMinutes(jamPan) ?? timeToMinutes(defaultPanitiaJam) ?? 420;
    }

    let pengawasMins: number | null = null;
    if (entry.pengawasSlots.length > 0) {
      const overrideSlot = entry.pengawasSlots.find((s) => s.jamHadirKhusus)?.jamHadirKhusus;
      if (overrideSlot) {
        pengawasMins = timeToMinutes(overrideSlot) ?? timeToMinutes(defaultPengawasJam) ?? 440;
      } else if (config.modeJamPengawas === 'sesuai_sesi_pertama') {
        const earliestStart = entry.pengawasSlots.reduce<number | null>((min, s) => {
          const m = timeToMinutes(s.waktuMulai);
          return m !== null && (min === null || m < min) ? m : min;
        }, null);
        // 10 menit sebelum sesi ujian pertama dimulai
        pengawasMins = earliestStart !== null ? Math.max(0, earliestStart - 10) : (timeToMinutes(defaultPengawasJam) ?? 440);
      } else {
        pengawasMins = timeToMinutes(defaultPengawasJam) ?? 440;
      }
    }

    const candidates = [panitiaMins, pengawasMins].filter((v): v is number => v !== null);
    const earliestMins = candidates.length > 0 ? Math.min(...candidates) : 440;
    entry.batasHadir = minutesToTime(earliestMins);

    results.push(entry);
  }

  // Sort: Panitia first, then Pengawas alphabetically
  return results.sort((a, b) => {
    const rank = (r: DailyKegiatanDuty['peranKegiatan']) =>
      r === 'Panitia & Pengawas' ? 0 : r === 'Panitia' ? 1 : 2;
    const rDiff = rank(a.peranKegiatan) - rank(b.peranKegiatan);
    if (rDiff !== 0) return rDiff;
    return a.nama.localeCompare(b.nama);
  });
}

/**
 * Ensures active Panitia / Pengawas members who are not in permanent Master_Guru_Staf
 * (e.g. external committee/staff) still appear in scan/dropdown rosters during Kegiatan dates.
 */
export function buildKegiatanAttendanceRoster(
  masterList: MasterGuruStaf[],
  duties: DailyKegiatanDuty[]
): MasterGuruStaf[] {
  const base = [...masterList];
  const existingKeys = new Set(base.map((m) => normalizeKegiatanPersonKey(m.nama)));

  let extraCounter = 1;
  for (const d of duties) {
    if (d.masterTeacher || existingKeys.has(d.personKey)) continue;
    existingKeys.add(d.personKey);
    const slug = d.nama
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 16);
    base.push({
      no: 800 + extraCounter,
      nama: d.nama,
      jabatan: d.panitiaInfo ? `Panitia Kegiatan (${d.panitiaInfo.jabatanPanitia})` : 'Pengawas Ujian',
      kodeUnik: `KEG-${String(extraCounter).padStart(2, '0')}-${slug || 'PETUGAS'}`,
      peran: d.panitiaInfo ? 'Staf' : 'Guru',
      mapelSabtu: '-',
      mapelAhad: '-',
      mapelSenin: '-',
      mapelSelasa: '-',
      mapelRabu: '-',
      mapelKamis: '-'
    });
    extraCounter++;
  }

  return base;
}

export function evaluateKegiatanArrivalStatus(
  jamDatangStr: string,
  batasHadirStr: string
): {
  status: 'Tepat Waktu' | 'Terlambat';
  lateMinutes: number;
  keterangan: string;
} {
  const parsed = parseAndFormat24hTime(jamDatangStr);
  const jamClean = parsed.isValid && parsed.formatted ? parsed.formatted : jamDatangStr;
  const arrMins = timeToMinutes(jamClean);
  const batasMins = timeToMinutes(batasHadirStr) ?? 440;

  if (arrMins === null || arrMins <= batasMins) {
    return {
      status: 'Tepat Waktu',
      lateMinutes: 0,
      keterangan: `Hadir tepat waktu (${jamClean} WIB ≤ batas ${batasHadirStr} WIB)`
    };
  }

  const late = arrMins - batasMins;
  return {
    status: 'Terlambat',
    lateMinutes: late,
    keterangan: `Terlambat ${late} menit (${jamClean} WIB > batas ${batasHadirStr} WIB)`
  };
}

export function findKegiatanDutyForPerson(
  nama: string,
  duties: DailyKegiatanDuty[]
): DailyKegiatanDuty | undefined {
  if (!nama) return undefined;
  const targetKey = normalizeKegiatanPersonKey(nama);
  return duties.find(
    (d) =>
      d.personKey === targetKey ||
      d.nama.trim().toLowerCase() === nama.trim().toLowerCase() ||
      d.aliasNames.some((al) => isSameKegiatanPerson(al, nama))
  );
}

export function computeMissingKegiatanAutoAlpaLogs(params: {
  config?: KegiatanConfig | null;
  panitiaList: KegiatanPanitiaItem[];
  pengawasList: KegiatanPengawasSlot[];
  masterList: MasterGuruStaf[];
  existingKegiatanLogs: KegiatanLogRecord[];
  cutiList: DataCutiRecord[];
  settings: AppSettings;
  targetDates?: string[];
  now?: Date;
  bypassTodayTimeCheck?: boolean;
}): KegiatanLogRecord[] {
  const {
    config,
    panitiaList,
    pengawasList,
    masterList,
    existingKegiatanLogs,
    cutiList,
    settings,
    targetDates,
    now = new Date(),
    bypassTodayTimeCheck = false
  } = params;

  if (!config || !config.aktif) return [];
  const todayISO = formatDateISO(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const graceMenit = Math.max(15, Number(config.graceMenitAutoAlpa ?? settings.autoAlpaGraceMenit ?? 90) || 90);

  // Enumerate active dates up to todayISO within [tanggalMulai, tanggalSelesai]
  const datesToCheck: string[] = [];
  if (targetDates && targetDates.length > 0) {
    for (const d of targetDates) {
      if (d <= todayISO && isKegiatanActiveOnDate(d, config, settings.hariLibur)) {
        datesToCheck.push(d);
      }
    }
  } else if (config.tanggalMulai && config.tanggalSelesai) {
    const startParts = config.tanggalMulai.split('-').map((n) => parseInt(n, 10));
    const endLimit = config.tanggalSelesai < todayISO ? config.tanggalSelesai : todayISO;
    if (startParts.length === 3 && config.tanggalMulai <= endLimit) {
      const cur = new Date(startParts[0], startParts[1] - 1, startParts[2]);
      for (let i = 0; i < 60; i++) {
        const iso = formatDateISO(cur);
        if (iso > endLimit) break;
        if (isKegiatanActiveOnDate(iso, config, settings.hariLibur)) {
          datesToCheck.push(iso);
        }
        cur.setDate(cur.getDate() + 1);
      }
    }
  }

  if (datesToCheck.length === 0) return [];

  const existingKeys = new Set<string>();
  for (const l of existingKegiatanLogs) {
    if (!l.nama || !l.tanggal) continue;
    existingKeys.add(`${normalizeKegiatanPersonKey(l.nama)}_${l.tanggal.trim()}`);
  }

  const generated: KegiatanLogRecord[] = [];

  for (const tanggal of datesToCheck) {
    const hari = getHariFromDate(tanggal) as HariSekolah;
    const isToday = tanggal === todayISO;
    const duties = getDailyKegiatanDuties({
      tanggalISO: tanggal,
      config,
      panitiaList,
      pengawasList,
      masterList,
      hariLibur: settings.hariLibur
    });

    for (const duty of duties) {
      const key = `${duty.personKey}_${tanggal}`;
      if (existingKeys.has(key)) continue;

      // Skip if covered by active Cuti
      const onCuti = cutiList.some((c) => {
        if (c.statusPengajuan && c.statusPengajuan !== 'Aktif') return false;
        const start = (c.tanggalMulai || '').trim();
        const end = (c.tanggalSelesai || start).trim();
        return start && tanggal >= start && tanggal <= end && isSameKegiatanPerson(c.nama, duty.nama);
      });
      if (onCuti) continue;

      const batasMins = timeToMinutes(duty.batasHadir) ?? 440;
      const deadlineMins = batasMins + graceMenit;
      if (isToday && !bypassTodayTimeCheck && nowMinutes <= deadlineMins) {
        continue;
      }

      const deadlineStr = minutesToTime(deadlineMins);
      const slug = duty.personKey.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28);

      generated.push({
        id: `KEG-ALPA-${tanggal}-${slug}`,
        timestamp: `${tanggal} ${deadlineStr}:00`,
        kegiatanId: config.id,
        namaKegiatan: config.namaKegiatan,
        tanggal,
        hari,
        nama: duty.nama,
        peranKegiatan: duty.peranKegiatan,
        detailTugas: duty.detailTugas,
        jamDatang: '-',
        batasHadir: duty.batasHadir,
        status: 'Alpa',
        keterangan: `[Otomatis Kegiatan] Tidak mengisi presensi ${config.namaKegiatan} hingga ${deadlineStr} WIB (+${graceMenit} mnt dari batas ${duty.batasHadir} WIB).`,
        metodePresensi: 'Manual'
      });

      existingKeys.add(key);
    }
  }

  return generated;
}

export interface KegiatanBelumAbsenSummary {
  tanggal: string;
  hari: HariSekolah;
  namaKegiatan: string;
  panitiaBelum: DailyKegiatanDuty[];
  pengawasBelum: DailyKegiatanDuty[];
  totalBelum: number;
  hadirCount: number;
}

export function computeKegiatanBelumAbsenSummary(params: {
  tanggalISO: string;
  config: KegiatanConfig;
  panitiaList: KegiatanPanitiaItem[];
  pengawasList: KegiatanPengawasSlot[];
  masterList: MasterGuruStaf[];
  kegiatanLogs: KegiatanLogRecord[];
  cutiList: DataCutiRecord[];
  hariLibur?: string[];
}): KegiatanBelumAbsenSummary {
  const { tanggalISO, config, panitiaList, pengawasList, masterList, kegiatanLogs, cutiList, hariLibur } = params;
  const hari = getHariFromDate(tanggalISO) as HariSekolah;
  const duties = getDailyKegiatanDuties({
    tanggalISO,
    config,
    panitiaList,
    pengawasList,
    masterList,
    hariLibur
  });

  const recordedKeys = new Set<string>();
  let hadirCount = 0;
  for (const l of kegiatanLogs) {
    if (l.tanggal !== tanggalISO || !l.nama) continue;
    recordedKeys.add(normalizeKegiatanPersonKey(l.nama));
    if (l.status === 'Tepat Waktu' || l.status === 'Terlambat' || l.status === 'Dinas Luar') {
      hadirCount++;
    }
  }

  const activeCutiKeys = new Set<string>();
  for (const c of cutiList) {
    if (c.statusPengajuan && c.statusPengajuan !== 'Aktif') continue;
    const end = (c.tanggalSelesai || c.tanggalMulai || '').trim();
    if (c.tanggalMulai && tanggalISO >= c.tanggalMulai && tanggalISO <= end) {
      activeCutiKeys.add(normalizeKegiatanPersonKey(c.nama));
    }
  }

  const panitiaBelum: DailyKegiatanDuty[] = [];
  const pengawasBelum: DailyKegiatanDuty[] = [];

  for (const d of duties) {
    if (recordedKeys.has(d.personKey) || activeCutiKeys.has(d.personKey)) continue;
    if (d.peranKegiatan === 'Panitia' || d.peranKegiatan === 'Panitia & Pengawas') {
      panitiaBelum.push(d);
    } else {
      pengawasBelum.push(d);
    }
  }

  return {
    tanggal: tanggalISO,
    hari,
    namaKegiatan: config.namaKegiatan,
    panitiaBelum,
    pengawasBelum,
    totalBelum: panitiaBelum.length + pengawasBelum.length,
    hadirCount
  };
}

export function buildKegiatanBelumAbsenWaMessage(params: {
  summary: KegiatanBelumAbsenSummary;
  config: KegiatanConfig;
  appPublicUrl?: string;
}): string {
  const { summary, config, appPublicUrl } = params;
  const tglLabel = formatLongDateIndonesian(summary.tanggal);
  const lines = [
    "Assalamu'alaikum Wr. Wb.",
    `*PENGINGAT PRESENSI ${config.namaKegiatan.toUpperCase()}*`,
    'SMP Nurul Abror Al-Robbaniyin',
    `Hari/Tgl: ${tglLabel}`,
    ''
  ];

  if (summary.totalBelum === 0) {
    lines.push('Alhamdulillah, seluruh Panitia dan Pengawas yang bertugas hari ini sudah mengisi presensi.');
    lines.push("Terima kasih. Wassalamu'alaikum Wr. Wb.");
    return lines.join('\n');
  }

  if (summary.panitiaBelum.length > 0) {
    lines.push(`📋 *PANITIA BELUM PRESENSI — WAJIB HADIR (Batas ${config.jamHadirPanitia} WIB):*`);
    summary.panitiaBelum.forEach((p, idx) => {
      lines.push(`${idx + 1}. *${p.nama}* — *WAJIB HADIR* (${p.panitiaInfo?.jabatanPanitia || 'Panitia'} | Batas ${p.batasHadir} WIB)`);
    });
    lines.push('');
  }

  if (summary.pengawasBelum.length > 0) {
    lines.push(`🏫 *PENGAWAS RUANG BELUM PRESENSI — WAJIB HADIR (Batas ${config.jamHadirPengawas} WIB):*`);
    summary.pengawasBelum.forEach((p, idx) => {
      const ruangTxt = p.pengawasSlots.map((s) => `J${s.jamKe} ${s.ruang}`).join(', ');
      lines.push(`${idx + 1}. *${p.nama}* — *WAJIB HADIR* (${ruangTxt} | Batas ${p.batasHadir} WIB)`);
    });
    lines.push('');
  }

  lines.push('Mohon segera melakukan scan presensi di sekolah atau ajukan Izin/Sakit/Tugas dari Presensi Mandiri jika berhalangan.');
  if (appPublicUrl?.trim()) {
    lines.push(`🔗 Link Presensi: ${appPublicUrl.trim()}`);
  }
  lines.push('');
  lines.push("Terima kasih. Wassalamu'alaikum Wr. Wb.");
  return lines.join('\n');
}

export function buildKegiatanDailyRekapWaMessage(params: {
  tanggalISO: string;
  config: KegiatanConfig;
  duties: DailyKegiatanDuty[];
  logs: KegiatanLogRecord[];
}): string {
  const { tanggalISO, config, duties, logs } = params;
  const tglLabel = formatLongDateIndonesian(tanggalISO);
  const logsToday = logs.filter((l) => l.tanggal === tanggalISO);
  const logMap = new Map<string, KegiatanLogRecord>();
  for (const l of logsToday) {
    logMap.set(normalizeKegiatanPersonKey(l.nama), l);
  }

  const tepat: string[] = [];
  const terlambat: string[] = [];
  const izinSakitDinas: string[] = [];
  const alpaBelum: string[] = [];

  for (const d of duties) {
    const log = logMap.get(d.personKey);
    if (!log) {
      alpaBelum.push(`${d.nama} (${d.peranKegiatan}) — Belum Absen`);
    } else if (log.status === 'Tepat Waktu') {
      tepat.push(`${d.nama} (${log.jamDatang} WIB)`);
    } else if (log.status === 'Terlambat') {
      terlambat.push(`${d.nama} (${log.jamDatang} WIB, batas ${log.batasHadir})`);
    } else if (log.status === 'Alpa' || log.status.startsWith('Alpa')) {
      alpaBelum.push(`${d.nama} (${d.peranKegiatan}) — Alpa`);
    } else {
      izinSakitDinas.push(`${d.nama} — ${log.status}${log.penggantiUntuk ? ` (Diganti: ${log.penggantiUntuk})` : ''}`);
    }
  }

  const lines = [
    "Assalamu'alaikum Wr. Wb.",
    `*REKAP HARIAN ${config.namaKegiatan.toUpperCase()}*`,
    'SMP Nurul Abror Al-Robbaniyin',
    `Hari/Tgl: ${tglLabel}`,
    `Total Petugas Hari Ini: ${duties.length} orang (Hadir Tepat: ${tepat.length} | Terlambat: ${terlambat.length} | Izin/Sakit/Dinas: ${izinSakitDinas.length} | Alpa/Belum: ${alpaBelum.length})`,
    ''
  ];

  if (terlambat.length > 0) {
    lines.push(`⏰ *Terlambat (${terlambat.length}):*`);
    terlambat.forEach((t, i) => lines.push(`${i + 1}. ${t}`));
    lines.push('');
  }
  if (izinSakitDinas.length > 0) {
    lines.push(`📝 *Izin / Sakit / Dinas (${izinSakitDinas.length}):*`);
    izinSakitDinas.forEach((t, i) => lines.push(`${i + 1}. ${t}`));
    lines.push('');
  }
  if (alpaBelum.length > 0) {
    lines.push(`❌ *Alpa / Belum Presensi (${alpaBelum.length}):*`);
    alpaBelum.forEach((t, i) => lines.push(`${i + 1}. ${t}`));
    lines.push('');
  }
  if (terlambat.length === 0 && alpaBelum.length === 0) {
    lines.push('✅ Seluruh panitia & pengawas yang bertugas hari ini tertib hadir.');
    lines.push('');
  }
  lines.push("Wassalamu'alaikum Wr. Wb.");
  return lines.join('\n');
}

export function buildKegiatanBriefWaMessage(params: {
  mode: 'malam_1900' | 'pagi_0600';
  targetDateISO: string;
  config: KegiatanConfig;
  panitiaList: KegiatanPanitiaItem[];
  pengawasList: KegiatanPengawasSlot[];
  masterList: MasterGuruStaf[];
  hariLibur?: string[];
  appPublicUrl?: string;
}): string {
  const {
    mode,
    targetDateISO,
    config,
    panitiaList,
    pengawasList,
    masterList,
    hariLibur,
    appPublicUrl
  } = params;

  const tglLabel = formatLongDateIndonesian(targetDateISO);
  if (isSchoolHolidayDate(targetDateISO, hariLibur)) {
    return `Tanggal ${tglLabel} adalah hari libur sekolah. Tidak ada jadwal tugas ${config.namaKegiatan}.`;
  }

  const duties = getDailyKegiatanDuties({
    tanggalISO: targetDateISO,
    config,
    panitiaList,
    pengawasList,
    masterList,
    hariLibur
  });

  const panitiaDuties = duties.filter((d) => Boolean(d.panitiaInfo));
  const pengawasDuties = duties.filter((d) => d.pengawasSlots.length > 0);
  const slotsToday = pengawasList
    .filter((s) => s.tanggal === targetDateISO)
    .slice()
    .sort((a, b) => {
      if (a.jamKe !== b.jamKe) return a.jamKe - b.jamKe;
      const na = parseInt(String(a.ruang).replace(/[^0-9]/g, ''), 10) || 999;
      const nb = parseInt(String(b.ruang).replace(/[^0-9]/g, ''), 10) || 999;
      if (na !== nb) return na - nb;
      return String(a.ruang).localeCompare(String(b.ruang), 'id');
    });

  if (mode === 'malam_1900') {
    const lines: string[] = [
      "Assalamu'alaikum Wr. Wb.",
      `*PENGINGAT JADWAL TUGAS BESOK — ${config.namaKegiatan.toUpperCase()}*`,
      'SMP Nurul Abror Al-Robbaniyin',
      `🗓️ Besok: *${tglLabel}*`,
      ''
    ];

    if (duties.length === 0) {
      lines.push(`Belum ada petugas Panitia/Pengawas yang terjadwal untuk ${tglLabel}.`);
      lines.push("Wassalamu'alaikum Wr. Wb.");
      return lines.join('\n');
    }

    if (panitiaDuties.length > 0) {
      lines.push(`📋 *Panitia Bertugas (Hadir maks. ${config.jamHadirPanitia} WIB):*`);
      panitiaDuties.forEach((p, idx) => {
        const jam = p.panitiaInfo?.jamHadirKhusus || config.jamHadirPanitia;
        lines.push(`${idx + 1}. *${p.nama}* — ${p.panitiaInfo?.jabatanPanitia || 'Panitia'} (${jam} WIB)`);
      });
      lines.push('');
    }

    if (slotsToday.length > 0) {
      lines.push(`🏫 *Jadwal Pengawas Ruang Besok (Hadir maks. ${config.jamHadirPengawas} WIB):*`);
      const jamGroups = new Map<number, KegiatanPengawasSlot[]>();
      for (const s of slotsToday) {
        if (!jamGroups.has(s.jamKe)) jamGroups.set(s.jamKe, []);
        jamGroups.get(s.jamKe)!.push(s);
      }
      const sortedJams = Array.from(jamGroups.keys()).sort((a, b) => a - b);
      for (const jamKe of sortedJams) {
        const list = jamGroups.get(jamKe)!;
        const first = list[0];
        lines.push(`• *Jam ${jamKe}* (${first.waktuMulai}–${first.waktuSelesai} WIB):`);
        for (const s of list) {
          lines.push(`   - ${s.ruang}: *${s.namaPengawas}* (${s.mataPelajaran})`);
        }
      }
      lines.push('');
    }

    lines.push('Mohon Bapak/Ibu Panitia & Pengawas mempersiapkan diri malam ini dan hadir tepat waktu sesuai jadwal besok.');
    lines.push('Apabila besok berhalangan, mohon segera koordinasi dengan Ketua Panitia/Kurikulum atau ajukan melalui Presensi Mandiri.');
    if (appPublicUrl?.trim()) {
      lines.push(`🔗 Link Presensi: ${appPublicUrl.trim()}`);
    }
    lines.push('');
    lines.push("Selamat beristirahat. Wassalamu'alaikum Wr. Wb.");
    return lines.join('\n');
  }

  // mode === 'pagi_0600' (Pengingat / pendukung pagi hari H)
  const lines: string[] = [
    "Assalamu'alaikum Wr. Wb.",
    `*PENGINGAT PAGI & KESIAPAN TUGAS — ${config.namaKegiatan.toUpperCase()}*`,
    'SMP Nurul Abror Al-Robbaniyin',
    `🗓️ Hari Ini: *${tglLabel}*`,
    '',
    `⏰ *Batas Kedatangan Hari Ini:*`,
    `• Panitia (${panitiaDuties.length} org): paling lambat pukul *${config.jamHadirPanitia} WIB*`,
    `• Pengawas Ruang (${pengawasDuties.length} org): paling lambat pukul *${config.jamHadirPengawas} WIB*`,
    ''
  ];

  if (panitiaDuties.length > 0) {
    lines.push('📋 *PANITIA BERTUGAS HARI INI — WAJIB HADIR:*');
    panitiaDuties.forEach((p, idx) => {
      const jam = p.panitiaInfo?.jamHadirKhusus || config.jamHadirPanitia;
      lines.push(`${idx + 1}. *${p.nama}* — *WAJIB HADIR* (${p.panitiaInfo?.jabatanPanitia || 'Panitia'} | ${jam} WIB)`);
    });
    lines.push('');
  }

  if (pengawasDuties.length > 0) {
    lines.push('🏫 *PENGAWAS BERTUGAS HARI INI — WAJIB HADIR:*');
    pengawasDuties.forEach((p, idx) => {
      const slotDesc = p.pengawasSlots
        .slice()
        .sort((a, b) => a.jamKe - b.jamKe)
        .map((s) => `J${s.jamKe} ${s.ruang}`)
        .join(', ');
      lines.push(`${idx + 1}. *${p.nama}* — *WAJIB HADIR* (${slotDesc})`);
    });
    lines.push('');
  }

  lines.push('Mohon segera bersiap dan jangan lupa melakukan *scan presensi* setibanya di sekolah.');
  if (appPublicUrl?.trim()) {
    lines.push(`🔗 Link Presensi: ${appPublicUrl.trim()}`);
  }
  lines.push('');
  lines.push("Selamat bertugas, semoga lancar. Wassalamu'alaikum Wr. Wb.");
  return lines.join('\n');
}

/**
 * Parses tab-separated or comma/semicolon-separated exam proctor schedules copied from Excel/Sheets:
 * Expected columns: HARI | TANGGAL (dd/mm/yyyy or yyyy-mm-dd) | JAM | RUANG | MATA PELAJARAN | NAMA | WAKTU (07:30 - 09:00)
 */
export function parsePengawasImportText(rawText: string): {
  slots: KegiatanPengawasSlot[];
  skippedLines: number;
} {
  const lines = (rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const slots: KegiatanPengawasSlot[] = [];
  let skippedLines = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cols = line.includes('\t')
      ? line.split('\t').map((c) => c.trim())
      : line.split(/[;|]/).map((c) => c.trim());

    if (cols.length < 6) {
      skippedLines++;
      continue;
    }

    // Skip header row
    if (/hari/i.test(cols[0]) && /tanggal/i.test(cols[1])) {
      continue;
    }

    const rawTgl = cols[1];
    let isoDate = '';
    const dmy = rawTgl.match(/^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})$/);
    const ymd = rawTgl.match(/^(\d{4})[/\-](\d{1,2})[/\-](\d{1,2})$/);
    if (dmy) {
      isoDate = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    } else if (ymd) {
      isoDate = `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
    } else {
      skippedLines++;
      continue;
    }

    const jamKe = parseInt(cols[2].replace(/[^0-9]/g, ''), 10) || 1;
    const rawRuang = cols[3].trim();
    const ruang = /^\d+$/.test(rawRuang) ? `Ruang ${rawRuang}` : rawRuang;
    const mataPelajaran = cols[4].trim() || '-';
    const namaPengawas = cols[5].trim();
    if (!namaPengawas) {
      skippedLines++;
      continue;
    }

    const rawWaktu = cols[6] || '';
    const timeMatches = rawWaktu.match(/(\d{1,2}[:.]\d{2})/g);
    const waktuMulai = timeMatches && timeMatches[0] ? timeMatches[0].replace('.', ':').padStart(5, '0') : (jamKe === 1 ? '07:30' : '09:30');
    const waktuSelesai = timeMatches && timeMatches[1] ? timeMatches[1].replace('.', ':').padStart(5, '0') : (jamKe === 1 ? '09:00' : '11:00');
    const hari = getHariFromDate(isoDate) as HariSekolah;

    slots.push({
      id: `KEG-${isoDate}-J${jamKe}-R${ruang.replace(/[^0-9A-Za-z]/g, '')}-${slots.length + 1}`,
      tanggal: isoDate,
      hari,
      jamKe,
      ruang,
      mataPelajaran,
      namaPengawas,
      waktuMulai,
      waktuSelesai
    });
  }

  return { slots, skippedLines };
}
