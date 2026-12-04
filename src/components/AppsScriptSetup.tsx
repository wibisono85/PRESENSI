import React, { useEffect, useMemo, useState } from 'react';
import { APPS_SCRIPT_CODE, DEFAULT_APP_PUBLIC_URL, DEFAULT_WEB_APP_URL, DEFAULT_WHATSAPP_GROUP_URL, WaGatewayStatus, installAutoTriggersRemote, resolveAppPublicUrl } from '../utils/googleAppsScript';
import { DEFAULT_SCHOOL_COORDS } from '../utils/qrAndGeoUtils';
import { resolveTeacherAttendanceRule } from '../utils/scheduleTimeEvaluator';
import { formatLongDateIndonesian, normalizeHolidayDates } from '../utils/dateUtils';
import { AppSettings, AttendanceRuleMode, JadwalSlot, MasterGuruStaf } from '../types';
import {
  Settings,
  Link as LinkIcon,
  Copy,
  Check,
  ExternalLink,
  UploadCloud,
  CheckCircle,
  AlertCircle,
  Clock,
  Code2,
  FileSpreadsheet,
  HelpCircle,
  RefreshCw,
  MapPin,
  Sliders,
  ShieldCheck,
  Lock,
  Users,
  Search,
  RotateCcw,
  BellRing,
  Send,
  CalendarOff,
  Plus,
  X,
  Zap
} from 'lucide-react';

interface AppsScriptSetupProps {
  settings: AppSettings;
  onSaveSettings: (newSettings: Partial<AppSettings>) => Promise<{ success: boolean; syncedToSheet: boolean; message: string }>;
  onTestConnection: (targetUrl?: string) => Promise<{ success: boolean; isConnected: boolean; message: string }>;
  onSeedMasterData: () => Promise<{ success: boolean; message: string }>;
  onTestWaReminder?: (mode?: 'belum_absen' | 'pagi_0600' | 'malam_1900') => Promise<{ success: boolean; sent: boolean; message: string }>;
  waGatewayStatus?: WaGatewayStatus;
  masterCount: number;
  masterList?: MasterGuruStaf[];
  jadwalList?: JadwalSlot[];
}

export const AppsScriptSetup: React.FC<AppsScriptSetupProps> = ({
  settings,
  onSaveSettings,
  onTestConnection,
  onSeedMasterData,
  onTestWaReminder,
  waGatewayStatus,
  masterCount,
  masterList = [],
  jadwalList
}) => {
  const [webAppUrl, setWebAppUrl] = useState<string>(settings.webAppUrl);
  const [sheetUrl, setSheetUrl] = useState<string>(settings.sheetUrl);
  const [threshold, setThreshold] = useState<string>(settings.jamMasukThreshold || '07:25');
  const [guruToleransiMenit, setGuruToleransiMenit] = useState<number>(settings.guruToleransiMenit ?? 0);
  const [guruTanpaJadwalWajibHadir, setGuruTanpaJadwalWajibHadir] = useState<boolean>(settings.guruTanpaJadwalWajibHadir ?? false);
  const [attendanceRuleOverrides, setAttendanceRuleOverrides] = useState<Record<string, AttendanceRuleMode>>(
    settings.attendanceRuleOverrides || {}
  );
  const [ruleSearch, setRuleSearch] = useState<string>('');
  const [ruleFilter, setRuleFilter] = useState<'semua' | 'wajib_harian' | 'sesuai_jadwal' | 'ganda' | 'guru_bk'>('semua');

  // School GPS Location state
  const [schoolLatitude, setSchoolLatitude] = useState<string>(
    String(settings.schoolLatitude !== undefined ? settings.schoolLatitude : DEFAULT_SCHOOL_COORDS.latitude)
  );
  const [schoolLongitude, setSchoolLongitude] = useState<string>(
    String(settings.schoolLongitude !== undefined ? settings.schoolLongitude : DEFAULT_SCHOOL_COORDS.longitude)
  );
  const [schoolRadiusMeters, setSchoolRadiusMeters] = useState<number>(
    settings.schoolRadiusMeters || 150
  );
  const [requireLocation, setRequireLocation] = useState<boolean>(
    settings.requireLocation !== false
  );

  // Quota Settings state
  const [quotaPeriode, setQuotaPeriode] = useState<'Bulanan' | 'Semester'>(settings.quotaPeriode || 'Bulanan');
  const [quotaIzin, setQuotaIzin] = useState<number>(settings.quotaIzin ?? 3);
  const [quotaSakit, setQuotaSakit] = useState<number>(settings.quotaSakit ?? 5);
  const [quotaAlpa, setQuotaAlpa] = useState<number>(settings.quotaAlpa ?? 1);
  const [quotaDinasLuar, setQuotaDinasLuar] = useState<number>(settings.quotaDinasLuar ?? 5);
  const [quotaTanggalMulai, setQuotaTanggalMulai] = useState<string>(settings.quotaTanggalMulai || `${new Date().getFullYear()}-07-01`);
  const [whatsappGroupUrl, setWhatsappGroupUrl] = useState<string>(settings.whatsappGroupUrl || DEFAULT_WHATSAPP_GROUP_URL);
  const [waReminderEnabled, setWaReminderEnabled] = useState<boolean>(settings.waReminderEnabled !== false);
  const [waReminderJam, setWaReminderJam] = useState<string>(settings.waReminderJam || '08:30');
  const [waMorningBriefEnabled, setWaMorningBriefEnabled] = useState<boolean>(settings.waMorningBriefEnabled !== false);
  const [waMorningBriefJam, setWaMorningBriefJam] = useState<string>(settings.waMorningBriefJam || '06:00');
  const [waEveningBriefEnabled, setWaEveningBriefEnabled] = useState<boolean>(settings.waEveningBriefEnabled !== false);
  const [waEveningBriefJam, setWaEveningBriefJam] = useState<string>(settings.waEveningBriefJam || '19:00');
  const [waBriefScope, setWaBriefScope] = useState<'kegiatan_dan_reguler' | 'kegiatan_saja'>(
    settings.waBriefScope || 'kegiatan_dan_reguler'
  );
  const [waGatewayProvider, setWaGatewayProvider] = useState<'fonnte' | 'wablas' | 'webhook'>(
    settings.waGatewayProvider || 'fonnte'
  );
  const [waGatewayUrl, setWaGatewayUrl] = useState<string>(settings.waGatewayUrl || '');
  const [waGroupId, setWaGroupId] = useState<string>(settings.waGroupId || '');
  const [waAppPublicUrl, setWaAppPublicUrl] = useState<string>(
    resolveAppPublicUrl(settings.waAppPublicUrl)
  );
  const [isTestingWa, setIsTestingWa] = useState<boolean>(false);
  const [testingWaMode, setTestingWaMode] = useState<'belum_absen' | 'pagi_0600' | 'malam_1900' | null>(null);
  const [waTestResult, setWaTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [isInstallingTriggers, setIsInstallingTriggers] = useState<boolean>(false);

  // Auto-Alpa Settings state
  const [autoAlpaEnabled, setAutoAlpaEnabled] = useState<boolean>(settings.autoAlpaEnabled !== false);
  const [autoAlpaGraceMenit, setAutoAlpaGraceMenit] = useState<number>(settings.autoAlpaGraceMenit ?? 90);
  const [autoAlpaCutoffMode, setAutoAlpaCutoffMode] = useState<'setelah_jam_masuk' | 'batas_akhir_tetap'>(
    settings.autoAlpaCutoffMode || 'setelah_jam_masuk'
  );
  const [autoAlpaBatasAkhirJam, setAutoAlpaBatasAkhirJam] = useState<string>(settings.autoAlpaBatasAkhirJam || '09:00');
  const [autoAlpaMulaiTanggal, setAutoAlpaMulaiTanggal] = useState<string>(
    settings.autoAlpaMulaiTanggal || `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`
  );
  const [hariLibur, setHariLibur] = useState<string[]>(() => normalizeHolidayDates(settings.hariLibur));
  const [newLiburDate, setNewLiburDate] = useState<string>('');

  useEffect(() => {
    setWebAppUrl(settings.webAppUrl);
    setSheetUrl(settings.sheetUrl);
    setThreshold(settings.jamMasukThreshold || '07:25');
    setGuruToleransiMenit(settings.guruToleransiMenit ?? 0);
    setGuruTanpaJadwalWajibHadir(settings.guruTanpaJadwalWajibHadir ?? false);
    setAttendanceRuleOverrides(settings.attendanceRuleOverrides || {});
    setSchoolLatitude(String(settings.schoolLatitude !== undefined ? settings.schoolLatitude : DEFAULT_SCHOOL_COORDS.latitude));
    setSchoolLongitude(String(settings.schoolLongitude !== undefined ? settings.schoolLongitude : DEFAULT_SCHOOL_COORDS.longitude));
    setSchoolRadiusMeters(settings.schoolRadiusMeters || 150);
    setRequireLocation(settings.requireLocation !== false);
    setQuotaPeriode(settings.quotaPeriode || 'Bulanan');
    setQuotaIzin(settings.quotaIzin ?? 3);
    setQuotaSakit(settings.quotaSakit ?? 5);
    setQuotaAlpa(settings.quotaAlpa ?? 1);
    setQuotaDinasLuar(settings.quotaDinasLuar ?? 5);
    setQuotaTanggalMulai(settings.quotaTanggalMulai || `${new Date().getFullYear()}-07-01`);
    setWhatsappGroupUrl(settings.whatsappGroupUrl || DEFAULT_WHATSAPP_GROUP_URL);
    setWaReminderEnabled(settings.waReminderEnabled !== false);
    setWaReminderJam(settings.waReminderJam || '08:30');
    setWaMorningBriefEnabled(settings.waMorningBriefEnabled !== false);
    setWaMorningBriefJam(settings.waMorningBriefJam || '06:00');
    setWaEveningBriefEnabled(settings.waEveningBriefEnabled !== false);
    setWaEveningBriefJam(settings.waEveningBriefJam || '19:00');
    setWaBriefScope(settings.waBriefScope || 'kegiatan_dan_reguler');
    setWaGatewayProvider(settings.waGatewayProvider || 'fonnte');
    setWaGatewayUrl(settings.waGatewayUrl || '');
    setWaGroupId(settings.waGroupId || '');
    setWaAppPublicUrl(resolveAppPublicUrl(settings.waAppPublicUrl));
    setAutoAlpaEnabled(settings.autoAlpaEnabled !== false);
    setAutoAlpaGraceMenit(settings.autoAlpaGraceMenit ?? 90);
    setAutoAlpaCutoffMode(settings.autoAlpaCutoffMode || 'setelah_jam_masuk');
    setAutoAlpaBatasAkhirJam(settings.autoAlpaBatasAkhirJam || '09:00');
    setAutoAlpaMulaiTanggal(
      settings.autoAlpaMulaiTanggal || `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`
    );
    setHariLibur(normalizeHolidayDates(settings.hariLibur));
  }, [settings]);

  const [copied, setCopied] = useState<boolean>(false);
  const [isTesting, setIsTesting] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  const [isSeeding, setIsSeeding] = useState<boolean>(false);
  const [seedResult, setSeedResult] = useState<{ success: boolean; message: string } | null>(null);

  const handleCopyCode = () => {
    navigator.clipboard.writeText(APPS_SCRIPT_CODE);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleResetGpsDefault = () => {
    setSchoolLatitude(String(DEFAULT_SCHOOL_COORDS.latitude));
    setSchoolLongitude(String(DEFAULT_SCHOOL_COORDS.longitude));
    setSchoolRadiusMeters(150);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestResult(null);

    const latStr = String(schoolLatitude).trim().replace(',', '.');
    const lngStr = String(schoolLongitude).trim().replace(',', '.');
    const lat = parseFloat(latStr);
    const lng = parseFloat(lngStr);

    if (isNaN(lat) || lat < -11 || lat > 6) {
      setTestResult({
        success: false,
        message: 'Koordinat Latitude tidak valid! Nilai harus berada di antara -11 dan 6 (contoh: -8.009330).'
      });
      return;
    }

    if (isNaN(lng) || lng < 95 || lng > 141) {
      setTestResult({
        success: false,
        message: 'Koordinat Longitude tidak valid! Nilai harus berada di antara 95 dan 141 (contoh: 114.421731).'
      });
      return;
    }

    try {
      const saveRes = await onSaveSettings({
        webAppUrl: webAppUrl.trim(),
        sheetUrl: sheetUrl.trim(),
        jamMasukThreshold: threshold.trim(),
        guruToleransiMenit: Number(guruToleransiMenit) || 0,
        guruTanpaJadwalWajibHadir: Boolean(guruTanpaJadwalWajibHadir),
        attendanceRuleOverrides,
        schoolLatitude: lat,
        schoolLongitude: lng,
        schoolRadiusMeters,
        requireLocation,
        quotaPeriode,
        quotaIzin: Number(quotaIzin),
        quotaSakit: Number(quotaSakit),
        quotaAlpa: Number(quotaAlpa),
        quotaDinasLuar: Number(quotaDinasLuar),
        quotaTanggalMulai,
        autoAlpaEnabled,
        autoAlpaGraceMenit: Math.max(15, Number(autoAlpaGraceMenit) || 90),
        autoAlpaCutoffMode,
        autoAlpaBatasAkhirJam: autoAlpaBatasAkhirJam.trim() || '09:00',
        autoAlpaMulaiTanggal: autoAlpaMulaiTanggal.trim(),
        hariLibur: normalizeHolidayDates(hariLibur),
        whatsappGroupUrl: whatsappGroupUrl.trim() || DEFAULT_WHATSAPP_GROUP_URL,
        waReminderEnabled,
        waReminderJam: waReminderJam.trim() || '08:30',
        waMorningBriefEnabled,
        waMorningBriefJam: waMorningBriefJam.trim() || '06:00',
        waEveningBriefEnabled,
        waEveningBriefJam: waEveningBriefJam.trim() || '19:00',
        waBriefScope,
        waGatewayProvider,
        waGatewayUrl: waGatewayUrl.trim(),
        waGroupId: waGroupId.trim(),
        waAppPublicUrl: waAppPublicUrl.trim()
      });
      if (saveRes && saveRes.syncedToSheet) {
        setTestResult({
          success: true,
          message: 'Pengaturan, Titik GPS Sekolah, Kebijakan Kehadiran, Kuota, dan Pengingat WA berhasil tersimpan & tersinkronisasi ke Google Sheets!'
        });
      } else {
        setTestResult({
          success: false,
          message: saveRes?.message || 'Pengaturan tersimpan di browser ini saja, tetapi gagal tersinkronisasi ke Google Sheets.'
        });
      }
    } catch (err: any) {
      setTestResult({
        success: false,
        message: 'Gagal menyimpan pengaturan: ' + (err.message || 'Error jaringan')
      });
    }
  };

  const handleTest = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const connRes = await onTestConnection(webAppUrl.trim());
      setTestResult({
        success: connRes.success,
        message: connRes.success
          ? 'Koneksi berhasil! Data berhasil dimuat & Google Apps Script siap digunakan.'
          : (connRes.message || 'Koneksi gagal. Pastikan URL benar dan di-deploy dengan opsi "Execute as: Me" & "Who has access: Anyone (Siapa saja)".')
      });
    } catch (err: any) {
      setTestResult({
        success: false,
        message: 'Koneksi gagal: ' + (err?.message || 'Pastikan URL benar dan di-deploy dengan opsi "Siapa Saja" (Anyone).')
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSeed = async () => {
    setIsSeeding(true);
    setSeedResult(null);
    const res = await onSeedMasterData();
    setSeedResult(res);
    setIsSeeding(false);
  };

  const ruleRows = useMemo(() => {
    return masterList.map((m) => {
      const autoRule = resolveTeacherAttendanceRule(m, jadwalList, undefined, undefined);
      const effectiveRule = resolveTeacherAttendanceRule(m, jadwalList, undefined, attendanceRuleOverrides);
      const normKey = m.nama.trim().toLowerCase();
      let selectedOverride: AttendanceRuleMode | '' = '';
      if (attendanceRuleOverrides[normKey]) {
        selectedOverride = attendanceRuleOverrides[normKey];
      } else {
        for (const [k, v] of Object.entries(attendanceRuleOverrides) as [string, AttendanceRuleMode][]) {
          if (k.trim().toLowerCase() === normKey) {
            selectedOverride = v;
            break;
          }
        }
      }
      return {
        teacher: m,
        normKey,
        autoRule,
        effectiveRule,
        selectedOverride
      };
    });
  }, [masterList, jadwalList, attendanceRuleOverrides]);

  const ruleCounts = useMemo(() => {
    let wajibHarian = 0;
    let sesuaiJadwal = 0;
    let ganda = 0;
    let guruBk = 0;
    for (const r of ruleRows) {
      if (r.effectiveRule.ruleMode === 'wajib_harian') wajibHarian++;
      else if (r.effectiveRule.ruleMode === 'sesuai_jadwal') sesuaiJadwal++;
      else if (r.effectiveRule.ruleMode === 'ganda') ganda++;
      if (r.effectiveRule.isGuruBk) guruBk++;
    }
    return { wajibHarian, sesuaiJadwal, ganda, guruBk };
  }, [ruleRows]);

  const filteredRuleRows = useMemo(() => {
    return ruleRows.filter((r) => {
      if (ruleFilter === 'wajib_harian' && r.effectiveRule.ruleMode !== 'wajib_harian') return false;
      if (ruleFilter === 'sesuai_jadwal' && r.effectiveRule.ruleMode !== 'sesuai_jadwal') return false;
      if (ruleFilter === 'ganda' && r.effectiveRule.ruleMode !== 'ganda') return false;
      if (ruleFilter === 'guru_bk' && !r.effectiveRule.isGuruBk) return false;
      if (ruleSearch.trim()) {
        const q = ruleSearch.trim().toLowerCase();
        return (
          r.teacher.nama.toLowerCase().includes(q) ||
          r.teacher.jabatan.toLowerCase().includes(q) ||
          r.effectiveRule.peran.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [ruleRows, ruleFilter, ruleSearch]);

  const handleOverrideChange = (teacherName: string, mode: AttendanceRuleMode | '') => {
    const key = teacherName.trim().toLowerCase();
    setAttendanceRuleOverrides((prev) => {
      const next: Record<string, AttendanceRuleMode> = {};
      for (const [k, v] of Object.entries(prev) as [string, AttendanceRuleMode][]) {
        if (k.trim().toLowerCase() !== key) {
          next[k] = v;
        }
      }
      if (mode) {
        next[key] = mode;
      }
      return next;
    });
  };

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      {/* Page Title */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-3">
        <div className="w-10 h-10 bg-blue-50 border border-blue-200 rounded-xl flex items-center justify-center text-[#2F5597] shrink-0">
          <Settings className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-xl font-black text-slate-800 tracking-tight">
            Integrasi Google Sheets & Apps Script Backend
          </h2>
          <p className="text-xs text-slate-500">
            Hubungkan aplikasi ini ke Google Sheets sekolah Anda agar semua data tersimpan permanen secara real-time.
          </p>
        </div>
      </div>

      {/* Connection & Configuration Form */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
        <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
          <LinkIcon className="w-4 h-4 text-[#2F5597]" />
          <span>Pengaturan URL & Ambang Jam Masuk</span>
        </h3>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="setting-webapp-url" className="block text-xs font-bold text-slate-700 mb-1">
              URL Google Apps Script Web App <span className="text-rose-500">*</span>
            </label>
            <input
              type="url"
              id="setting-webapp-url"
              placeholder="https://script.google.com/macros/s/AKfycb.../exec"
              value={webAppUrl}
              onChange={(e) => setWebAppUrl(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm font-mono focus:ring-2 focus:ring-[#2F5597]"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Dapatkan URL ini dari menu Deploy &gt; New Deployment &gt; Web App di Google Apps Script Anda.
            </p>
            <div className="mt-2.5 p-3 bg-indigo-50/70 border border-indigo-200 rounded-xl text-[11px] text-indigo-950 space-y-1.5">
              <p className="font-bold">
                URL Google Apps Script resmi sekolah sudah tertanam otomatis di aplikasi:
              </p>
              <p className="leading-relaxed">
                Semua perangkat guru dan halaman <code className="font-mono font-bold bg-indigo-100 px-1 rounded">{DEFAULT_APP_PUBLIC_URL}</code> langsung terhubung ke server sekolah tanpa perlu menempel URL lagi. Pastikan Web App di Google Apps Script selalu di-deploy dengan <strong>Execute as: Me (Saya)</strong> dan <strong>Who has access: Anyone (Siapa saja)</strong>.
              </p>
              {typeof window !== 'undefined' && (
                <div className="pt-1 flex flex-wrap items-center gap-2">
                  {webAppUrl.trim() !== DEFAULT_WEB_APP_URL && (
                    <button
                      type="button"
                      onClick={() => {
                        setWebAppUrl(DEFAULT_WEB_APP_URL);
                        setTestResult({
                          success: true,
                          message: 'URL Web App dikembalikan ke URL default resmi sekolah. Klik "Uji Koneksi Backend" atau "Simpan Pengaturan".'
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold text-[11px] transition cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Pakai URL Default Sekolah</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const cleanBase = resolveAppPublicUrl(waAppPublicUrl);
                      navigator.clipboard.writeText(cleanBase);
                      setTestResult({
                        success: true,
                        message: `Link ringkas HP guru (${cleanBase}) berhasil disalin!`
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-bold text-[11px] transition cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Salin Link Ringkas ({DEFAULT_APP_PUBLIC_URL})</span>
                  </button>
                  {webAppUrl.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        const base = resolveAppPublicUrl(waAppPublicUrl);
                        const normalizedBase = base.endsWith('/') ? base : `${base}/`;
                        const shareUrl = `${normalizedBase}?webAppUrl=${encodeURIComponent(webAppUrl.trim())}`;
                        navigator.clipboard.writeText(shareUrl);
                        setTestResult({
                          success: true,
                          message: 'Tautan cepat HP guru (?webAppUrl=...) berhasil disalin!'
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-indigo-700 hover:bg-indigo-800 text-white rounded-lg font-bold text-[11px] transition cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Salin Link Auto-Sinkron (?webAppUrl=...)</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="setting-sheet-url" className="block text-xs font-bold text-slate-700 mb-1">
                URL Google Sheet (Opsional)
              </label>
              <input
                type="url"
                id="setting-sheet-url"
                placeholder="https://docs.google.com/spreadsheets/d/..."
                value={sheetUrl}
                onChange={(e) => setSheetUrl(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm focus:ring-2 focus:ring-[#2F5597]"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Link spreadsheet langsung.
              </p>
            </div>

            <div>
              <label htmlFor="setting-threshold" className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-[#2F5597]" />
                <span>Batas hadir Staf &amp; Jabatan (default 07:25)</span>
              </label>
              <input
                type="time"
                id="setting-threshold"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm font-bold focus:ring-2 focus:ring-[#2F5597]"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Batas presensi tepat waktu untuk Staf dan Guru dengan tugas struktural/jabatan.
              </p>
            </div>

            <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Keamanan Hak Akses (Script Properties)</span>
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                PIN Admin (<code className="font-mono font-bold bg-amber-100/80 px-1 py-0.5 rounded">PIN_ADMIN</code>) dan PIN Kurikulum (<code className="font-mono font-bold bg-amber-100/80 px-1 py-0.5 rounded">PIN_KURIKULUM</code>) divalidasi langsung oleh server Apps Script. PIN tidak disimpan di browser.
              </p>
            </div>
          </div>

          {/* Aturan Presensi Guru & Jadwal */}
          <div className="p-4 bg-blue-50/60 rounded-xl border border-blue-200 space-y-4">
            <div className="flex items-center gap-2">
              <span className="p-1.5 bg-blue-100 text-blue-800 rounded-lg text-xs font-black">ATURAN GURU</span>
              <h4 className="text-xs sm:text-sm font-bold text-slate-800">
                Toleransi Jam Mengajar &amp; Kewajiban Kehadiran Guru
              </h4>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="setting-guru-toleransi" className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-[#2F5597]" />
                  <span>Toleransi Jam Masuk Guru (Menit)</span>
                </label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  id="setting-guru-toleransi"
                  value={guruToleransiMenit}
                  onChange={(e) => setGuruToleransiMenit(parseInt(e.target.value, 10) || 0)}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs sm:text-sm font-bold focus:ring-2 focus:ring-[#2F5597]"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Batas hadir guru = Jam mulai sesi pertama dikurangi toleransi ini (default: 0 menit).
                </p>
              </div>

              <div className="flex items-start gap-3 p-3 bg-white rounded-xl border border-slate-200">
                <input
                  type="checkbox"
                  id="setting-guru-tanpa-jadwal"
                  checked={guruTanpaJadwalWajibHadir}
                  onChange={(e) => setGuruTanpaJadwalWajibHadir(e.target.checked)}
                  className="mt-1 w-4 h-4 text-[#2F5597] rounded border-slate-300 focus:ring-[#2F5597] cursor-pointer"
                />
                <label htmlFor="setting-guru-tanpa-jadwal" className="text-xs text-slate-700 cursor-pointer">
                  <span className="font-bold block text-slate-900">Guru Tanpa Jadwal Wajib Hadir</span>
                  <span className="text-[11px] text-slate-500 leading-relaxed block mt-0.5">
                    Jika tidak aktif (default), guru yang hari itu tidak mengajar tidak wajib hadir dan tidak dihitung alpa.
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* Pengaturan Wajib Hadir Harian vs Sesuai Jadwal Mengajar per Pegawai */}
          {masterList.length > 0 && (
            <div className="p-4 bg-teal-50/50 rounded-xl border border-teal-200 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2">
                  <Users className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-slate-800">
                      Pengaturan Siapa Wajib Hadir Setiap Hari ({threshold || '07:25'}) vs Sesuai Jadwal
                    </h4>
                    <p className="text-[11px] text-slate-600 leading-relaxed mt-0.5">
                      Guru Mapel otomatis memakai <strong>Sesuai Jadwal Mengajar</strong> (mis. masuk Jam III-IV pkl. 08:30 tidak dianggap terlambat).
                      Staf &amp; Guru BK otomatis <strong>Wajib Hadir Harian ({threshold || '07:25'})</strong>. Ubah per orang di sini bila ada pengecualian, lalu klik <strong>Simpan Pengaturan</strong>.
                    </p>
                  </div>
                </div>
                {Object.keys(attendanceRuleOverrides).length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAttendanceRuleOverrides({})}
                    className="px-2.5 py-1.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold flex items-center gap-1 shrink-0 self-start"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset ke Otomatis</span>
                  </button>
                )}
              </div>

              {/* Filter & Search Bar */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRuleFilter('semua')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      ruleFilter === 'semua'
                        ? 'bg-[#2F5597] text-white border-[#2F5597]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Semua ({ruleRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRuleFilter('sesuai_jadwal')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      ruleFilter === 'sesuai_jadwal'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-50'
                    }`}
                  >
                    Sesuai Jadwal ({ruleCounts.sesuaiJadwal})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRuleFilter('wajib_harian')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      ruleFilter === 'wajib_harian'
                        ? 'bg-slate-700 text-white border-slate-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    Wajib Harian ({ruleCounts.wajibHarian})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRuleFilter('ganda')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      ruleFilter === 'ganda'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-amber-800 border-amber-200 hover:bg-amber-50'
                    }`}
                  >
                    Ganda ({ruleCounts.ganda})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRuleFilter('guru_bk')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                      ruleFilter === 'guru_bk'
                        ? 'bg-teal-600 text-white border-teal-600'
                        : 'bg-white text-teal-800 border-teal-200 hover:bg-teal-50'
                    }`}
                  >
                    Guru BK ({ruleCounts.guruBk})
                  </button>
                </div>

                <div className="relative sm:w-56">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Cari nama / jabatan..."
                    value={ruleSearch}
                    onChange={(e) => setRuleSearch(e.target.value)}
                    className="w-full pl-8 pr-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-[#2F5597]"
                  />
                </div>
              </div>

              {/* Scrollable List */}
              <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {filteredRuleRows.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">
                    Tidak ada pegawai yang cocok dengan filter ini.
                  </div>
                ) : (
                  filteredRuleRows.map(({ teacher, effectiveRule, selectedOverride }, idx) => (
                    <div
                      key={`rule-row-${teacher.no || idx}-${teacher.nama}`}
                      className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/80"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold text-slate-900">{teacher.nama}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold border ${
                              effectiveRule.peran === 'Guru'
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : effectiveRule.peran === 'Guru BK'
                                ? 'bg-teal-50 text-teal-800 border-teal-200'
                                : effectiveRule.peran === 'Guru BK+Mengajar'
                                ? 'bg-purple-50 text-purple-800 border-purple-200'
                                : effectiveRule.peran === 'Guru+Staf'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-slate-100 text-slate-700 border-slate-300'
                            }`}
                          >
                            {effectiveRule.peran}
                          </span>
                          {effectiveRule.isExplicitOverride && (
                            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-blue-100 text-blue-800">
                              Diatur Manual
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {teacher.jabatan} &bull;{' '}
                          <span className="font-semibold text-slate-700">
                            {effectiveRule.ruleMode === 'sesuai_jadwal'
                              ? 'Hadir sesuai jam mengajar pertama hari itu'
                              : effectiveRule.ruleMode === 'wajib_harian'
                              ? `Wajib hadir harian maks. ${threshold || '07:25'} WIB`
                              : `Ganda: wajib harian ${threshold || '07:25'} WIB + jam mengajar`}
                          </span>
                        </div>
                      </div>

                      <select
                        value={selectedOverride}
                        onChange={(e) => handleOverrideChange(teacher.nama, e.target.value as AttendanceRuleMode | '')}
                        className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[11px] font-bold text-slate-800 focus:ring-2 focus:ring-[#2F5597] shrink-0"
                      >
                        <option value="">Otomatis (Ikut Sistem)</option>
                        <option value="sesuai_jadwal">Sesuai Jadwal Mengajar</option>
                        <option value="wajib_harian">Wajib Hadir Setiap Hari ({threshold || '07:25'})</option>
                        <option value="ganda">Ganda (Harian {threshold || '07:25'} + Mengajar)</option>
                      </select>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Auto-Alpa (Pencatatan Otomatis Tidak Hadir +90 Menit) */}
          <div className="p-4 bg-rose-50/50 rounded-xl border border-rose-200 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Clock className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                    Pencatatan Otomatis &ldquo;Tidak Hadir / Alpa&rdquo; (Maks. 90 Menit Setelah Jam Masuk)
                  </h4>
                  <p className="text-[11px] text-slate-600 leading-relaxed mt-0.5">
                    Guru atau staf yang berstatus <strong>Wajib Hadir</strong> (memiliki jadwal mengajar / tugas harian) namun tidak mengisi presensi hingga batas waktu maksimal akan <strong>diisi otomatis sebagai Alpa / Tidak Hadir</strong> oleh sistem (tidak berlaku bagi yang sedang Cuti/Izin/Sakit/Dinas Luar atau tidak ada jadwal).
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 bg-white px-3 py-1.5 rounded-lg border border-rose-200 text-xs font-bold text-slate-800">
                <input
                  type="checkbox"
                  checked={autoAlpaEnabled}
                  onChange={(e) => setAutoAlpaEnabled(e.target.checked)}
                  className="w-4 h-4 text-rose-600 rounded focus:ring-rose-500"
                />
                <span>{autoAlpaEnabled ? 'Aktif' : 'Nonaktif'}</span>
              </label>
            </div>

            {autoAlpaEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white p-3.5 rounded-xl border border-rose-100">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Mode Batas Waktu Otomatis
                  </label>
                  <select
                    value={autoAlpaCutoffMode}
                    onChange={(e) => setAutoAlpaCutoffMode(e.target.value as 'setelah_jam_masuk' | 'batas_akhir_tetap')}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800"
                  >
                    <option value="setelah_jam_masuk">Setelah Jam Masuk Masing-masing (+Menit)</option>
                    <option value="batas_akhir_tetap">Batas Akhir Kedatangan Tetap (WIB)</option>
                  </select>
                </div>

                {autoAlpaCutoffMode === 'setelah_jam_masuk' ? (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Toleransi Maksimal (Menit)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={15}
                        max={240}
                        value={autoAlpaGraceMenit}
                        onChange={(e) => setAutoAlpaGraceMenit(parseInt(e.target.value, 10) || 90)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800 text-center"
                      />
                      <span className="text-xs font-bold text-slate-600 shrink-0">menit</span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 mt-1">
                      Default 90 mnt (mis. {threshold || '07:25'} &rarr; tutup 08:55; Jam 08:30 &rarr; tutup 10:00).
                    </p>
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Jam Batas Akhir Kedatangan
                    </label>
                    <input
                      type="time"
                      value={autoAlpaBatasAkhirJam}
                      onChange={(e) => setAutoAlpaBatasAkhirJam(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800"
                    />
                    <p className="text-[10.5px] text-slate-500 mt-1">
                      Guru yang jam mengajarnya lebih siang tetap diberi jeda +{autoAlpaGraceMenit} mnt dari jadwalnya.
                    </p>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Mulai Berlaku Sejak Tanggal
                  </label>
                  <input
                    type="date"
                    value={autoAlpaMulaiTanggal}
                    onChange={(e) => setAutoAlpaMulaiTanggal(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800"
                  />
                  <p className="text-[10.5px] text-slate-500 mt-1">
                    Hari sekolah sebelum tanggal ini tidak akan diisi otomatis secara surut.
                  </p>
                </div>
              </div>
            )}

            {/* Daftar Hari Libur Sekolah / Tanggal Merah (Selain Jumat) */}
            <div className="bg-white p-3.5 rounded-xl border border-rose-100 space-y-2.5">
              <div className="flex items-start gap-2">
                <CalendarOff className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <h5 className="text-xs font-bold text-slate-800">
                    Daftar Hari Libur Sekolah / Tanggal Merah (Selain Hari Jumat)
                  </h5>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    Hari <strong>Jumat</strong> otomatis libur setiap pekan. Tambahkan tanggal libur nasional, libur semester, atau libur khusus sekolah di sini agar Auto-Alpa dan Pengingat WA <strong>tidak berjalan</strong> pada tanggal tersebut (klik <strong>Simpan Pengaturan</strong> setelah mengubah).
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={newLiburDate}
                  onChange={(e) => setNewLiburDate(e.target.value)}
                  className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800"
                />
                <button
                  type="button"
                  disabled={!newLiburDate}
                  onClick={() => {
                    if (!newLiburDate) return;
                    setHariLibur((prev) => normalizeHolidayDates([...prev, newLiburDate]));
                    setNewLiburDate('');
                  }}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Tanggal Libur</span>
                </button>
              </div>

              {hariLibur.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {hariLibur.map((tgl) => (
                    <span
                      key={tgl}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-[11px] font-bold"
                    >
                      <span>{formatLongDateIndonesian(tgl)}</span>
                      <button
                        type="button"
                        onClick={() => setHariLibur((prev) => prev.filter((d) => d !== tgl))}
                        className="text-rose-500 hover:text-rose-800 cursor-pointer"
                        title="Hapus tanggal libur ini"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400 italic">
                  Belum ada tanggal libur tambahan (saat ini hanya Hari Jumat yang otomatis libur).
                </p>
              )}
            </div>
          </div>

          {/* Quota Settings Section */}
          <div className="pt-4 border-t border-slate-100 space-y-4">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#2F5597]" />
              <h4 className="text-sm font-bold text-slate-800">
                Kuota Kehadiran &amp; Batas Ketidakhadiran Guru/Staf
              </h4>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Jenis Periode Hitung Kuota
                </label>
                <select
                  value={quotaPeriode}
                  onChange={(e) => setQuotaPeriode(e.target.value as 'Bulanan' | 'Semester')}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs sm:text-sm font-bold text-slate-800 focus:ring-2 focus:ring-[#2F5597]"
                >
                  <option value="Bulanan">Bulanan (Reset setiap awal bulan)</option>
                  <option value="Semester">Semesteran (Dihitung sejak awal semester)</option>
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Pilih acuan akumulasi hitungan kuota di Dashboard.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tanggal Mulai Periode Berjalan
                </label>
                <input
                  type="date"
                  value={quotaTanggalMulai}
                  onChange={(e) => setQuotaTanggalMulai(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs sm:text-sm font-bold text-slate-800 focus:ring-2 focus:ring-[#2F5597]"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Sangat penting jika memilih semester (contoh: awal semester 1 Juli).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 bg-blue-50/50 rounded-xl border border-blue-200">
                <label className="block text-xs font-bold text-blue-900 mb-1">
                  Maksimal Izin
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={quotaIzin}
                    onChange={(e) => setQuotaIzin(parseInt(e.target.value) || 0)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 text-center"
                  />
                  <span className="text-xs font-semibold text-slate-600 shrink-0">kali</span>
                </div>
              </div>

              <div className="p-3 bg-indigo-50/50 rounded-xl border border-indigo-200">
                <label className="block text-xs font-bold text-indigo-900 mb-1">
                  Maksimal Sakit
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={quotaSakit}
                    onChange={(e) => setQuotaSakit(parseInt(e.target.value) || 0)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 text-center"
                  />
                  <span className="text-xs font-semibold text-slate-600 shrink-0">kali</span>
                </div>
              </div>

              <div className="p-3 bg-rose-50/50 rounded-xl border border-rose-200">
                <label className="block text-xs font-bold text-rose-900 mb-1">
                  Maksimal Alpa
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={quotaAlpa}
                    onChange={(e) => setQuotaAlpa(parseInt(e.target.value) || 0)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 text-center"
                  />
                  <span className="text-xs font-semibold text-slate-600 shrink-0">kali</span>
                </div>
              </div>

              <div className="p-3 bg-purple-50/50 rounded-xl border border-purple-200">
                <label className="block text-xs font-bold text-purple-900 mb-1">
                  Maksimal Dinas Luar
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={quotaDinasLuar}
                    onChange={(e) => setQuotaDinasLuar(parseInt(e.target.value) || 0)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 text-center"
                  />
                  <span className="text-xs font-semibold text-slate-600 shrink-0">kali</span>
                </div>
              </div>
            </div>

            <div className="p-4 bg-emerald-50/60 rounded-xl border border-emerald-200 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <BellRing className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-emerald-950">
                      Grup WhatsApp Resmi &amp; 3 Jadwal Pengingat Otomatis (19:00 H-1, 06:00 Pagi &amp; 08:30)
                    </h4>
                    <p className="text-[11px] text-emerald-900 leading-relaxed mt-0.5">
                      Sistem otomatis mengirim pengingat <strong>100% tanpa membuka aplikasi</strong> melalui Apps Script + WA Gateway (Fonnte/Wablas/Webhook): jadwal tugas esok hari pukul <strong>19:00</strong>, kesiapan pagi pukul <strong>06:00</strong>, dan rekap belum presensi pukul <strong>08:30 WIB</strong>.
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-emerald-950 mb-1">
                  Link Undangan Grup WhatsApp Resmi Sekolah
                </label>
                <input
                  type="url"
                  value={whatsappGroupUrl}
                  onChange={(e) => setWhatsappGroupUrl(e.target.value)}
                  placeholder={DEFAULT_WHATSAPP_GROUP_URL}
                  className="w-full px-3 py-2 bg-white border border-emerald-300 rounded-lg text-xs font-mono text-slate-800 focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              {/* 3 Jadwal Kirim Harian */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* 1. Malam H-1 (19:00) */}
                <div className="bg-white p-3.5 rounded-xl border border-indigo-200/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-indigo-950">1. Pengingat Malam (H-1)</span>
                    <input
                      type="checkbox"
                      checked={waEveningBriefEnabled}
                      onChange={(e) => setWaEveningBriefEnabled(e.target.checked)}
                      className="w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500 cursor-pointer"
                    />
                  </div>
                  <input
                    type="time"
                    value={waEveningBriefJam}
                    onChange={(e) => setWaEveningBriefJam(e.target.value)}
                    disabled={!waEveningBriefEnabled}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800 disabled:opacity-50"
                  />
                  <p className="text-[10.5px] text-slate-600 leading-relaxed">
                    Default <strong>19:00 WIB</strong>. Mengirim daftar Pengawas/Panitia (atau guru terjadwal mengajar) untuk <strong>esok hari</strong>. Tetap kirim Jumat malam untuk jadwal Sabtu; otomatis libur Kamis malam.
                  </p>
                </div>

                {/* 2. Pagi Hari H (06:00) */}
                <div className="bg-white p-3.5 rounded-xl border border-amber-200/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-amber-950">2. Pengingat Pagi (Hari H)</span>
                    <input
                      type="checkbox"
                      checked={waMorningBriefEnabled}
                      onChange={(e) => setWaMorningBriefEnabled(e.target.checked)}
                      className="w-4 h-4 text-amber-600 rounded focus:ring-amber-500 cursor-pointer"
                    />
                  </div>
                  <input
                    type="time"
                    value={waMorningBriefJam}
                    onChange={(e) => setWaMorningBriefJam(e.target.value)}
                    disabled={!waMorningBriefEnabled}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800 disabled:opacity-50"
                  />
                  <p className="text-[10.5px] text-slate-600 leading-relaxed">
                    Default <strong>06:00 WIB</strong>. Pesan pendukung pagi berisi ringkasan petugas/guru pagi &amp; pengingat scan presensi sebelum batas masuk.
                  </p>
                </div>

                {/* 3. Cek Belum Absen (08:30) */}
                <div className="bg-white p-3.5 rounded-xl border border-emerald-200/80 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-emerald-950">3. Pengingat Belum Absen</span>
                    <input
                      type="checkbox"
                      checked={waReminderEnabled}
                      onChange={(e) => setWaReminderEnabled(e.target.checked)}
                      className="w-4 h-4 text-emerald-600 rounded focus:ring-emerald-500 cursor-pointer"
                    />
                  </div>
                  <input
                    type="time"
                    value={waReminderJam}
                    onChange={(e) => setWaReminderJam(e.target.value)}
                    disabled={!waReminderEnabled}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800 disabled:opacity-50"
                  />
                  <p className="text-[10.5px] text-slate-600 leading-relaxed">
                    Default <strong>08:30 WIB</strong>. Menyebut nama yang belum scan sebelum batas Auto-Alpa otomatis berjalan.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white p-3.5 rounded-xl border border-emerald-200/80">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Cakupan Pengingat 19:00 &amp; 06:00
                  </label>
                  <select
                    value={waBriefScope}
                    onChange={(e) => setWaBriefScope(e.target.value as 'kegiatan_dan_reguler' | 'kegiatan_saja')}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800"
                  >
                    <option value="kegiatan_dan_reguler">Kegiatan Ujian + Hari KBM Reguler (Semester 2)</option>
                    <option value="kegiatan_saja">Hanya Saat Kegiatan / Ujian Aktif (ASAS/ATS)</option>
                  </select>
                  <p className="text-[10.5px] text-slate-500 mt-1">
                    Saat ASAS aktif otomatis memakai jadwal Panitia &amp; Pengawas; di luar ASAS otomatis memakai jadwal mengajar guru.
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Provider WA Gateway (Server)
                  </label>
                  <select
                    value={waGatewayProvider}
                    onChange={(e) => setWaGatewayProvider(e.target.value as 'fonnte' | 'wablas' | 'webhook')}
                    className="w-full px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-800"
                  >
                    <option value="fonnte">Fonnte (api.fonnte.com)</option>
                    <option value="wablas">Wablas (isGroup API)</option>
                    <option value="webhook">Custom Webhook (n8n / Make / Bot)</option>
                  </select>
                  <p className="text-[10.5px] text-slate-500 mt-1">
                    Token API disimpan aman di Script Properties Apps Script (<code className="bg-slate-100 px-1 rounded">WA_GATEWAY_TOKEN</code>).
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    ID Grup WA Tujuan (<code className="font-mono">...@g.us</code>)
                  </label>
                  <input
                    type="text"
                    value={waGroupId}
                    onChange={(e) => setWaGroupId(e.target.value)}
                    placeholder="Contoh: 120363123456789@g.us"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono text-slate-800"
                  />
                  <p className="text-[10.5px] text-slate-500 mt-1">
                    Didapat dari menu Daftar Grup di dashboard Fonnte / Wablas.
                  </p>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    URL Endpoint Gateway {waGatewayProvider === 'fonnte' ? '(Opsional, bawaan: https://api.fonnte.com/send)' : '(Wajib untuk Wablas / Webhook)'}
                  </label>
                  <input
                    type="url"
                    value={waGatewayUrl}
                    onChange={(e) => setWaGatewayUrl(e.target.value)}
                    placeholder={
                      waGatewayProvider === 'fonnte'
                        ? 'https://api.fonnte.com/send'
                        : waGatewayProvider === 'wablas'
                        ? 'https://pati.wablas.com/api/send-message'
                        : 'https://hook.domainanda.com/wa-presensi'
                    }
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Link Aplikasi dalam Pesan WA
                  </label>
                  <input
                    type="url"
                    value={waAppPublicUrl}
                    onChange={(e) => setWaAppPublicUrl(e.target.value)}
                    placeholder={DEFAULT_APP_PUBLIC_URL}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono text-slate-800"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-3 bg-white/90 p-3.5 rounded-xl border border-emerald-200 text-[11px]">
                <div className="space-y-1 text-slate-700">
                  <div>
                    Status Gateway Server:{' '}
                    <strong className={waGatewayStatus?.configured ? 'text-emerald-700' : 'text-amber-700'}>
                      {waGatewayStatus?.configured
                        ? `Terhubung (${(waGatewayStatus.provider || waGatewayProvider).toUpperCase()})`
                        : 'Belum Lengkap — Tambahkan WA_GATEWAY_TOKEN di Script Properties Apps Script'}
                    </strong>
                  </div>
                  <div>
                    Jadwal Otomatis (Trigger Apps Script):{' '}
                    {waGatewayStatus?.waTriggerInstalled === true ? (
                      <strong className="text-emerald-700">Aktif (Terpasang di Google Apps Script)</strong>
                    ) : waGatewayStatus?.waTriggerInstalled === false ? (
                      <strong className="text-rose-700">
                        BELUM AKTIF — Klik tombol &ldquo;Aktifkan Trigger Otomatis&rdquo; atau jalankan pasangkanSemuaTriggerOtomatis di Apps Script
                      </strong>
                    ) : (
                      <strong className="text-amber-700">
                        Belum Terverifikasi (Perbarui Code.gs &amp; pastikan Scope ScriptApp aktif)
                      </strong>
                    )}
                  </div>
                  {waGatewayStatus?.lastAutoDebug && (
                    <div className="text-[10.5px] text-slate-600">
                      Log Trigger Otomatis: <span className="font-mono">{waGatewayStatus.lastAutoDebug}</span>
                    </div>
                  )}
                  {waGatewayStatus?.lastEveningStatus && (
                    <div className="text-[10.5px] text-indigo-700">
                      Slot Malam 19:00: {waGatewayStatus.lastEveningStatus}
                    </div>
                  )}
                  {waGatewayStatus?.lastMorningStatus && (
                    <div className="text-[10.5px] text-amber-700">
                      Slot Pagi 06:00: {waGatewayStatus.lastMorningStatus}
                    </div>
                  )}
                  {waGatewayStatus?.lastStatus && (
                    <div className="text-[10.5px] text-slate-500">
                      Riwayat terakhir ({waGatewayStatus.lastSentDate || '-'}): {waGatewayStatus.lastStatus}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {webAppUrl.trim() && (
                    <button
                      type="button"
                      disabled={isInstallingTriggers}
                      onClick={async () => {
                        setIsInstallingTriggers(true);
                        setWaTestResult(null);
                        try {
                          const res = await installAutoTriggersRemote(webAppUrl.trim());
                          setWaTestResult({ success: res.success, message: res.message });
                          if (res.success) {
                            await onTestConnection(webAppUrl.trim());
                          }
                        } finally {
                          setIsInstallingTriggers(false);
                        }
                      }}
                      className="px-3 py-2 bg-[#2F5597] hover:bg-[#234278] disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>{isInstallingTriggers ? 'Memasang Trigger...' : 'Aktifkan Trigger Otomatis'}</span>
                    </button>
                  )}

                  {onTestWaReminder && (
                    <>
                      <button
                        type="button"
                        disabled={isTestingWa}
                        onClick={async () => {
                          setIsTestingWa(true);
                          setTestingWaMode('malam_1900');
                          setWaTestResult(null);
                          try {
                            const res = await onTestWaReminder('malam_1900');
                            setWaTestResult({ success: res.success && res.sent, message: res.message });
                          } finally {
                            setIsTestingWa(false);
                            setTestingWaMode(null);
                          }
                        }}
                        className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{isTestingWa && testingWaMode === 'malam_1900' ? 'Mengirim...' : 'Uji Malam H-1 (19:00)'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isTestingWa}
                        onClick={async () => {
                          setIsTestingWa(true);
                          setTestingWaMode('pagi_0600');
                          setWaTestResult(null);
                          try {
                            const res = await onTestWaReminder('pagi_0600');
                            setWaTestResult({ success: res.success && res.sent, message: res.message });
                          } finally {
                            setIsTestingWa(false);
                            setTestingWaMode(null);
                          }
                        }}
                        className="px-3 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{isTestingWa && testingWaMode === 'pagi_0600' ? 'Mengirim...' : 'Uji Pagi (06:00)'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isTestingWa}
                        onClick={async () => {
                          setIsTestingWa(true);
                          setTestingWaMode('belum_absen');
                          setWaTestResult(null);
                          try {
                            const res = await onTestWaReminder('belum_absen');
                            setWaTestResult({ success: res.success && res.sent, message: res.message });
                          } finally {
                            setIsTestingWa(false);
                            setTestingWaMode(null);
                          }
                        }}
                        className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{isTestingWa && testingWaMode === 'belum_absen' ? 'Mengirim...' : 'Uji Belum Absen (08:30)'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {waTestResult && (
                <div
                  className={`p-2.5 rounded-xl text-xs font-semibold border ${
                    waTestResult.success
                      ? 'bg-white border-emerald-300 text-emerald-900'
                      : 'bg-amber-50 border-amber-300 text-amber-950'
                  }`}
                >
                  {waTestResult.message}
                </div>
              )}
            </div>
          </div>

          {/* School GPS Coordinates & Geofencing Section */}
          <div className="pt-4 border-t border-slate-100 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-emerald-600" />
                <h4 className="text-sm font-bold text-slate-800">
                  Titik Koordinat GPS &amp; Radius Sekolah
                </h4>
              </div>
              <button
                type="button"
                onClick={handleResetGpsDefault}
                className="text-xs text-emerald-700 hover:text-emerald-900 font-bold bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 rounded-lg border border-emerald-200 transition"
              >
                Reset ke Titik Resmi SMP
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Latitude Sekolah:
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={schoolLatitude}
                  onChange={(e) => setSchoolLatitude(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800"
                />
                <span className="text-[10.5px] text-slate-500">Resmi: -8.009330 (Minus)</span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Longitude Sekolah:
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={schoolLongitude}
                  onChange={(e) => setSchoolLongitude(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800"
                />
                <span className="text-[10.5px] text-slate-500">Resmi: 114.421731</span>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Radius Toleransi:
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={20}
                    max={1000}
                    value={schoolRadiusMeters}
                    onChange={(e) => setSchoolRadiusMeters(parseInt(e.target.value) || 100)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 text-center"
                  />
                  <span className="text-xs font-bold text-slate-600 shrink-0">meter</span>
                </div>
                <span className="text-[10.5px] text-slate-500">Bawaan: 150 meter</span>
              </div>
            </div>

            {parseFloat(String(schoolLatitude).replace(',', '.')) > 0 && (
              <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-900 font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Peringatan: Nilai Latitude positif (+{schoolLatitude}). Wilayah Jawa Timur harus bertanda minus (-8.009330).</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 bg-blue-50/60 p-3 rounded-xl border border-blue-200">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireLocation}
                  onChange={(e) => setRequireLocation(e.target.checked)}
                  className="w-4 h-4 text-blue-600 rounded focus:ring-blue-500"
                />
                <div className="text-xs">
                  <span className="font-bold text-slate-800 block">Wajibkan Validasi Jarak GPS (Geofencing)</span>
                  <span className="text-[11px] text-slate-500">Jika dimatikan, guru bisa presensi tanpa dibatasi jarak koordinat.</span>
                </div>
              </label>

              <a
                href={`https://maps.google.com/?q=${schoolLatitude},${schoolLongitude}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-blue-700 hover:text-blue-900 font-bold flex items-center gap-1 bg-white px-3 py-1.5 rounded-lg border border-blue-300 shadow-2xs"
              >
                <span>Buka Titik di Google Maps</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={handleTest}
              disabled={isTesting}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl flex items-center gap-2 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isTesting ? 'animate-spin' : ''}`} />
              <span>{isTesting ? 'Menguji...' : 'Uji Koneksi Backend'}</span>
            </button>

            <button
              type="submit"
              className="px-5 py-2.5 bg-[#2F5597] hover:bg-[#234278] text-white text-xs font-bold rounded-xl transition-colors shadow-sm"
            >
              Simpan Pengaturan
            </button>
          </div>
        </form>

        {testResult && (
          <div
            className={`p-3.5 rounded-xl text-xs font-medium flex items-center gap-2 ${
              testResult.success
                ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                : 'bg-rose-50 text-rose-900 border border-rose-200'
            }`}
          >
            {testResult.success ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{testResult.message}</span>
          </div>
        )}
      </div>

      {/* Auto Seed Master Data Card */}
      {webAppUrl && (
        <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <UploadCloud className="w-4 h-4 text-[#2F5597]" />
                <span>Upload Master Data Guru ke Google Sheet</span>
              </h4>
              <p className="text-xs text-slate-600 mt-1">
                Kirim data roster {masterCount} guru/staf SMP Nurul Abror Al-Robbaniyin saat ini langsung ke sheet{' '}
                <code className="bg-white px-1.5 py-0.5 rounded border border-slate-200 font-mono text-[11px]">Master_Guru_Staf</code>{' '}
                di Google Sheets Anda.
              </p>
            </div>
            <button
              onClick={handleSeed}
              disabled={isSeeding}
              className="px-4 py-2 bg-[#2F5597] hover:bg-[#234278] text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shrink-0 disabled:opacity-50"
            >
              <UploadCloud className={`w-3.5 h-3.5 ${isSeeding ? 'animate-bounce' : ''}`} />
              <span>{isSeeding ? 'Mengirim...' : 'Upload Data Master'}</span>
            </button>
          </div>

          {seedResult && (
            <div className="p-3 bg-white rounded-xl border border-blue-200 text-xs font-semibold text-slate-800">
              {seedResult.message}
            </div>
          )}
        </div>
      )}

      {/* Apps Script Code Generator */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
              <Code2 className="w-4 h-4 text-[#2F5597]" />
              <span>Kode Backend Apps Script (Code.gs)</span>
            </h3>
            <p className="text-xs text-slate-500">
              Salin kode di bawah ini lalu tempel di Google Apps Script editor. Jika skrip sudah pernah dipasang, wajib salin ulang dan deploy ulang (<strong>Deploy &gt; Manage deployments &gt; Edit &gt; New version</strong>).
            </p>
          </div>

          <button
            onClick={handleCopyCode}
            className={`px-4 py-2 text-xs font-bold rounded-xl flex items-center gap-2 transition-all shrink-0 ${
              copied
                ? 'bg-emerald-600 text-white'
                : 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-sm'
            }`}
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Kode Tersalin!' : 'Salin Kode Code.gs'}</span>
          </button>
        </div>

        <div className="bg-slate-900 text-slate-100 rounded-xl p-4 overflow-x-auto text-xs font-mono max-h-72 border border-slate-800">
          <pre>{APPS_SCRIPT_CODE}</pre>
        </div>
      </div>

      {/* Step-by-Step Setup Instructions */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-6">
        <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-[#2F5597]" />
          <span>Panduan Langkah-Langkah Setup dari Nol</span>
        </h3>

        <div className="space-y-4 text-xs sm:text-sm text-slate-700">
          <div className="flex items-start gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
            <span className="w-6 h-6 rounded-full bg-[#2F5597] text-white font-bold flex items-center justify-center shrink-0 text-xs">
              1
            </span>
            <div>
              <div className="font-bold text-slate-900">Buat Google Spreadsheet Baru</div>
              <p className="text-slate-600 mt-0.5">
                Buka Google Drive (<a href="https://drive.google.com" target="_blank" rel="noreferrer" className="text-[#2F5597] underline">drive.google.com</a>), buat Spreadsheet baru dan beri nama <span className="font-semibold">"Presensi SMP Nurul Abror"</span>.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
            <span className="w-6 h-6 rounded-full bg-[#2F5597] text-white font-bold flex items-center justify-center shrink-0 text-xs">
              2
            </span>
            <div>
              <div className="font-bold text-slate-900">Buka Apps Script Editor</div>
              <p className="text-slate-600 mt-0.5">
                Di Google Sheet tersebut, klik menu atas: <span className="font-semibold">Ekstensi (Extensions) &gt; Apps Script</span>.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
            <span className="w-6 h-6 rounded-full bg-[#2F5597] text-white font-bold flex items-center justify-center shrink-0 text-xs">
              3
            </span>
            <div>
              <div className="font-bold text-slate-900">Tempel Kode Code.gs</div>
              <p className="text-slate-600 mt-0.5">
                Hapus seluruh isi file <code className="bg-slate-200 px-1 rounded">Code.gs</code>, lalu tempel kode yang sudah disalin dari tombol hijau di atas. Klik ikon <span className="font-semibold">Simpan (Disket)</span>.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
            <span className="w-6 h-6 rounded-full bg-[#2F5597] text-white font-bold flex items-center justify-center shrink-0 text-xs">
              4
            </span>
            <div>
              <div className="font-bold text-slate-900">Deploy sebagai Web App</div>
              <p className="text-slate-600 mt-0.5">
                Klik tombol <span className="font-semibold bg-blue-100 text-[#2F5597] px-2 py-0.5 rounded">Terapkan (Deploy)</span> kanan atas &gt; <span className="font-semibold">Penerapan baru (New Deployment)</span>.
              </p>
              <ul className="list-disc list-inside mt-1 space-y-0.5 text-slate-600">
                <li>Pilih jenis penerapan: <span className="font-bold text-slate-900">Aplikasi Web (Web App)</span></li>
                <li>Jalankan sebagai: <span className="font-bold text-slate-900">Saya (Me / email anda)</span></li>
                <li>Siapa yang memiliki akses: <span className="font-bold text-emerald-700">Siapa saja (Anyone)</span> &larr; <span className="italic">PENTING agar tidak butuh login!</span></li>
              </ul>
              <div className="mt-2.5 p-2.5 bg-amber-50 border border-amber-300 rounded-lg text-xs text-amber-900 leading-relaxed space-y-1">
                <p>
                  <strong>⚠️ Update Skrip yang Sudah Ada:</strong> Jika Anda memperbarui skrip yang sudah terpasang sebelumnya, wajib salin ulang kode di atas dan lakukan deploy ulang: <strong>Deploy &gt; Manage deployments &gt; Edit (ikon pensil) &gt; Versi: New version &gt; Deploy</strong> agar tab baru (<code className="font-mono font-bold">Data_Cuti</code>, <code className="font-mono font-bold">Data_SP</code>) dan pencatatan Auto-Alpa aktif optimal.
                </p>
                <p>
                  <strong>⏱️ Trigger Otomatis 24 Jam di Google Sheets:</strong> Di editor Apps Script, jalankan fungsi <code className="font-mono font-bold bg-amber-100 px-1 rounded">pasangTriggerAutoAlpaOtomatis</code> (1 kali) untuk pencatatan Tidak Hadir (+90 mnt), dan jalankan fungsi <code className="font-mono font-bold bg-emerald-100 text-emerald-900 px-1 rounded">pasangTriggerPengingatWa0830</code> (1 kali) agar sistem otomatis mengirim pengingat ke Grup WA setiap pukul <strong>08:30 WIB</strong> meski aplikasi web tidak dibuka.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
            <span className="w-6 h-6 rounded-full bg-[#2F5597] text-white font-bold flex items-center justify-center shrink-0 text-xs">
              5
            </span>
            <div>
              <div className="font-bold text-slate-900">Atur PIN Server &amp; Token WA Gateway di Script Properties</div>
              <p className="text-slate-600 mt-0.5 leading-relaxed">
                Di editor Apps Script, klik ikon <span className="font-semibold">Gerigi (Project Settings / Setelan Proyek)</span> di menu sisi kiri. Gulir ke bagian bawah ke tabel <span className="font-semibold">Script Properties (Properti Skrip)</span>, klik <span className="font-semibold">"Add script property"</span> dan masukkan:
              </p>
              <ul className="list-disc list-inside mt-1.5 space-y-1 text-slate-700 font-mono text-xs">
                <li><span className="font-bold text-[#2F5597]">PIN_ADMIN</span> : PIN rahasia Admin (contoh: <code>1234</code>)</li>
                <li><span className="font-bold text-[#2F5597]">PIN_KURIKULUM</span> : PIN rahasia Kurikulum (contoh: <code>5678</code>)</li>
                <li><span className="font-bold text-emerald-700">WA_GATEWAY_TOKEN</span> : <em>(Opsional untuk kirim otomatis 08:30 WIB)</em> Token API dari Fonnte / Wablas / Webhook</li>
                <li><span className="font-bold text-emerald-700">WA_GROUP_ID</span> : <em>(Boleh diisi di form atas atau di sini)</em> ID Grup WA (mis. <code>120363xxx@g.us</code>)</li>
              </ul>
              <p className="text-slate-600 mt-1 text-[11px]">
                Lalu klik <strong>Save script properties</strong>. PIN dan Token WA aman di server Google dan tidak pernah disimpan di browser atau GitHub.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
            <span className="w-6 h-6 rounded-full bg-[#2F5597] text-white font-bold flex items-center justify-center shrink-0 text-xs">
              6
            </span>
            <div>
              <div className="font-bold text-slate-900">Salin URL &amp; Tempel di Aplikasi</div>
              <p className="text-slate-600 mt-0.5">
                Berikan izin akses (Authorize) saat diminta Google. Setelah selesai, salin <span className="font-semibold">URL Aplikasi Web</span> yang berakhiran <code className="bg-slate-200 px-1 rounded">/exec</code> dan tempelkan ke kolom URL di bagian atas halaman ini.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
