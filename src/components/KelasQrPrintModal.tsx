import React, { useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { X, Printer, QrCode, ShieldCheck } from 'lucide-react';
import { ALL_ROSTER_CLASSES, KELOMPOK_PUTRA, KELOMPOK_PUTRI } from '../utils/jadwalEngine';
import { DEFAULT_SCHOOL_COORDS, getClassQrUrl } from '../utils/qrAndGeoUtils';

interface KelasQrPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  qrSecret?: string;
  appPublicUrl?: string;
}

export const KelasQrPrintModal: React.FC<KelasQrPrintModalProps> = ({
  isOpen,
  onClose,
  qrSecret,
  appPublicUrl
}) => {
  const [filter, setFilter] = useState<'semua' | 'putra' | 'putri'>('semua');

  const classes = useMemo(() => {
    if (filter === 'putra') return KELOMPOK_PUTRA;
    if (filter === 'putri') return KELOMPOK_PUTRI;
    return ALL_ROSTER_CLASSES;
  }, [filter]);

  if (!isOpen) return null;

  const secret = qrSecret || DEFAULT_SCHOOL_COORDS.secret;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:static print:bg-white print:p-0 print:block">
      <div className="bg-slate-50 rounded-3xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 print:max-h-none print:shadow-none print:border-0 print:rounded-none print:bg-white">
        {/* Modal Header (Hidden on Print) */}
        <div className="print:hidden bg-gradient-to-r from-[#183153] via-[#244275] to-[#2F5597] text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white/15 rounded-xl flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5 text-yellow-300" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold tracking-tight leading-tight">
                Cetak 16 QR Code Ruang Kelas
              </h2>
              <p className="text-xs text-blue-100 mt-0.5">
                SMP Nurul Abror Al-Robbaniyin · Siap cetak A4, gunting &amp; laminasi untuk ditempel di dekat meja guru
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm transition whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>Cetak ({classes.length} QR)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 bg-white/10 hover:bg-white/20 rounded-xl text-white transition"
              title="Tutup"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filter Bar (Hidden on Print) */}
        <div className="print:hidden px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
            {(
              [
                { id: 'semua', label: 'Semua (16 Kelas)' },
                { id: 'putra', label: 'Putra (8)' },
                { id: 'putri', label: 'Putri (8)' }
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-white text-[#183153] shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>QR terkunci token resmi sekolah + validasi GPS saat guru melakukan scan</span>
          </div>
        </div>

        {/* Printable Grid */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 print:overflow-visible print:p-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 print:grid-cols-4 print:gap-3">
            {classes.map((kelas) => {
              const kelompok = KELOMPOK_PUTRA.includes(kelas) ? 'Putra' : 'Putri';
              const qrUrl = getClassQrUrl(kelas, secret, appPublicUrl);
              return (
                <div
                  key={kelas}
                  className="bg-white rounded-2xl border-2 border-dashed border-slate-300 p-4 flex flex-col items-center text-center break-inside-avoid print:rounded-lg print:p-3 print:border-slate-400"
                >
                  <div className="text-[10px] font-bold tracking-wide text-[#2F5597] uppercase">
                    SMP Nurul Abror Al-Robbaniyin
                  </div>
                  <div className="mt-1 text-xl font-black text-[#183153] tracking-tight tabular-nums">
                    Kelas {kelas}
                  </div>
                  <div className="text-[11px] text-slate-500 mb-3">
                    Rombel {kelompok} · Presensi Mengajar
                  </div>

                  <div className="p-2.5 bg-white border border-slate-200 rounded-xl shadow-xs">
                    <QRCodeSVG
                      value={qrUrl}
                      size={148}
                      level="M"
                      includeMargin={false}
                      fgColor="#183153"
                    />
                  </div>

                  <p className="mt-3 text-[10.5px] leading-snug text-slate-600 max-w-[180px]">
                    Scan menggunakan kamera HP atau menu Presensi Kelas saat mulai mengajar
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
