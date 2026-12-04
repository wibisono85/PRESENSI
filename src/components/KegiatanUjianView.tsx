import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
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
import {
  DEFAULT_ASAS_CONFIG,
  OFFICIAL_ASAS_PANITIA,
  OFFICIAL_ASAS_PENGAWAS
} from '../data/officialAsasData';
import {
  buildKegiatanBelumAbsenWaMessage,
  buildKegiatanBriefWaMessage,
  buildKegiatanDailyRekapWaMessage,
  computeKegiatanBelumAbsenSummary,
  DailyKegiatanDuty,
  evaluateKegiatanArrivalStatus,
  getDailyKegiatanDuties,
  normalizeKegiatanPersonKey,
  parsePengawasImportText
} from '../utils/kegiatanUtils';
import { formatDateISO, formatLongDateIndonesian, getHariFromDate, isSchoolHolidayDate } from '../utils/dateUtils';
import { DEFAULT_WHATSAPP_GROUP_URL, WaGatewayStatus, resolveAppPublicUrl } from '../utils/googleAppsScript';
import { KopSuratResmi } from './KopSuratResmi';
import {
  BellRing,
  Calendar,
  CalendarCheck,
  ClipboardList,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
  Zap
} from 'lucide-react';

interface KegiatanUjianViewProps {
  config: KegiatanConfig;
  panitiaList: KegiatanPanitiaItem[];
  pengawasList: KegiatanPengawasSlot[];
  kegiatanLogs: KegiatanLogRecord[];
  masterList: MasterGuruStaf[];
  cutiList: DataCutiRecord[];
  settings: AppSettings;
  hasRemoteKegiatanSheet: boolean;
  isAdmin: boolean;
  waGatewayStatus?: WaGatewayStatus;
  onSaveSettings: (newSettings: Partial<AppSettings>) => Promise<{ success: boolean; syncedToSheet: boolean; message: string } | void>;
  onSavePanitia: (records: KegiatanPanitiaItem[]) => Promise<{ success: boolean; syncedToSheet: boolean; needsScriptUpdate?: boolean; message: string }>;
  onSaveJadwal: (records: KegiatanPengawasSlot[]) => Promise<{ success: boolean; syncedToSheet: boolean; needsScriptUpdate?: boolean; message: string }>;
  onSaveLog: (record: KegiatanLogRecord) => Promise<{ success: boolean; syncedToSheet: boolean; message: string; id?: string }>;
  onBatchSaveLogs: (records: KegiatanLogRecord[]) => Promise<{ success: boolean; syncedToSheet: boolean; inserted: number; updated: number; message: string }>;
  onDeleteLog: (id: string) => Promise<{ success: boolean; message: string }>;
  onRunKegiatanAutoAlpa: (targetDate: string, bypassTimeCheck?: boolean) => Promise<{ success: boolean; inserted: number; message: string }>;
  onSendWaReminder?: (
    customMessage: string,
    mode?: 'belum_absen' | 'pagi_0600' | 'malam_1900',
    targetDate?: string
  ) => Promise<{ success: boolean; sent: boolean; message: string }>;
  onRefreshData: () => Promise<void>;
  onNavigateToSetup?: () => void;
}

type KegiatanSubTab = 'harian' | 'panitia' | 'pengawas' | 'rekap' | 'pengaturan';

interface HarianDraftRow {
  jamDatang: string;
  status: StatusPresensi | '';
  keterangan: string;
  penggantiUntuk: string;
}

interface RekapKegiatanPersonRow {
  personKey: string;
  nama: string;
  peranLabel: string;
  jabatanDetail: string;
  totalTugasHari: number;
  hadir: number;
  tepatWaktu: number;
  terlambat: number;
  izin: number;
  sakit: number;
  dinasLuar: number;
  cuti: number;
  alpa: number;
  persenHadir: number;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function getLogoDataUri(): Promise<string> {
  try {
    const resp = await fetch('./assets/aistudio/LOGO_SMP_ca9ab34f.png');
    if (!resp.ok) return '';
    const blob = await resp.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

export const KegiatanUjianView: React.FC<KegiatanUjianViewProps> = ({
  config,
  panitiaList,
  pengawasList,
  kegiatanLogs,
  masterList,
  cutiList,
  settings,
  hasRemoteKegiatanSheet,
  waGatewayStatus,
  onSaveSettings,
  onSavePanitia,
  onSaveJadwal,
  onSaveLog,
  onBatchSaveLogs,
  onDeleteLog,
  onRunKegiatanAutoAlpa,
  onSendWaReminder,
  onRefreshData,
  onNavigateToSetup
}) => {
  const [subTab, setSubTab] = useState<KegiatanSubTab>('harian');
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);

  // Pick smart default date: today if inside range, otherwise tanggalMulai
  const todayISO = formatDateISO();
  const initialDate =
    config.tanggalMulai && config.tanggalSelesai && todayISO >= config.tanggalMulai && todayISO <= config.tanggalSelesai
      ? todayISO
      : config.tanggalMulai || todayISO;

  const [selectedDate, setSelectedDate] = useState<string>(initialDate);
  const [harianSearch, setHarianSearch] = useState<string>('');
  const [harianFilterRole, setHarianFilterRole] = useState<'semua' | 'Panitia' | 'Pengawas'>('semua');
  const [drafts, setDrafts] = useState<Record<string, HarianDraftRow>>({});
  const [isSavingHarian, setIsSavingHarian] = useState<boolean>(false);
  const [isRunningAutoAlpa, setIsRunningAutoAlpa] = useState<boolean>(false);
  const [waPreviewMode, setWaPreviewMode] = useState<'none' | 'malam_1900' | 'pagi_0600' | 'belum' | 'rekap'>('none');
  const [waCopied, setWaCopied] = useState<boolean>(false);
  const [isSendingWa, setIsSendingWa] = useState<boolean>(false);

  // Panitia tab states
  const [editingPanitiaId, setEditingPanitiaId] = useState<string | null>(null);
  const [panitiaForm, setPanitiaForm] = useState<KegiatanPanitiaItem>({
    id: '',
    jabatanPanitia: 'Anggota',
    nama: '',
    uraianTugas: '',
    jamHadirKhusus: '',
    aktif: true
  });
  const [showPanitiaForm, setShowPanitiaForm] = useState<boolean>(false);
  const [isSavingPanitia, setIsSavingPanitia] = useState<boolean>(false);

  // Pengawas tab states
  const [pengawasFilterDate, setPengawasFilterDate] = useState<string>('semua');
  const [pengawasFilterJam, setPengawasFilterJam] = useState<string>('semua');
  const [pengawasSearch, setPengawasSearch] = useState<string>('');
  const [showSlotModal, setShowSlotModal] = useState<boolean>(false);
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  const [slotForm, setSlotForm] = useState<KegiatanPengawasSlot>({
    id: '',
    tanggal: initialDate,
    hari: getHariFromDate(initialDate) as HariSekolah,
    jamKe: 1,
    ruang: 'Ruang 1',
    mataPelajaran: '',
    namaPengawas: '',
    waktuMulai: '07:30',
    waktuSelesai: '09:00',
    jamHadirKhusus: ''
  });
  const [showImportModal, setShowImportModal] = useState<boolean>(false);
  const [importText, setImportText] = useState<string>('');
  const [importReplaceMode, setImportReplaceMode] = useState<'replace' | 'append'>('replace');
  const [isSavingJadwal, setIsSavingJadwal] = useState<boolean>(false);

  // Rekap & Print states
  const [rekapStart, setRekapStart] = useState<string>(config.tanggalMulai || todayISO);
  const [rekapEnd, setRekapEnd] = useState<string>(config.tanggalSelesai || todayISO);
  const [rekapFilterRole, setRekapFilterRole] = useState<'semua' | 'Panitia' | 'Pengawas'>('semua');
  const [rekapSearch, setRekapSearch] = useState<string>('');
  const [showPrintModal, setShowPrintModal] = useState<boolean>(false);
  const [isExportingReport, setIsExportingReport] = useState<boolean>(false);
  const [printNotice, setPrintNotice] = useState<string>('');
  const [ttdTempatTanggal, setTtdTempatTanggal] = useState<string>(() => {
    const longStr = formatLongDateIndonesian(todayISO);
    const idx = longStr.indexOf(', ');
    return `Wongsorejo, ${idx >= 0 ? longStr.slice(idx + 2) : longStr}`;
  });
  const [ttdKetuaNama, setTtdKetuaNama] = useState<string>(() => {
    const ketua = panitiaList.find((p) => p.jabatanPanitia.toLowerCase().includes('ketua'));
    return ketua?.nama || 'Syaiful Anam, S.Pd';
  });
  const [ttdKepsekNama, setTtdKepsekNama] = useState<string>(() => {
    const pj = panitiaList.find((p) => p.jabatanPanitia.toLowerCase().includes('penanggung'));
    return pj?.nama || 'Halik, S.Pd';
  });

  // Pengaturan Kegiatan draft state
  const [configDraft, setConfigDraft] = useState<KegiatanConfig>(config);
  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);
  const [isSyncingAllToSheets, setIsSyncingAllToSheets] = useState<boolean>(false);

  useEffect(() => {
    setConfigDraft(config);
  }, [config]);

  // Enumerate all dates in current config range
  const activityDates = useMemo(() => {
    const dates: string[] = [];
    if (!config.tanggalMulai || !config.tanggalSelesai || config.tanggalMulai > config.tanggalSelesai) {
      return dates;
    }
    const parts = config.tanggalMulai.split('-').map((n) => parseInt(n, 10));
    if (parts.length !== 3) return dates;
    const cur = new Date(parts[0], parts[1] - 1, parts[2]);
    for (let i = 0; i < 45; i++) {
      const iso = formatDateISO(cur);
      if (iso > config.tanggalSelesai) break;
      dates.push(iso);
      cur.setDate(cur.getDate() + 1);
    }
    return dates;
  }, [config.tanggalMulai, config.tanggalSelesai]);

  const selectedHari = useMemo(() => getHariFromDate(selectedDate) as HariSekolah, [selectedDate]);
  const isSelectedDateHoliday = useMemo(
    () => isSchoolHolidayDate(selectedDate, settings.hariLibur),
    [selectedDate, settings.hariLibur]
  );

  // Daily duties for selectedDate
  const dailyDuties = useMemo(() => {
    return getDailyKegiatanDuties({
      tanggalISO: selectedDate,
      config,
      panitiaList,
      pengawasList,
      masterList,
      hariLibur: settings.hariLibur
    });
  }, [selectedDate, config, panitiaList, pengawasList, masterList, settings.hariLibur]);

  // Existing logs mapped by personKey for selectedDate
  const logsTodayMap = useMemo(() => {
    const map = new Map<string, KegiatanLogRecord>();
    for (const l of kegiatanLogs) {
      if (l.tanggal !== selectedDate || !l.nama) continue;
      map.set(normalizeKegiatanPersonKey(l.nama), l);
    }
    return map;
  }, [kegiatanLogs, selectedDate]);

  // Reset drafts whenever selectedDate or logs change
  useEffect(() => {
    const nextDrafts: Record<string, HarianDraftRow> = {};
    for (const duty of dailyDuties) {
      const existing = logsTodayMap.get(duty.personKey);
      nextDrafts[duty.personKey] = {
        jamDatang: existing?.jamDatang && existing.jamDatang !== '-' ? existing.jamDatang : '',
        status: existing?.status || '',
        keterangan: existing?.keterangan || '',
        penggantiUntuk: existing?.penggantiUntuk || ''
      };
    }
    setDrafts(nextDrafts);
  }, [dailyDuties, logsTodayMap, selectedDate]);

  const filteredDailyDuties = useMemo(() => {
    return dailyDuties.filter((d) => {
      if (harianFilterRole === 'Panitia' && d.peranKegiatan !== 'Panitia' && d.peranKegiatan !== 'Panitia & Pengawas') {
        return false;
      }
      if (harianFilterRole === 'Pengawas' && d.peranKegiatan !== 'Pengawas' && d.peranKegiatan !== 'Panitia & Pengawas') {
        return false;
      }
      if (harianSearch.trim()) {
        const q = harianSearch.trim().toLowerCase();
        return (
          d.nama.toLowerCase().includes(q) ||
          d.detailTugas.toLowerCase().includes(q) ||
          d.peranKegiatan.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [dailyDuties, harianFilterRole, harianSearch]);

  const dailyStats = useMemo(() => {
    let panitiaCount = 0;
    let pengawasCount = 0;
    let tepat = 0;
    let terlambat = 0;
    let izinSakitDinas = 0;
    let alpa = 0;
    let belum = 0;

    for (const d of dailyDuties) {
      if (d.panitiaInfo) panitiaCount++;
      if (d.pengawasSlots.length > 0) pengawasCount++;
      const log = logsTodayMap.get(d.personKey);
      if (!log) {
        belum++;
      } else if (log.status === 'Tepat Waktu') {
        tepat++;
      } else if (log.status === 'Terlambat') {
        terlambat++;
      } else if (log.status === 'Alpa' || log.status.startsWith('Alpa')) {
        alpa++;
      } else {
        izinSakitDinas++;
      }
    }
    return {
      total: dailyDuties.length,
      panitiaCount,
      pengawasCount,
      tepat,
      terlambat,
      izinSakitDinas,
      alpa,
      belum
    };
  }, [dailyDuties, logsTodayMap]);

  const waBelumSummary = useMemo(() => {
    return computeKegiatanBelumAbsenSummary({
      tanggalISO: selectedDate,
      config,
      panitiaList,
      pengawasList,
      masterList,
      kegiatanLogs,
      cutiList,
      hariLibur: settings.hariLibur
    });
  }, [selectedDate, config, panitiaList, pengawasList, masterList, kegiatanLogs, cutiList, settings.hariLibur]);

  const waPreviewText = useMemo(() => {
    const fallbackUrl = resolveAppPublicUrl(settings.waAppPublicUrl);
    if (waPreviewMode === 'malam_1900') {
      return buildKegiatanBriefWaMessage({
        mode: 'malam_1900',
        targetDateISO: selectedDate,
        config,
        panitiaList,
        pengawasList,
        masterList,
        hariLibur: settings.hariLibur,
        appPublicUrl: fallbackUrl
      });
    }
    if (waPreviewMode === 'pagi_0600') {
      return buildKegiatanBriefWaMessage({
        mode: 'pagi_0600',
        targetDateISO: selectedDate,
        config,
        panitiaList,
        pengawasList,
        masterList,
        hariLibur: settings.hariLibur,
        appPublicUrl: fallbackUrl
      });
    }
    if (waPreviewMode === 'belum') {
      return buildKegiatanBelumAbsenWaMessage({
        summary: waBelumSummary,
        config,
        appPublicUrl: fallbackUrl
      });
    }
    if (waPreviewMode === 'rekap') {
      return buildKegiatanDailyRekapWaMessage({
        tanggalISO: selectedDate,
        config,
        duties: dailyDuties,
        logs: kegiatanLogs
      });
    }
    return '';
  }, [waPreviewMode, waBelumSummary, config, panitiaList, pengawasList, masterList, settings.hariLibur, settings.waAppPublicUrl, selectedDate, dailyDuties, kegiatanLogs]);

  // --- Handlers: Harian ---
  const updateDraft = (personKey: string, patch: Partial<HarianDraftRow>, batasHadir: string) => {
    setDrafts((prev) => {
      const current = prev[personKey] || { jamDatang: '', status: '', keterangan: '', penggantiUntuk: '' };
      const merged = { ...current, ...patch };
      // Auto-evaluate status when jamDatang is typed and status wasn't locked to non-present
      if (patch.jamDatang !== undefined && patch.jamDatang.trim().length >= 4) {
        const isPresentStatus = !current.status || current.status === 'Tepat Waktu' || current.status === 'Terlambat';
        if (isPresentStatus) {
          const ev = evaluateKegiatanArrivalStatus(patch.jamDatang.trim(), batasHadir);
          merged.status = ev.status;
          if (!merged.keterangan || merged.keterangan.startsWith('Hadir tepat waktu') || merged.keterangan.startsWith('Terlambat ')) {
            merged.keterangan = ev.keterangan;
          }
        }
      }
      return { ...prev, [personKey]: merged };
    });
  };

  const handleQuickMarkTepatWaktuAllEmpty = () => {
    const next = { ...drafts };
    for (const duty of filteredDailyDuties) {
      const cur = next[duty.personKey];
      if (!cur || !cur.status) {
        next[duty.personKey] = {
          jamDatang: duty.batasHadir,
          status: 'Tepat Waktu',
          keterangan: `Hadir tepat waktu (${duty.batasHadir} WIB ≤ batas ${duty.batasHadir} WIB)`,
          penggantiUntuk: cur?.penggantiUntuk || ''
        };
      }
    }
    setDrafts(next);
    setFeedbackBanner({
      type: 'success',
      text: 'Baris yang masih kosong diisi otomatis sebagai Tepat Waktu sesuai batas hadir masing-masing. Klik "Simpan Semua Perubahan" untuk menyimpan ke Google Sheets.'
    });
  };

  const handleSaveAllHarian = async () => {
    const toSave: KegiatanLogRecord[] = [];
    const nowIso = new Date().toISOString();

    for (const duty of dailyDuties) {
      const draft = drafts[duty.personKey];
      if (!draft || !draft.status) continue;

      const existing = logsTodayMap.get(duty.personKey);
      const isNonPresent = draft.status === 'Izin' || draft.status === 'Sakit' || draft.status === 'Dinas Luar' || draft.status === 'Cuti' || draft.status.startsWith('Alpa');
      const jamVal = isNonPresent ? (draft.jamDatang.trim() || '-') : (draft.jamDatang.trim() || duty.batasHadir);
      let ket = draft.keterangan.trim();
      if (!ket) {
        if (draft.status === 'Tepat Waktu' || draft.status === 'Terlambat') {
          ket = evaluateKegiatanArrivalStatus(jamVal, duty.batasHadir).keterangan;
        } else {
          ket = `${draft.status} (${config.namaKegiatan})`;
        }
      }

      // Skip unchanged rows when existing log already matches
      if (
        existing &&
        existing.status === draft.status &&
        (existing.jamDatang || '-') === jamVal &&
        (existing.keterangan || '') === ket &&
        (existing.penggantiUntuk || '') === draft.penggantiUntuk.trim()
      ) {
        continue;
      }

      const slug = duty.personKey.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
      toSave.push({
        id: existing?.id || `KEG-${selectedDate}-${slug}`,
        timestamp: existing?.timestamp || nowIso,
        kegiatanId: config.id,
        namaKegiatan: config.namaKegiatan,
        tanggal: selectedDate,
        hari: selectedHari,
        nama: duty.nama,
        peranKegiatan: duty.peranKegiatan,
        detailTugas: duty.detailTugas,
        jamDatang: jamVal,
        batasHadir: duty.batasHadir,
        status: draft.status,
        keterangan: ket,
        metodePresensi: existing?.metodePresensi || 'Manual',
        koordinatLokasi: existing?.koordinatLokasi,
        penggantiUntuk: draft.penggantiUntuk.trim() || undefined
      });
    }

    if (toSave.length === 0) {
      setFeedbackBanner({ type: 'warning', text: 'Tidak ada perubahan baru yang perlu disimpan untuk tanggal ini.' });
      return;
    }

    setIsSavingHarian(true);
    try {
      const res = await onBatchSaveLogs(toSave);
      setFeedbackBanner({
        type: res.syncedToSheet ? 'success' : 'warning',
        text: `${toSave.length} data presensi kegiatan diproses: ${res.message}`
      });
    } finally {
      setIsSavingHarian(false);
    }
  };

  const handleSaveSingleRow = async (duty: DailyKegiatanDuty) => {
    const draft = drafts[duty.personKey];
    if (!draft || !draft.status) {
      setFeedbackBanner({ type: 'warning', text: `Pilih status kehadiran untuk ${duty.nama} terlebih dahulu.` });
      return;
    }
    const existing = logsTodayMap.get(duty.personKey);
    const isNonPresent = draft.status === 'Izin' || draft.status === 'Sakit' || draft.status === 'Dinas Luar' || draft.status === 'Cuti' || draft.status.startsWith('Alpa');
    const jamVal = isNonPresent ? (draft.jamDatang.trim() || '-') : (draft.jamDatang.trim() || duty.batasHadir);
    const ket =
      draft.keterangan.trim() ||
      (isNonPresent
        ? `${draft.status} (${config.namaKegiatan})`
        : evaluateKegiatanArrivalStatus(jamVal, duty.batasHadir).keterangan);
    const slug = duty.personKey.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);

    const record: KegiatanLogRecord = {
      id: existing?.id || `KEG-${selectedDate}-${slug}`,
      timestamp: existing?.timestamp || new Date().toISOString(),
      kegiatanId: config.id,
      namaKegiatan: config.namaKegiatan,
      tanggal: selectedDate,
      hari: selectedHari,
      nama: duty.nama,
      peranKegiatan: duty.peranKegiatan,
      detailTugas: duty.detailTugas,
      jamDatang: jamVal,
      batasHadir: duty.batasHadir,
      status: draft.status,
      keterangan: ket,
      metodePresensi: existing?.metodePresensi || 'Manual',
      koordinatLokasi: existing?.koordinatLokasi,
      penggantiUntuk: draft.penggantiUntuk.trim() || undefined
    };

    const res = await onSaveLog(record);
    setFeedbackBanner({
      type: res.syncedToSheet ? 'success' : 'warning',
      text: `${duty.nama}: ${res.message}`
    });
  };

  const handleDeleteExistingLog = async (log: KegiatanLogRecord) => {
    const res = await onDeleteLog(log.id);
    setFeedbackBanner({ type: 'success', text: `Log ${log.nama} (${log.tanggal}) dihapus: ${res.message}` });
  };

  const handleTriggerAutoAlpa = async () => {
    setIsRunningAutoAlpa(true);
    try {
      const res = await onRunKegiatanAutoAlpa(selectedDate, false);
      setFeedbackBanner({
        type: res.success ? 'success' : 'warning',
        text: res.message
      });
    } finally {
      setIsRunningAutoAlpa(false);
    }
  };

  const handleCopyWa = async (text: string) => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      setWaCopied(true);
      setTimeout(() => setWaCopied(false), 3000);
    } catch {}
  };

  const handleSendWaServer = async (
    text: string,
    mode?: 'belum_absen' | 'pagi_0600' | 'malam_1900',
    targetDate?: string
  ) => {
    if (!onSendWaReminder) return;
    setIsSendingWa(true);
    try {
      const res = await onSendWaReminder(text, mode, targetDate);
      setFeedbackBanner({
        type: res.sent ? 'success' : 'warning',
        text: res.message
      });
    } finally {
      setIsSendingWa(false);
    }
  };

  // --- Handlers: Panitia ---
  const openAddPanitia = () => {
    setEditingPanitiaId(null);
    setPanitiaForm({
      id: `PAN-${Date.now()}`,
      jabatanPanitia: 'Anggota',
      nama: '',
      uraianTugas: '',
      jamHadirKhusus: '',
      aktif: true
    });
    setShowPanitiaForm(true);
  };

  const openEditPanitia = (item: KegiatanPanitiaItem) => {
    setEditingPanitiaId(item.id);
    setPanitiaForm({ ...item });
    setShowPanitiaForm(true);
  };

  const handleSubmitPanitia = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!panitiaForm.nama.trim() || !panitiaForm.jabatanPanitia.trim()) return;
    const cleanItem: KegiatanPanitiaItem = {
      ...panitiaForm,
      id: panitiaForm.id || `PAN-${Date.now()}`,
      nama: panitiaForm.nama.trim(),
      jabatanPanitia: panitiaForm.jabatanPanitia.trim(),
      uraianTugas: panitiaForm.uraianTugas.trim() || '-',
      jamHadirKhusus: panitiaForm.jamHadirKhusus?.trim() || undefined,
      aktif: panitiaForm.aktif !== false
    };

    const nextList = editingPanitiaId
      ? panitiaList.map((p) => (p.id === editingPanitiaId ? cleanItem : p))
      : [...panitiaList, cleanItem];

    setIsSavingPanitia(true);
    try {
      const res = await onSavePanitia(nextList);
      setShowPanitiaForm(false);
      setFeedbackBanner({
        type: res.syncedToSheet ? 'success' : 'warning',
        text: res.message
      });
    } finally {
      setIsSavingPanitia(false);
    }
  };

  const handleTogglePanitiaAktif = async (item: KegiatanPanitiaItem) => {
    const nextList = panitiaList.map((p) =>
      p.id === item.id ? { ...p, aktif: p.aktif === false ? true : false } : p
    );
    const res = await onSavePanitia(nextList);
    setFeedbackBanner({ type: res.syncedToSheet ? 'success' : 'warning', text: res.message });
  };

  const handleDeletePanitia = async (id: string) => {
    const nextList = panitiaList.filter((p) => p.id !== id);
    const res = await onSavePanitia(nextList);
    setFeedbackBanner({ type: res.syncedToSheet ? 'success' : 'warning', text: res.message });
  };

  const handleResetOfficialPanitia = async () => {
    setIsSavingPanitia(true);
    try {
      const res = await onSavePanitia(OFFICIAL_ASAS_PANITIA);
      setFeedbackBanner({
        type: res.syncedToSheet ? 'success' : 'warning',
        text: `Susunan Panitia resmi ASAS (${OFFICIAL_ASAS_PANITIA.length} orang termasuk Abdullah, S.Pd) dipulihkan. ${res.message}`
      });
    } finally {
      setIsSavingPanitia(false);
    }
  };

  // --- Handlers: Pengawas Jadwal ---
  const uniquePengawasDates = useMemo(() => {
    const set = new Set<string>();
    for (const s of pengawasList) {
      if (s.tanggal) set.add(s.tanggal);
    }
    return Array.from(set).sort();
  }, [pengawasList]);

  const filteredPengawasSlots = useMemo(() => {
    return pengawasList
      .filter((s) => {
        if (pengawasFilterDate !== 'semua' && s.tanggal !== pengawasFilterDate) return false;
        if (pengawasFilterJam !== 'semua' && String(s.jamKe) !== pengawasFilterJam) return false;
        if (pengawasSearch.trim()) {
          const q = pengawasSearch.trim().toLowerCase();
          return (
            s.namaPengawas.toLowerCase().includes(q) ||
            s.mataPelajaran.toLowerCase().includes(q) ||
            s.ruang.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort(
        (a, b) =>
          a.tanggal.localeCompare(b.tanggal) ||
          a.jamKe - b.jamKe ||
          a.ruang.localeCompare(b.ruang, undefined, { numeric: true })
      );
  }, [pengawasList, pengawasFilterDate, pengawasFilterJam, pengawasSearch]);

  const openAddSlot = () => {
    const d = pengawasFilterDate !== 'semua' ? pengawasFilterDate : selectedDate;
    setEditingSlotId(null);
    setSlotForm({
      id: `KEG-${d}-${Date.now()}`,
      tanggal: d,
      hari: getHariFromDate(d) as HariSekolah,
      jamKe: 1,
      ruang: 'Ruang 1',
      mataPelajaran: '',
      namaPengawas: '',
      waktuMulai: '07:30',
      waktuSelesai: '09:00',
      jamHadirKhusus: ''
    });
    setShowSlotModal(true);
  };

  const openEditSlot = (slot: KegiatanPengawasSlot) => {
    setEditingSlotId(slot.id);
    setSlotForm({ ...slot });
    setShowSlotModal(true);
  };

  const handleSubmitSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slotForm.tanggal || !slotForm.namaPengawas.trim() || !slotForm.ruang.trim()) return;
    const cleanSlot: KegiatanPengawasSlot = {
      ...slotForm,
      id: slotForm.id || `KEG-${slotForm.tanggal}-J${slotForm.jamKe}-${Date.now()}`,
      hari: getHariFromDate(slotForm.tanggal) as HariSekolah,
      ruang: slotForm.ruang.trim(),
      mataPelajaran: slotForm.mataPelajaran.trim() || '-',
      namaPengawas: slotForm.namaPengawas.trim(),
      jamHadirKhusus: slotForm.jamHadirKhusus?.trim() || undefined
    };

    const nextList = editingSlotId
      ? pengawasList.map((s) => (s.id === editingSlotId ? cleanSlot : s))
      : [...pengawasList, cleanSlot];

    setIsSavingJadwal(true);
    try {
      const res = await onSaveJadwal(nextList);
      setShowSlotModal(false);
      setFeedbackBanner({ type: res.syncedToSheet ? 'success' : 'warning', text: res.message });
    } finally {
      setIsSavingJadwal(false);
    }
  };

  const handleDeleteSlot = async (id: string) => {
    const nextList = pengawasList.filter((s) => s.id !== id);
    const res = await onSaveJadwal(nextList);
    setFeedbackBanner({ type: res.syncedToSheet ? 'success' : 'warning', text: res.message });
  };

  const parsedImportPreview = useMemo(() => {
    if (!importText.trim()) return { slots: [], skippedLines: 0 };
    return parsePengawasImportText(importText);
  }, [importText]);

  const handleApplyImport = async () => {
    if (parsedImportPreview.slots.length === 0) return;
    const nextList =
      importReplaceMode === 'replace'
        ? parsedImportPreview.slots
        : [...pengawasList, ...parsedImportPreview.slots];
    setIsSavingJadwal(true);
    try {
      const res = await onSaveJadwal(nextList);
      setShowImportModal(false);
      setImportText('');
      setFeedbackBanner({
        type: res.syncedToSheet ? 'success' : 'warning',
        text: `${parsedImportPreview.slots.length} slot jadwal pengawas berhasil diimpor. ${res.message}`
      });
    } finally {
      setIsSavingJadwal(false);
    }
  };

  const handleResetOfficialJadwal = async () => {
    setIsSavingJadwal(true);
    try {
      const res = await onSaveJadwal(OFFICIAL_ASAS_PENGAWAS);
      setFeedbackBanner({
        type: res.syncedToSheet ? 'success' : 'warning',
        text: `Jadwal Pengawas resmi ASAS (${OFFICIAL_ASAS_PENGAWAS.length} slot, 5–10 Des 2026) dipulihkan. ${res.message}`
      });
    } finally {
      setIsSavingJadwal(false);
    }
  };

  // --- Rekap & Laporan Computation ---
  const rekapSummaryRows = useMemo<RekapKegiatanPersonRow[]>(() => {
    const start = rekapStart || config.tanggalMulai || todayISO;
    const end = rekapEnd && rekapEnd >= start ? rekapEnd : start;

    // Enumerate dates in [start, end]
    const dates: string[] = [];
    const parts = start.split('-').map((n) => parseInt(n, 10));
    if (parts.length === 3) {
      const cur = new Date(parts[0], parts[1] - 1, parts[2]);
      for (let i = 0; i < 60; i++) {
        const iso = formatDateISO(cur);
        if (iso > end) break;
        if (!isSchoolHolidayDate(iso, settings.hariLibur)) dates.push(iso);
        cur.setDate(cur.getDate() + 1);
      }
    }

    const map = new Map<string, RekapKegiatanPersonRow>();

    // Count scheduled duty days per person across active dates
    for (const dIso of dates) {
      const dutiesOnDay = getDailyKegiatanDuties({
        tanggalISO: dIso,
        config,
        panitiaList,
        pengawasList,
        masterList,
        hariLibur: settings.hariLibur
      });
      for (const duty of dutiesOnDay) {
        let row = map.get(duty.personKey);
        if (!row) {
          row = {
            personKey: duty.personKey,
            nama: duty.nama,
            peranLabel: duty.peranKegiatan,
            jabatanDetail: duty.panitiaInfo ? duty.panitiaInfo.jabatanPanitia : 'Pengawas Ruang',
            totalTugasHari: 0,
            hadir: 0,
            tepatWaktu: 0,
            terlambat: 0,
            izin: 0,
            sakit: 0,
            dinasLuar: 0,
            cuti: 0,
            alpa: 0,
            persenHadir: 0
          };
          map.set(duty.personKey, row);
        } else {
          if (row.peranLabel !== duty.peranKegiatan) {
            row.peranLabel = 'Panitia & Pengawas';
          }
        }
        row.totalTugasHari += 1;
      }
    }

    // Aggregate actual logs in [start, end]
    for (const log of kegiatanLogs) {
      if (!log.tanggal || log.tanggal < start || log.tanggal > end || !log.nama) continue;
      const key = normalizeKegiatanPersonKey(log.nama);
      let row = map.get(key);
      if (!row) {
        row = {
          personKey: key,
          nama: log.nama,
          peranLabel: log.peranKegiatan || 'Pengawas',
          jabatanDetail: log.peranKegiatan || 'Petugas',
          totalTugasHari: 1,
          hadir: 0,
          tepatWaktu: 0,
          terlambat: 0,
          izin: 0,
          sakit: 0,
          dinasLuar: 0,
          cuti: 0,
          alpa: 0,
          persenHadir: 0
        };
        map.set(key, row);
      }

      const st = (log.status || '').trim();
      if (st === 'Tepat Waktu') {
        row.tepatWaktu += 1;
        row.hadir += 1;
      } else if (st === 'Terlambat') {
        row.terlambat += 1;
        row.hadir += 1;
      } else if (st === 'Izin') {
        row.izin += 1;
      } else if (st === 'Sakit') {
        row.sakit += 1;
      } else if (st === 'Dinas Luar') {
        row.dinasLuar += 1;
      } else if (st === 'Cuti') {
        row.cuti += 1;
      } else if (st === 'Alpa' || st.startsWith('Alpa')) {
        row.alpa += 1;
      }
    }

    const result = Array.from(map.values())
      .map((r) => {
        const denom = Math.max(r.totalTugasHari, r.hadir + r.izin + r.sakit + r.dinasLuar + r.cuti + r.alpa);
        r.persenHadir = denom > 0 ? Math.round((r.hadir / denom) * 100) : 0;
        return r;
      })
      .filter((r) => {
        if (rekapFilterRole === 'Panitia' && !r.peranLabel.includes('Panitia')) return false;
        if (rekapFilterRole === 'Pengawas' && !r.peranLabel.includes('Pengawas')) return false;
        if (rekapSearch.trim()) {
          const q = rekapSearch.trim().toLowerCase();
          return r.nama.toLowerCase().includes(q) || r.jabatanDetail.toLowerCase().includes(q);
        }
        return true;
      })
      .sort((a, b) => {
        const aIsPan = a.peranLabel.includes('Panitia') ? 0 : 1;
        const bIsPan = b.peranLabel.includes('Panitia') ? 0 : 1;
        if (aIsPan !== bIsPan) return aIsPan - bIsPan;
        return a.nama.localeCompare(b.nama);
      });

    return result;
  }, [rekapStart, rekapEnd, config, panitiaList, pengawasList, masterList, kegiatanLogs, settings.hariLibur, todayISO, rekapFilterRole, rekapSearch]);

  const rekapTotals = useMemo(() => {
    return rekapSummaryRows.reduce(
      (acc, r) => ({
        tugas: acc.tugas + r.totalTugasHari,
        hadir: acc.hadir + r.hadir,
        tepatWaktu: acc.tepatWaktu + r.tepatWaktu,
        terlambat: acc.terlambat + r.terlambat,
        izin: acc.izin + r.izin,
        sakit: acc.sakit + r.sakit,
        dinasCuti: acc.dinasCuti + r.dinasLuar + r.cuti,
        alpa: acc.alpa + r.alpa
      }),
      { tugas: 0, hadir: 0, tepatWaktu: 0, terlambat: 0, izin: 0, sakit: 0, dinasCuti: 0, alpa: 0 }
    );
  }, [rekapSummaryRows]);

  // --- Print / Download Report (Times New Roman 12pt) ---
  const buildKegiatanReportHtml = (logoUri: string, autoPrint: boolean): string => {
    const logoCell = logoUri
      ? `<td style="width:76px; vertical-align:middle; text-align:center; padding-right:10px;">
           <img src="${logoUri}" alt="Logo" style="width:68px; height:68px; object-fit:contain;" />
         </td>`
      : '';

    const rowsHtml =
      rekapSummaryRows.length === 0
        ? `<tr><td colspan="10" style="border:1px solid #000; padding:14px; text-align:center; font-style:italic;">Belum ada data petugas/presensi pada rentang tanggal ini.</td></tr>`
        : rekapSummaryRows
            .map(
              (r, idx) => `
          <tr style="page-break-inside:avoid;">
            <td style="border:1px solid #000; padding:5px 4px; text-align:center;">${idx + 1}</td>
            <td style="border:1px solid #000; padding:5px 7px; text-align:left;">${escapeHtml(r.nama)}</td>
            <td style="border:1px solid #000; padding:5px 6px; text-align:left;">${escapeHtml(r.peranLabel === 'Pengawas' ? 'Pengawas Ruang' : r.jabatanDetail)}</td>
            <td style="border:1px solid #000; padding:5px 4px; text-align:center;">${r.totalTugasHari}</td>
            <td style="border:1px solid #000; padding:5px 4px; text-align:center; font-weight:bold;">${r.hadir}</td>
            <td style="border:1px solid #000; padding:5px 4px; text-align:center;">${r.tepatWaktu}</td>
            <td style="border:1px solid #000; padding:5px 4px; text-align:center;">${r.terlambat}</td>
            <td style="border:1px solid #000; padding:5px 4px; text-align:center;">${r.alpa}</td>
            <td style="border:1px solid #000; padding:5px 4px; text-align:center;">${r.izin + r.sakit}</td>
            <td style="border:1px solid #000; padding:5px 4px; text-align:center;">${r.dinasLuar + r.cuti}</td>
          </tr>`
            )
            .join('');

    const totalRowHtml =
      rekapSummaryRows.length > 0
        ? `<tr style="background:#f1f5f9; font-weight:bold;">
            <td colspan="3" style="border:1px solid #000; padding:6px 8px; text-align:center;">JUMLAH TOTAL (${rekapSummaryRows.length} Petugas)</td>
            <td style="border:1px solid #000; padding:6px 4px; text-align:center;">${rekapTotals.tugas}</td>
            <td style="border:1px solid #000; padding:6px 4px; text-align:center;">${rekapTotals.hadir}</td>
            <td style="border:1px solid #000; padding:6px 4px; text-align:center;">${rekapTotals.tepatWaktu}</td>
            <td style="border:1px solid #000; padding:6px 4px; text-align:center;">${rekapTotals.terlambat}</td>
            <td style="border:1px solid #000; padding:6px 4px; text-align:center;">${rekapTotals.alpa}</td>
            <td style="border:1px solid #000; padding:6px 4px; text-align:center;">${rekapTotals.izin + rekapTotals.sakit}</td>
            <td style="border:1px solid #000; padding:6px 4px; text-align:center;">${rekapTotals.dinasCuti}</td>
          </tr>`
        : '';

    const printScript = autoPrint
      ? `<script>window.addEventListener('load', function(){ setTimeout(function(){ window.print(); }, 250); });</script>`
      : '';

    return `<!DOCTYPE html>
<html lang="id" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
<meta charset="utf-8" />
<title>Laporan Presensi ${escapeHtml(config.namaKegiatan)}</title>
<style>
  @page { size: A4 portrait; margin: 15mm; }
  body {
    font-family: "Times New Roman", Times, serif;
    font-size: 12pt;
    line-height: 1.4;
    color: #000000;
    background: #ffffff;
    margin: 0;
    padding: 20px;
  }
  .sheet { max-width: 720px; margin: 0 auto; }
  table.rekap {
    width: 100%;
    border-collapse: collapse;
    font-family: "Times New Roman", Times, serif;
    font-size: 12pt;
  }
  @media print {
    body { padding: 0; }
    .no-print { display: none !important; }
  }
</style>
</head>
<body>
  <div class="sheet">
    <table style="width:100%; border-collapse:collapse; margin-bottom:4px;">
      <tr>
        ${logoCell}
        <td style="text-align:center; vertical-align:middle;">
          <div style="font-size:12pt; font-weight:bold;">YAYASAN NURUL ABROR AL-ROBBANIYIN</div>
          <div style="font-size:15pt; font-weight:bold; margin-top:2px;">SMP Nurul Abror Al &ndash; Robbaniyin</div>
          <div style="font-size:11pt; font-weight:bold; letter-spacing:1px;">TERAKREDITASI</div>
          <div style="font-size:10.5pt; margin-top:2px;">NSS: 202052521240 &nbsp;&nbsp; NPSN: 20574616 &nbsp;&nbsp; NIS: 201720</div>
          <div style="font-size:10.5pt;">E_Mail: smpnaa_alrobbany@yahoo.com</div>
        </td>
        ${logoUri ? '<td style="width:60px;"></td>' : ''}
      </tr>
    </table>
    <div style="border:3px double #000000; padding:4px 8px; text-align:center; font-size:10.5pt; font-weight:bold; margin-bottom:18px;">
      Alamat : Jl. KH. Agus Salim 165 (0333) 461440 Alasbuluh Wongsorejo Banyuwangi 68453
    </div>

    <div style="text-align:center; margin-bottom:16px;">
      <div style="font-size:14.5pt; font-weight:bold; text-transform:uppercase;">
        REKAPITULASI KEHADIRAN PANITIA &amp; PENGAWAS
      </div>
      <div style="font-size:13pt; font-weight:bold; margin-top:4px;">
        ${escapeHtml(config.namaKegiatan)}
      </div>
    </div>

    <table style="width:100%; border-collapse:collapse; font-size:12pt; margin-bottom:12px;">
      <tr>
        <td style="width:170px; padding:2px 0;">Periode Pelaksanaan</td>
        <td style="width:14px; padding:2px 0;">:</td>
        <td style="padding:2px 0;">${escapeHtml(formatLongDateIndonesian(rekapStart))} s.d. ${escapeHtml(formatLongDateIndonesian(rekapEnd))}</td>
      </tr>
      <tr>
        <td style="padding:2px 0;">Batas Jam Hadir</td>
        <td style="padding:2px 0;">:</td>
        <td style="padding:2px 0;">Panitia pukul ${escapeHtml(config.jamHadirPanitia)} WIB &nbsp;|&nbsp; Pengawas pukul ${escapeHtml(config.jamHadirPengawas)} WIB</td>
      </tr>
      <tr>
        <td style="padding:2px 0;">Jumlah Petugas</td>
        <td style="padding:2px 0;">:</td>
        <td style="padding:2px 0;">${rekapSummaryRows.length} Orang</td>
      </tr>
    </table>

    <table class="rekap">
      <thead>
        <tr style="background:#f1f5f9; font-weight:bold;">
          <th style="border:1px solid #000; padding:6px 4px; text-align:center; width:30px;">No</th>
          <th style="border:1px solid #000; padding:6px 7px; text-align:left;">Nama Petugas</th>
          <th style="border:1px solid #000; padding:6px 6px; text-align:left;">Jabatan / Tugas</th>
          <th style="border:1px solid #000; padding:6px 4px; text-align:center; width:46px;">Wajib</th>
          <th style="border:1px solid #000; padding:6px 4px; text-align:center; width:48px;">Hadir</th>
          <th style="border:1px solid #000; padding:6px 4px; text-align:center; width:48px;">Tepat</th>
          <th style="border:1px solid #000; padding:6px 4px; text-align:center; width:46px;">Telat</th>
          <th style="border:1px solid #000; padding:6px 4px; text-align:center; width:42px;">Alpa</th>
          <th style="border:1px solid #000; padding:6px 4px; text-align:center; width:50px;">Izin/Skt</th>
          <th style="border:1px solid #000; padding:6px 4px; text-align:center; width:52px;">Dinas</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        ${totalRowHtml}
      </tbody>
    </table>

    <p style="font-size:12pt; margin-top:10px; margin-bottom:20px;">
      <em>Keterangan:</em> Kolom <strong>Hadir</strong> adalah jumlah kehadiran fisik (Tepat Waktu + Terlambat).
    </p>

    <table style="width:100%; border-collapse:collapse; font-size:12pt; margin-top:16px; page-break-inside:avoid;">
      <tr>
        <td style="width:50%; text-align:left; vertical-align:top;">
          <div>Mengetahui,</div>
          <div>Penanggung Jawab / Kepala Sekolah,</div>
          <div style="height:64px;"></div>
          <div style="font-weight:bold; text-decoration:underline;">${escapeHtml(ttdKepsekNama)}</div>
        </td>
        <td style="width:50%; text-align:left; vertical-align:top; padding-left:40px;">
          <div>${escapeHtml(ttdTempatTanggal)}</div>
          <div>Ketua Panitia,</div>
          <div style="height:64px;"></div>
          <div style="font-weight:bold; text-decoration:underline;">${escapeHtml(ttdKetuaNama)}</div>
        </td>
      </tr>
    </table>
  </div>
  ${printScript}
</body>
</html>`;
  };

  const handleDownloadKegiatanReport = async (format: 'doc' | 'html') => {
    setIsExportingReport(true);
    try {
      const logoUri = await getLogoDataUri();
      const htmlContent = buildKegiatanReportHtml(logoUri, format === 'html');
      const mime = format === 'doc' ? 'application/msword;charset=utf-8' : 'text/html;charset=utf-8';
      const blob = new Blob(['\ufeff', htmlContent], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const slug = config.namaKegiatan.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 30);
      a.download = `Rekap_Kegiatan_${slug}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setPrintNotice(
        format === 'doc'
          ? `File Word (.doc) Times New Roman 12pt berhasil diunduh (${a.download}).`
          : `File Siap Cetak (.html) berhasil diunduh. Buka di browser untuk langsung mencetak / Simpan PDF.`
      );
    } finally {
      setIsExportingReport(false);
    }
  };

  const handlePrintKegiatan = () => {
    try {
      window.print();
      setPrintNotice('Dialog cetak dipanggil (Times New Roman 12pt). Jika di dalam preview iframe tidak terbuka, gunakan "Unduh Siap Cetak (.html)" atau "Unduh Word (.doc)".');
    } catch {
      setPrintNotice('Gunakan tombol "Unduh Siap Cetak (.html)" atau "Unduh Word (.doc)" untuk mencetak.');
    }
  };

  // --- Handlers: Pengaturan ---
  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingConfig(true);
    try {
      const saveRes = await onSaveSettings({ kegiatanConfig: configDraft });
      if (saveRes && !saveRes.syncedToSheet) {
        setFeedbackBanner({
          type: 'warning',
          text: saveRes.message || `Pengaturan Mode Kegiatan "${configDraft.namaKegiatan}" tersimpan di browser ini saja (gagal sinkron ke Google Sheets).`
        });
      } else {
        setFeedbackBanner({
          type: 'success',
          text: `Pengaturan Mode Kegiatan "${configDraft.namaKegiatan}" berhasil disimpan & tersinkron ke Google Sheets.`
        });
      }
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleSyncAllToSheets = async () => {
    setIsSyncingAllToSheets(true);
    try {
      const sRes = await onSaveSettings({ kegiatanConfig: configDraft });
      const r1 = await onSavePanitia(panitiaList);
      const r2 = await onSaveJadwal(pengawasList);
      await onRefreshData();
      const cfgOk = !sRes || sRes.syncedToSheet;
      setFeedbackBanner({
        type: cfgOk && r1.syncedToSheet && r2.syncedToSheet ? 'success' : 'warning',
        text: `Sinkronisasi Kegiatan selesai: Pengaturan (${cfgOk ? 'OK' : sRes?.message}) | Panitia (${panitiaList.length} org) -> ${r1.message} | Jadwal Pengawas (${pengawasList.length} slot) -> ${r2.message}`
      });
    } finally {
      setIsSyncingAllToSheets(false);
    }
  };

  const applyPresetConfig = (preset: 'asas_ganjil_2026' | 'ats_genap_2027' | 'asas_genap_2027') => {
    if (preset === 'asas_ganjil_2026') {
      setConfigDraft(DEFAULT_ASAS_CONFIG);
    } else if (preset === 'ats_genap_2027') {
      setConfigDraft({
        ...configDraft,
        id: 'ATS-GENAP-2027',
        namaKegiatan: 'Asesmen Tengah Semester (ATS) Genap',
        tanggalMulai: '2027-03-08',
        tanggalSelesai: '2027-03-13',
        jamHadirPanitia: '07:00',
        jamHadirPengawas: '07:20',
        aktif: false
      });
    } else {
      setConfigDraft({
        ...configDraft,
        id: 'ASAS-GENAP-2027',
        namaKegiatan: 'Asesmen Sumatif Akhir Semester (ASAS) Genap',
        tanggalMulai: '2027-06-05',
        tanggalSelesai: '2027-06-12',
        jamHadirPanitia: '07:00',
        jamHadirPengawas: '07:20',
        aktif: false
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner Header */}
      <div className="bg-gradient-to-r from-[#1e3a6d] via-[#2F5597] to-[#234278] text-white rounded-2xl p-5 shadow-md">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-black bg-yellow-400 text-slate-900">
                MODE KEGIATAN / UJIAN
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                  config.aktif
                    ? 'bg-emerald-500/25 text-emerald-100 border-emerald-300/50'
                    : 'bg-slate-500/30 text-slate-200 border-slate-300/40'
                }`}
              >
                {config.aktif ? 'Aktif (Terintegrasi Scan QR & WA)' : 'Nonaktif / Arsip'}
              </span>
              {!hasRemoteKegiatanSheet && settings.webAppUrl && (
                <button
                  type="button"
                  onClick={onNavigateToSetup}
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-400/25 text-amber-100 border border-amber-300/50 hover:bg-amber-400/35 cursor-pointer"
                >
                  Perlu Update Code.gs untuk Sheet Kegiatan
                </button>
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight">{config.namaKegiatan}</h2>
            <p className="text-xs text-blue-100">
              Periode: <strong>{formatLongDateIndonesian(config.tanggalMulai)}</strong> s.d.{' '}
              <strong>{formatLongDateIndonesian(config.tanggalSelesai)}</strong> &bull; Panitia:{' '}
              <strong className="text-yellow-200">{config.jamHadirPanitia} WIB</strong> &bull; Pengawas:{' '}
              <strong className="text-yellow-200">{config.jamHadirPengawas} WIB</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSyncAllToSheets}
              disabled={isSyncingAllToSheets}
              className="px-3.5 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow cursor-pointer transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingAllToSheets ? 'animate-spin' : ''}`} />
              <span>{isSyncingAllToSheets ? 'Menyinkronkan...' : 'Sinkronkan ke Google Sheets'}</span>
            </button>
          </div>
        </div>

        {/* Sub-tab Navigation */}
        <div className="mt-4 pt-3 border-t border-white/15 flex flex-wrap gap-1.5">
          {[
            { id: 'harian' as KegiatanSubTab, label: 'Input & Koreksi Harian', icon: CalendarCheck },
            { id: 'panitia' as KegiatanSubTab, label: `Susunan Panitia (${panitiaList.length})`, icon: Users },
            { id: 'pengawas' as KegiatanSubTab, label: `Jadwal Pengawas (${pengawasList.length})`, icon: ClipboardList },
            { id: 'rekap' as KegiatanSubTab, label: 'Rekap & Cetak LPJ', icon: Printer },
            { id: 'pengaturan' as KegiatanSubTab, label: 'Pengaturan Kegiatan', icon: Settings }
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  active
                    ? 'bg-white text-[#1e3a6d] shadow-sm'
                    : 'bg-white/10 text-blue-100 hover:bg-white/20 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedbackBanner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-start justify-between gap-2 ${
            feedbackBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : feedbackBanner.type === 'warning'
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          <span>{feedbackBanner.text}</span>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ================================================================
          SUB-TAB 1: INPUT & KOREKSI HARIAN
         ================================================================ */}
      {subTab === 'harian' && (
        <div className="space-y-4">
          {/* Date Selector & Quick Pills */}
          <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-black text-slate-900 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#2F5597]" />
                  <span>Presensi Harian Panitia &amp; Pengawas &mdash; {formatLongDateIndonesian(selectedDate)}</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Semua scan QR HP Guru, Kios Piket, dan pengajuan Izin/Sakit pada masa kegiatan otomatis masuk ke tabel ini dan sheet <code className="bg-slate-100 px-1 rounded">Log_Presensi_Kegiatan</code>.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800"
                />
                {!isSelectedDateHoliday && (
                  <button
                    type="button"
                    disabled={isRunningAutoAlpa}
                    onClick={handleTriggerAutoAlpa}
                    className="px-3 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>{isRunningAutoAlpa ? 'Memproses...' : 'Proses Auto-Alpa Kegiatan'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Quick Date Pills */}
            {activityDates.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                {activityDates.map((d) => {
                  const holiday = isSchoolHolidayDate(d, settings.hariLibur);
                  const active = d === selectedDate;
                  const shortDay = getHariFromDate(d);
                  const ddmm = `${d.slice(8, 10)}/${d.slice(5, 7)}`;
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDate(d)}
                      className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        active
                          ? 'bg-[#2F5597] text-white border-[#2F5597] shadow-xs'
                          : holiday
                          ? 'bg-rose-50 text-rose-500 border-rose-200'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {shortDay}, {ddmm} {holiday ? '(Libur)' : ''}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Stats Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-[11px] font-bold text-slate-500 block">Total Bertugas</span>
                <span className="text-lg font-black text-slate-900">{dailyStats.total} Org</span>
                <span className="text-[10px] text-slate-500 block">
                  {dailyStats.panitiaCount} Panitia &bull; {dailyStats.pengawasCount} Pengawas
                </span>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                <span className="text-[11px] font-bold text-emerald-700 block">Tepat Waktu</span>
                <span className="text-lg font-black text-emerald-900">{dailyStats.tepat}</span>
              </div>
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                <span className="text-[11px] font-bold text-amber-700 block">Terlambat</span>
                <span className="text-lg font-black text-amber-900">{dailyStats.terlambat}</span>
              </div>
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200">
                <span className="text-[11px] font-bold text-sky-700 block">Izin / Sakit / Dinas</span>
                <span className="text-lg font-black text-sky-900">{dailyStats.izinSakitDinas}</span>
              </div>
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                <span className="text-[11px] font-bold text-rose-700 block">Alpa</span>
                <span className="text-lg font-black text-rose-900">{dailyStats.alpa}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-100 border border-slate-300">
                <span className="text-[11px] font-bold text-slate-600 block">Belum Absen</span>
                <span className="text-lg font-black text-slate-900">{dailyStats.belum}</span>
              </div>
            </div>

            {/* WA Helper Bar */}
            {!isSelectedDateHoliday && (
              <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-2xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-950">
                    <BellRing className="w-4 h-4 text-emerald-700" />
                    <span>Bagikan Pengingat &amp; Rekap {config.namaKegiatan} ke Grup WA</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWaPreviewMode((m) => (m === 'malam_1900' ? 'none' : 'malam_1900'))}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        waPreviewMode === 'malam_1900'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-indigo-900 border-indigo-300 hover:bg-indigo-50'
                      }`}
                    >
                      Jadwal Malam 19:00
                    </button>
                    <button
                      type="button"
                      onClick={() => setWaPreviewMode((m) => (m === 'pagi_0600' ? 'none' : 'pagi_0600'))}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        waPreviewMode === 'pagi_0600'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-amber-900 border-amber-300 hover:bg-amber-50'
                      }`}
                    >
                      Pengingat Pagi 06:00
                    </button>
                    <button
                      type="button"
                      onClick={() => setWaPreviewMode((m) => (m === 'belum' ? 'none' : 'belum'))}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        waPreviewMode === 'belum'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                      }`}
                    >
                      Belum Absen 08:30 ({waBelumSummary.totalBelum})
                    </button>
                    <button
                      type="button"
                      onClick={() => setWaPreviewMode((m) => (m === 'rekap' ? 'none' : 'rekap'))}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        waPreviewMode === 'rekap'
                          ? 'bg-[#2F5597] text-white border-[#2F5597]'
                          : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      Rekap Harian (Telat / Alpa)
                    </button>
                  </div>
                </div>

                {waPreviewMode !== 'none' && (
                  <div className="space-y-2">
                    <pre className="whitespace-pre-wrap font-sans text-xs bg-white border border-emerald-200 rounded-xl p-3 text-slate-800 max-h-52 overflow-y-auto">
                      {waPreviewText}
                    </pre>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={settings.whatsappGroupUrl || DEFAULT_WHATSAPP_GROUP_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => handleCopyWa(waPreviewText)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{waCopied ? 'Teks Tersalin! Buka Grup WA' : 'Salin & Buka Grup WA'}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopyWa(waPreviewText)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{waCopied ? 'Tersalin!' : 'Salin Teks'}</span>
                      </button>
                      {onSendWaReminder && waGatewayStatus?.configured && (
                        <button
                          type="button"
                          disabled={isSendingWa}
                          onClick={() => {
                            const remMode =
                              waPreviewMode === 'malam_1900' || waPreviewMode === 'pagi_0600'
                                ? waPreviewMode
                                : 'belum_absen';
                            handleSendWaServer(waPreviewText, remMode, selectedDate);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#2F5597] hover:bg-[#234278] disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{isSendingWa ? 'Mengirim...' : 'Kirim Otomatis via Server'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Search, Filter & Mass Action Toolbar */}
          {isSelectedDateHoliday ? (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-center text-sm font-semibold text-rose-800">
              Tanggal {formatLongDateIndonesian(selectedDate)} adalah hari libur sekolah. Tidak ada jadwal Panitia maupun Pengawas.
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-50/70">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <div className="relative flex-1 min-w-[200px] max-w-xs">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={harianSearch}
                      onChange={(e) => setHarianSearch(e.target.value)}
                      placeholder="Cari nama petugas / ruang..."
                      className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-xl text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1 bg-white border border-slate-300 rounded-xl p-1 text-xs font-bold">
                    {(['semua', 'Panitia', 'Pengawas'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setHarianFilterRole(r)}
                        className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                          harianFilterRole === r ? 'bg-[#2F5597] text-white' : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {r === 'semua' ? 'Semua' : r}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleQuickMarkTepatWaktuAllEmpty}
                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                    <span>Isi Kosong = Tepat Waktu</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSavingHarian}
                    onClick={handleSaveAllHarian}
                    className="px-4 py-2 bg-[#2F5597] hover:bg-[#234278] disabled:opacity-50 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5 text-yellow-300" />
                    <span>{isSavingHarian ? 'Menyimpan...' : 'Simpan Semua Perubahan'}</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-700 font-extrabold uppercase text-[11px] border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-3 w-10 text-center">No</th>
                      <th className="px-3 py-3">Nama &amp; Peran</th>
                      <th className="px-3 py-3">Tugas / Ruang Ujian</th>
                      <th className="px-3 py-3 w-28">Jam Hadir</th>
                      <th className="px-3 py-3 w-36">Status</th>
                      <th className="px-3 py-3">Pengganti / Keterangan</th>
                      <th className="px-3 py-3 w-28 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredDailyDuties.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          Tidak ada petugas Panitia atau Pengawas terjadwal pada tanggal {formatLongDateIndonesian(selectedDate)}.
                        </td>
                      </tr>
                    ) : (
                      filteredDailyDuties.map((duty, idx) => {
                        const existing = logsTodayMap.get(duty.personKey);
                        const draft = drafts[duty.personKey] || {
                          jamDatang: '',
                          status: '',
                          keterangan: '',
                          penggantiUntuk: ''
                        };
                        return (
                          <tr key={duty.personKey} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2.5 text-center font-bold text-slate-500">{idx + 1}</td>
                            <td className="px-3 py-2.5">
                              <div className="font-extrabold text-slate-900">{duty.nama}</div>
                              <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-black border ${
                                    duty.peranKegiatan === 'Panitia'
                                      ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                      : duty.peranKegiatan === 'Panitia & Pengawas'
                                      ? 'bg-purple-50 text-purple-800 border-purple-200'
                                      : 'bg-sky-50 text-sky-800 border-sky-200'
                                  }`}
                                >
                                  {duty.peranKegiatan}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px] font-bold">
                                  Batas {duty.batasHadir} WIB
                                </span>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-[11px] text-slate-600 max-w-xs">
                              {duty.panitiaInfo && (
                                <div className="font-semibold text-indigo-900">
                                  {duty.panitiaInfo.jabatanPanitia}
                                </div>
                              )}
                              {duty.pengawasSlots.length > 0 && (
                                <div className="space-y-0.5 mt-0.5">
                                  {duty.pengawasSlots.map((s) => (
                                    <div key={s.id} className="text-[10.5px]">
                                      <span className="font-bold text-slate-800">Jam {s.jamKe} &bull; {s.ruang}</span>{' '}
                                      ({s.mataPelajaran}, {s.waktuMulai}-{s.waktuSelesai})
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <input
                                type="text"
                                placeholder={duty.batasHadir}
                                value={draft.jamDatang}
                                onChange={(e) => updateDraft(duty.personKey, { jamDatang: e.target.value }, duty.batasHadir)}
                                className="w-full px-2 py-1.5 bg-slate-50 border border-slate-300 rounded-lg font-mono text-xs text-center font-bold"
                              />
                            </td>
                            <td className="px-3 py-2.5">
                              <select
                                value={draft.status}
                                onChange={(e) =>
                                  updateDraft(duty.personKey, { status: e.target.value as StatusPresensi | '' }, duty.batasHadir)
                                }
                                className={`w-full px-2 py-1.5 border rounded-lg text-xs font-bold ${
                                  draft.status === 'Tepat Waktu'
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                    : draft.status === 'Terlambat'
                                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                                    : draft.status.startsWith('Alpa')
                                    ? 'bg-rose-50 border-rose-300 text-rose-900'
                                    : draft.status
                                    ? 'bg-sky-50 border-sky-300 text-sky-900'
                                    : 'bg-white border-slate-300 text-slate-600'
                                }`}
                              >
                                <option value="">-- Belum Diisi --</option>
                                <option value="Tepat Waktu">Tepat Waktu</option>
                                <option value="Terlambat">Terlambat</option>
                                <option value="Izin">Izin</option>
                                <option value="Sakit">Sakit</option>
                                <option value="Dinas Luar">Dinas Luar</option>
                                <option value="Cuti">Cuti</option>
                                <option value="Alpa">Alpa</option>
                              </select>
                            </td>
                            <td className="px-3 py-2.5 space-y-1">
                              <input
                                type="text"
                                placeholder="Catatan / alasan..."
                                value={draft.keterangan}
                                onChange={(e) => updateDraft(duty.personKey, { keterangan: e.target.value }, duty.batasHadir)}
                                className="w-full px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-[11px]"
                              />
                              <input
                                type="text"
                                placeholder="Pengawas pengganti (jika digantikan)..."
                                value={draft.penggantiUntuk}
                                onChange={(e) => updateDraft(duty.personKey, { penggantiUntuk: e.target.value }, duty.batasHadir)}
                                className="w-full px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-[10.5px]"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleSaveSingleRow(duty)}
                                  className="px-2.5 py-1.5 bg-[#2F5597] hover:bg-[#234278] text-white rounded-lg text-[11px] font-bold cursor-pointer"
                                  title="Simpan baris ini"
                                >
                                  Simpan
                                </button>
                                {existing && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteExistingLog(existing)}
                                    className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                                    title="Hapus catatan ini"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                              {existing && (
                                <span className="block text-[9.5px] text-emerald-700 font-bold mt-0.5">
                                  Tercatat ({existing.metodePresensi || 'Manual'})
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================
          SUB-TAB 2: SUSUNAN PANITIA
         ================================================================ */}
      {subTab === 'panitia' && (
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h3 className="text-base font-black text-slate-900">Susunan Panitia Kegiatan ({config.namaKegiatan})</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Batas hadir default panitia: <strong>{config.jamHadirPanitia} WIB</strong> (dapat diatur khusus per anggota bila perlu).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isSavingPanitia}
                onClick={handleResetOfficialPanitia}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold cursor-pointer"
              >
                Reset ke Susunan Resmi ASAS (10 Org)
              </button>
              <button
                type="button"
                onClick={openAddPanitia}
                className="px-3.5 py-2 bg-[#2F5597] hover:bg-[#234278] text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Anggota Panitia</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 text-slate-700 font-extrabold uppercase text-[11px] border-b border-slate-200">
                <tr>
                  <th className="px-3 py-3 w-10 text-center">No</th>
                  <th className="px-3 py-3 w-44">Jabatan Kepanitiaan</th>
                  <th className="px-3 py-3 w-52">Nama</th>
                  <th className="px-3 py-3">Uraian Tugas Pokok</th>
                  <th className="px-3 py-3 w-28 text-center">Jam Hadir</th>
                  <th className="px-3 py-3 w-24 text-center">Status</th>
                  <th className="px-3 py-3 w-24 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {panitiaList.map((p, idx) => (
                  <tr key={p.id} className={p.aktif === false ? 'opacity-50 bg-slate-50' : 'hover:bg-slate-50'}>
                    <td className="px-3 py-2.5 text-center font-bold text-slate-500">{idx + 1}</td>
                    <td className="px-3 py-2.5 font-bold text-indigo-900">{p.jabatanPanitia}</td>
                    <td className="px-3 py-2.5 font-extrabold text-slate-900">{p.nama}</td>
                    <td className="px-3 py-2.5 text-slate-600">{p.uraianTugas}</td>
                    <td className="px-3 py-2.5 text-center font-mono font-bold">
                      {p.jamHadirKhusus || config.jamHadirPanitia} WIB
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => handleTogglePanitiaAktif(p)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black border cursor-pointer ${
                          p.aktif !== false
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            : 'bg-slate-200 text-slate-600 border-slate-300'
                        }`}
                      >
                        {p.aktif !== false ? 'Aktif' : 'Nonaktif'}
                      </button>
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditPanitia(p)}
                          className="p-1.5 text-blue-700 hover:bg-blue-50 rounded-lg cursor-pointer"
                          title="Edit"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePanitia(p.id)}
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                          title="Hapus"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================
          SUB-TAB 3: JADWAL PENGAWAS UJIAN
         ================================================================ */}
      {subTab === 'pengawas' && (
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h3 className="text-base font-black text-slate-900">
                Jadwal Pengawas Ruang ({pengawasList.length} Slot)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Batas hadir pengawas: <strong>{config.jamHadirPengawas} WIB</strong> ({config.modeJamPengawas === 'tetap_pagi' ? 'Serempak Pagi' : '10 menit sebelum sesi pertama'}). Mendukung impor copy-paste dari Excel/Sheets untuk ujian berikutnya.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isSavingJadwal}
                onClick={handleResetOfficialJadwal}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold cursor-pointer"
              >
                Reset ke Jadwal ASAS Des 2026 (192 Slot)
              </button>
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import dari Excel / Sheets</span>
              </button>
              <button
                type="button"
                onClick={openAddSlot}
                className="px-3.5 py-2 bg-[#2F5597] hover:bg-[#234278] text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Slot Pengawas</span>
              </button>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
            <Filter className="w-4 h-4 text-slate-500 shrink-0" />
            <select
              value={pengawasFilterDate}
              onChange={(e) => setPengawasFilterDate(e.target.value)}
              className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold"
            >
              <option value="semua">Semua Tanggal ({uniquePengawasDates.length} Hari)</option>
              {uniquePengawasDates.map((d) => (
                <option key={d} value={d}>
                  {formatLongDateIndonesian(d)}
                </option>
              ))}
            </select>
            <select
              value={pengawasFilterJam}
              onChange={(e) => setPengawasFilterJam(e.target.value)}
              className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold"
            >
              <option value="semua">Semua Jam</option>
              <option value="1">Jam Ke-1</option>
              <option value="2">Jam Ke-2</option>
              <option value="3">Jam Ke-3</option>
            </select>
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={pengawasSearch}
                onChange={(e) => setPengawasSearch(e.target.value)}
                placeholder="Cari pengawas, mapel, atau ruang..."
                className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
              />
            </div>
            <span className="text-xs font-bold text-slate-600 ml-auto">
              Menampilkan {filteredPengawasSlots.length} slot
            </span>
          </div>

          <div className="overflow-x-auto max-h-[540px] overflow-y-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 text-slate-700 font-extrabold uppercase text-[11px] sticky top-0 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5">Hari / Tanggal</th>
                  <th className="px-3 py-2.5 w-16 text-center">Jam</th>
                  <th className="px-3 py-2.5 w-24">Ruang</th>
                  <th className="px-3 py-2.5">Mata Pelajaran</th>
                  <th className="px-3 py-2.5">Nama Pengawas</th>
                  <th className="px-3 py-2.5 w-28">Waktu Ujian</th>
                  <th className="px-3 py-2.5 w-20 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredPengawasSlots.map((slot) => (
                  <tr key={slot.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-700">
                      <span className="font-bold text-slate-900">{slot.hari}</span>, {slot.tanggal}
                    </td>
                    <td className="px-3 py-2 text-center font-bold">Jam {slot.jamKe}</td>
                    <td className="px-3 py-2 font-bold text-[#2F5597]">{slot.ruang}</td>
                    <td className="px-3 py-2 font-semibold text-slate-800">{slot.mataPelajaran}</td>
                    <td className="px-3 py-2 font-extrabold text-slate-900">{slot.namaPengawas}</td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                      {slot.waktuMulai} - {slot.waktuSelesai}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditSlot(slot)}
                          className="p-1 text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                          title="Edit"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSlot(slot.id)}
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                          title="Hapus"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================
          SUB-TAB 4: REKAP & CETAK LAPORAN LPJ (TIMES NEW ROMAN 12PT)
         ================================================================ */}
      {subTab === 'rekap' && (
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h3 className="text-base font-black text-slate-900">
                Rekapitulasi Kehadiran Panitia &amp; Pengawas ({config.namaKegiatan})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Siap cetak sebagai lampiran LPJ Panitia dengan huruf resmi Times New Roman 12pt (kolom rapi &amp; mudah dibaca pimpinan).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPrintModal(true)}
              className="px-4 py-2.5 bg-[#2F5597] hover:bg-[#234278] text-white rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-sm cursor-pointer self-start"
            >
              <Printer className="w-4 h-4 text-yellow-300" />
              <span>Buka Pratinjau &amp; Cetak LPJ (Times New Roman 12pt)</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
            <div>
              <label className="font-bold text-slate-600 block mb-1">Dari Tanggal</label>
              <input
                type="date"
                value={rekapStart}
                onChange={(e) => setRekapStart(e.target.value)}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold"
              />
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Sampai Tanggal</label>
              <input
                type="date"
                value={rekapEnd}
                onChange={(e) => setRekapEnd(e.target.value)}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold"
              />
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Filter Peran</label>
              <select
                value={rekapFilterRole}
                onChange={(e) => setRekapFilterRole(e.target.value as 'semua' | 'Panitia' | 'Pengawas')}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold"
              >
                <option value="semua">Semua (Panitia &amp; Pengawas)</option>
                <option value="Panitia">Khusus Panitia</option>
                <option value="Pengawas">Khusus Pengawas Ruang</option>
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Cari Nama / Jabatan</label>
              <input
                type="text"
                value={rekapSearch}
                onChange={(e) => setRekapSearch(e.target.value)}
                placeholder="Ketik nama..."
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 text-slate-700 font-extrabold uppercase text-[11px] border-b border-slate-200">
                <tr>
                  <th className="px-3 py-3 w-10 text-center">No</th>
                  <th className="px-3 py-3">Nama Petugas</th>
                  <th className="px-3 py-3">Peran / Jabatan</th>
                  <th className="px-3 py-3 text-center">Wajib Hari</th>
                  <th className="px-3 py-3 text-center">Hadir</th>
                  <th className="px-3 py-3 text-center">Tepat</th>
                  <th className="px-3 py-3 text-center">Telat</th>
                  <th className="px-3 py-3 text-center">Izin</th>
                  <th className="px-3 py-3 text-center">Sakit</th>
                  <th className="px-3 py-3 text-center">Dinas/Cuti</th>
                  <th className="px-3 py-3 text-center">Alpa</th>
                  <th className="px-3 py-3 text-center">% Hadir</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rekapSummaryRows.map((r, idx) => (
                  <tr key={r.personKey} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 text-center font-bold text-slate-500">{idx + 1}</td>
                    <td className="px-3 py-2.5 font-extrabold text-slate-900">{r.nama}</td>
                    <td className="px-3 py-2.5 text-slate-600">
                      <span className="font-semibold text-slate-800">{r.peranLabel}</span>
                      {r.peranLabel.includes('Panitia') && (
                        <span className="block text-[10.5px] text-indigo-700">{r.jabatanDetail}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center font-bold">{r.totalTugasHari}</td>
                    <td className="px-3 py-2.5 text-center font-black text-emerald-800">{r.hadir}</td>
                    <td className="px-3 py-2.5 text-center">{r.tepatWaktu}</td>
                    <td className="px-3 py-2.5 text-center text-amber-700 font-bold">{r.terlambat}</td>
                    <td className="px-3 py-2.5 text-center">{r.izin}</td>
                    <td className="px-3 py-2.5 text-center">{r.sakit}</td>
                    <td className="px-3 py-2.5 text-center">{r.dinasLuar + r.cuti}</td>
                    <td className="px-3 py-2.5 text-center font-bold text-rose-700">{r.alpa}</td>
                    <td className="px-3 py-2.5 text-center font-black">{r.persenHadir}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================
          SUB-TAB 5: PENGATURAN KEGIATAN (JANGKA PANJANG)
         ================================================================ */}
      {subTab === 'pengaturan' && (
        <form onSubmit={handleSaveConfig} className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h3 className="text-base font-black text-slate-900">Pengaturan Mode Kegiatan &amp; Ujian (Jangka Panjang)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Atur periode, jam hadir Panitia &amp; Pengawas, serta perlakuan jadwal reguler untuk ASAS Ganjil, ATS, maupun ASAS Genap mendatang.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => applyPresetConfig('asas_ganjil_2026')}
                className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 rounded-lg text-[11px] font-bold cursor-pointer"
              >
                Preset ASAS Des 2026
              </button>
              <button
                type="button"
                onClick={() => applyPresetConfig('ats_genap_2027')}
                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg text-[11px] font-bold cursor-pointer"
              >
                Template ATS Genap
              </button>
              <button
                type="button"
                onClick={() => applyPresetConfig('asas_genap_2027')}
                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg text-[11px] font-bold cursor-pointer"
              >
                Template ASAS Genap
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="font-bold text-slate-700 block mb-1">Nama Kegiatan / Ujian</label>
              <input
                type="text"
                required
                value={configDraft.namaKegiatan}
                onChange={(e) => setConfigDraft({ ...configDraft, namaKegiatan: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold"
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Kode ID Kegiatan (Unik per Periode)</label>
              <input
                type="text"
                required
                value={configDraft.id}
                onChange={(e) => setConfigDraft({ ...configDraft, id: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono font-bold"
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Tanggal Mulai Kegiatan</label>
              <input
                type="date"
                required
                value={configDraft.tanggalMulai}
                onChange={(e) => setConfigDraft({ ...configDraft, tanggalMulai: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold"
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Tanggal Selesai Kegiatan</label>
              <input
                type="date"
                required
                value={configDraft.tanggalSelesai}
                onChange={(e) => setConfigDraft({ ...configDraft, tanggalSelesai: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold"
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Jam Batas Hadir Panitia (WIB)</label>
              <input
                type="time"
                required
                value={configDraft.jamHadirPanitia}
                onChange={(e) => setConfigDraft({ ...configDraft, jamHadirPanitia: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono font-bold"
              />
              <span className="text-[11px] text-slate-500">Default ASAS: 07:00 WIB</span>
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Jam Batas Hadir Pengawas (WIB)</label>
              <input
                type="time"
                required
                value={configDraft.jamHadirPengawas}
                onChange={(e) => setConfigDraft({ ...configDraft, jamHadirPengawas: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono font-bold"
              />
              <span className="text-[11px] text-slate-500">Default ASAS: 07:20 WIB</span>
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Aturan Jam Hadir Pengawas</label>
              <select
                value={configDraft.modeJamPengawas}
                onChange={(e) =>
                  setConfigDraft({
                    ...configDraft,
                    modeJamPengawas: e.target.value as 'tetap_pagi' | 'sesuai_sesi_pertama'
                  })
                }
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-semibold"
              >
                <option value="tetap_pagi">
                  Serempak Pagi ({configDraft.jamHadirPengawas} WIB untuk semua pengawas hari itu)
                </option>
                <option value="sesuai_sesi_pertama">
                  10 Menit Sebelum Sesi Pengawasan Pertama Masing-Masing
                </option>
              </select>
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Perlakuan Jadwal Mengajar Reguler Selama Kegiatan</label>
              <select
                value={configDraft.modeRegulerSelamaKegiatan}
                onChange={(e) =>
                  setConfigDraft({
                    ...configDraft,
                    modeRegulerSelamaKegiatan: e.target.value as 'ganti_jadwal_kegiatan' | 'paralel_staf_tetap'
                  })
                }
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-semibold"
              >
                <option value="ganti_jadwal_kegiatan">
                  Gantikan Jadwal Reguler (Hanya Panitia &amp; Pengawas yang wajib hadir &amp; di-Auto-Alpa)
                </option>
                <option value="paralel_staf_tetap">
                  Staf/TU Non-Panitia Tetap Wajib Hadir Reguler (Guru mengikuti jadwal kegiatan)
                </option>
              </select>
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Batas Toleransi Auto-Alpa Kegiatan (Menit)</label>
              <input
                type="number"
                min={15}
                max={240}
                value={configDraft.graceMenitAutoAlpa ?? 90}
                onChange={(e) => setConfigDraft({ ...configDraft, graceMenitAutoAlpa: Number(e.target.value) || 90 })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold"
              />
            </div>

            <div className="flex items-center pt-4">
              <label className="flex items-center gap-3 cursor-pointer p-3 rounded-xl border border-slate-200 bg-slate-50 w-full">
                <input
                  type="checkbox"
                  checked={configDraft.aktif}
                  onChange={(e) => setConfigDraft({ ...configDraft, aktif: e.target.checked })}
                  className="w-4 h-4 text-[#2F5597] rounded"
                />
                <div>
                  <span className="font-extrabold text-slate-900 block">Aktifkan Mode Kegiatan Ini</span>
                  <span className="text-[11px] text-slate-500">
                    Jika aktif, pada rentang tanggal di atas seluruh scan QR &amp; pengingat WA memakai jadwal Panitia/Pengawas ini.
                  </span>
                </div>
              </label>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              <span>
                Tab Google Sheets: <code className="bg-slate-100 px-1 rounded">Kegiatan_Panitia</code>,{' '}
                <code className="bg-slate-100 px-1 rounded">Kegiatan_Jadwal</code>,{' '}
                <code className="bg-slate-100 px-1 rounded">Log_Presensi_Kegiatan</code>
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={isSavingConfig}
                className="px-4 py-2.5 bg-[#2F5597] hover:bg-[#234278] disabled:opacity-50 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{isSavingConfig ? 'Menyimpan...' : 'Simpan Pengaturan Kegiatan'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ================================================================
          MODAL: TAMBAH / EDIT PANITIA
         ================================================================ */}
      {showPanitiaForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md border border-slate-200 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-black text-slate-900">
                {editingPanitiaId ? 'Edit Anggota Panitia' : 'Tambah Anggota Panitia'}
              </h3>
              <button type="button" onClick={() => setShowPanitiaForm(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitPanitia} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Jabatan Kepanitiaan</label>
                <input
                  type="text"
                  required
                  value={panitiaForm.jabatanPanitia}
                  onChange={(e) => setPanitiaForm({ ...panitiaForm, jabatanPanitia: e.target.value })}
                  placeholder="Contoh: Ketua / Sekretaris / Anggota / Tenaga Pembantu Umum"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-semibold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Nama Lengkap</label>
                <input
                  type="text"
                  required
                  list="master-guru-kegiatan-list"
                  value={panitiaForm.nama}
                  onChange={(e) => setPanitiaForm({ ...panitiaForm, nama: e.target.value })}
                  placeholder="Pilih dari master atau ketik nama lengkap"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold"
                />
                <datalist id="master-guru-kegiatan-list">
                  {masterList.map((m) => (
                    <option key={m.nama} value={m.nama} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Uraian Tugas Pokok</label>
                <textarea
                  rows={2}
                  value={panitiaForm.uraianTugas}
                  onChange={(e) => setPanitiaForm({ ...panitiaForm, uraianTugas: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  Jam Hadir Khusus (Opsional — kosongkan untuk ikut default {config.jamHadirPanitia})
                </label>
                <input
                  type="time"
                  value={panitiaForm.jamHadirKhusus || ''}
                  onChange={(e) => setPanitiaForm({ ...panitiaForm, jamHadirKhusus: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPanitiaForm(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingPanitia}
                  className="px-4 py-2 bg-[#2F5597] hover:bg-[#234278] text-white rounded-xl font-bold cursor-pointer"
                >
                  {isSavingPanitia ? 'Menyimpan...' : 'Simpan Panitia'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================
          MODAL: TAMBAH / EDIT SLOT PENGAWAS
         ================================================================ */}
      {showSlotModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md border border-slate-200 shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-black text-slate-900">
                {editingSlotId ? 'Edit Slot Pengawas' : 'Tambah Slot Pengawas'}
              </h3>
              <button type="button" onClick={() => setShowSlotModal(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitSlot} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Tanggal Ujian</label>
                  <input
                    type="date"
                    required
                    value={slotForm.tanggal}
                    onChange={(e) => setSlotForm({ ...slotForm, tanggal: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Jam Ke-</label>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    required
                    value={slotForm.jamKe}
                    onChange={(e) => setSlotForm({ ...slotForm, jamKe: Number(e.target.value) || 1 })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Ruang Ujian</label>
                  <input
                    type="text"
                    required
                    value={slotForm.ruang}
                    onChange={(e) => setSlotForm({ ...slotForm, ruang: e.target.value })}
                    placeholder="Ruang 1"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Mata Pelajaran</label>
                  <input
                    type="text"
                    required
                    value={slotForm.mataPelajaran}
                    onChange={(e) => setSlotForm({ ...slotForm, mataPelajaran: e.target.value })}
                    placeholder="Contoh: B. Indonesia"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-semibold"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Nama Pengawas</label>
                <input
                  type="text"
                  required
                  list="master-guru-kegiatan-list-slot"
                  value={slotForm.namaPengawas}
                  onChange={(e) => setSlotForm({ ...slotForm, namaPengawas: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-bold"
                />
                <datalist id="master-guru-kegiatan-list-slot">
                  {masterList.map((m) => (
                    <option key={m.nama} value={m.nama} />
                  ))}
                </datalist>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Waktu Mulai</label>
                  <input
                    type="time"
                    value={slotForm.waktuMulai}
                    onChange={(e) => setSlotForm({ ...slotForm, waktuMulai: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">Waktu Selesai</label>
                  <input
                    type="time"
                    value={slotForm.waktuSelesai}
                    onChange={(e) => setSlotForm({ ...slotForm, waktuSelesai: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSlotModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSavingJadwal}
                  className="px-4 py-2 bg-[#2F5597] hover:bg-[#234278] text-white rounded-xl font-bold cursor-pointer"
                >
                  {isSavingJadwal ? 'Menyimpan...' : 'Simpan Slot'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================
          MODAL: IMPORT PASTE DARI EXCEL / GOOGLE SHEETS
         ================================================================ */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-2xl border border-slate-200 shadow-2xl p-5 space-y-4 my-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-900">Import Jadwal Pengawas dari Excel / Sheets</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Copy langsung baris tabel dari Excel/Google Sheets lalu tempel di bawah (urutan kolom: HARI | TANGGAL | JAM | RUANG | MATA PELAJARAN | NAMA | WAKTU).
                </p>
              </div>
              <button type="button" onClick={() => setShowImportModal(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <textarea
              rows={8}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={`Contoh (copy langsung dari Excel):\nSabtu\t05/12/2026\t1\tRuang 1\tPAdBP\tAhmad Zaini, M.Pd\t07:30 - 09:00`}
              className="w-full p-3 bg-slate-50 border border-slate-300 rounded-xl font-mono text-xs"
            />

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                  <input
                    type="radio"
                    checked={importReplaceMode === 'replace'}
                    onChange={() => setImportReplaceMode('replace')}
                  />
                  <span>Ganti seluruh jadwal pengawas</span>
                </label>
                <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                  <input
                    type="radio"
                    checked={importReplaceMode === 'append'}
                    onChange={() => setImportReplaceMode('append')}
                  />
                  <span>Tambahkan ke jadwal yang ada</span>
                </label>
              </div>
              <span className="font-bold text-emerald-700">
                Terbaca: {parsedImportPreview.slots.length} slot{' '}
                {parsedImportPreview.skippedLines > 0 && `(${parsedImportPreview.skippedLines} baris dilewati)`}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSavingJadwal || parsedImportPreview.slots.length === 0}
                onClick={handleApplyImport}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-extrabold cursor-pointer"
              >
                {isSavingJadwal ? 'Menyimpan...' : `Impor ${parsedImportPreview.slots.length} Slot`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================
          MODAL: CETAK LAPORAN LPJ KEGIATAN (TIMES NEW ROMAN 12PT)
         ================================================================ */}
      {showPrintModal &&
        createPortal(
          <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs overflow-y-auto p-3 sm:p-6">
            <div className="print:hidden max-w-5xl mx-auto mb-4 bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
              <div className="bg-[#1e3a6d] text-white px-5 py-3.5 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-black">Cetak Laporan Kehadiran Panitia &amp; Pengawas (Times New Roman 12pt)</h2>
                  <p className="text-[11px] text-blue-100">Format resmi lampiran LPJ Panitia {config.namaKegiatan}.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPrintModal(false)}
                  className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-bold text-slate-600 block mb-1">Tempat &amp; Tanggal TTD</label>
                    <input
                      type="text"
                      value={ttdTempatTanggal}
                      onChange={(e) => setTtdTempatTanggal(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600 block mb-1">Ketua Panitia</label>
                    <input
                      type="text"
                      value={ttdKetuaNama}
                      onChange={(e) => setTtdKetuaNama(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600 block mb-1">Penanggung Jawab / Kepala Sekolah</label>
                    <input
                      type="text"
                      value={ttdKepsekNama}
                      onChange={(e) => setTtdKepsekNama(e.target.value)}
                      className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={isExportingReport}
                    onClick={() => handleDownloadKegiatanReport('doc')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Unduh Word (.doc)</span>
                  </button>
                  <button
                    type="button"
                    disabled={isExportingReport}
                    onClick={() => handleDownloadKegiatanReport('html')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-700 hover:bg-slate-800 text-white rounded-xl font-bold cursor-pointer"
                  >
                    <FileText className="w-4 h-4" />
                    <span>Unduh Siap Cetak (.html)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintKegiatan}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2F5597] hover:bg-[#234278] text-white rounded-xl font-bold cursor-pointer"
                  >
                    <Printer className="w-4 h-4 text-amber-300" />
                    <span>Cetak / Simpan PDF</span>
                  </button>
                </div>

                {printNotice && (
                  <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-blue-900 font-medium">
                    {printNotice}
                  </div>
                )}
              </div>
            </div>

            {/* Printable A4 Sheet Preview (Times New Roman 12pt) */}
            <div
              className="max-w-[210mm] mx-auto bg-white text-black shadow-2xl border border-slate-300 p-6 sm:p-10"
              style={{ fontFamily: '"Times New Roman", Times, serif', fontSize: '12pt', lineHeight: 1.4 }}
            >
              <KopSuratResmi />

              <div className="text-center mt-5 mb-4">
                <h1 className="font-bold uppercase" style={{ fontSize: '14.5pt' }}>
                  REKAPITULASI KEHADIRAN PANITIA &amp; PENGAWAS
                </h1>
                <div className="font-bold mt-1" style={{ fontSize: '13pt' }}>
                  {config.namaKegiatan}
                </div>
              </div>

              <table className="w-full mb-3 border-collapse" style={{ fontSize: '12pt' }}>
                <tbody>
                  <tr>
                    <td className="w-44 py-0.5">Periode Pelaksanaan</td>
                    <td className="w-3 py-0.5">:</td>
                    <td className="py-0.5">
                      {formatLongDateIndonesian(rekapStart)} s.d. {formatLongDateIndonesian(rekapEnd)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-0.5">Batas Jam Hadir</td>
                    <td className="py-0.5">:</td>
                    <td className="py-0.5">
                      Panitia pukul {config.jamHadirPanitia} WIB &nbsp;|&nbsp; Pengawas pukul {config.jamHadirPengawas} WIB
                    </td>
                  </tr>
                  <tr>
                    <td className="py-0.5">Jumlah Petugas</td>
                    <td className="py-0.5">:</td>
                    <td className="py-0.5">{rekapSummaryRows.length} Orang</td>
                  </tr>
                </tbody>
              </table>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse" style={{ fontSize: '12pt' }}>
                  <thead>
                    <tr className="bg-slate-100 font-bold">
                      <th className="border border-black px-1 py-1.5 text-center">No</th>
                      <th className="border border-black px-2 py-1.5 text-left">Nama Petugas</th>
                      <th className="border border-black px-2 py-1.5 text-left">Jabatan / Tugas</th>
                      <th className="border border-black px-1 py-1.5 text-center">Wajib</th>
                      <th className="border border-black px-1 py-1.5 text-center">Hadir</th>
                      <th className="border border-black px-1 py-1.5 text-center">Tepat</th>
                      <th className="border border-black px-1 py-1.5 text-center">Telat</th>
                      <th className="border border-black px-1 py-1.5 text-center">Alpa</th>
                      <th className="border border-black px-1 py-1.5 text-center">Izin/Skt</th>
                      <th className="border border-black px-1 py-1.5 text-center">Dinas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rekapSummaryRows.map((r, idx) => (
                      <tr key={`prt-${r.personKey}`}>
                        <td className="border border-black px-1 py-1 text-center">{idx + 1}</td>
                        <td className="border border-black px-2 py-1 text-left">{r.nama}</td>
                        <td className="border border-black px-2 py-1 text-left">
                          {r.peranLabel === 'Pengawas' ? 'Pengawas Ruang' : r.jabatanDetail}
                        </td>
                        <td className="border border-black px-1 py-1 text-center">{r.totalTugasHari}</td>
                        <td className="border border-black px-1 py-1 text-center font-bold">{r.hadir}</td>
                        <td className="border border-black px-1 py-1 text-center">{r.tepatWaktu}</td>
                        <td className="border border-black px-1 py-1 text-center">{r.terlambat}</td>
                        <td className="border border-black px-1 py-1 text-center">{r.alpa}</td>
                        <td className="border border-black px-1 py-1 text-center">{r.izin + r.sakit}</td>
                        <td className="border border-black px-1 py-1 text-center">{r.dinasLuar + r.cuti}</td>
                      </tr>
                    ))}
                    {rekapSummaryRows.length > 0 && (
                      <tr className="bg-slate-100 font-bold">
                        <td colSpan={3} className="border border-black px-2 py-1.5 text-center">
                          JUMLAH TOTAL ({rekapSummaryRows.length} Petugas)
                        </td>
                        <td className="border border-black px-1 py-1.5 text-center">{rekapTotals.tugas}</td>
                        <td className="border border-black px-1 py-1.5 text-center">{rekapTotals.hadir}</td>
                        <td className="border border-black px-1 py-1.5 text-center">{rekapTotals.tepatWaktu}</td>
                        <td className="border border-black px-1 py-1.5 text-center">{rekapTotals.terlambat}</td>
                        <td className="border border-black px-1 py-1.5 text-center">{rekapTotals.alpa}</td>
                        <td className="border border-black px-1 py-1.5 text-center">{rekapTotals.izin + rekapTotals.sakit}</td>
                        <td className="border border-black px-1 py-1.5 text-center">{rekapTotals.dinasCuti}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <p className="mt-3 mb-5" style={{ fontSize: '12pt' }}>
                <em>Keterangan:</em> Kolom <strong>Hadir</strong> merupakan jumlah kehadiran fisik (Tepat Waktu + Terlambat).
              </p>

              <table className="w-full border-collapse mt-4" style={{ fontSize: '12pt' }}>
                <tbody>
                  <tr>
                    <td className="w-1/2 align-top">
                      <div>Mengetahui,</div>
                      <div>Penanggung Jawab / Kepala Sekolah,</div>
                      <div className="h-16" />
                      <div className="font-bold underline">{ttdKepsekNama}</div>
                    </td>
                    <td className="w-1/2 align-top pl-10">
                      <div>{ttdTempatTanggal}</div>
                      <div>Ketua Panitia,</div>
                      <div className="h-16" />
                      <div className="font-bold underline">{ttdKetuaNama}</div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
