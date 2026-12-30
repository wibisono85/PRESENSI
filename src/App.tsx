/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  MasterGuruStaf,
  LogPresensi,
  AppSettings,
  ActiveTab,
  JadwalSlot,
  UserRole,
  DataCutiRecord,
  DataSpRecord,
  KegiatanPanitiaItem,
  KegiatanPengawasSlot,
  KegiatanLogRecord,
  PresensiMengajarRecord,
  SesiMengajar
} from './types';
import {
  getStoredSettings,
  saveStoredSettings,
  getLocalMasterData,
  saveLocalMasterData,
  normalizeMasterGuruStaf,
  getLocalLogs,
  getLocalCutiData,
  hasRemoteCutiSheetSupport,
  getLocalSpData,
  hasRemoteSpSheetSupport,
  getLocalKegiatanPanitia,
  getLocalKegiatanJadwal,
  getLocalKegiatanLogs,
  hasRemoteKegiatanSheetSupport,
  fetchRemoteData,
  postSaveSettings,
  postNewLog,
  batchUpsertLogs,
  postBatchAutoAlpa,
  deleteLogEntry,
  postSaveCuti,
  deleteCutiRemote,
  revokeCutiRemote,
  syncCutiRecordsRemote,
  postSaveSp,
  deleteSpRemote,
  postSaveKegiatanPanitia,
  postSaveKegiatanJadwal,
  postSaveKegiatanLog,
  postBatchSaveKegiatanLogs,
  deleteKegiatanLogRemote,
  getLocalMengajarLogs,
  postSaveMengajar,
  deleteMengajarRemote,
  sendWaPersonalRemote,
  registerDeviceRemote,
  resetDeviceBindingRemote,
  WaGatewayStatus,
  sendWaReminderRemote,
  resolveAppPublicUrl
} from './utils/googleAppsScript';
import { getLocalJadwal } from './utils/jadwalEngine';
import { formatDateISO, formatLongDateIndonesian, isSchoolHolidayDate } from './utils/dateUtils';
import { addCalendarDaysISO, buildMissingDailyCutiLogs, enumerateSchoolDatesInRange, isCutiRecordActiveOnDate } from './utils/cutiUtils';
import { computeMissingAutoAlpaLogs } from './utils/autoAlpaUtils';
import { determineTeacherPeran, isTeacherWajibHadir } from './utils/scheduleTimeEvaluator';
import { DEFAULT_ASAS_CONFIG } from './data/officialAsasData';
import {
  computeMissingKegiatanAutoAlpaLogs,
  getDailyKegiatanDuties,
  isKegiatanActiveOnDate,
  isSameKegiatanPerson,
  normalizeKegiatanPersonKey
} from './utils/kegiatanUtils';

import { Header } from './components/Header';
import { ScanPresensiView } from './components/ScanPresensiView';
import { InputPresensi } from './components/InputPresensi';
import { InputMassal } from './components/InputMassal';
import { DashboardView } from './components/DashboardView';
import { RekapRiwayat } from './components/RekapRiwayat';
import { BelumAbsen } from './components/BelumAbsen';
import { AppsScriptSetup } from './components/AppsScriptSetup';
import { MasterDataModal } from './components/MasterDataModal';
import { JadwalPelajaranView } from './components/JadwalPelajaranView';
import { PembinaanSpView } from './components/PembinaanSpView';
import { KegiatanUjianView } from './components/KegiatanUjianView';
import { PresensiMengajarView } from './components/PresensiMengajarView';
import { DiagnostikKoneksi } from './components/DiagnostikKoneksi';
import { AdminPinModal } from './components/AdminPinModal';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('scan_qr');

  // Role & Access state (server-validated: 'admin' | 'kurikulum' | 'none')
  const [userRole, setUserRole] = useState<UserRole>('none');
  const isAdmin = userRole === 'admin';
  const isKurikulum = userRole === 'kurikulum';
  const [adminSessionPin, setAdminSessionPin] = useState<string>('');
  const [isPinModalOpen, setIsPinModalOpen] = useState<boolean>(false);

  // App settings state
  const [settings, setSettings] = useState<AppSettings>(getStoredSettings());

  // Data state
  const [masterList, setMasterList] = useState<MasterGuruStaf[]>(getLocalMasterData());
  const [logs, setLogs] = useState<LogPresensi[]>(getLocalLogs());
  const [cutiList, setCutiList] = useState<DataCutiRecord[]>(getLocalCutiData());
  const [hasRemoteCutiSheet, setHasRemoteCutiSheet] = useState<boolean>(hasRemoteCutiSheetSupport());
  const [spList, setSpList] = useState<DataSpRecord[]>(getLocalSpData());
  const [hasRemoteSpSheet, setHasRemoteSpSheet] = useState<boolean>(hasRemoteSpSheetSupport());
  const [kegiatanPanitia, setKegiatanPanitia] = useState<KegiatanPanitiaItem[]>(getLocalKegiatanPanitia());
  const [kegiatanJadwal, setKegiatanJadwal] = useState<KegiatanPengawasSlot[]>(getLocalKegiatanJadwal());
  const [kegiatanLogs, setKegiatanLogs] = useState<KegiatanLogRecord[]>(getLocalKegiatanLogs());
  const [hasRemoteKegiatanSheet, setHasRemoteKegiatanSheet] = useState<boolean>(hasRemoteKegiatanSheetSupport());
  const [mengajarLogs, setMengajarLogs] = useState<PresensiMengajarRecord[]>(getLocalMengajarLogs());
  const [urlKelasParam, setUrlKelasParam] = useState<string>('');
  const [urlKelasToken, setUrlKelasToken] = useState<string>('');
  const [jadwalList, setJadwalList] = useState<JadwalSlot[]>(getLocalJadwal());
  const [waGatewayStatus, setWaGatewayStatus] = useState<WaGatewayStatus | undefined>(undefined);

  // Deteksi peluncuran langsung dari QR Ruang Kelas (?action=kelas&kelas=VII+A&token=...)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const act = (params.get('action') || '').toLowerCase();
      const kls = (params.get('kelas') || '').trim();
      const tok = (params.get('token') || '').trim();
      if (act === 'kelas' && kls) {
        setUrlKelasParam(kls);
        setUrlKelasToken(tok);
        setActiveTab('mengajar');
      }
    } catch {
      // ignore URL parsing issues
    }
  }, []);

  // Network & UI status
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  // Pre-selected teacher for direct navigation from "Belum Absen" tab
  const [preselectedTeacher, setPreselectedTeacher] = useState<string>('');
  const [preselectedInputMode, setPreselectedInputMode] = useState<'quick' | 'manual' | 'cuti'>('quick');
  const isRunningAutoAlpaRef = useRef<boolean>(false);

  const runAutoAlpaSync = useCallback(
    async (params: {
      master: MasterGuruStaf[];
      currentLogs: LogPresensi[];
      cuti: DataCutiRecord[];
      effectiveSettings: AppSettings;
      jadwal?: JadwalSlot[];
      panitia?: KegiatanPanitiaItem[];
      pengawas?: KegiatanPengawasSlot[];
      currentKegiatanLogs?: KegiatanLogRecord[];
      targetDates?: string[];
      bypassTodayTimeCheck?: boolean;
    }) => {
      const {
        master,
        currentLogs,
        cuti,
        effectiveSettings,
        jadwal,
        panitia,
        pengawas,
        currentKegiatanLogs,
        targetDates,
        bypassTodayTimeCheck
      } = params;
      if (effectiveSettings.autoAlpaEnabled === false) {
        return { success: true, inserted: 0, skipped: 0, message: 'Fitur Auto-Alpa otomatis sedang dinonaktifkan di Pengaturan.' };
      }
      if (isRunningAutoAlpaRef.current || master.length === 0) {
        return { success: true, inserted: 0, skipped: 0, message: 'Sedang memproses atau data master kosong.' };
      }
      isRunningAutoAlpaRef.current = true;
      try {
        const missing = computeMissingAutoAlpaLogs({
          masterList: master,
          existingLogs: currentLogs,
          cutiList: cuti,
          settings: effectiveSettings,
          jadwalList: jadwal,
          targetDates,
          bypassTodayTimeCheck
        });

        const activeKegiatanConfig = effectiveSettings.kegiatanConfig || DEFAULT_ASAS_CONFIG;
        const missingKegiatan = computeMissingKegiatanAutoAlpaLogs({
          config: activeKegiatanConfig,
          panitiaList: panitia || getLocalKegiatanPanitia(),
          pengawasList: pengawas || getLocalKegiatanJadwal(),
          masterList: master,
          existingKegiatanLogs: currentKegiatanLogs || getLocalKegiatanLogs(),
          cutiList: cuti,
          settings: effectiveSettings,
          targetDates,
          bypassTodayTimeCheck
        });

        if (missing.length === 0 && missingKegiatan.length === 0) {
          return { success: true, inserted: 0, skipped: 0, message: 'Semua guru/staf & petugas kegiatan yang melewati batas waktu sudah tercatat.' };
        }

        let totalInserted = 0;
        let totalSkipped = 0;
        const messages: string[] = [];
        let overallSuccess = true;

        if (missing.length > 0) {
          const res = await postBatchAutoAlpa(effectiveSettings.webAppUrl, missing);
          setLogs(getLocalLogs());
          overallSuccess = overallSuccess && res.success;
          totalInserted += res.inserted;
          totalSkipped += res.skipped;
          if (res.message) messages.push(res.message);
        }

        if (missingKegiatan.length > 0) {
          const kegRes = await postBatchSaveKegiatanLogs(effectiveSettings.webAppUrl, missingKegiatan, true);
          setKegiatanLogs(getLocalKegiatanLogs());
          overallSuccess = overallSuccess && kegRes.success;
          totalInserted += kegRes.inserted;
          if (kegRes.message) messages.push(`Kegiatan: ${kegRes.inserted} Auto-Alpa dicatat.`);
        }

        return {
          success: overallSuccess,
          inserted: totalInserted,
          skipped: totalSkipped,
          message: messages.join(' ') || `${totalInserted} catatan Auto-Alpa ditambahkan.`
        };
      } finally {
        isRunningAutoAlpaRef.current = false;
      }
    },
    []
  );

  // Initial data loading & periodic sync
  const loadData = useCallback(async (webAppUrl: string): Promise<{ success: boolean; isConnected: boolean; message: string }> => {
    setIsRefreshing(true);
    const res = await fetchRemoteData(webAppUrl);
    setMasterList(res.master);
    setLogs(res.logs);
    const nextCuti = res.cuti || cutiList;
    if (res.cuti) {
      setCutiList(res.cuti);
    }
    if (res.hasRemoteCutiSheet !== undefined) {
      setHasRemoteCutiSheet(res.hasRemoteCutiSheet);
    }
    if (res.sp) {
      setSpList(res.sp);
    }
    if (res.hasRemoteSpSheet !== undefined) {
      setHasRemoteSpSheet(res.hasRemoteSpSheet);
    }
    const nextPanitia = res.kegiatanPanitia || kegiatanPanitia;
    if (res.kegiatanPanitia) {
      setKegiatanPanitia(res.kegiatanPanitia);
    }
    const nextPengawas = res.kegiatanJadwal || kegiatanJadwal;
    if (res.kegiatanJadwal) {
      setKegiatanJadwal(res.kegiatanJadwal);
    }
    const nextKegiatanLogs = res.kegiatanLogs || kegiatanLogs;
    if (res.kegiatanLogs) {
      setKegiatanLogs(res.kegiatanLogs);
    }
    if (res.hasRemoteKegiatanSheet !== undefined) {
      setHasRemoteKegiatanSheet(res.hasRemoteKegiatanSheet);
    }
    if (res.mengajarLogs) {
      setMengajarLogs(res.mengajarLogs);
    }
    const nextJadwal = res.jadwal || jadwalList;
    if (res.jadwal) {
      setJadwalList(res.jadwal);
    }
    let mergedSettings = settings;
    if (res.settings) {
      mergedSettings = { ...settings, ...res.settings };
      setSettings(mergedSettings);
    }
    if (res.waGatewayStatus) {
      setWaGatewayStatus(res.waGatewayStatus);
    }
    const connected = Boolean(res.success && webAppUrl);
    setIsConnected(connected);
    setIsRefreshing(false);

    // Jalankan evaluasi otomatis Tidak Hadir (Auto-Alpa +90 menit) setelah data segar terbaca
    if (res.success && mergedSettings.autoAlpaEnabled !== false && (!webAppUrl || res.master.length > 0)) {
      await runAutoAlpaSync({
        master: res.master,
        currentLogs: res.logs,
        cuti: nextCuti,
        effectiveSettings: mergedSettings,
        jadwal: nextJadwal,
        panitia: nextPanitia,
        pengawas: nextPengawas,
        currentKegiatanLogs: nextKegiatanLogs
      });
    }

    return {
      success: connected,
      isConnected: connected,
      message: !webAppUrl
        ? 'URL Google Apps Script Web App belum diatur.'
        : (res.message || (connected ? 'Koneksi berhasil! Data berhasil dimuat dari Google Sheets.' : 'Gagal terhubung ke Google Sheets.'))
    };
  }, [runAutoAlpaSync]);

  useEffect(() => {
    loadData(settings.webAppUrl);
  }, [settings.webAppUrl, loadData]);

  // Periodic background check every 5 minutes while app is open
  useEffect(() => {
    if (settings.autoAlpaEnabled === false) return;
    const timer = setInterval(() => {
      runAutoAlpaSync({
        master: masterList,
        currentLogs: logs,
        cuti: cutiList,
        effectiveSettings: settings,
        jadwal: jadwalList,
        panitia: kegiatanPanitia,
        pengawas: kegiatanJadwal,
        currentKegiatanLogs: kegiatanLogs
      });
    }, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [masterList, logs, cutiList, settings, jadwalList, kegiatanPanitia, kegiatanJadwal, kegiatanLogs, runAutoAlpaSync]);

  // Safeguard: Lock unauthorized users strictly to the mobile scan & classroom teaching views
  useEffect(() => {
    if (userRole === 'none' && activeTab !== 'scan_qr' && activeTab !== 'mengajar') {
      setActiveTab('scan_qr');
    } else if (
      userRole === 'kurikulum' &&
      activeTab !== 'scan_qr' &&
      activeTab !== 'mengajar' &&
      activeTab !== 'jadwal' &&
      activeTab !== 'sp_pembinaan' &&
      activeTab !== 'kegiatan'
    ) {
      setActiveTab('jadwal');
    }
  }, [userRole, activeTab]);

  // Handler for saving settings (Syncs to Google Sheets backend)
  const handleSaveSettings = async (
    newSettings: Partial<AppSettings>
  ): Promise<{ success: boolean; syncedToSheet: boolean; message: string }> => {
    saveStoredSettings(newSettings);
    const updated = { ...getStoredSettings(), ...settings, ...newSettings };
    setSettings(updated);
    if (!updated.webAppUrl) {
      setIsConnected(false);
      return {
        success: false,
        syncedToSheet: false,
        message: 'URL Google Apps Script Web App belum diatur. Pengaturan baru tersimpan di browser ini saja.'
      };
    }
    const res = await postSaveSettings(updated.webAppUrl, updated);
    if (res.syncedToSheet) {
      setIsConnected(true);
    }
    return res;
  };

  // Handler for submitting single attendance log (Realtime)
  const handleSaveLog = async (newLog: LogPresensi) => {
    const res = await postNewLog(settings.webAppUrl, newLog);
    setLogs(getLocalLogs());
    if (res.syncedToSheet) {
      setIsConnected(true);
    }
    return res;
  };

  // Handler for submitting batch attendance logs (Mass / Correction)
  const handleBatchSaveLogs = async (logsToSave: LogPresensi[]) => {
    const res = await batchUpsertLogs(settings.webAppUrl, logsToSave);
    setLogs(getLocalLogs());
    return res;
  };

  // Handler for deleting attendance log
  const handleDeleteLog = async (id: string) => {
    await deleteLogEntry(settings.webAppUrl, id);
    setLogs(getLocalLogs());
  };

  // Handler for saving master leave record (Data_Cuti)
  const handleSaveCuti = async (cutiRecord: DataCutiRecord) => {
    const res = await postSaveCuti(settings.webAppUrl, cutiRecord);
    setCutiList(getLocalCutiData());
    if (res.syncedToSheet) {
      setHasRemoteCutiSheet(true);
    }
    return res;
  };

  // Handler for deleting master leave record (and optionally daily Cuti logs)
  const handleDeleteCuti = async (record: DataCutiRecord, alsoDeleteLogs: boolean = true) => {
    const res = await deleteCutiRemote(settings.webAppUrl, record, alsoDeleteLogs);
    setCutiList(getLocalCutiData());
    setLogs(getLocalLogs());
    return res;
  };

  // Handler for revoking / finishing an active Cuti early (when teacher reports back to TU/Admin)
  const handleRevokeCuti = async (record: DataCutiRecord, effectiveReturnDate: string) => {
    const teacher = masterList.find((m) => m.nama.trim().toLowerCase() === record.nama.trim().toLowerCase());
    const newEndDate =
      effectiveReturnDate > record.tanggalMulai
        ? addCalendarDaysISO(effectiveReturnDate, -1)
        : record.tanggalMulai;

    let newJumlahHari = 0;
    if (effectiveReturnDate > record.tanggalMulai) {
      const range = enumerateSchoolDatesInRange(record.tanggalMulai, newEndDate, 180);
      if (range.valid) {
        if (record.cakupan === 'wajib_hadir' && teacher) {
          const wajib = range.schoolDates.filter((d) =>
            isTeacherWajibHadir(teacher, d.hari, jadwalList, settings.guruTanpaJadwalWajibHadir, settings.attendanceRuleOverrides)
          );
          newJumlahHari = wajib.length > 0 ? wajib.length : range.schoolDates.length;
        } else {
          newJumlahHari = range.schoolDates.length;
        }
      }
    }

    const revNote = `Dicabut/Aktif kembali mulai ${formatLongDateIndonesian(effectiveReturnDate)}`;
    const baseCatatan = record.catatan && record.catatan !== '-' ? record.catatan.trim() : '';
    const updatedCatatan = baseCatatan ? `${baseCatatan} • ${revNote}` : revNote;

    const updatedRecord: DataCutiRecord = {
      ...record,
      tanggalSelesai: newEndDate,
      jumlahHariEfektif: newJumlahHari,
      catatan: updatedCatatan,
      statusPengajuan: 'Dicabut'
    };

    const res = await revokeCutiRemote(settings.webAppUrl, {
      originalRecord: record,
      updatedRecord,
      effectiveDate: effectiveReturnDate
    });
    setCutiList(getLocalCutiData());
    setLogs(getLocalLogs());
    return res;
  };

  // Handler for extending an existing Cuti record
  const handleExtendCuti = async (params: {
    record: DataCutiRecord;
    newEndDate: string;
    guruPengganti?: string;
    nomorSurat?: string;
    catatan?: string;
  }) => {
    const { record, newEndDate, guruPengganti, nomorSurat, catatan } = params;
    if (!newEndDate || newEndDate < record.tanggalMulai) {
      return {
        success: false,
        syncedToSheet: false,
        addedLogs: 0,
        message: 'Tanggal selesai perpanjangan tidak boleh lebih awal dari tanggal mulai cuti.'
      };
    }

    const teacher = masterList.find((m) => m.nama.trim().toLowerCase() === record.nama.trim().toLowerCase());
    const range = enumerateSchoolDatesInRange(record.tanggalMulai, newEndDate, 180);
    if (!range.valid) {
      return {
        success: false,
        syncedToSheet: false,
        addedLogs: 0,
        message: range.error || 'Rentang perpanjangan cuti tidak valid.'
      };
    }

    let totalEffectiveDays = range.schoolDates.length;
    if (record.cakupan === 'wajib_hadir' && teacher) {
      const wajib = range.schoolDates.filter((d) =>
        isTeacherWajibHadir(teacher, d.hari, jadwalList, settings.guruTanpaJadwalWajibHadir, settings.attendanceRuleOverrides)
      );
      if (wajib.length > 0) totalEffectiveDays = wajib.length;
    }

    const extNote = `Diperpanjang s/d ${formatLongDateIndonesian(newEndDate)}`;
    const rawCat = catatan !== undefined ? catatan.trim() : (record.catatan && record.catatan !== '-' ? record.catatan.trim() : '');
    const finalCatatan = rawCat
      ? rawCat.includes(extNote)
        ? rawCat
        : `${rawCat} • ${extNote}`
      : extNote;

    const updatedRecord: DataCutiRecord = {
      ...record,
      tanggalSelesai: newEndDate,
      jumlahHariEfektif: totalEffectiveDays,
      guruPengganti: guruPengganti !== undefined ? (guruPengganti.trim() || '-') : record.guruPengganti,
      nomorSurat: nomorSurat !== undefined ? (nomorSurat.trim() || '-') : record.nomorSurat,
      catatan: finalCatatan,
      statusPengajuan: 'Aktif'
    };

    const cutiSaveRes = await postSaveCuti(settings.webAppUrl, updatedRecord);
    const currentLogs = getLocalLogs();
    const missingLogs = buildMissingDailyCutiLogs({
      cutiRecords: [updatedRecord],
      existingLogs: currentLogs,
      masterList,
      threshold: settings.jamMasukThreshold || '07:25',
      jadwalList,
      guruTanpaJadwalWajibHadir: settings.guruTanpaJadwalWajibHadir,
      attendanceRuleOverrides: settings.attendanceRuleOverrides,
      hariLibur: settings.hariLibur
    });

    let addedLogs = 0;
    if (missingLogs.length > 0) {
      const batchRes = await batchUpsertLogs(settings.webAppUrl, missingLogs);
      if (batchRes.success) {
        addedLogs = missingLogs.length;
      }
    }

    setCutiList(getLocalCutiData());
    setLogs(getLocalLogs());

    return {
      success: true,
      syncedToSheet: cutiSaveRes.syncedToSheet,
      addedLogs,
      message: `Cuti ${record.nama} berhasil diperpanjang s/d ${formatLongDateIndonesian(newEndDate)} (${addedLogs} hari tambahan dicatat ke Log_Presensi).`
    };
  };

  // Handler for saving SP / Pembinaan record (Data_SP)
  const handleSaveSp = async (spRecord: DataSpRecord) => {
    const res = await postSaveSp(settings.webAppUrl, spRecord);
    setSpList(getLocalSpData());
    if (res.syncedToSheet) {
      setHasRemoteSpSheet(true);
    }
    return res;
  };

  // Handler for deleting SP / Pembinaan record
  const handleDeleteSp = async (id: string) => {
    const res = await deleteSpRemote(settings.webAppUrl, id);
    setSpList(getLocalSpData());
    return res;
  };

  // Handler for batch syncing all recorded Cuti entries to Data_Cuti AND missing daily rows to Log_Presensi
  const handleSyncAllCuti = async (records: DataCutiRecord[]) => {
    const res = await syncCutiRecordsRemote(settings.webAppUrl, records);
    let logSyncNote = '';
    let logSyncFailed = false;

    const missingDailyLogs = buildMissingDailyCutiLogs({
      cutiRecords: records,
      existingLogs: logs,
      masterList,
      threshold: settings.jamMasukThreshold || '07:25',
      jadwalList,
      guruTanpaJadwalWajibHadir: settings.guruTanpaJadwalWajibHadir,
      attendanceRuleOverrides: settings.attendanceRuleOverrides,
      hariLibur: settings.hariLibur
    });

    if (missingDailyLogs.length > 0 && settings.webAppUrl && res.syncedToSheet) {
      const logRes = await batchUpsertLogs(settings.webAppUrl, missingDailyLogs);
      if (logRes.success) {
        logSyncNote = ` + ${missingDailyLogs.length} catatan harian Cuti ditambahkan ke Log_Presensi.`;
      } else {
        logSyncFailed = true;
        logSyncNote = ` Namun sinkronisasi ke Log_Presensi gagal: ${logRes.message}`;
      }
    } else if (missingDailyLogs.length === 0 && res.syncedToSheet) {
      logSyncNote = ' Semua catatan harian di Log_Presensi sudah lengkap.';
    }

    if (res.syncedToSheet) {
      setHasRemoteCutiSheet(true);
      await loadData(settings.webAppUrl);
    }

    return {
      ...res,
      success: res.success && !logSyncFailed,
      message: `${res.message}${logSyncNote}`.trim()
    };
  };

  // Handler for seeding master data to Google Sheets
  const handleSeedMaster = async () => {
    if (!settings.webAppUrl) {
      return { success: false, message: 'URL Google Apps Script belum diisi.' };
    }
    try {
      const res = await fetch(settings.webAppUrl, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'seedMaster', masterData: masterList })
      });
      const json = await res.json();
      return { success: json.status === 'success', message: json.message || 'Master data ter-upload ke Sheets.' };
    } catch (e: any) {
      return { success: false, message: 'Gagal mengirim data: ' + e.message };
    }
  };

  // Handler for updating master list locally
  const handleUpdateMasterList = (newList: MasterGuruStaf[]) => {
    const normalized = normalizeMasterGuruStaf(newList);
    setMasterList(normalized);
    saveLocalMasterData(normalized);
  };

  // Handlers for Kegiatan / Ujian (Panitia, Jadwal Pengawas, Log Presensi Kegiatan)
  const handleSaveKegiatanPanitia = async (records: KegiatanPanitiaItem[]) => {
    const res = await postSaveKegiatanPanitia(settings.webAppUrl, records);
    setKegiatanPanitia(getLocalKegiatanPanitia());
    if (res.syncedToSheet) {
      setHasRemoteKegiatanSheet(true);
    }
    return res;
  };

  const handleSaveKegiatanJadwal = async (records: KegiatanPengawasSlot[]) => {
    const res = await postSaveKegiatanJadwal(settings.webAppUrl, records);
    setKegiatanJadwal(getLocalKegiatanJadwal());
    if (res.syncedToSheet) {
      setHasRemoteKegiatanSheet(true);
    }
    return res;
  };

  const handleSaveKegiatanLog = async (record: KegiatanLogRecord) => {
    const res = await postSaveKegiatanLog(settings.webAppUrl, record);
    setKegiatanLogs(getLocalKegiatanLogs());
    if (res.syncedToSheet) {
      setHasRemoteKegiatanSheet(true);
    }
    return res;
  };

  const handleBatchSaveKegiatanLogs = async (records: KegiatanLogRecord[]) => {
    const res = await postBatchSaveKegiatanLogs(settings.webAppUrl, records, false);
    setKegiatanLogs(getLocalKegiatanLogs());
    if (res.syncedToSheet) {
      setHasRemoteKegiatanSheet(true);
    }
    return res;
  };

  const handleDeleteKegiatanLog = async (id: string) => {
    const res = await deleteKegiatanLogRemote(settings.webAppUrl, id);
    setKegiatanLogs(getLocalKegiatanLogs());
    return res;
  };

  const handleRunKegiatanAutoAlpa = async (targetDate: string, bypassTimeCheck: boolean = false) => {
    const activeKegiatanConfig = settings.kegiatanConfig || DEFAULT_ASAS_CONFIG;
    const missing = computeMissingKegiatanAutoAlpaLogs({
      config: activeKegiatanConfig,
      panitiaList: kegiatanPanitia,
      pengawasList: kegiatanJadwal,
      masterList,
      existingKegiatanLogs: kegiatanLogs,
      cutiList,
      settings,
      targetDates: [targetDate],
      bypassTodayTimeCheck: bypassTimeCheck
    });
    if (missing.length === 0) {
      return {
        success: true,
        inserted: 0,
        message: 'Tidak ada petugas Panitia/Pengawas yang melewati batas Auto-Alpa pada tanggal ini.'
      };
    }
    const res = await postBatchSaveKegiatanLogs(settings.webAppUrl, missing, true);
    setKegiatanLogs(getLocalKegiatanLogs());
    return {
      success: res.success,
      inserted: res.inserted,
      message: `${res.inserted} petugas tercatat Alpa otomatis (${res.syncedToSheet ? 'tersinkron ke Sheets' : 'tersimpan lokal'}).`
    };
  };

  const activeKegiatanConfig = useMemo(() => {
    return settings.kegiatanConfig || DEFAULT_ASAS_CONFIG;
  }, [settings.kegiatanConfig]);

  const kegiatanActiveToday = useMemo(() => {
    return isKegiatanActiveOnDate(formatDateISO(), activeKegiatanConfig, settings.hariLibur);
  }, [activeKegiatanConfig, settings.hariLibur]);

  // Calculate unmarked count for today
  const unmarkedTodayCount = useMemo(() => {
    const todayISO = formatDateISO();
    if (isSchoolHolidayDate(todayISO, settings.hariLibur)) return 0;

    if (kegiatanActiveToday) {
      const duties = getDailyKegiatanDuties({
        tanggalISO: todayISO,
        config: activeKegiatanConfig,
        panitiaList: kegiatanPanitia,
        pengawasList: kegiatanJadwal,
        masterList,
        hariLibur: settings.hariLibur
      });
      const recordedKegKeys = new Set(
        kegiatanLogs.filter((l) => l.tanggal === todayISO).map((l) => normalizeKegiatanPersonKey(l.nama))
      );
      const activeCuti = cutiList.filter((c) => isCutiRecordActiveOnDate(c, todayISO));
      const belumDuties = duties.filter((d) => {
        if (recordedKegKeys.has(d.personKey)) return false;
        if (activeCuti.some((c) => isSameKegiatanPerson(c.nama, d.nama))) return false;
        return true;
      });
      if (activeKegiatanConfig.modeRegulerSelamaKegiatan !== 'paralel_staf_tetap') {
        return belumDuties.length;
      }
      const dutyNames = new Set(duties.map((d) => d.personKey));
      const recordedNamesToday = new Set(
        logs.filter((l) => l.tanggal === todayISO).map((l) => l.nama.trim().toLowerCase())
      );
      const extraStafCount = masterList.filter((m) => {
        const key = normalizeKegiatanPersonKey(m.nama);
        if (dutyNames.has(key)) return false;
        if (recordedNamesToday.has(m.nama.trim().toLowerCase())) return false;
        if (activeCuti.some((c) => isSameKegiatanPerson(c.nama, m.nama))) return false;
        return determineTeacherPeran(m, jadwalList, undefined, settings.attendanceRuleOverrides) !== 'Guru';
      }).length;
      return belumDuties.length + extraStafCount;
    }

    const recordedNamesToday = new Set(
      logs.filter((l) => l.tanggal === todayISO).map((l) => l.nama.trim().toLowerCase())
    );
    const activeCutiNamesToday = new Set(
      cutiList.filter((c) => isCutiRecordActiveOnDate(c, todayISO)).map((c) => c.nama.trim().toLowerCase())
    );
    return masterList.filter((m) => {
      const n = m.nama.trim().toLowerCase();
      return !recordedNamesToday.has(n) && !activeCutiNamesToday.has(n);
    }).length;
  }, [masterList, logs, cutiList, settings, jadwalList, kegiatanActiveToday, activeKegiatanConfig, kegiatanPanitia, kegiatanJadwal, kegiatanLogs]);

  const handleSelectTeacherFromBelum = (nama: string, mode: 'quick' | 'manual' | 'cuti' = 'quick') => {
    setPreselectedTeacher(nama);
    setPreselectedInputMode(mode);
    setActiveTab('input');
  };

  const handleSendWaReminder = async (
    customMessage?: string,
    forceSend: boolean = false,
    mode?: 'belum_absen' | 'pagi_0600' | 'malam_1900',
    targetDate?: string
  ) => {
    const appPublicUrl = resolveAppPublicUrl(settings.waAppPublicUrl);
    const res = await sendWaReminderRemote(settings.webAppUrl, {
      forceSend,
      customMessage,
      appPublicUrl,
      mode,
      targetDate
    });
    if (res.sent) {
      setWaGatewayStatus((prev) => ({
        ...(prev || { configured: true }),
        configured: true,
        lastSentDate: formatDateISO(),
        lastStatus: res.message
      }));
    }
    return res;
  };

  const handleSaveMengajar = async (record: PresensiMengajarRecord) => {
    const res = await postSaveMengajar(settings.webAppUrl, record);
    setMengajarLogs(getLocalMengajarLogs());
    return res;
  };

  const handleDeleteMengajar = async (id: string) => {
    const res = await deleteMengajarRemote(settings.webAppUrl, id);
    setMengajarLogs(getLocalMengajarLogs());
    return res;
  };

  const handleSendWaPersonal = async (params: {
    forceSend?: boolean;
    tanggal?: string;
    sesi?: SesiMengajar;
  }) => {
    const appPublicUrl = resolveAppPublicUrl(settings.waAppPublicUrl);
    const res = await sendWaPersonalRemote(settings.webAppUrl, {
      ...params,
      appPublicUrl
    });
    if (res.success) {
      setWaGatewayStatus((prev) => ({
        ...(prev || { configured: true }),
        configured: true,
        lastPersonalDate: params.tanggal || formatDateISO(),
        lastPersonalStatus: res.message
      }));
    }
    return res;
  };

  return (
    <div className="min-h-screen bg-slate-100 print:bg-white print:min-h-0 font-sans text-slate-800 flex flex-col selection:bg-[#2F5597] selection:text-white">
      {/* Top Fixed Header */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isConnected={isConnected}
        webAppUrl={settings.webAppUrl}
        unmarkedCount={unmarkedTodayCount}
        isAdmin={isAdmin}
        userRole={userRole}
        kegiatanActive={kegiatanActiveToday}
        onOpenPinModal={() => setIsPinModalOpen(true)}
        onLogoutAdmin={() => {
          setUserRole('none');
          setAdminSessionPin('');
          setActiveTab('scan_qr');
        }}
      />

      {/* Admin / Kurikulum Verification Modal */}
      <AdminPinModal
        isOpen={isPinModalOpen}
        onClose={() => setIsPinModalOpen(false)}
        onSuccess={(role, pin) => {
          setUserRole(role);
          setAdminSessionPin(role === 'admin' && pin ? pin : '');
          setIsPinModalOpen(false);
          if (role === 'kurikulum') {
            setActiveTab('jadwal');
          }
        }}
        webAppUrl={settings.webAppUrl}
        onSaveWebAppUrl={(url) => {
          saveStoredSettings({ webAppUrl: url });
          setSettings((prev) => ({ ...prev, webAppUrl: url }));
        }}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 print:p-0 print:max-w-none print:m-0">
        {/* Tab 0: Scan Barcode / QR Presensi (GPS & Kios) */}
        {activeTab === 'scan_qr' && (
          <ScanPresensiView
            masterList={masterList}
            existingLogs={logs}
            cutiList={cutiList}
            settings={settings}
            isAdmin={isAdmin}
            isConnected={isConnected}
            jadwalList={jadwalList}
            kegiatanPanitia={kegiatanPanitia}
            kegiatanJadwal={kegiatanJadwal}
            kegiatanLogs={kegiatanLogs}
            onSaveLog={handleSaveLog}
            onSaveKegiatanLog={handleSaveKegiatanLog}
            onSaveSettings={handleSaveSettings}
            onOpenPinModal={() => setIsPinModalOpen(true)}
            onRegisterDevice={async (params) => {
              const res = await registerDeviceRemote(settings.webAppUrl, params);
              if (res.success && res.data) {
                setMasterList((prev) => {
                  const updated = prev.map((m) =>
                    m.nama.trim().toLowerCase() === res.data!.nama.trim().toLowerCase()
                      ? {
                          ...m,
                          deviceId: res.data!.deviceId,
                          deviceInfo: res.data!.deviceInfo,
                          deviceRegisteredAt: res.data!.deviceRegisteredAt
                        }
                      : m
                  );
                  saveLocalMasterData(updated);
                  return updated;
                });
              }
              return res;
            }}
          />
        )}

        {/* Tab 1: Realtime Single Input & Leave (Cuti) */}
        {activeTab === 'input' && (
          <InputPresensi
            masterList={masterList}
            existingLogs={logs}
            cutiList={cutiList}
            hasRemoteCutiSheet={hasRemoteCutiSheet}
            threshold={settings.jamMasukThreshold || '07:25'}
            onSubmit={handleSaveLog}
            onBatchSave={handleBatchSaveLogs}
            onSaveCuti={handleSaveCuti}
            onDeleteCuti={handleDeleteCuti}
            onRevokeCuti={handleRevokeCuti}
            onExtendCuti={handleExtendCuti}
            onSyncAllCuti={handleSyncAllCuti}
            onNavigateToSetup={() => setActiveTab('setup')}
            preselectedTeacher={preselectedTeacher}
            initialMode={preselectedInputMode}
            onClearPreselection={() => {
              setPreselectedTeacher('');
              setPreselectedInputMode('quick');
            }}
            settings={settings}
            jadwalList={jadwalList}
          />
        )}

        {/* Tab 2: Mass Batch Input & Daily Correction */}
        {activeTab === 'input_massal' && (
          <InputMassal
            masterList={masterList}
            existingLogs={logs}
            cutiList={cutiList}
            threshold={settings.jamMasukThreshold || '07:25'}
            onBatchSave={handleBatchSaveLogs}
            onRefreshData={() => loadData(settings.webAppUrl)}
            settings={settings}
            jadwalList={jadwalList}
          />
        )}

        {/* Tab 3: Dashboard Grafik Analytics */}
        {activeTab === 'dashboard' && (
          <DashboardView
            logs={logs}
            masterList={masterList}
            settings={settings}
            jadwalList={jadwalList}
          />
        )}

        {/* Tab 3: Rekap & Riwayat */}
        {activeTab === 'rekap' && (
          <RekapRiwayat
            logs={logs}
            masterList={masterList}
            cutiList={cutiList}
            sheetUrl={settings.sheetUrl}
            onRefresh={() => loadData(settings.webAppUrl)}
            onDeleteLog={handleDeleteLog}
            isRefreshing={isRefreshing}
            settings={settings}
            jadwalList={jadwalList}
            onSendWaReminder={(customMessage) => handleSendWaReminder(customMessage, true)}
            waGatewayStatus={waGatewayStatus}
          />
        )}

        {/* Tab 4: Belum Absen */}
        {activeTab === 'belum' && (
          <BelumAbsen
            masterList={masterList}
            logs={logs}
            cutiList={cutiList}
            onSelectTeacherForInput={(nama) => handleSelectTeacherFromBelum(nama, 'quick')}
            onSelectTeacherForCuti={(nama) => handleSelectTeacherFromBelum(nama, 'cuti')}
            onRunAutoAlpa={(targetDate, bypassTime) =>
              runAutoAlpaSync({
                master: masterList,
                currentLogs: logs,
                cuti: cutiList,
                effectiveSettings: settings,
                jadwal: jadwalList,
                panitia: kegiatanPanitia,
                pengawas: kegiatanJadwal,
                currentKegiatanLogs: kegiatanLogs,
                targetDates: [targetDate],
                bypassTodayTimeCheck: bypassTime
              })
            }
            onSendWaReminder={(customMessage) => handleSendWaReminder(customMessage, true)}
            waGatewayStatus={waGatewayStatus}
            settings={settings}
            jadwalList={jadwalList}
            kegiatanPanitia={kegiatanPanitia}
            kegiatanJadwal={kegiatanJadwal}
            kegiatanLogs={kegiatanLogs}
            onNavigateToKegiatan={() => setActiveTab('kegiatan')}
          />
        )}

        {/* Tab 5: Master Guru & Staf */}
        {activeTab === 'master' && (
          <MasterDataModal
            masterList={masterList}
            onUpdateMasterList={handleUpdateMasterList}
            webAppUrl={settings.webAppUrl}
            isAdmin={isAdmin}
            onSeedMaster={handleSeedMaster}
            onReloadRemote={() => loadData(settings.webAppUrl)}
            onResetDevice={async (teacher) => {
              if (!isAdmin || !adminSessionPin) {
                return {
                  success: false,
                  message: 'Sesi PIN Admin tidak aktif. Silakan keluar lalu Login PIN Admin kembali untuk Reset HP.'
                };
              }
              const res = await resetDeviceBindingRemote(settings.webAppUrl, {
                nama: teacher.nama,
                no: teacher.no,
                pin: adminSessionPin
              });
              if (res.success) {
                setMasterList((prev) => {
                  const updated = prev.map((m) =>
                    m.nama.trim().toLowerCase() === teacher.nama.trim().toLowerCase()
                      ? { ...m, deviceId: '', deviceInfo: '', deviceRegisteredAt: '' }
                      : m
                  );
                  saveLocalMasterData(updated);
                  return updated;
                });
              }
              return res;
            }}
          />
        )}

        {/* Tab: Jadwal Pelajaran (16 Kelas) */}
        {activeTab === 'jadwal' && (
          <JadwalPelajaranView
            masterList={masterList}
            jadwalList={jadwalList}
            userRole={userRole}
            webAppUrl={settings.webAppUrl}
            jadwalTahunAjaran={settings.jadwalTahunAjaran}
            jadwalSemester={settings.jadwalSemester}
            onReloadJadwal={() => loadData(settings.webAppUrl)}
          />
        )}

        {/* Tab: Pembinaan Kedisiplinan & Surat Peringatan (SP) */}
        {activeTab === 'sp_pembinaan' && (
          <PembinaanSpView
            masterList={masterList}
            logs={logs}
            spList={spList}
            hasRemoteSpSheet={hasRemoteSpSheet}
            userRole={userRole}
            webAppUrl={settings.webAppUrl}
            onSaveSp={handleSaveSp}
            onDeleteSp={handleDeleteSp}
            onNavigateToSetup={() => setActiveTab('setup')}
          />
        )}

        {/* Tab: Kegiatan / Ujian (Panitia & Pengawas ASAS/ATS) */}
        {activeTab === 'kegiatan' && (isAdmin || isKurikulum) && (
          <KegiatanUjianView
            config={activeKegiatanConfig}
            panitiaList={kegiatanPanitia}
            pengawasList={kegiatanJadwal}
            kegiatanLogs={kegiatanLogs}
            masterList={masterList}
            cutiList={cutiList}
            settings={settings}
            hasRemoteKegiatanSheet={hasRemoteKegiatanSheet}
            isAdmin={isAdmin}
            waGatewayStatus={waGatewayStatus}
            onSaveSettings={handleSaveSettings}
            onSavePanitia={handleSaveKegiatanPanitia}
            onSaveJadwal={handleSaveKegiatanJadwal}
            onSaveLog={handleSaveKegiatanLog}
            onBatchSaveLogs={handleBatchSaveKegiatanLogs}
            onDeleteLog={handleDeleteKegiatanLog}
            onRunKegiatanAutoAlpa={handleRunKegiatanAutoAlpa}
            onSendWaReminder={(customMessage, mode, targetDate) => handleSendWaReminder(customMessage, true, mode, targetDate)}
            onRefreshData={() => loadData(settings.webAppUrl)}
            onNavigateToSetup={() => setActiveTab('setup')}
          />
        )}

        {/* Tab: Presensi Mengajar (Jurnal Kelas 16 Rombel & WA Pribadi) */}
        {activeTab === 'mengajar' && (
          <PresensiMengajarView
            masterList={masterList}
            jadwalList={jadwalList}
            cutiList={cutiList}
            dailyLogs={logs}
            mengajarLogs={mengajarLogs}
            settings={settings}
            userRole={userRole}
            waGatewayStatus={waGatewayStatus}
            initialKelasFromUrl={urlKelasParam}
            initialTokenFromUrl={urlKelasToken}
            onClearUrlKelas={() => {
              setUrlKelasParam('');
              setUrlKelasToken('');
            }}
            onSaveMengajar={handleSaveMengajar}
            onDeleteMengajar={handleDeleteMengajar}
            onSaveSettings={handleSaveSettings}
            onSendWaPersonal={handleSendWaPersonal}
            onRegisterDevice={async (params) => {
              const res = await registerDeviceRemote(settings.webAppUrl, params);
              if (res.success && res.data) {
                setMasterList((prev) => {
                  const updated = prev.map((m) =>
                    m.nama.trim().toLowerCase() === res.data!.nama.trim().toLowerCase()
                      ? {
                          ...m,
                          deviceId: res.data!.deviceId,
                          deviceInfo: res.data!.deviceInfo,
                          deviceRegisteredAt: res.data!.deviceRegisteredAt
                        }
                      : m
                  );
                  saveLocalMasterData(updated);
                  return updated;
                });
              }
              return res;
            }}
            onRefreshData={async () => {
              await loadData(settings.webAppUrl);
            }}
          />
        )}

        {/* Tab 6: Pengaturan Sheets */}
        {activeTab === 'setup' && (
          <AppsScriptSetup
            settings={settings}
            onSaveSettings={handleSaveSettings}
            onTestConnection={async (targetUrl?: string) => {
              const urlToTest = (targetUrl || settings.webAppUrl || '').trim();
              if (urlToTest && urlToTest !== settings.webAppUrl) {
                saveStoredSettings({ webAppUrl: urlToTest });
                setSettings((prev) => ({ ...prev, webAppUrl: urlToTest }));
              }
              return loadData(urlToTest);
            }}
            onSeedMasterData={handleSeedMaster}
            onTestWaReminder={(mode) => handleSendWaReminder(undefined, true, mode)}
            waGatewayStatus={waGatewayStatus}
            masterCount={masterList.length}
            masterList={masterList}
            jadwalList={jadwalList}
          />
        )}

        {/* Tab 7: Diagnostik Koneksi */}
        {activeTab === 'diagnostik' && (
          <DiagnostikKoneksi
            settings={settings}
            onUpdateUrl={(newUrl) => handleSaveSettings({ webAppUrl: newUrl })}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="print:hidden bg-white border-t border-slate-200 py-4 px-6 text-center text-xs text-slate-500 mt-auto">
        <p className="font-semibold text-slate-700">
          Aplikasi Presensi Guru &amp; Staf &mdash; SMP Nurul Abror Al-Robbaniyin
        </p>
        <p className="text-[11px] text-slate-400 mt-0.5">
          Terintegrasi Google Sheets Backend | Jalur Pengawasan &amp; Audit Rekapitulasi Kehadiran Harian
        </p>
      </footer>
    </div>
  );
}
