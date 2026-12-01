import { HariSekolah, KegiatanConfig, KegiatanPanitiaItem, KegiatanPengawasSlot } from '../types';

export const DEFAULT_ASAS_CONFIG: KegiatanConfig = {
  id: 'ASAS-GANJIL-2026',
  namaKegiatan: 'Asesmen Sumatif Akhir Semester (ASAS) Ganjil',
  aktif: true,
  tanggalMulai: '2026-12-05',
  tanggalSelesai: '2026-12-10',
  jamHadirPanitia: '07:00',
  jamHadirPengawas: '07:20',
  modeJamPengawas: 'tetap_pagi',
  modeRegulerSelamaKegiatan: 'ganti_jadwal_kegiatan',
  graceMenitAutoAlpa: 90
};

export const OFFICIAL_ASAS_PANITIA: KegiatanPanitiaItem[] = [
  {
    id: 'PAN-01',
    jabatanPanitia: 'Penanggung Jawab',
    nama: 'Halik, S.Pd',
    uraianTugas: 'Memberi arahan dan pengesahan kebijakan SAS (Kepala Sekolah)',
    aktif: true
  },
  {
    id: 'PAN-02',
    jabatanPanitia: 'Koordinator',
    nama: 'Ahmad Erfan, S.Pd',
    uraianTugas: 'Mengoordinasikan seluruh kegiatan panitia',
    aktif: true
  },
  {
    id: 'PAN-03',
    jabatanPanitia: 'Ketua',
    nama: 'Syaiful Anam, S.Pd',
    uraianTugas: 'Memimpin pelaksanaan, membagikan kartu dan jadwal, mengatur ujian susulan, mencetak rapor, dan melapor kepada Penanggung Jawab',
    aktif: true
  },
  {
    id: 'PAN-04',
    jabatanPanitia: 'Sekretaris',
    nama: 'Muhamad Mustafa Wibisono',
    uraianTugas: 'Mengumpulkan, mengedit, dan menggandakan soal; menyusun jadwal ujian; surat-menyurat dan notulen',
    aktif: true
  },
  {
    id: 'PAN-05',
    jabatanPanitia: 'Bendahara',
    nama: 'Basrawi, S.Pd',
    uraianTugas: 'Mengelola anggaran dan laporan keuangan',
    aktif: true
  },
  {
    id: 'PAN-06',
    jabatanPanitia: 'Anggota',
    nama: 'Siti Hafifah, S.Pd',
    uraianTugas: 'Membantu pengumpulan, editing, penggandaan, dan pengesetan soal; pembagian kartu; ujian susulan',
    aktif: true
  },
  {
    id: 'PAN-07',
    jabatanPanitia: 'Anggota',
    nama: 'Hos Saimah, S.Pd',
    uraianTugas: 'Membantu pengumpulan, editing, penggandaan, dan pengesetan soal; pembagian kartu; ujian susulan',
    aktif: true
  },
  {
    id: 'PAN-08',
    jabatanPanitia: 'Anggota',
    nama: 'Sugiyanto, Md.',
    uraianTugas: 'Membantu pengumpulan, sarana dan prasarana, dan pengesetan soal; ujian susulan',
    aktif: true
  },
  {
    id: 'PAN-09',
    jabatanPanitia: 'Anggota',
    nama: 'Ridwan Rohman',
    uraianTugas: 'Membantu pengumpulan, editing, penggandaan, dan pengesetan soal; pembagian kartu; ujian susulan',
    aktif: true
  },
  {
    id: 'PAN-10',
    jabatanPanitia: 'Tenaga Pembantu Umum',
    nama: 'Abdullah, S.Pd',
    uraianTugas: 'Membantu kelancaran logistik, kesiapan ruang ujian, dan operasional umum selama pelaksanaan ASAS',
    aktif: true
  }
];

interface RawAsasDaySession {
  hari: HariSekolah;
  tanggal: string;
  jamKe: number;
  mataPelajaran: string;
  waktuMulai: string;
  waktuSelesai: string;
  ruangPengawas: string[]; // Index 0 = Ruang 1 ... Index 15 = Ruang 16
}

const RAW_ASAS_SESSIONS: RawAsasDaySession[] = [
  // SABTU, 05/12/2026
  {
    hari: 'Sabtu',
    tanggal: '2026-12-05',
    jamKe: 1,
    mataPelajaran: 'BAHASA INDONESIA',
    waktuMulai: '07:30',
    waktuSelesai: '09:00',
    ruangPengawas: [
      'MUHTADI, S.Pd.I',
      'SULAIMAN, S.Pd',
      'SYAIFUL AMIR, S.Pd',
      'HARIYANTO, S.Pd',
      'AL MUKARROM',
      'AHMAD ZAINI, S.Pd.I',
      'AINUR ROFIQI, S.Pd',
      'AHMAD ZAKI, S.Kom',
      'WIWIN DWI MUSTIKA, S.Pd',
      'RUPIYATI, S.Pd',
      'ULFAH AL-ALUF, S.Pd.I',
      'ANISATUT TOYYIBAH',
      'FARIQOH AHMAD, S.Pd',
      "SYARIFATUN NISA', S.Pd",
      'Drs. H. IMAM BUSTOMI, MPd',
      'DIAN ARIYANTINI, S.Pd'
    ]
  },
  {
    hari: 'Sabtu',
    tanggal: '2026-12-05',
    jamKe: 2,
    mataPelajaran: 'TARIKH',
    waktuMulai: '09:30',
    waktuSelesai: '11:00',
    ruangPengawas: [
      'AHMAD ZAKI, S.Kom',
      'AINUR ROFIQI, S.Pd',
      'AL MUKARROM',
      'AHMAD ZAINI, S.Pd.I',
      'SYAIFUL AMIR, S.Pd',
      'HARIYANTO, S.Pd',
      'MUHTADI, S.Pd.I',
      'SULAIMAN, S.Pd',
      'Drs. H. IMAM BUSTOMI, MPd',
      'DIAN ARIYANTINI, S.Pd',
      "SYARIFATUN NISA', S.Pd",
      'FARIQOH AHMAD, S.Pd',
      'RUPIYATI, S.Pd',
      'WIWIN DWI MUSTIKA, S.Pd',
      'ANISATUT TOYYIBAH',
      'ULFAH AL-ALUF, S.Pd.I'
    ]
  },
  // AHAD, 06/12/2026
  {
    hari: 'Ahad',
    tanggal: '2026-12-06',
    jamKe: 1,
    mataPelajaran: 'BAHASA INGGRIS',
    waktuMulai: '07:30',
    waktuSelesai: '09:00',
    ruangPengawas: [
      'SULAIMAN, S.Pd',
      'HABIBUDDIN, S.Pd',
      'AINUR ROFIQI, S.Pd',
      'AHMAD ZAKI, S.Kom',
      'AHMAD ZAINI, S.Pd.I',
      'AL MUKARROM',
      'HARIYANTO, S.Pd',
      'SYAIFUL AMIR, S.Pd',
      "SYARIFATUN NISA', S.Pd",
      'NILA HUSNIYAH, S.Pd',
      'RISKA AYU SUSANTI, S.Pd',
      'FATIMAH CITRA HANDAYANI, S.Kom',
      'ANISATUT TOYYIBAH',
      'ULFAH AL-ALUF, S.Pd.I',
      'Dra. Hj. QURROUL FAIZAH, M.Pd',
      'DIAN ARIYANTINI, S.Pd'
    ]
  },
  {
    hari: 'Ahad',
    tanggal: '2026-12-06',
    jamKe: 2,
    mataPelajaran: 'AKHLAQ',
    waktuMulai: '09:30',
    waktuSelesai: '11:00',
    ruangPengawas: [
      'HARIYANTO, S.Pd',
      'SYAIFUL AMIR, S.Pd',
      'SULAIMAN, S.Pd',
      'HABIBUDDIN, S.Pd',
      'AINUR ROFIQI, S.Pd',
      'AHMAD ZAKI, S.Kom',
      'AHMAD ZAINI, S.Pd.I',
      'AL MUKARROM',
      'ANISATUT TOYYIBAH',
      'ULFAH AL-ALUF, S.Pd.I',
      'Dra. Hj. QURROUL FAIZAH, M.Pd',
      'DIAN ARIYANTINI, S.Pd',
      "SYARIFATUN NISA', S.Pd",
      'NILA HUSNIYAH, S.Pd',
      'RISKA AYU SUSANTI, S.Pd',
      'FATIMAH CITRA HANDAYANI, S.Kom'
    ]
  },
  // SENIN, 07/12/2026
  {
    hari: 'Senin',
    tanggal: '2026-12-07',
    jamKe: 1,
    mataPelajaran: 'MATEMATIKA',
    waktuMulai: '07:30',
    waktuSelesai: '09:00',
    ruangPengawas: [
      'AL MUKARROM',
      'AHMAD ZAKI, S.Kom',
      'HABIBUDDIN, S.Pd',
      'SYAIFUL AMIR, S.Pd',
      'HARIYANTO, S.Pd',
      'AHMAD ZAINI, S.Pd.I',
      'SULAIMAN, S.Pd',
      'MUHTADI, S.Pd.I',
      'FARIQOH AHMAD, S.Pd',
      'Drs. H. IMAM BUSTOMI, MPd',
      'DIAN ARIYANTINI, S.Pd',
      'NURUL QOMARIYAH, S.Pd',
      'RUPIYATI, S.Pd',
      'WIWIN DWI MUSTIKA, S.Pd',
      'ANISATUT TOYYIBAH',
      'ULFAH AL-ALUF, S.Pd.I'
    ]
  },
  {
    hari: 'Senin',
    tanggal: '2026-12-07',
    jamKe: 2,
    mataPelajaran: 'FIQIH',
    waktuMulai: '09:30',
    waktuSelesai: '11:00',
    ruangPengawas: [
      'AHMAD ZAINI, S.Pd.I',
      'MUHTADI, S.Pd.I',
      'SULAIMAN, S.Pd',
      'AL MUKARROM',
      'AHMAD ZAKI, S.Kom',
      'SYAIFUL AMIR, S.Pd',
      'HABIBUDDIN, S.Pd',
      'HARIYANTO, S.Pd',
      'ULFAH AL-ALUF, S.Pd.I',
      'ANISATUT TOYYIBAH',
      'RUPIYATI, S.Pd',
      'Drs. H. IMAM BUSTOMI, MPd',
      'WIWIN DWI MUSTIKA, S.Pd',
      'FARIQOH AHMAD, S.Pd',
      'DIAN ARIYANTINI, S.Pd',
      'NURUL QOMARIYAH, S.Pd'
    ]
  },
  // SELASA, 08/12/2026
  {
    hari: 'Selasa',
    tanggal: '2026-12-08',
    jamKe: 1,
    mataPelajaran: 'PKN',
    waktuMulai: '07:30',
    waktuSelesai: '09:00',
    ruangPengawas: [
      'SULAIMAN, S.Pd',
      'MUHTADI, S.Pd.I',
      'SYAIFUL AMIR, S.Pd',
      'HABIBUDDIN, S.Pd',
      'HARIYANTO, S.Pd',
      'AHMAD ZAKI, S.Kom',
      'AHMAD ZAINI, S.Pd.I',
      'AINUR ROFIQI, S.Pd',
      'NURUL QOMARIYAH, S.Pd',
      'ULFAH AL-ALUF, S.Pd.I',
      'WIWIN DWI MUSTIKA, S.Pd',
      'RUPIYATI, S.Pd',
      "SYARIFATUN NISA', S.Pd",
      'NILA HUSNIYAH, S.Pd',
      'RISKA AYU SUSANTI, S.Pd',
      'FATIMAH CITRA HANDAYANI, S.Kom'
    ]
  },
  {
    hari: 'Selasa',
    tanggal: '2026-12-08',
    jamKe: 2,
    mataPelajaran: 'PRAKARYA',
    waktuMulai: '09:30',
    waktuSelesai: '11:00',
    ruangPengawas: [
      'HABIBUDDIN, S.Pd',
      'SYAIFUL AMIR, S.Pd',
      'MUHTADI, S.Pd.I',
      'AINUR ROFIQI, S.Pd',
      'SULAIMAN, S.Pd',
      'HARIYANTO, S.Pd',
      'AHMAD ZAKI, S.Kom',
      'AHMAD ZAINI, S.Pd.I',
      'RISKA AYU SUSANTI, S.Pd',
      'FATIMAH CITRA HANDAYANI, S.Kom',
      "SYARIFATUN NISA', S.Pd",
      'NILA HUSNIYAH, S.Pd',
      'ULFAH AL-ALUF, S.Pd.I',
      'RUPIYATI, S.Pd',
      'NURUL QOMARIYAH, S.Pd',
      'WIWIN DWI MUSTIKA, S.Pd'
    ]
  },
  // RABU, 09/12/2026
  {
    hari: 'Rabu',
    tanggal: '2026-12-09',
    jamKe: 1,
    mataPelajaran: 'IPA',
    waktuMulai: '07:30',
    waktuSelesai: '09:00',
    ruangPengawas: [
      'AHMAD ZAKI, S.Kom',
      'HABIBUDDIN, S.Pd',
      'AL MUKARROM',
      'AHMAD ZAINI, S.Pd.I',
      'SYAIFUL AMIR, S.Pd',
      'HARIYANTO, S.Pd',
      'MUHTADI, S.Pd.I',
      'SULAIMAN, S.Pd',
      'Drs. H. IMAM BUSTOMI, MPd',
      'DIAN ARIYANTINI, S.Pd',
      'NURUL QOMARIYAH, S.Pd',
      'FARIQOH AHMAD, S.Pd',
      'RUPIYATI, S.Pd',
      'NILA HUSNIYAH, S.Pd',
      'ANISATUT TOYYIBAH',
      'ULFAH AL-ALUF, S.Pd.I'
    ]
  },
  {
    hari: 'Rabu',
    tanggal: '2026-12-09',
    jamKe: 2,
    mataPelajaran: 'TIK',
    waktuMulai: '09:30',
    waktuSelesai: '11:00',
    ruangPengawas: [
      'SULAIMAN, S.Pd',
      'HARIYANTO, S.Pd',
      'MUHTADI, S.Pd.I',
      'HABIBUDDIN, S.Pd',
      'AHMAD ZAINI, S.Pd.I',
      'AHMAD ZAKI, S.Kom',
      'SYAIFUL AMIR, S.Pd',
      'AL MUKARROM',
      'RUPIYATI, S.Pd',
      'NURUL QOMARIYAH, S.Pd',
      'Drs. H. IMAM BUSTOMI, MPd',
      'NILA HUSNIYAH, S.Pd',
      'ULFAH AL-ALUF, S.Pd.I',
      'ANISATUT TOYYIBAH',
      'FARIQOH AHMAD, S.Pd',
      'DIAN ARIYANTINI, S.Pd'
    ]
  },
  // KAMIS, 10/12/2026
  {
    hari: 'Kamis',
    tanggal: '2026-12-10',
    jamKe: 1,
    mataPelajaran: 'IPS',
    waktuMulai: '07:30',
    waktuSelesai: '09:00',
    ruangPengawas: [
      'HARIYANTO, S.Pd',
      'SYAIFUL AMIR, S.Pd',
      'AHMAD ZAINI, S.Pd.I',
      'HABIBUDDIN, S.Pd',
      'AHMAD ZAKI, S.Kom',
      'MUHTADI, S.Pd.I',
      'SULAIMAN, S.Pd',
      'AL MUKARROM',
      'NURUL QOMARIYAH, S.Pd',
      'FARIQOH AHMAD, S.Pd',
      'WIWIN DWI MUSTIKA, S.Pd',
      'RUPIYATI, S.Pd',
      "SYARIFATUN NISA', S.Pd",
      'NILA HUSNIYAH, S.Pd',
      'RISKA AYU SUSANTI, S.Pd',
      'FATIMAH CITRA HANDAYANI, S.Kom'
    ]
  },
  {
    hari: 'Kamis',
    tanggal: '2026-12-10',
    jamKe: 2,
    mataPelajaran: 'TAUHID',
    waktuMulai: '09:30',
    waktuSelesai: '11:00',
    ruangPengawas: [
      'AHMAD ZAKI, S.Kom',
      'AL MUKARROM',
      'SULAIMAN, S.Pd',
      'MUHTADI, S.Pd.I',
      'HABIBUDDIN, S.Pd',
      'AHMAD ZAINI, S.Pd.I',
      'SYAIFUL AMIR, S.Pd',
      'HARIYANTO, S.Pd',
      'NILA HUSNIYAH, S.Pd',
      "SYARIFATUN NISA', S.Pd",
      'FATIMAH CITRA HANDAYANI, S.Kom',
      'RISKA AYU SUSANTI, S.Pd',
      'FARIQOH AHMAD, S.Pd',
      'NURUL QOMARIYAH, S.Pd',
      'RUPIYATI, S.Pd',
      'WIWIN DWI MUSTIKA, S.Pd'
    ]
  }
];

export const OFFICIAL_ASAS_PENGAWAS: KegiatanPengawasSlot[] = RAW_ASAS_SESSIONS.flatMap((sess) =>
  sess.ruangPengawas.map((namaPengawas, idx) => {
    const ruangNo = idx + 1;
    return {
      id: `ASAS-${sess.tanggal}-J${sess.jamKe}-R${String(ruangNo).padStart(2, '0')}`,
      tanggal: sess.tanggal,
      hari: sess.hari,
      jamKe: sess.jamKe,
      ruang: `Ruang ${ruangNo}`,
      mataPelajaran: sess.mataPelajaran,
      namaPengawas,
      waktuMulai: sess.waktuMulai,
      waktuSelesai: sess.waktuSelesai
    };
  })
);
