import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AppSettings,
  DataCutiRecord,
  HariSekolah,
  JadwalSlot,
  LogPresensi,
  MasterGuruStaf,
  PresensiMengajarRecord,
  SesiMengajar,
  UserRole
} from '../types';
import {
  MENGAJAR_SESSIONS,
  addMinutesHHMM,
  buildClassSessionMonitor,
  detectActiveMengajarSession,
  evaluateMengajarScanStatus,
  evaluateWaPersonalRecipients,
  findMasterForSlot,
  getScheduledSlotForClassSession,
  getSessionMeta,
  getTeacherSlotsForDate,
  ClassMonitorCard
} from '../utils/presensiMengajarUtils';
import {
  ALL_ROSTER_CLASSES,
  formatClassCompact,
  normalizeSessionLabel,
  toTitleCaseMapel
} from '../utils/jadwalEngine';
import {
  DEFAULT_SCHOOL_COORDS,
  calculateDistanceMeters,
  cleanTeacherName,
  evaluateDeviceBinding,
  findTeacherByDeviceId,
  getOrCreateDeviceId,
  getSavedTeacherProfile,
  getShortDeviceInfo,
  parseClassQrPayload,
  playErrorBeep,
  playSuccessChime,
  saveTeacherProfile
} from '../utils/qrAndGeoUtils';
import { formatDateISO, formatTimeHHMM, getHariFromDate } from '../utils/dateUtils';
import { WaGatewayStatus } from '../utils/googleAppsScript';
import { QrCameraScanner } from './QrCameraScanner';
import { KelasQrPrintModal } from './KelasQrPrintModal';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  History,
  MapPin,
  MessageSquare,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserCheck,
  Users,
  X
} from 'lucide-react';

interface PresensiMengajarViewProps {
  masterList: MasterGuruStaf[];
  jadwalList?: JadwalSlot[];
  cutiList: DataCutiRecord[];
  dailyLogs: LogPresensi[];
  mengajarLogs: PresensiMengajarRecord[];
  settings: AppSettings;
  userRole: UserRole;
  waGatewayStatus?: WaGatewayStatus;
  initialKelasFromUrl?: string;
  initialTokenFromUrl?: string;
  onClearUrlKelas?: () => void;
  onSaveMengajar: (
    record: PresensiMengajarRecord
  ) => Promise<{ success: boolean; syncedToSheet: boolean; message: string }>;
  onDeleteMengajar: (id: string) => Promise<{ success: boolean; message: string }>;
  onSaveSettings: (
    patch: Partial<AppSettings>
  ) => Promise<{ success: boolean; syncedToSheet: boolean; message: string } | void>;
  onSendWaPersonal: (params: {
    forceSend?: boolean;
    tanggal?: string;
    sesi?: SesiMengajar;
  }) => Promise<{ success: boolean; sentCount: number; message: string }>;
  onRegisterDevice?: (params: {
    nama: string;
    no?: number;
    deviceId: string;
    deviceInfo: string;
  }) => Promise<{ success: boolean; code?: string; message: string }>;
  onRefreshData: () => Promise<void>;
}

export const PresensiMengajarView: React.FC<PresensiMengajarViewProps> = ({
  masterList,
  jadwalList,
  cutiList,
  dailyLogs,
  mengajarLogs,
  settings,
  userRole,
  waGatewayStatus,
  initialKelasFromUrl,
  initialTokenFromUrl,
  onClearUrlKelas,
  onSaveMengajar,
  onDeleteMengajar,
  onSaveSettings,
  onSendWaPersonal,
  onRegisterDevice,
  onRefreshData
}) => {
  const isAuthorized = userRole === 'admin' || userRole === 'kurikulum';
  const todayISO = formatDateISO();

  const [subTab, setSubTab] = useState<'scan' | 'monitor' | 'wa' | 'riwayat'>(
    initialKelasFromUrl ? 'scan' : isAuthorized ? 'monitor' : 'scan'
  );
  const [showPrintQrModal, setShowPrintQrModal] = useState(false);

  // Switch cleanly when URL QR classroom link arrives
  useEffect(() => {
    if (initialKelasFromUrl) {
      setSubTab('scan');
    }
  }, [initialKelasFromUrl]);

  // --- SHARED FILTER STATE (MONITOR & WA) ---
  const [selectedDate, setSelectedDate] = useState<string>(todayISO);
  const [selectedSesi, setSelectedSesi] = useState<SesiMengajar>(() => detectActiveMengajarSession());

  // Permanent Device Binding identity
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const deviceInfo = useMemo(() => getShortDeviceInfo(), []);
  const boundTeacher = useMemo(
    () => findTeacherByDeviceId(deviceId, masterList),
    [deviceId, masterList]
  );

  // --- MOBILE 1-CLICK SCAN STATE ---
  const [teacherName, setTeacherName] = useState<string>(() => getSavedTeacherProfile());
  const [registerSelection, setRegisterSelection] = useState<string>(() => getSavedTeacherProfile());
  const [isRegisteringDevice, setIsRegisteringDevice] = useState<boolean>(false);
  const [selectedKelas, setSelectedKelas] = useState<string>(
    initialKelasFromUrl ? initialKelasFromUrl.toUpperCase() : ''
  );
  const [qrValidated, setQrValidated] = useState<boolean>(false);
  const [qrFeedback, setQrFeedback] = useState<string>('');
  const [showScanner, setShowScanner] = useState<boolean>(false);
  const [scanSesi, setScanSesi] = useState<SesiMengajar>(() => detectActiveMengajarSession());
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitBanner, setSubmitBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // Auto-lock teacherName to boundTeacher on non-admin devices
  useEffect(() => {
    if (!isAuthorized && boundTeacher) {
      setTeacherName(boundTeacher.nama);
      saveTeacherProfile(boundTeacher.nama);
    }
  }, [isAuthorized, boundTeacher]);

  // GPS State
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'loading' | 'ok' | 'far' | 'error'>('idle');
  const [gpsDistance, setGpsDistance] = useState<number | null>(null);
  const [gpsCoordsText, setGpsCoordsText] = useState<string>('');
  const [gpsErrorMsg, setGpsErrorMsg] = useState<string>('');

  // Validate initial QR params from URL
  useEffect(() => {
    if (!initialKelasFromUrl) return;
    const expectedSecret = settings.schoolQrSecret || DEFAULT_SCHOOL_COORDS.secret;
    const rawKelas = initialKelasFromUrl.trim().toUpperCase();
    const matchedClass =
      ALL_ROSTER_CLASSES.find((c) => formatClassCompact(c) === formatClassCompact(rawKelas)) || rawKelas;

    if (initialTokenFromUrl && initialTokenFromUrl.trim() !== expectedSecret.trim()) {
      setQrValidated(false);
      setQrFeedback('Token QR kelas tidak sesuai dengan kode resmi sekolah. Silakan scan ulang QR di dalam kelas.');
    } else {
      setSelectedKelas(matchedClass);
      setQrValidated(true);
      setQrFeedback(`QR Kelas ${matchedClass} terverifikasi`);
    }
  }, [initialKelasFromUrl, initialTokenFromUrl, settings.schoolQrSecret]);

  // Measure GPS distance
  const refreshGps = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsStatus('error');
      setGpsErrorMsg('Browser tidak mendukung GPS.');
      return;
    }
    setGpsStatus('loading');
    setGpsErrorMsg('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const schoolLat = settings.schoolLatitude ?? DEFAULT_SCHOOL_COORDS.latitude;
        const schoolLng = settings.schoolLongitude ?? DEFAULT_SCHOOL_COORDS.longitude;
        const radius = settings.schoolRadiusMeters || DEFAULT_SCHOOL_COORDS.radiusMeters;
        const dist = calculateDistanceMeters(lat, lng, schoolLat, schoolLng);
        setGpsDistance(dist);
        setGpsCoordsText(`${lat.toFixed(6)}, ${lng.toFixed(6)}`);
        setGpsStatus(dist <= radius ? 'ok' : 'far');
      },
      (err) => {
        setGpsStatus('error');
        setGpsErrorMsg(err.message || 'Gagal membaca lokasi GPS.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  }, [settings.schoolLatitude, settings.schoolLongitude, settings.schoolRadiusMeters]);

  useEffect(() => {
    if (subTab === 'scan' && gpsStatus === 'idle') {
      refreshGps();
    }
  }, [subTab, gpsStatus, refreshGps]);

  const handleTeacherChange = (name: string) => {
    if (!isAuthorized && boundTeacher) return;
    setTeacherName(name);
    if (name.trim()) saveTeacherProfile(name);
  };

  const handleQrScanResult = useCallback(
    (decodedText: string) => {
      const parsed = parseClassQrPayload(decodedText, settings.schoolQrSecret || DEFAULT_SCHOOL_COORDS.secret);
      if (parsed.valid && parsed.kelas) {
        const matched =
          ALL_ROSTER_CLASSES.find((c) => formatClassCompact(c) === formatClassCompact(parsed.kelas)) || parsed.kelas;
        setSelectedKelas(matched);
        setQrValidated(true);
        setQrFeedback(`QR Kelas ${matched} terverifikasi`);
        setShowScanner(false);
        playSuccessChime();
      } else {
        setQrValidated(false);
        setQrFeedback(parsed.reason || 'QR bukan poster kelas resmi.');
        playErrorBeep();
      }
    },
    [settings.schoolQrSecret]
  );

  // Derived slot & teacher schedule for Scan form
  const todayHari = getHariFromDate(todayISO) as HariSekolah;
  const scheduledSlot = useMemo(() => {
    if (!selectedKelas) return undefined;
    return getScheduledSlotForClassSession({
      tanggal: todayISO,
      hari: todayHari,
      sesi: scanSesi,
      kelas: selectedKelas,
      jadwalList,
      settings
    });
  }, [selectedKelas, todayISO, todayHari, scanSesi, jadwalList, settings]);

  const activeTeacherName = !isAuthorized && boundTeacher ? boundTeacher.nama : teacherName;

  const selectedMasterTeacher = useMemo(
    () => masterList.find((m) => m.nama.trim().toLowerCase() === activeTeacherName.trim().toLowerCase()),
    [masterList, activeTeacherName]
  );

  const scheduledMaster = useMemo(
    () => findMasterForSlot(masterList, scheduledSlot?.namaGuru, scheduledSlot?.kodeGuru),
    [masterList, scheduledSlot]
  );

  const namaGuruTerjadwal = scheduledMaster?.nama || scheduledSlot?.namaGuru || '';

  const autoIsPengganti = useMemo(() => {
    if (!selectedKelas || !scheduledSlot || !activeTeacherName.trim()) return false;
    const schedClean = cleanTeacherName(namaGuruTerjadwal);
    const activeClean = cleanTeacherName(activeTeacherName);
    if (!schedClean || !activeClean) return false;
    return schedClean !== activeClean;
  }, [selectedKelas, scheduledSlot, namaGuruTerjadwal, activeTeacherName]);

  const myTodaySlots = useMemo(() => {
    if (!selectedMasterTeacher) return [];
    return getTeacherSlotsForDate({
      teacher: selectedMasterTeacher,
      tanggal: todayISO,
      jadwalList,
      settings
    });
  }, [selectedMasterTeacher, todayISO, jadwalList, settings]);

  const scanMeta = getSessionMeta(scanSesi);
  const toleransiMenit = settings.mengajarToleransiMenit ?? 15;
  const leadMenit = settings.waPersonalLeadMenit ?? 5;
  const scanBatasWaktu = addMinutesHHMM(scanMeta.jamMulai, toleransiMenit);

  const requireDevice = settings.requireDeviceLock !== false;

  const registerTargetTeacher = useMemo(
    () => masterList.find((m) => m.nama.trim().toLowerCase() === registerSelection.trim().toLowerCase()),
    [masterList, registerSelection]
  );

  const registerBindingCheck = useMemo(
    () =>
      evaluateDeviceBinding({
        deviceId,
        selectedTeacher: registerTargetTeacher,
        masterList
      }),
    [deviceId, registerTargetTeacher, masterList]
  );

  const activeBindingCheck = useMemo(
    () =>
      evaluateDeviceBinding({
        deviceId,
        selectedTeacher: selectedMasterTeacher,
        masterList
      }),
    [deviceId, selectedMasterTeacher, masterList]
  );

  const existingRecordForScan = useMemo(() => {
    if (!selectedKelas) return undefined;
    return mengajarLogs.find(
      (r) =>
        r.tanggal === todayISO &&
        normalizeSessionLabel(r.sesi) === scanSesi &&
        formatClassCompact(r.kelas) === formatClassCompact(selectedKelas)
    );
  }, [mengajarLogs, todayISO, scanSesi, selectedKelas]);

  const handleRegisterThisDevice = async () => {
    setSubmitBanner(null);
    if (!registerTargetTeacher) {
      setSubmitBanner({ ok: false, text: 'Pilih nama Anda terlebih dahulu sebelum mendaftarkan HP.' });
      return;
    }
    if (registerBindingCheck.status === 'teacher_bound_other' || registerBindingCheck.status === 'phone_bound_other') {
      playErrorBeep();
      setSubmitBanner({ ok: false, text: registerBindingCheck.message || 'Perangkat tidak dapat didaftarkan.' });
      return;
    }
    if (!onRegisterDevice) {
      setSubmitBanner({ ok: false, text: 'Fitur pendaftaran perangkat belum terhubung.' });
      return;
    }
    setIsRegisteringDevice(true);
    const res = await onRegisterDevice({
      nama: registerTargetTeacher.nama,
      no: registerTargetTeacher.no,
      deviceId,
      deviceInfo
    });
    setIsRegisteringDevice(false);
    if (res.success) {
      saveTeacherProfile(registerTargetTeacher.nama);
      setTeacherName(registerTargetTeacher.nama);
      playSuccessChime();
      setSubmitBanner({ ok: true, text: res.message });
    } else {
      playErrorBeep();
      setSubmitBanner({ ok: false, text: res.message });
    }
  };

  const handleOneClickCheckIn = async () => {
    setSubmitBanner(null);

    if (!activeTeacherName.trim()) {
      setSubmitBanner({ ok: false, text: 'Identitas guru belum terdaftar di perangkat ini.' });
      return;
    }
    if (!selectedKelas) {
      setSubmitBanner({ ok: false, text: 'Scan QR Kelas terlebih dahulu.' });
      return;
    }
    if (!isAuthorized && requireDevice && !activeBindingCheck.allowed) {
      playErrorBeep();
      setSubmitBanner({
        ok: false,
        text: activeBindingCheck.message || 'HP ini belum terdaftar untuk akun Anda.'
      });
      return;
    }
    if (!isAuthorized && !qrValidated) {
      setSubmitBanner({ ok: false, text: 'Silakan scan QR Code resmi yang terpasang di ruang kelas.' });
      return;
    }
    if (!isAuthorized && settings.requireLocation !== false && gpsStatus === 'far') {
      playErrorBeep();
      setSubmitBanner({
        ok: false,
        text: `Posisi Anda ${gpsDistance ?? '?'}m di luar radius sekolah (${settings.schoolRadiusMeters || 100}m). Presensi mengajar harus dilakukan di area sekolah.`
      });
      return;
    }

    const now = new Date();
    const jamScan = formatTimeHHMM(now);
    const evalRes = evaluateMengajarScanStatus(jamScan, scanMeta.jamMulai, toleransiMenit);
    const resolvedScheduled = namaGuruTerjadwal || activeTeacherName.trim();
    const mapelLabel = toTitleCaseMapel(scheduledSlot?.namaMapel || scheduledSlot?.kodeMapel || 'Mengajar');

    const record: PresensiMengajarRecord = {
      id: `MJR-${todayISO}-${scanSesi.replace(/[^A-Za-z0-9]/g, '')}-${formatClassCompact(selectedKelas)}`,
      timestamp: now.toISOString(),
      tanggal: todayISO,
      hari: todayHari,
      sesi: scanSesi,
      jamMulai: scanMeta.jamMulai,
      jamSelesai: scanMeta.jamSelesai,
      kelas: selectedKelas,
      mapel: mapelLabel,
      kodeGuruTerjadwal: scheduledSlot?.kodeGuru,
      namaGuruTerjadwal: resolvedScheduled,
      namaGuruPengajar: activeTeacherName.trim(),
      isPengganti: autoIsPengganti,
      penggantiUntuk: autoIsPengganti ? resolvedScheduled : '',
      jamScan,
      batasTepatWaktu: evalRes.batasTepatWaktu,
      status: evalRes.status,
      materi: '-',
      siswaSakit: 0,
      siswaIzin: 0,
      siswaAlpa: 0,
      catatan: autoIsPengganti ? `Inval menggantikan ${resolvedScheduled}` : '',
      koordinatLokasi: gpsCoordsText,
      metode: isAuthorized && !qrValidated ? (userRole === 'kurikulum' ? 'Input Kurikulum' : 'Manual Admin') : 'QR Kelas + GPS'
    };

    setIsSubmitting(true);
    const res = await onSaveMengajar(record);
    setIsSubmitting(false);

    if (res.success) {
      playSuccessChime();
      setSubmitBanner({
        ok: true,
        text: `${
          autoIsPengganti ? `Hadir sebagai Pengganti (Inval) untuk ${resolvedScheduled}` : 'Kehadiran mengajar'
        } di Kelas ${selectedKelas} (${scanSesi}) tercatat ${evalRes.status} pukul ${jamScan} WIB. ${
          res.syncedToSheet ? 'Tersinkron ke Log_Presensi_Mengajar.' : 'Tersimpan lokal (sinkronisasi tertunda).'
        }`
      });
      if (onClearUrlKelas) onClearUrlKelas();
    } else {
      playErrorBeep();
      setSubmitBanner({ ok: false, text: res.message || 'Gagal menyimpan presensi mengajar.' });
    }
  };

  // --- MONITOR 16 CLASSES STATE ---
  const monitor = useMemo(
    () =>
      buildClassSessionMonitor({
        tanggal: selectedDate,
        sesi: selectedSesi,
        jadwalList,
        masterList,
        cutiList,
        dailyLogs,
        mengajarLogs,
        settings
      }),
    [selectedDate, selectedSesi, jadwalList, masterList, cutiList, dailyLogs, mengajarLogs, settings]
  );

  const [inspectedCard, setInspectedCard] = useState<ClassMonitorCard | null>(null);

  // --- WA PERSONAL PREVIEW & CONFIG ---
  const waPreview = useMemo(
    () =>
      evaluateWaPersonalRecipients({
        tanggal: selectedDate,
        sesi: selectedSesi,
        jadwalList,
        masterList,
        cutiList,
        dailyLogs,
        mengajarLogs,
        settings
      }),
    [selectedDate, selectedSesi, jadwalList, masterList, cutiList, dailyLogs, mengajarLogs, settings]
  );

  const [draftWaEnabled, setDraftWaEnabled] = useState<boolean>(settings.waPersonalEnabled !== false);
  const [draftLeadMenit, setDraftLeadMenit] = useState<number>(settings.waPersonalLeadMenit ?? 5);
  const [draftTolMenit, setDraftTolMenit] = useState<number>(settings.mengajarToleransiMenit ?? 15);
  const [isSavingRule, setIsSavingRule] = useState(false);
  const [isSendingWa, setIsSendingWa] = useState(false);
  const [waFeedback, setWaFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setDraftWaEnabled(settings.waPersonalEnabled !== false);
    setDraftLeadMenit(settings.waPersonalLeadMenit ?? 5);
    setDraftTolMenit(settings.mengajarToleransiMenit ?? 15);
  }, [settings.waPersonalEnabled, settings.waPersonalLeadMenit, settings.mengajarToleransiMenit]);

  const handleSaveRules = async () => {
    setIsSavingRule(true);
    const res = await onSaveSettings({
      waPersonalEnabled: draftWaEnabled,
      waPersonalLeadMenit: Math.max(0, Math.min(30, draftLeadMenit)),
      mengajarToleransiMenit: Math.max(0, Math.min(60, draftTolMenit))
    });
    setIsSavingRule(false);
    setWaFeedback({
      ok: true,
      text:
        res && 'syncedToSheet' in res && !res.syncedToSheet
          ? 'Aturan tersimpan di browser ini (sinkron ke Sheets tertunda).'
          : `Aturan diperbarui: WA dikirim ${draftLeadMenit} menit sebelum sesi, toleransi masuk kelas ${draftTolMenit} menit.`
    });
  };

  const handleSendWaPersonalNow = async () => {
    if (
      !window.confirm(
        `Kirim pengingat WA pribadi sekarang ke ${waPreview.eligible.length} guru sesi ${selectedSesi} (${selectedDate})? Guru yang cuti/izin/sakit/sudah scan otomatis dikecualikan.`
      )
    ) {
      return;
    }
    setIsSendingWa(true);
    setWaFeedback(null);
    const res = await onSendWaPersonal({
      forceSend: true,
      tanggal: selectedDate,
      sesi: selectedSesi
    });
    setIsSendingWa(false);
    setWaFeedback({ ok: res.success, text: res.message });
  };

  // --- RIWAYAT FILTER & CSV ---
  const [riwayatSearch, setRiwayatSearch] = useState('');
  const [riwayatDateFilter, setRiwayatDateFilter] = useState('');

  const filteredRiwayat = useMemo(() => {
    const q = riwayatSearch.trim().toLowerCase();
    return [...mengajarLogs]
      .filter((r) => {
        if (riwayatDateFilter && r.tanggal !== riwayatDateFilter) return false;
        if (!q) return true;
        return (
          r.kelas.toLowerCase().includes(q) ||
          r.mapel.toLowerCase().includes(q) ||
          r.namaGuruPengajar.toLowerCase().includes(q) ||
          r.namaGuruTerjadwal.toLowerCase().includes(q) ||
          r.materi.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.tanggal + b.jamScan).localeCompare(a.tanggal + a.jamScan));
  }, [mengajarLogs, riwayatSearch, riwayatDateFilter]);

  const handleExportCsv = () => {
    const header = [
      'Tanggal',
      'Hari',
      'Sesi',
      'Kelas',
      'Mapel',
      'Guru Terjadwal',
      'Guru Pengajar',
      'Inval',
      'Jam Scan',
      'Batas Tepat Waktu',
      'Status',
      'Materi',
      'Sakit',
      'Izin',
      'Alpa',
      'Catatan',
      'Metode'
    ];
    const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredRiwayat.map((r) =>
      [
        r.tanggal,
        r.hari,
        r.sesi,
        r.kelas,
        r.mapel,
        r.namaGuruTerjadwal,
        r.namaGuruPengajar,
        r.isPengganti ? `Ya (${r.penggantiUntuk || '-'})` : 'Tidak',
        r.jamScan,
        r.batasTepatWaktu,
        r.status,
        r.materi,
        r.siswaSakit,
        r.siswaIzin,
        r.siswaAlpa,
        r.catatan || '',
        r.metode
      ]
        .map(escape)
        .join(',')
    );
    const csv = [header.map(escape).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Log_Presensi_Mengajar_${riwayatDateFilter || 'Semua'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const quickOpenManualForCard = (card: ClassMonitorCard) => {
    setInspectedCard(null);
    setSelectedKelas(card.kelas);
    setScanSesi(card.sesi);
    if (card.namaGuruTerjadwal && card.namaGuruTerjadwal !== 'Tidak ada jadwal') {
      setTeacherName(card.namaGuruTerjadwal);
    }
    setQrValidated(true);
    setQrFeedback(`Input manual Admin/Kurikulum untuk Kelas ${card.kelas}`);
    setSubTab('scan');
  };

  return (
    <div className="space-y-5">
      {/* Top Section Header */}
      <div className="bg-gradient-to-r from-[#183153] via-[#244275] to-[#2F5597] rounded-3xl p-5 sm:p-6 text-white shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
            Presensi Mengajar &amp; Jurnal Kelas
          </h2>
          <p className="text-xs sm:text-sm text-blue-100 mt-1">
            16 Rombel (VII A–IX H) · Pengingat WA pribadi {leadMenit} menit sebelum sesi · Toleransi keterlambatan {toleransiMenit} menit
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAuthorized && (
            <>
              <button
                type="button"
                onClick={() => setShowPrintQrModal(true)}
                className="px-4 py-2 bg-white text-[#183153] hover:bg-blue-50 text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-xs transition whitespace-nowrap"
              >
                <Printer className="w-4 h-4" />
                <span>Cetak 16 QR Kelas</span>
              </button>
              <button
                type="button"
                onClick={() => onRefreshData()}
                className="px-3.5 py-2 bg-white/15 hover:bg-white/25 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 transition whitespace-nowrap"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Muat Ulang</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="bg-white rounded-2xl p-1.5 border border-slate-200 flex flex-wrap gap-1 shadow-xs">
        <button
          type="button"
          onClick={() => setSubTab('scan')}
          className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
            subTab === 'scan'
              ? 'bg-[#2F5597] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Smartphone className="w-4 h-4" />
          <span>Scan Presensi Kelas</span>
        </button>

        {isAuthorized && (
          <>
            <button
              type="button"
              onClick={() => setSubTab('monitor')}
              className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
                subTab === 'monitor'
                  ? 'bg-[#2F5597] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Monitoring 16 Kelas</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('wa')}
              className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
                subTab === 'wa'
                  ? 'bg-[#2F5597] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Pengingat WA Pribadi</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('riwayat')}
              className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition whitespace-nowrap ${
                subTab === 'riwayat'
                  ? 'bg-[#2F5597] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <History className="w-4 h-4" />
              <span>Riwayat Jurnal</span>
            </button>
          </>
        )}
      </div>

      {/* ========================================================
          SUB-TAB 1: SCAN & JURNAL KELAS (MOBILE TEACHER FLOW)
          ======================================================== */}
      {subTab === 'scan' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Form & Camera */}
          <div className="lg:col-span-7 bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  Isi Presensi Masuk Kelas
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {todayHari}, {todayISO} · Batas tepat waktu sesi {scanSesi}: {scanBatasWaktu} WIB
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowScanner((prev) => !prev)}
                className="px-3.5 py-2 bg-[#183153] hover:bg-[#244275] text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition whitespace-nowrap shrink-0"
              >
                <QrCode className="w-4 h-4" />
                <span>{showScanner ? 'Tutup Kamera' : 'Scan QR Kelas'}</span>
              </button>
            </div>

            {showScanner && (
              <div className="pb-2">
                <QrCameraScanner
                  instructionText="Arahkan kamera ke poster QR di dalam ruang kelas"
                  onScanSuccess={handleQrScanResult}
                  qrboxSize={240}
                />
              </div>
            )}

            {/* Quiet Unboxed Validation Summary */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 bg-slate-50 px-4 py-3 rounded-2xl border border-slate-200/80">
              <div className="flex items-center gap-1.5">
                {qrValidated ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <QrCode className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                <span className={qrValidated ? 'font-semibold text-emerald-700' : 'text-slate-600'}>
                  {qrValidated ? `QR Kelas ${selectedKelas} Valid` : qrFeedback || 'Belum scan QR kelas'}
                </span>
              </div>

              <span aria-hidden="true" className="text-slate-300">·</span>

              <button
                type="button"
                onClick={refreshGps}
                className="flex items-center gap-1.5 hover:text-slate-900 transition"
                title="Klik untuk memperbarui posisi GPS"
              >
                <MapPin
                  className={`w-4 h-4 shrink-0 ${
                    gpsStatus === 'ok'
                      ? 'text-emerald-600'
                      : gpsStatus === 'far'
                      ? 'text-rose-600'
                      : 'text-amber-500'
                  }`}
                />
                <span
                  className={
                    gpsStatus === 'ok'
                      ? 'font-semibold text-emerald-700 tabular-nums'
                      : gpsStatus === 'far'
                      ? 'font-semibold text-rose-700 tabular-nums'
                      : 'text-slate-600'
                  }
                >
                  {gpsStatus === 'loading'
                    ? 'Membaca GPS...'
                    : gpsStatus === 'ok'
                    ? `Area Sekolah OK (${gpsDistance}m)`
                    : gpsStatus === 'far'
                    ? `Di Luar Radius (${gpsDistance}m / maks ${settings.schoolRadiusMeters || 100}m)`
                    : gpsErrorMsg || 'Cek GPS'}
                </span>
              </button>

              <span aria-hidden="true" className="text-slate-300">·</span>

              <div className="flex items-center gap-1.5">
                <ShieldCheck
                  className={`w-4 h-4 shrink-0 ${
                    boundTeacher || isAuthorized ? 'text-emerald-600' : 'text-amber-500'
                  }`}
                />
                <span
                  className={
                    boundTeacher || isAuthorized
                      ? 'text-emerald-700 font-semibold'
                      : 'text-amber-700 font-semibold'
                  }
                >
                  {isAuthorized
                    ? 'Mode Admin/Kurikulum'
                    : boundTeacher
                    ? `HP Terdaftar (${boundTeacher.deviceInfo || deviceInfo})`
                    : 'HP Belum Terdaftar'}
                </span>
              </div>
            </div>

            {submitBanner && (
              <div
                className={`p-3.5 rounded-2xl text-xs sm:text-sm font-medium flex items-start gap-2.5 border ${
                  submitBanner.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                {submitBanner.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-600 mt-0.5 shrink-0" />
                )}
                <span>{submitBanner.text}</span>
              </div>
            )}

            {/* Case A: Unregistered Phone (Non-Admin) -> 1-Time Device Registration */}
            {!isAuthorized && requireDevice && !boundTeacher ? (
              <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-4 sm:p-5 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#183153] text-white flex items-center justify-center shrink-0">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-[#183153]">
                      Pendaftaran HP Guru (Cukup Sekali)
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      Daftarkan perangkat ini ({deviceInfo}) untuk akun Anda. Setelah terdaftar, setiap kali scan QR Kelas atau Presensi Harian nama Anda otomatis dikenali.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Pilih Nama Anda
                  </label>
                  <select
                    value={registerSelection}
                    onChange={(e) => setRegisterSelection(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#2F5597]"
                  >
                    <option value="">-- Pilih Nama Anda --</option>
                    {masterList.map((m) => (
                      <option key={`reg-${m.no}-${m.nama}`} value={m.nama}>
                        {m.nama} ({m.jabatan}){m.deviceId ? ' — Sudah terdaftar di HP lain' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {registerTargetTeacher && registerBindingCheck.status === 'teacher_bound_other' && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{registerBindingCheck.message}</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={
                    isRegisteringDevice ||
                    !registerTargetTeacher ||
                    registerBindingCheck.status === 'teacher_bound_other'
                  }
                  onClick={handleRegisterThisDevice}
                  className="w-full py-3 px-5 bg-[#183153] hover:bg-[#244275] disabled:opacity-50 text-white font-bold text-sm rounded-2xl flex items-center justify-center gap-2 transition shadow-sm"
                >
                  {isRegisteringDevice ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Mendaftarkan Perangkat...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>Daftarkan HP Saya</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              /* Case B: Registered Phone OR Admin/Kurikulum -> Option B 1-Click Check-In */
              <div className="space-y-4">
                {/* Identity Row */}
                {!isAuthorized && boundTeacher ? (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-emerald-700">Guru Teridentifikasi Otomatis</div>
                      <div className="text-sm sm:text-base font-bold text-slate-900 truncate">
                        {boundTeacher.nama}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">{boundTeacher.jabatan}</div>
                    </div>
                    <ShieldCheck className="w-6 h-6 text-emerald-600 shrink-0" />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Nama Guru Pengajar (Mode Admin/Kurikulum)
                    </label>
                    <select
                      value={teacherName}
                      onChange={(e) => handleTeacherChange(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#2F5597]"
                    >
                      <option value="">-- Pilih Nama Guru --</option>
                      {masterList.map((m) => (
                        <option key={`${m.no}-${m.nama}`} value={m.nama}>
                          {m.nama} ({m.jabatan})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Session & Class Row */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Sesi Mengajar
                    </label>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
                      {MENGAJAR_SESSIONS.map((s) => (
                        <button
                          key={s.sesi}
                          type="button"
                          onClick={() => setScanSesi(s.sesi)}
                          className={`py-2 text-xs font-semibold rounded-lg transition whitespace-nowrap ${
                            scanSesi === s.sesi
                              ? 'bg-white text-[#183153] shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Ruang Kelas
                    </label>
                    <select
                      value={selectedKelas}
                      onChange={(e) => {
                        setSelectedKelas(e.target.value);
                        if (isAuthorized && e.target.value) {
                          setQrValidated(true);
                          setQrFeedback(`Dipilih oleh ${userRole === 'kurikulum' ? 'Kurikulum' : 'Admin'}`);
                        }
                      }}
                      disabled={!isAuthorized && qrValidated}
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 disabled:opacity-80 focus:outline-none focus:ring-2 focus:ring-[#2F5597]"
                    >
                      <option value="">-- Scan QR Kelas --</option>
                      {ALL_ROSTER_CLASSES.map((k) => (
                        <option key={k} value={k}>
                          Kelas {k}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Option B Summary Card */}
                {selectedKelas ? (
                  <div
                    className={`rounded-2xl p-4 border space-y-2 ${
                      autoIsPengganti
                        ? 'bg-amber-50/80 border-amber-300'
                        : 'bg-blue-50/70 border-blue-200/80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-[11px] font-semibold text-slate-500">
                          {scanSesi} · {scanMeta.jamMulai}–{scanMeta.jamSelesai} WIB
                        </div>
                        <div className="text-lg font-black text-[#183153] mt-0.5 tabular-nums">
                          Kelas {selectedKelas}
                        </div>
                        <div className="text-sm font-semibold text-slate-800 mt-0.5">
                          {scheduledSlot
                            ? toTitleCaseMapel(scheduledSlot.namaMapel || scheduledSlot.kodeMapel)
                            : 'Tidak ada jadwal tetap tercatat di sesi ini'}
                        </div>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="text-[11px] text-slate-500">Batas Tepat Waktu</div>
                        <div className="text-sm font-bold text-[#183153]">{scanBatasWaktu} WIB</div>
                      </div>
                    </div>

                    {scheduledSlot && (
                      <div className="pt-2 border-t border-slate-200/70 text-xs">
                        {autoIsPengganti ? (
                          <span className="font-semibold text-amber-900">
                            Guru terjadwal: <strong>{namaGuruTerjadwal}</strong>. Anda otomatis tercatat sebagai{' '}
                            <strong>Guru Pengganti (Inval)</strong>.
                          </span>
                        ) : (
                          <span className="text-slate-700">
                            Guru terjadwal: <strong className="text-[#183153]">{namaGuruTerjadwal}</strong>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/80 p-5 text-center space-y-1.5">
                    <QrCode className="w-8 h-8 text-slate-400 mx-auto" />
                    <div className="text-sm font-semibold text-slate-700">
                      Scan QR di dalam ruang kelas
                    </div>
                    <div className="text-xs text-slate-500">
                      Kelas, sesi, dan mata pelajaran akan terisi otomatis — cukup 1 klik untuk hadir.
                    </div>
                  </div>
                )}

                {existingRecordForScan && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900">
                    Kelas <strong>{selectedKelas}</strong> ({scanSesi}) sudah tercatat oleh{' '}
                    <strong>{existingRecordForScan.namaGuruPengajar}</strong>
                    {existingRecordForScan.isPengganti ? ' (Inval)' : ''} pukul {existingRecordForScan.jamScan} WIB.
                    Klik tombol di bawah jika ingin memperbarui waktu/kehadiran.
                  </div>
                )}

                {/* 1-Click Action Button (NO Materi / S-I-A inputs) */}
                <button
                  type="button"
                  disabled={
                    isSubmitting ||
                    !activeTeacherName.trim() ||
                    !selectedKelas ||
                    (!isAuthorized && !qrValidated) ||
                    (!isAuthorized && settings.requireLocation !== false && gpsStatus === 'far')
                  }
                  onClick={handleOneClickCheckIn}
                  className={`w-full py-4 px-6 disabled:opacity-50 text-white font-bold text-sm sm:text-base rounded-2xl shadow-sm flex items-center justify-center gap-2 transition ${
                    autoIsPengganti
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-5 h-5 animate-spin" />
                      <span>Mencatat Kehadiran...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-5 h-5" />
                      <span>
                        {autoIsPengganti ? 'Hadir sebagai Pengganti (Inval)' : 'Hadir di Kelas'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Right: Teacher Today Schedule */}
          <div className="lg:col-span-5 bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#2F5597]" />
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Jadwal Anda Hari Ini ({todayHari})
                </h3>
              </div>
            </div>

            {!activeTeacherName ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Daftarkan HP atau pilih nama guru untuk melihat daftar sesi mengajar hari ini.
              </p>
            ) : myTodaySlots.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Tidak ada jadwal mengajar tercatat untuk {activeTeacherName} hari ini ({todayHari}).
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {myTodaySlots.map((slot, idx) => {
                  const sNorm = normalizeSessionLabel(slot.sesi) as SesiMengajar;
                  const meta = getSessionMeta(sNorm);
                  const doneRec = mengajarLogs.find(
                    (r) =>
                      r.tanggal === todayISO &&
                      normalizeSessionLabel(r.sesi) === sNorm &&
                      formatClassCompact(r.kelas) === formatClassCompact(slot.kelas)
                  );
                  return (
                    <div
                      key={`${slot.sesi}-${slot.kelas}-${idx}`}
                      className="py-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs text-slate-500 tabular-nums">
                          {sNorm} · {meta.jamMulai}–{meta.jamSelesai} WIB
                        </div>
                        <div className="text-sm font-bold text-slate-900 truncate mt-0.5">
                          Kelas {slot.kelas} · {toTitleCaseMapel(slot.namaMapel || slot.kodeMapel)}
                        </div>
                        {doneRec ? (
                          <div className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                            Sudah scan pukul {doneRec.jamScan} WIB ({doneRec.status})
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                            Batas tepat waktu {addMinutesHHMM(meta.jamMulai, toleransiMenit)} WIB
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setScanSesi(sNorm);
                          setSelectedKelas(slot.kelas);
                          if (!doneRec && !qrValidated) {
                            setShowScanner(true);
                          }
                        }}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-xl shrink-0 transition whitespace-nowrap ${
                          doneRec
                            ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                        }`}
                      >
                        {doneRec ? 'Lihat' : 'Pilih'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================
          SUB-TAB 2: MONITORING 16 KELAS (ADMIN / KURIKULUM)
          ======================================================== */}
      {subTab === 'monitor' && isAuthorized && (
        <div className="space-y-5">
          {/* Controls Row */}
          <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
                {MENGAJAR_SESSIONS.map((s) => (
                  <button
                    key={s.sesi}
                    type="button"
                    onClick={() => setSelectedSesi(s.sesi)}
                    className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                      selectedSesi === s.sesi
                        ? 'bg-white text-[#183153] shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {s.label} ({s.jamMulai})
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="text-xs text-slate-500 tabular-nums">
                WA {addMinutesHHMM(getSessionMeta(selectedSesi).jamMulai, -leadMenit)} · Batas{' '}
                {addMinutesHHMM(getSessionMeta(selectedSesi).jamMulai, toleransiMenit)} WIB
              </div>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800"
              />
            </div>
          </div>

          {/* 4 KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-semibold text-slate-500">Total Kelas</div>
              <div className="text-3xl font-black text-[#183153] mt-1 tabular-nums">
                {monitor.totalKelas}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">8 Putra · 8 Putri</div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-semibold text-emerald-700">Terisi</div>
              <div className="text-3xl font-black text-emerald-600 mt-1 tabular-nums">
                {monitor.terisiCount + monitor.terlambatCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {monitor.terisiCount} tepat waktu · {monitor.terlambatCount} terlambat
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-semibold text-amber-700">Izin / Inval</div>
              <div className="text-3xl font-black text-amber-600 mt-1 tabular-nums">
                {monitor.invalCount + monitor.izinCutiCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {monitor.invalCount} inval · {monitor.izinCutiCount} izin/cuti
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-semibold text-rose-700">Belum Scan</div>
              <div className="text-3xl font-black text-rose-600 mt-1 tabular-nums">
                {monitor.belumScanCount}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {monitor.kosongCount} kelas tanpa jadwal
              </div>
            </div>
          </div>

          {/* 4x4 Classroom Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {monitor.cards.map((card) => {
              const styleMap = {
                terisi: 'bg-emerald-50/60 border-emerald-200 hover:border-emerald-400',
                terlambat: 'bg-amber-50/70 border-amber-200 hover:border-amber-400',
                inval: 'bg-amber-50/70 border-amber-300 hover:border-amber-500',
                izin_cuti: 'bg-sky-50/70 border-sky-200 hover:border-sky-400',
                belum_scan: 'bg-rose-50/70 border-rose-200 hover:border-rose-400',
                kosong: 'bg-slate-50 border-slate-200 hover:border-slate-300'
              };
              const textMap = {
                terisi: 'text-emerald-700',
                terlambat: 'text-amber-700',
                inval: 'text-amber-800',
                izin_cuti: 'text-sky-700',
                belum_scan: 'text-rose-700',
                kosong: 'text-slate-400'
              };
              return (
                <button
                  key={card.kelas}
                  type="button"
                  onClick={() => setInspectedCard(card)}
                  className={`text-left rounded-2xl p-4 border transition shadow-xs ${styleMap[card.state]}`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-base font-black text-[#183153] tabular-nums">
                      {card.kelas}
                    </span>
                    <span className={`text-[11px] font-bold ${textMap[card.state]}`}>
                      {card.stateLabel}
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-slate-800 mt-1.5 truncate">
                    {card.mapel}
                  </div>
                  <div className="text-[11.5px] text-slate-600 truncate mt-0.5">
                    {card.record ? card.record.namaGuruPengajar : card.namaGuruTerjadwal}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-2 truncate tabular-nums">
                    {card.record
                      ? `Scan ${card.record.jamScan} · ${card.record.materi}`
                      : card.excuseReason
                      ? card.excuseReason
                      : card.state === 'belum_scan'
                      ? `Batas ${card.batasTepatWaktu} WIB`
                      : 'Tidak ada sesi'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ========================================================
          SUB-TAB 3: PENGINGAT WA PRIBADI OTOMATIS
          ======================================================== */}
      {subTab === 'wa' && isAuthorized && (
        <div className="space-y-5">
          {/* Config & Timing Summary */}
          <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900">
                  Pengaturan Pengingat WA Pribadi Otomatis
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Dikirim langsung ke WhatsApp guru terjadwal · Guru cuti, izin, sakit, dinas, tanpa jadwal, atau sudah scan otomatis dilewati
                </p>
              </div>
              <button
                type="button"
                onClick={handleSendWaPersonalNow}
                disabled={isSendingWa || waPreview.eligible.length === 0}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition whitespace-nowrap"
              >
                <Send className="w-4 h-4" />
                <span>
                  {isSendingWa
                    ? 'Mengirim...'
                    : `Uji Kirim Sesi ${selectedSesi} (${waPreview.eligible.length})`}
                </span>
              </button>
            </div>

            {waFeedback && (
              <div
                className={`p-3 rounded-xl text-xs font-semibold border ${
                  waFeedback.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {waFeedback.text}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <label className="md:col-span-4 flex items-center gap-2.5 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftWaEnabled}
                  onChange={(e) => setDraftWaEnabled(e.target.checked)}
                  className="w-4 h-4 rounded text-emerald-600"
                />
                <span className="text-xs font-bold text-slate-800">
                  Aktifkan Pengingat WA Pribadi
                </span>
              </label>

              <div className="md:col-span-3">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Kirim Sebelum Sesi (menit)
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={draftLeadMenit}
                  onChange={(e) => setDraftLeadMenit(parseInt(e.target.value, 10) || 0)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 tabular-nums"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Toleransi Terlambat (menit)
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={draftTolMenit}
                  onChange={(e) => setDraftTolMenit(parseInt(e.target.value, 10) || 0)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 tabular-nums"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="button"
                  onClick={handleSaveRules}
                  disabled={isSavingRule}
                  className="w-full py-2.5 px-4 bg-[#2F5597] hover:bg-[#234278] text-white text-xs font-bold rounded-xl transition whitespace-nowrap"
                >
                  {isSavingRule ? 'Menyimpan...' : 'Simpan Aturan'}
                </button>
              </div>
            </div>

            {/* Session Timing Table */}
            <div className="overflow-x-auto border-t border-slate-100 pt-4">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 pr-4 font-semibold">Sesi</th>
                    <th className="py-2 px-4 font-semibold">Waktu Kirim WA</th>
                    <th className="py-2 px-4 font-semibold">Jam Mulai</th>
                    <th className="py-2 px-4 font-semibold">Batas Tepat Waktu</th>
                    <th className="py-2 pl-4 font-semibold">Jam Selesai</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800 tabular-nums">
                  {MENGAJAR_SESSIONS.map((s) => (
                    <tr key={s.sesi}>
                      <td className="py-2.5 pr-4 font-bold">{s.label}</td>
                      <td className="py-2.5 px-4 font-semibold text-emerald-700">
                        {addMinutesHHMM(s.jamMulai, -draftLeadMenit)} WIB
                      </td>
                      <td className="py-2.5 px-4">{s.jamMulai} WIB</td>
                      <td className="py-2.5 px-4 font-semibold text-amber-700">
                        {addMinutesHHMM(s.jamMulai, draftTolMenit)} WIB
                      </td>
                      <td className="py-2.5 pl-4">{s.jamSelesai} WIB</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {waGatewayStatus?.lastPersonalStatus && (
              <div className="text-xs text-slate-600 bg-slate-50 px-3.5 py-2.5 rounded-xl border border-slate-200">
                Pengiriman terakhir: <strong>{waGatewayStatus.lastPersonalStatus}</strong>
              </div>
            )}
          </div>

          {/* Session & Date Selector for Recipient Preview */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl">
              {MENGAJAR_SESSIONS.map((s) => (
                <button
                  key={`wa-${s.sesi}`}
                  type="button"
                  onClick={() => setSelectedSesi(s.sesi)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                    selectedSesi === s.sesi ? 'bg-[#2F5597] text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="px-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-800"
            />
          </div>

          {/* Eligible vs Excluded Columns */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h4 className="text-sm font-bold text-emerald-800">
                  Akan Menerima WA Pribadi ({waPreview.eligible.length})
                </h4>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  Jadwal kirim {waPreview.waktuKirimIdeal} WIB
                </span>
              </div>

              {waPreview.eligible.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  Tidak ada penerima WA pribadi untuk sesi ini.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {waPreview.eligible.map((item) => (
                    <div key={`${item.nama}-${item.kelas}`} className="py-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900">{item.nama}</div>
                          <div className="text-[11px] text-slate-500">
                            Kelas {item.kelas} · {item.mapel}
                          </div>
                        </div>
                        <div className="text-[11px] font-mono text-emerald-700 tabular-nums shrink-0">
                          {item.noWa}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h4 className="text-sm font-bold text-slate-800">
                  Dikecualikan Otomatis ({waPreview.excluded.length})
                </h4>
                <span className="text-[11px] text-slate-500">Tidak dikirim WA</span>
              </div>

              {waPreview.excluded.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  Semua guru terjadwal sesi ini memenuhi syarat penerima WA.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                  {waPreview.excluded.map((item, idx) => (
                    <div key={`${item.nama}-${item.kelas}-${idx}`} className="py-3 flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-800">{item.nama}</div>
                        <div className="text-[11px] text-slate-500">
                          Kelas {item.kelas} · {item.mapel}
                        </div>
                      </div>
                      <div className="text-[11px] font-semibold text-amber-700 text-right">
                        {item.alasan}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Sample Message Preview */}
          {waPreview.eligible[0] && (
            <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-2">
              <div className="text-xs font-bold text-slate-700">
                Contoh Pesan WA Pribadi ({waPreview.eligible[0].nama})
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-emerald-50/60 border border-emerald-200 rounded-2xl p-4 leading-relaxed">
                {waPreview.eligible[0].pesan}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* ========================================================
          SUB-TAB 4: RIWAYAT JURNAL MENGAJAR
          ======================================================== */}
      {subTab === 'riwayat' && isAuthorized && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
              <div className="relative flex-1 min-w-[180px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={riwayatSearch}
                  onChange={(e) => setRiwayatSearch(e.target.value)}
                  placeholder="Cari kelas, guru, mapel, materi..."
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-[#2F5597]"
                />
              </div>
              <input
                type="date"
                value={riwayatDateFilter}
                onChange={(e) => setRiwayatDateFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold"
              />
              {riwayatDateFilter && (
                <button
                  type="button"
                  onClick={() => setRiwayatDateFilter('')}
                  className="text-xs text-slate-500 hover:text-slate-800 font-semibold px-2"
                >
                  Reset
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3.5 py-2 bg-[#2F5597] hover:bg-[#234278] text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Export CSV ({filteredRiwayat.length})</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-semibold">Tanggal</th>
                  <th className="px-3 py-3 font-semibold">Sesi</th>
                  <th className="px-3 py-3 font-semibold">Kelas</th>
                  <th className="px-3 py-3 font-semibold">Mapel</th>
                  <th className="px-3 py-3 font-semibold">Pengajar</th>
                  <th className="px-3 py-3 font-semibold">Scan</th>
                  <th className="px-3 py-3 font-semibold">Status</th>
                  <th className="px-3 py-3 font-semibold">Materi</th>
                  <th className="px-3 py-3 font-semibold text-center">S/I/A</th>
                  {userRole === 'admin' && <th className="px-3 py-3 font-semibold text-center">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredRiwayat.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-slate-400">
                      Belum ada catatan jurnal presensi mengajar.
                    </td>
                  </tr>
                ) : (
                  filteredRiwayat.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums">{r.tanggal}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{r.sesi}</td>
                      <td className="px-3 py-3 font-bold text-[#183153] whitespace-nowrap">{r.kelas}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{r.mapel}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{r.namaGuruPengajar}</div>
                        {r.isPengganti && (
                          <div className="text-[10.5px] text-amber-700">
                            Inval untuk {r.penggantiUntuk || r.namaGuruTerjadwal}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap tabular-nums">{r.jamScan}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`font-bold ${
                            r.status === 'Tepat Waktu'
                              ? 'text-emerald-700'
                              : r.status === 'Terlambat'
                              ? 'text-amber-700'
                              : 'text-sky-700'
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="px-3 py-3 max-w-xs truncate" title={r.materi}>
                        {r.materi}
                      </td>
                      <td className="px-3 py-3 text-center whitespace-nowrap tabular-nums">
                        {r.siswaSakit}/{r.siswaIzin}/{r.siswaAlpa}
                      </td>
                      {userRole === 'admin' && (
                        <td className="px-3 py-3 text-center">
                          <button
                            type="button"
                            onClick={async () => {
                              if (window.confirm(`Hapus jurnal kelas ${r.kelas} (${r.tanggal} ${r.sesi})?`)) {
                                await onDeleteMengajar(r.id);
                              }
                            }}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                            title="Hapus"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detail Modal for Clicked Classroom Card */}
      {inspectedCard && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-md overflow-hidden shadow-2xl border border-slate-200">
            <div className="bg-[#183153] text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold tabular-nums">Kelas {inspectedCard.kelas}</h3>
                <p className="text-xs text-blue-200">
                  {inspectedCard.sesi} · {inspectedCard.jamMulai}–{inspectedCard.jamSelesai} WIB
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedCard(null)}
                className="p-1.5 bg-white/10 hover:bg-white/20 rounded-xl"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700">
              <div className="flex justify-between">
                <span className="text-slate-500">Status</span>
                <span className="font-bold text-slate-900">{inspectedCard.stateLabel}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Mata Pelajaran</span>
                <span className="font-semibold text-slate-900">{inspectedCard.mapel}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Guru Terjadwal</span>
                <span className="font-semibold text-slate-900">{inspectedCard.namaGuruTerjadwal}</span>
              </div>

              {inspectedCard.record ? (
                <>
                  <div className="border-t border-slate-100 pt-3 flex justify-between">
                    <span className="text-slate-500">Pengajar Masuk</span>
                    <span className="font-bold text-slate-900">
                      {inspectedCard.record.namaGuruPengajar}
                      {inspectedCard.record.isPengganti ? ' (Inval)' : ''}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-500">Jam Scan</span>
                    <span className="font-semibold text-slate-900">
                      {inspectedCard.record.jamScan} WIB (Batas {inspectedCard.record.batasTepatWaktu})
                    </span>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <div className="text-[11px] font-semibold text-slate-500 mb-1">Materi</div>
                    <div className="text-slate-900 font-medium">{inspectedCard.record.materi}</div>
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-500">Siswa Tidak Hadir</span>
                    <span className="font-semibold text-slate-900">
                      S: {inspectedCard.record.siswaSakit} · I: {inspectedCard.record.siswaIzin} · A:{' '}
                      {inspectedCard.record.siswaAlpa}
                    </span>
                  </div>
                  {inspectedCard.record.catatan && (
                    <div className="text-[11px] text-slate-600">
                      Catatan: {inspectedCard.record.catatan}
                    </div>
                  )}
                </>
              ) : inspectedCard.excuseReason ? (
                <div className="p-3 bg-sky-50 border border-sky-200 rounded-xl text-sky-900 font-medium">
                  Guru tercatat: {inspectedCard.excuseReason}
                </div>
              ) : null}

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => quickOpenManualForCard(inspectedCard)}
                  className="px-4 py-2 bg-[#2F5597] hover:bg-[#234278] text-white text-xs font-bold rounded-xl flex items-center gap-1.5"
                >
                  <UserCheck className="w-4 h-4" />
                  <span>{inspectedCard.record ? 'Edit Jurnal' : 'Catat Manual'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Printable 16-Classroom QR Codes Modal */}
      <KelasQrPrintModal
        isOpen={showPrintQrModal}
        onClose={() => setShowPrintQrModal(false)}
        qrSecret={settings.schoolQrSecret}
        appPublicUrl={settings.waAppPublicUrl}
      />
    </div>
  );
};
