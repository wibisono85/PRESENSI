import {
  AppSettings,
  DataCutiRecord,
  HariSekolah,
  JadwalSlot,
  LogPresensi,
  MasterGuruStaf
} from '../types';
import { buildEffectiveAttendanceRoster, isCutiRecordActiveOnDate } from './cutiUtils';
import { formatLongDateIndonesian, getHariFromDate, isSchoolHolidayDate } from './dateUtils';
import { computeTeacherAutoAlpaDeadline } from './autoAlpaUtils';
import { evaluateTeacherScheduleForDay, isTeacherWajibHadir } from './scheduleTimeEvaluator';
import { timeToMinutes } from './timeUtils';

export interface BelumAbsenWaItem {
  nama: string;
  jabatan: string;
  peran: string;
  isTempSubstitute: boolean;
  substituteForText?: string;
  jamMasukSeharusnya: string | null;
  deadlineTime: string | null;
  hasTeachingToday: boolean;
  ringkasanJadwal: string;
  kategori: 'segera_alpa' | 'jadwal_siang' | 'pengganti';
}

export interface BelumAbsenWaSummary {
  tanggal: string;
  hari: HariSekolah;
  isHoliday: boolean;
  reminderJam: string;
  totalBelumAbsen: number;
  segeraAlpaList: BelumAbsenWaItem[];
  jadwalSiangList: BelumAbsenWaItem[];
  penggantiList: BelumAbsenWaItem[];
  cutiCount: number;
  hadirCount: number;
}

export function computeBelumAbsenWaSummary(params: {
  masterList: MasterGuruStaf[];
  logs: LogPresensi[];
  cutiList: DataCutiRecord[];
  settings: AppSettings;
  jadwalList?: JadwalSlot[];
  tanggal: string;
}): BelumAbsenWaSummary {
  const { masterList, logs, cutiList, settings, jadwalList, tanggal } = params;
  const hari = getHariFromDate(tanggal) as HariSekolah;
  const reminderJam = (settings.waReminderJam || '08:30').trim();
  const reminderMins = timeToMinutes(reminderJam) ?? 510; // 08:30

  if (isSchoolHolidayDate(tanggal, settings.hariLibur)) {
    return {
      tanggal,
      hari,
      isHoliday: true,
      reminderJam,
      totalBelumAbsen: 0,
      segeraAlpaList: [],
      jadwalSiangList: [],
      penggantiList: [],
      cutiCount: 0,
      hadirCount: 0
    };
  }

  const effectiveRoster = buildEffectiveAttendanceRoster(
    masterList,
    cutiList,
    tanggal,
    jadwalList,
    settings.attendanceRuleOverrides,
    settings.hariLibur
  );
  const recordedNames = new Set(
    logs.filter((l) => l.tanggal === tanggal && l.nama).map((l) => l.nama.trim().toLowerCase())
  );
  const activeCutiNames = new Set(
    cutiList.filter((c) => isCutiRecordActiveOnDate(c, tanggal)).map((c) => c.nama.trim().toLowerCase())
  );

  const cutiCount = logs.filter((l) => l.tanggal === tanggal && l.status === 'Cuti').length;
  const hadirCount = logs.filter((l) => l.tanggal === tanggal && l.status !== 'Cuti').length;

  const segeraAlpaList: BelumAbsenWaItem[] = [];
  const jadwalSiangList: BelumAbsenWaItem[] = [];
  const penggantiList: BelumAbsenWaItem[] = [];

  for (const m of effectiveRoster) {
    if (!m.nama || !m.nama.trim()) continue;
    const norm = m.nama.trim().toLowerCase();
    if (recordedNames.has(norm) || activeCutiNames.has(norm)) continue;

    if (m.isTempSubstitute) {
      const subText = (m.substitutingFor || [])
        .map((s) => `${s.guruCutiNama}${s.classNote ? ` (${s.classNote})` : ''}`)
        .join(', ');
      penggantiList.push({
        nama: m.nama,
        jabatan: m.jabatan,
        peran: 'Pengganti Sementara',
        isTempSubstitute: true,
        substituteForText: subText || undefined,
        jamMasukSeharusnya: settings.jamMasukThreshold || '07:25',
        deadlineTime: null,
        hasTeachingToday: true,
        ringkasanJadwal: subText ? `Menggantikan ${subText}` : 'Guru Pengganti Sementara',
        kategori: 'pengganti'
      });
      continue;
    }

    const wajibHadir = isTeacherWajibHadir(
      m,
      hari,
      jadwalList,
      settings.guruTanpaJadwalWajibHadir,
      settings.attendanceRuleOverrides
    );
    if (!wajibHadir) {
      if (m.substitutingFor && m.substitutingFor.length > 0) {
        const subText = m.substitutingFor
          .map((s) => `${s.guruCutiNama}${s.classNote ? ` (${s.classNote})` : ''}`)
          .join(', ');
        penggantiList.push({
          nama: m.nama,
          jabatan: m.jabatan,
          peran: 'Guru Pengganti',
          isTempSubstitute: false,
          substituteForText: subText || undefined,
          jamMasukSeharusnya: settings.jamMasukThreshold || '07:25',
          deadlineTime: null,
          hasTeachingToday: false,
          ringkasanJadwal: `Menggantikan ${subText}`,
          kategori: 'pengganti'
        });
      }
      continue;
    }

    const deadlineInfo = computeTeacherAutoAlpaDeadline(m, hari, settings, jadwalList);
    const scheduleEval = evaluateTeacherScheduleForDay(
      m,
      hari,
      settings.jamMasukThreshold || '07:25',
      jadwalList,
      settings.attendanceRuleOverrides
    );

    const entryMins = deadlineInfo.jamMasukSeharusnya
      ? timeToMinutes(deadlineInfo.jamMasukSeharusnya) ?? 445
      : 445;

    // Jika jam masuk <= jam pengingat (mis. 08:30: Staf 07:25, Jam I-II 07:30, Jam III-IV 08:30),
    // guru/staf tersebut masuk prioritas pengingat sebelum batas Auto-Alpa
    const isUrgent = entryMins <= reminderMins;

    const item: BelumAbsenWaItem = {
      nama: m.nama,
      jabatan: m.jabatan,
      peran: deadlineInfo.peran,
      isTempSubstitute: false,
      jamMasukSeharusnya: deadlineInfo.jamMasukSeharusnya,
      deadlineTime: deadlineInfo.deadlineTime,
      hasTeachingToday: scheduleEval.hasTeachingSchedule,
      ringkasanJadwal:
        scheduleEval.hasTeachingSchedule && scheduleEval.ringkasanSesiText !== '-'
          ? scheduleEval.ringkasanSesiText
          : deadlineInfo.peran === 'Guru BK'
          ? 'Wajib Hadir Guru BK'
          : 'Wajib Hadir Harian',
      kategori: isUrgent ? 'segera_alpa' : 'jadwal_siang'
    };

    if (isUrgent) {
      segeraAlpaList.push(item);
    } else {
      jadwalSiangList.push(item);
    }
  }

  return {
    tanggal,
    hari,
    isHoliday: false,
    reminderJam,
    totalBelumAbsen: segeraAlpaList.length + jadwalSiangList.length + penggantiList.length,
    segeraAlpaList,
    jadwalSiangList,
    penggantiList,
    cutiCount,
    hadirCount
  };
}

export function buildBelumAbsenWaMessage(params: {
  summary: BelumAbsenWaSummary;
  appPublicUrl?: string;
  graceMenit?: number;
}): string {
  const { summary, appPublicUrl, graceMenit = 90 } = params;
  const tglLabel = formatLongDateIndonesian(summary.tanggal);

  if (summary.isHoliday) {
    return `Hari ${summary.hari} (${tglLabel}) adalah hari libur sekolah. Tidak ada pengingat presensi.`;
  }

  if (summary.totalBelumAbsen === 0) {
    return [
      `Assalamu'alaikum Wr. Wb.`,
      `*INFO PRESENSI PKL. ${summary.reminderJam} WIB*`,
      `SMP Nurul Abror Al-Robbaniyin`,
      `Hari/Tgl: ${summary.hari}, ${tglLabel}`,
      ``,
      `Alhamdulillah, seluruh guru & staf yang wajib hadir hari ini sudah tercatat presensi.`,
      `Terima kasih. Wassalamu'alaikum Wr. Wb.`
    ].join('\n');
  }

  const lines: string[] = [
    `Assalamu'alaikum Wr. Wb.`,
    `*PENGINGAT PRESENSI GURU & STAF (PKL. ${summary.reminderJam} WIB)*`,
    `SMP Nurul Abror Al-Robbaniyin`,
    `Hari/Tgl: ${summary.hari}, ${tglLabel}`,
    ``
  ];

  if (summary.segeraAlpaList.length > 0) {
    lines.push(
      `⚠️ *BELUM PRESENSI — WAJIB HADIR (Segera Sebelum Auto-Alpa +${graceMenit} mnt):*`
    );
    summary.segeraAlpaList.forEach((item, idx) => {
      const batas = item.deadlineTime ? ` | Tutup Auto: *${item.deadlineTime} WIB*` : '';
      const info = item.hasTeachingToday ? item.ringkasanJadwal : item.peran;
      lines.push(`${idx + 1}. *${item.nama}* — *WAJIB HADIR* (${info}${batas})`);
    });
    lines.push('');
  }

  if (summary.jadwalSiangList.length > 0) {
    lines.push(`🕒 *BELUM PRESENSI — WAJIB HADIR (Jadwal Mengajar Siang Hari Ini):*`);
    summary.jadwalSiangList.forEach((item, idx) => {
      const masuk = item.jamMasukSeharusnya ? `Masuk ${item.jamMasukSeharusnya} WIB` : '';
      const batas = item.deadlineTime ? `, Tutup Auto ${item.deadlineTime} WIB` : '';
      lines.push(`${idx + 1}. *${item.nama}* — *WAJIB HADIR* — ${item.ringkasanJadwal} (${masuk}${batas})`);
    });
    lines.push('');
  }

  if (summary.penggantiList.length > 0) {
    lines.push(`🔄 *BELUM PRESENSI — WAJIB HADIR (Guru Pengganti Sementara):*`);
    summary.penggantiList.forEach((item, idx) => {
      lines.push(`${idx + 1}. *${item.nama}* — *WAJIB HADIR* (${item.ringkasanJadwal})`);
    });
    lines.push('');
  }

  lines.push(
    `Mohon segera melakukan presensi di sekolah agar tidak tercatat *Tidak Hadir / Alpa* secara otomatis oleh sistem.`
  );
  lines.push(
    `Jika berhalangan (*Izin / Sakit / Dinas Luar*), silakan ajukan langsung dari rumah melalui Presensi Mandiri (tanpa GPS) & cantumkan tugas untuk siswa.`
  );

  if (appPublicUrl && appPublicUrl.trim()) {
    lines.push(`🔗 Link Presensi: ${appPublicUrl.trim()}`);
  }

  lines.push('');
  lines.push(`Terima kasih atas perhatiannya. Wassalamu'alaikum Wr. Wb.`);

  return lines.join('\n');
}

export interface DailyRekapLogItem {
  nama: string;
  jabatan: string;
  peran: string;
  jamDatang: string;
  status: string;
  keterangan: string;
}

export interface DailyRekapWaSummary {
  tanggal: string;
  hari: HariSekolah;
  isHoliday: boolean;
  totalTercatat: number;
  tepatWaktuList: DailyRekapLogItem[];
  terlambatList: DailyRekapLogItem[];
  alpaList: DailyRekapLogItem[];
  izinList: DailyRekapLogItem[];
  sakitList: DailyRekapLogItem[];
  dinasLuarList: DailyRekapLogItem[];
  cutiList: DailyRekapLogItem[];
  belumAbsenList: BelumAbsenWaItem[];
}

export function computeDailyRekapWaSummary(params: {
  masterList: MasterGuruStaf[];
  logs: LogPresensi[];
  cutiList: DataCutiRecord[];
  settings: AppSettings;
  jadwalList?: JadwalSlot[];
  tanggal: string;
}): DailyRekapWaSummary {
  const { masterList, logs, cutiList, settings, jadwalList, tanggal } = params;
  const hari = getHariFromDate(tanggal) as HariSekolah;

  if (isSchoolHolidayDate(tanggal, settings.hariLibur)) {
    return {
      tanggal,
      hari,
      isHoliday: true,
      totalTercatat: 0,
      tepatWaktuList: [],
      terlambatList: [],
      alpaList: [],
      izinList: [],
      sakitList: [],
      dinasLuarList: [],
      cutiList: [],
      belumAbsenList: []
    };
  }

  const dayLogs = logs.filter((l) => l.tanggal === tanggal && l.nama && l.nama.trim());

  const tepatWaktuList: DailyRekapLogItem[] = [];
  const terlambatList: DailyRekapLogItem[] = [];
  const alpaList: DailyRekapLogItem[] = [];
  const izinList: DailyRekapLogItem[] = [];
  const sakitList: DailyRekapLogItem[] = [];
  const dinasLuarList: DailyRekapLogItem[] = [];
  const cutiLogList: DailyRekapLogItem[] = [];

  const recordedCutiNames = new Set<string>();

  for (const log of dayLogs) {
    const item: DailyRekapLogItem = {
      nama: log.nama.trim(),
      jabatan: log.jabatan || '',
      peran: log.peran || '',
      jamDatang: log.jamDatang || '-',
      status: log.status,
      keterangan: (log.keterangan || '').trim()
    };

    const st = (log.status || '').trim();
    if (st === 'Tepat Waktu') {
      tepatWaktuList.push(item);
    } else if (st === 'Terlambat') {
      terlambatList.push(item);
    } else if (st === 'Alpa' || st.startsWith('Alpa ')) {
      alpaList.push(item);
    } else if (st === 'Izin') {
      izinList.push(item);
    } else if (st === 'Sakit') {
      sakitList.push(item);
    } else if (st === 'Dinas Luar') {
      dinasLuarList.push(item);
    } else if (st === 'Cuti') {
      cutiLogList.push(item);
      recordedCutiNames.add(item.nama.toLowerCase());
    }
  }

  // Sertakan guru/staf yang berstatus Cuti aktif di Data_Cuti bila log cutinya belum tercatat
  for (const c of cutiList) {
    if (isCutiRecordActiveOnDate(c, tanggal) && c.nama && !recordedCutiNames.has(c.nama.trim().toLowerCase())) {
      cutiLogList.push({
        nama: c.nama.trim(),
        jabatan: c.jabatan || '',
        peran: c.peran || '',
        jamDatang: '-',
        status: 'Cuti',
        keterangan: `${c.jenisCuti}${c.guruPengganti ? ` (Pengganti: ${c.guruPengganti})` : ''}`
      });
    }
  }

  const byName = (a: DailyRekapLogItem, b: DailyRekapLogItem) => a.nama.localeCompare(b.nama, 'id');
  tepatWaktuList.sort(byName);
  terlambatList.sort(byName);
  alpaList.sort(byName);
  izinList.sort(byName);
  sakitList.sort(byName);
  dinasLuarList.sort(byName);
  cutiLogList.sort(byName);

  const belumSummary = computeBelumAbsenWaSummary({
    masterList,
    logs,
    cutiList,
    settings,
    jadwalList,
    tanggal
  });

  const belumAbsenList: BelumAbsenWaItem[] = [
    ...belumSummary.segeraAlpaList,
    ...belumSummary.jadwalSiangList,
    ...belumSummary.penggantiList
  ];

  return {
    tanggal,
    hari,
    isHoliday: false,
    totalTercatat: dayLogs.length,
    tepatWaktuList,
    terlambatList,
    alpaList,
    izinList,
    sakitList,
    dinasLuarList,
    cutiList: cutiLogList,
    belumAbsenList
  };
}

function cleanKetForWa(ket: string): string {
  if (!ket || ket === '-') return '';
  const cleaned = ket.replace(/\s+/g, ' ').trim();
  return cleaned.length > 95 ? `${cleaned.slice(0, 92)}...` : cleaned;
}

export function buildDailyRekapWaMessage(params: {
  summary: DailyRekapWaSummary;
  includeTepatWaktuNames?: boolean;
  includeBelumAbsen?: boolean;
}): string {
  const { summary, includeTepatWaktuNames = false, includeBelumAbsen = true } = params;
  const tglLabel = formatLongDateIndonesian(summary.tanggal);

  if (summary.isHoliday) {
    return `Hari ${summary.hari} (${tglLabel}) adalah hari libur sekolah. Tidak ada rekap kehadiran harian.`;
  }

  const totalIzinSakitDinasCuti =
    summary.izinList.length +
    summary.sakitList.length +
    summary.dinasLuarList.length +
    summary.cutiList.length;

  const lines: string[] = [
    `Assalamu'alaikum Wr. Wb.`,
    `*REKAP KEHADIRAN HARIAN GURU & STAF*`,
    `SMP Nurul Abror Al-Robbaniyin`,
    `Hari/Tgl: ${summary.hari}, ${tglLabel}`,
    ``,
    `📊 *Ringkasan Hari Ini:*`,
    `• Tepat Waktu: *${summary.tepatWaktuList.length}* orang`,
    `• Terlambat: *${summary.terlambatList.length}* orang`,
    `• Alpa / Tidak Hadir: *${summary.alpaList.length}* orang`,
    `• Izin / Sakit / Dinas / Cuti: *${totalIzinSakitDinasCuti}* orang`
  ];

  if (includeBelumAbsen && summary.belumAbsenList.length > 0) {
    lines.push(`• Belum Presensi (Wajib Hadir): *${summary.belumAbsenList.length}* orang`);
  }

  lines.push('');

  // 1. Terlambat
  if (summary.terlambatList.length > 0) {
    lines.push(`⚠️ *TERLAMBAT (${summary.terlambatList.length} orang):*`);
    summary.terlambatList.forEach((item, idx) => {
      const jam = item.jamDatang && item.jamDatang !== '-' ? ` (Datang ${item.jamDatang} WIB)` : '';
      lines.push(`${idx + 1}. *${item.nama}*${jam}`);
    });
  } else {
    lines.push(`✅ *TERLAMBAT:* Nihil`);
  }
  lines.push('');

  // 2. Alpa / Tidak Hadir
  if (summary.alpaList.length > 0) {
    lines.push(`❌ *ALPA / TIDAK HADIR (${summary.alpaList.length} orang):*`);
    summary.alpaList.forEach((item, idx) => {
      const labelAlpa = item.status !== 'Alpa' ? ` — ${item.status}` : '';
      lines.push(`${idx + 1}. *${item.nama}*${labelAlpa}`);
    });
  } else {
    lines.push(`✅ *ALPA / TIDAK HADIR:* Nihil`);
  }
  lines.push('');

  // 3. Izin / Sakit / Dinas Luar / Cuti
  if (totalIzinSakitDinasCuti > 0) {
    lines.push(`📝 *IZIN / SAKIT / DINAS LUAR / CUTI (${totalIzinSakitDinasCuti} orang):*`);
    let no = 1;
    const appendGroup = (label: string, items: DailyRekapLogItem[]) => {
      items.forEach((item) => {
        const ket = cleanKetForWa(item.keterangan);
        lines.push(`${no++}. *${item.nama}* — [${label}]${ket ? ` ${ket}` : ''}`);
      });
    };
    appendGroup('Izin', summary.izinList);
    appendGroup('Sakit', summary.sakitList);
    appendGroup('Dinas Luar', summary.dinasLuarList);
    appendGroup('Cuti', summary.cutiList);
    lines.push('');
  }

  // 4. Belum Presensi (Wajib Hadir)
  if (includeBelumAbsen && summary.belumAbsenList.length > 0) {
    lines.push(`🕒 *BELUM PRESENSI — WAJIB HADIR (${summary.belumAbsenList.length} orang):*`);
    summary.belumAbsenList.forEach((item, idx) => {
      const info = item.hasTeachingToday ? item.ringkasanJadwal : item.peran;
      lines.push(`${idx + 1}. *${item.nama}* — *WAJIB HADIR* (${info})`);
    });
    lines.push('');
  }

  // 5. Tepat Waktu
  if (includeTepatWaktuNames && summary.tepatWaktuList.length > 0) {
    lines.push(`✅ *HADIR TEPAT WAKTU (${summary.tepatWaktuList.length} orang):*`);
    summary.tepatWaktuList.forEach((item, idx) => {
      const jam = item.jamDatang && item.jamDatang !== '-' ? ` (${item.jamDatang} WIB)` : '';
      lines.push(`${idx + 1}. ${item.nama}${jam}`);
    });
    lines.push('');
  } else {
    lines.push(`✅ *HADIR TEPAT WAKTU:* ${summary.tepatWaktuList.length} orang`);
    lines.push('');
  }

  lines.push(`Terima kasih atas dedikasi dan kedisiplinan Bapak/Ibu semua. Wassalamu'alaikum Wr. Wb.`);

  return lines.join('\n');
}

export function buildRegularBriefWaMessage(params: {
  mode: 'malam_1900' | 'pagi_0600';
  targetDateISO: string;
  masterList: MasterGuruStaf[];
  cutiList: DataCutiRecord[];
  settings: AppSettings;
  jadwalList?: JadwalSlot[];
  logs?: LogPresensi[];
  appPublicUrl?: string;
}): string {
  const { mode, targetDateISO, masterList, cutiList, settings, jadwalList, logs, appPublicUrl } = params;
  const hari = getHariFromDate(targetDateISO) as HariSekolah;
  const tglLabel = formatLongDateIndonesian(targetDateISO);

  if (isSchoolHolidayDate(targetDateISO, settings.hariLibur)) {
    return `Hari ${hari} (${tglLabel}) adalah hari libur sekolah. Tidak ada jadwal KBM.`;
  }

  const effectiveRoster = buildEffectiveAttendanceRoster(
    masterList,
    cutiList,
    targetDateISO,
    jadwalList,
    settings.attendanceRuleOverrides,
    settings.hariLibur
  );

  const activeCutiRecords = cutiList.filter((c) => isCutiRecordActiveOnDate(c, targetDateISO));
  const activeCutiNames = new Set(activeCutiRecords.map((c) => c.nama.trim().toLowerCase()));

  interface ScheduledTeacherItem {
    nama: string;
    ringkasan: string;
    jamMasuk: string;
    entryMins: number;
    isSubstitute: boolean;
    subNote?: string;
    isDailyAlso?: boolean;
  }

  interface DailyWajibStaffItem {
    nama: string;
    keterangan: string;
  }

  const guruMengajarList: ScheduledTeacherItem[] = [];
  const stafWajibList: DailyWajibStaffItem[] = [];

  for (const m of effectiveRoster) {
    if (!m.nama || !m.nama.trim()) continue;
    const normName = m.nama.trim().toLowerCase();
    if (!m.isTempSubstitute && activeCutiNames.has(normName)) continue;

    if (m.isTempSubstitute) {
      const subText = (m.substitutingFor || [])
        .map((s) => `${s.guruCutiNama}${s.classNote ? ` (${s.classNote})` : ''}`)
        .join(', ');
      const jamMasuk = settings.jamMasukThreshold || '07:25';
      guruMengajarList.push({
        nama: m.nama,
        ringkasan: subText ? `Menggantikan ${subText}` : 'Guru Pengganti Sementara',
        jamMasuk,
        entryMins: timeToMinutes(jamMasuk) ?? 445,
        isSubstitute: true,
        subNote: subText || undefined
      });
      continue;
    }

    const wajibHadir = isTeacherWajibHadir(
      m,
      hari,
      jadwalList,
      settings.guruTanpaJadwalWajibHadir,
      settings.attendanceRuleOverrides
    );
    if (!wajibHadir) continue;

    const deadlineInfo = computeTeacherAutoAlpaDeadline(m, hari, settings, jadwalList);
    const scheduleEval = evaluateTeacherScheduleForDay(
      m,
      hari,
      settings.jamMasukThreshold || '07:25',
      jadwalList,
      settings.attendanceRuleOverrides
    );

    if (scheduleEval.hasTeachingSchedule) {
      const jamMasuk = deadlineInfo.jamMasukSeharusnya || settings.jamMasukThreshold || '07:25';
      const isDailyAlso =
        deadlineInfo.peran === 'Guru+Staf' || deadlineInfo.peran === 'Guru BK+Mengajar';
      guruMengajarList.push({
        nama: m.nama,
        ringkasan:
          scheduleEval.ringkasanSesiText && scheduleEval.ringkasanSesiText !== '-'
            ? scheduleEval.ringkasanSesiText
            : 'Ada jadwal mengajar',
        jamMasuk,
        entryMins: timeToMinutes(jamMasuk) ?? 450,
        isSubstitute: false,
        isDailyAlso
      });
    } else {
      const cleanJabatan = (m.jabatan || '').trim();
      const label =
        cleanJabatan && cleanJabatan !== '-'
          ? cleanJabatan
          : deadlineInfo.peran === 'Guru BK'
          ? 'Guru BK'
          : deadlineInfo.peran === 'Guru'
          ? 'Wajib Hadir Harian'
          : deadlineInfo.peran;
      stafWajibList.push({
        nama: m.nama,
        keterangan: label
      });
    }
  }

  guruMengajarList.sort((a, b) => {
    if (a.entryMins !== b.entryMins) return a.entryMins - b.entryMins;
    return a.nama.localeCompare(b.nama, 'id');
  });

  stafWajibList.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));

  const recordedTodaySet = new Set(
    (logs || [])
      .filter((l) => l.tanggal === targetDateISO && l.nama)
      .map((l) => l.nama.trim().toLowerCase())
  );
  const hasLogsData = Array.isArray(logs);

  const stafThreshold = settings.jamMasukThreshold || '07:25';

  if (mode === 'malam_1900') {
    const lines: string[] = [
      "Assalamu'alaikum Wr. Wb.",
      '*PENGINGAT JADWAL MENGAJAR BESOK*',
      'SMP Nurul Abror Al-Robbaniyin',
      `🗓️ Besok: *${hari}, ${tglLabel}*`,
      ''
    ];

    if (guruMengajarList.length > 0) {
      lines.push(`📚 *GURU TERJADWAL MENGAJAR BESOK — WAJIB HADIR (${guruMengajarList.length} org):*`);
      guruMengajarList.forEach((g, idx) => {
        const subTag = g.isSubstitute && g.subNote ? ` — _${g.subNote}_` : '';
        const dailyTag = g.isDailyAlso ? ' • *WAJIB HADIR HARIAN*' : '';
        lines.push(`${idx + 1}. *${g.nama}* — ${g.ringkasan} (Masuk ${g.jamMasuk} WIB${dailyTag})${subTag}`);
      });
      lines.push('');
    } else {
      lines.push('Tidak ada jadwal guru mengajar khusus yang tercatat besok.');
      lines.push('');
    }

    if (stafWajibList.length > 0) {
      lines.push(`🏢 *GURU / STAF WAJIB HADIR BESOK (${stafWajibList.length} org, maks. ${stafThreshold} WIB):*`);
      stafWajibList.forEach((s, idx) => {
        lines.push(`${idx + 1}. *${s.nama}* — *WAJIB HADIR* (${s.keterangan})`);
      });
      lines.push('');
    }

    lines.push('Mohon mempersiapkan perangkat pembelajaran malam ini. Jika besok berhalangan hadir, silakan ajukan Izin/Sakit & tugas siswa melalui Presensi Mandiri.');
    if (appPublicUrl?.trim()) {
      lines.push(`🔗 Link Presensi: ${appPublicUrl.trim()}`);
    }
    lines.push('');
    lines.push("Selamat beristirahat. Wassalamu'alaikum Wr. Wb.");
    return lines.join('\n');
  }

  // mode === 'pagi_0600'
  const morningTeachers = guruMengajarList.filter((g) => g.entryMins <= 480); // <= 08:00 (Jam I-II)
  const lateSessionTeachers = guruMengajarList.filter((g) => g.entryMins > 480);

  const lines: string[] = [
    "Assalamu'alaikum Wr. Wb.",
    '*PENGINGAT PAGI KEHADIRAN GURU & STAF*',
    'SMP Nurul Abror Al-Robbaniyin',
    `🗓️ Hari Ini: *${hari}, ${tglLabel}*`,
    ''
  ];

  if (stafWajibList.length > 0) {
    lines.push(`🏢 *GURU / STAF WAJIB HADIR HARI INI (${stafWajibList.length} org, batas ${stafThreshold} WIB):*`);
    stafWajibList.forEach((s, idx) => {
      lines.push(`${idx + 1}. *${s.nama}* — *WAJIB HADIR* (${s.keterangan})`);
    });
    lines.push('');
  }
  if (morningTeachers.length > 0) {
    lines.push(`📚 *GURU MENGAJAR JAM PERTAMA — WAJIB HADIR (${morningTeachers.length} org):*`);
    morningTeachers.forEach((g, idx) => {
      const dailyTag = g.isDailyAlso ? ' • *WAJIB HADIR HARIAN*' : '';
      lines.push(`${idx + 1}. *${g.nama}* — ${g.ringkasan} (${g.jamMasuk} WIB${dailyTag})`);
    });
    lines.push('');
  }
  if (lateSessionTeachers.length > 0) {
    lines.push(`🕒 *GURU MENGAJAR SESI BERIKUTNYA — WAJIB HADIR (${lateSessionTeachers.length} org):* ${lateSessionTeachers.map((g) => `*${g.nama}* (${g.jamMasuk})`).join(', ')}`);
    lines.push('');
  }

  if (hasLogsData) {
    const belumAbsenPagi: Array<{ nama: string; info: string }> = [];
    for (const s of stafWajibList) {
      if (!recordedTodaySet.has(s.nama.trim().toLowerCase())) {
        belumAbsenPagi.push({ nama: s.nama, info: s.keterangan });
      }
    }
    for (const g of guruMengajarList) {
      if (!recordedTodaySet.has(g.nama.trim().toLowerCase())) {
        belumAbsenPagi.push({ nama: g.nama, info: `${g.ringkasan} • ${g.jamMasuk} WIB` });
      }
    }
    if (belumAbsenPagi.length > 0) {
      lines.push(`⚠️ *BELUM ABSEN — WAJIB HADIR (${belumAbsenPagi.length} org):*`);
      belumAbsenPagi.forEach((item, idx) => {
        lines.push(`${idx + 1}. *${item.nama}* — *WAJIB HADIR* (${item.info})`);
      });
      lines.push('');
    }
  }

  lines.push('Mohon segera bersiap dan melakukan *scan presensi* setibanya di sekolah sebelum batas waktu masuk.');
  if (appPublicUrl?.trim()) {
    lines.push(`🔗 Link Presensi: ${appPublicUrl.trim()}`);
  }
  lines.push('');
  lines.push("Semangat bertugas hari ini! Wassalamu'alaikum Wr. Wb.");
  return lines.join('\n');
}
