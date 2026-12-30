import { AppSettings, AttendanceRuleMode, DataCutiRecord, DataSpRecord, JadwalSlot, KegiatanConfig, KegiatanLogRecord, KegiatanPanitiaItem, KegiatanPengawasSlot, LogPresensi, MasterGuruStaf, PresensiMengajarRecord, SesiMengajar, SpJenisDokumen, SpPenerbit, SpStatusTindakLanjut, SpTahap, StatusPresensi, TestApiResponse } from '../types';
import { DEFAULT_MASTER_GURU_STAF } from '../data/defaultMaster';
import { DEFAULT_ASAS_CONFIG, OFFICIAL_ASAS_PANITIA, OFFICIAL_ASAS_PENGAWAS } from '../data/officialAsasData';
import { parseAndFormat24hTime } from './timeUtils';
import { normalizeHolidayDates } from './dateUtils';
import { DEFAULT_SCHOOL_COORDS, normalizeCoordinate } from './qrAndGeoUtils';
import { getLocalJadwal, saveLocalJadwal, cariKodeGuru } from './jadwalEngine';

export const APPS_SCRIPT_CODE = `/**
 * Google Apps Script - Backend Presensi SMP Nurul Abror Al-Robbaniyin
 * Tempelkan kode ini ke Google Sheets: Ekstensi > Apps Script (Code.gs)
 * Lalu klik "Terapkan" (Deploy) > "Penerepan baru" (New Deployment) > Pilih "Aplikasi Web" (Web App)
 * - Jalankan sebagai: Saya (Me)
 * - Yang memiliki akses: Siapa saja (Anyone)
 * 
 * SANGAT PENTING:
 * Setiap kali mengubah kode ini, gunakan menu "Kelola Deployment" (Manage Deployments) > "Edit" > Pilih "Versi Baru" (New Version)
 * AGAR URL WEB APP TIDAK BERUBAH.
 */

function doGet(e) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheets(ss);
  
  var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'all';
  
  if (action === 'master') {
    return createJsonResponse({ status: 'success', master: getMasterData(ss) });
  } else if (action === 'logs') {
    return createJsonResponse({ status: 'success', logs: getLogData(ss) });
  } else if (action === 'getLogsByDate') {
    var targetDate = (e && e.parameter && e.parameter.tanggal) ? e.parameter.tanggal : '';
    var allLogs = getLogData(ss);
    if (targetDate) {
      allLogs = allLogs.filter(function(l) { return l.tanggal === targetDate; });
    }
    return createJsonResponse({ status: 'success', logs: allLogs });
  } else if (action === 'cuti') {
    return createJsonResponse({ status: 'success', cuti: getCutiData(ss) });
  } else if (action === 'sp') {
    return createJsonResponse({ status: 'success', sp: getSpData(ss) });
  } else if (action === 'kegiatan') {
    return createJsonResponse({
      status: 'success',
      kegiatanPanitia: getKegiatanPanitiaData(ss),
      kegiatanJadwal: getKegiatanJadwalData(ss),
      kegiatanLogs: getKegiatanLogsData(ss)
    });
  } else if (action === 'getJadwal') {
    var jResult = getJadwalData(ss);
    return createJsonResponse({
      status: 'success',
      rows: jResult.rows,
      jadwal: jResult.rows,
      jadwalAktif: jResult.jadwalAktif,
      terms: jResult.terms
    });
  } else if (action === 'previewWaReminder') {
    var remPreview = buildWaReminder0830Data(ss, '');
    return createJsonResponse({
      status: 'success',
      waGatewayStatus: getWaGatewayStatus(ss),
      reminder: remPreview
    });
  } else if (action === 'mengajar') {
    return createJsonResponse({
      status: 'success',
      mengajar: getMengajarLogsData(ss)
    });
  } else if (action === 'previewWaPersonal') {
    var pDate = (e && e.parameter && e.parameter.tanggal) ? String(e.parameter.tanggal) : '';
    var pSesi = (e && e.parameter && e.parameter.sesi) ? String(e.parameter.sesi) : '';
    return createJsonResponse({
      status: 'success',
      waGatewayStatus: getWaGatewayStatus(ss),
      preview: buildWaPersonalSessionDataGs(ss, pDate, pSesi, '')
    });
  } else {
    var jAll = getJadwalData(ss);
    return createJsonResponse({
      status: 'success',
      master: getMasterData(ss),
      logs: getLogData(ss),
      cuti: getCutiData(ss),
      sp: getSpData(ss),
      kegiatanPanitia: getKegiatanPanitiaData(ss),
      kegiatanJadwal: getKegiatanJadwalData(ss),
      kegiatanLogs: getKegiatanLogsData(ss),
      mengajar: getMengajarLogsData(ss),
      settings: getSettingsData(ss),
      waGatewayStatus: getWaGatewayStatus(ss),
      jadwal: jAll.rows,
      jadwalAktif: jAll.jadwalAktif,
      terms: jAll.terms
    });
  }
}

function doPost(e) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    ensureSheets(ss);
    
    var contents = e.postData.contents;
    var payload = JSON.parse(contents);
    var action = payload.action;

    if (action === 'addLog') {
      var data = payload.data;
      if (!data.nama || !data.tanggal) {
        return createJsonResponse({ status: 'error', message: 'Field Nama dan Tanggal wajib diisi.' });
      }
      
      var logSheet = findSheetFlexible(ss, ['Log_Presensi', 'Log Presensi', 'Data_Presensi', 'Presensi', 'Log'], ['log_presensi', 'log presensi', 'data_presensi', 'presensi']);
      if (!logSheet) {
        logSheet = ss.insertSheet('Log_Presensi');
      }
      ensureLogHeaders(logSheet);

      var rows = logSheet.getDataRange().getValues();
      var keyMap = {};
      for (var i = 1; i < rows.length; i++) {
        var rNama = String(rows[i][4] || '').trim().toLowerCase();
        var rTanggal = formatDate(rows[i][2]).trim();
        if (rNama && rTanggal) {
          keyMap[rNama + '_' + rTanggal] = i + 1;
        }
      }

      var itemKey = String(data.nama).trim().toLowerCase() + '_' + String(data.tanggal).trim();
      var nextId = data.id || ('ID-' + Date.now());
      var bStaf = data.batasStaf ? ("'" + String(data.batasStaf).replace(/^'/, '')) : '';
      var bMengajar = data.batasMengajar ? ("'" + String(data.batasMengajar).replace(/^'/, '')) : '';
      var rowData = [
        nextId,
        data.timestamp || new Date().toISOString(),
        data.tanggal,
        data.hari,
        data.nama,
        data.jabatan || '-',
        data.mapelHariIni || '-',
        data.jamDatang || '-',
        data.status || 'Tepat Waktu',
        data.keterangan || '',
        data.peran || '',
        bStaf,
        data.statusStaf || '',
        bMengajar,
        data.statusMengajar || ''
      ];

      if (keyMap[itemKey]) {
        var targetRow = keyMap[itemKey];
        logSheet.getRange(targetRow, 1, 1, 15).setValues([rowData]);
        return createJsonResponse({ status: 'success', message: 'Data presensi berhasil diperbarui di Google Sheets.', id: nextId });
      } else {
        logSheet.appendRow(rowData);
        return createJsonResponse({ status: 'success', message: 'Data presensi berhasil disimpan ke Google Sheets.', id: nextId });
      }
      
    } else if (action === 'batchUpsert') {
      var logs = payload.logs || payload.data || [];
      if (!Array.isArray(logs) || logs.length === 0) {
        return createJsonResponse({ status: 'error', message: 'Tidak ada data presensi yang dikirim.' });
      }

      var batchLock = LockService.getScriptLock();
      try {
        batchLock.waitLock(30000);
      } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk memproses presensi lain. Coba beberapa saat lagi.' });
      }

      try {
        var logSheet = findSheetFlexible(ss, ['Log_Presensi', 'Log Presensi', 'Data_Presensi', 'Presensi', 'Log'], ['log_presensi', 'log presensi', 'data_presensi', 'presensi']);
        if (!logSheet) {
          logSheet = ss.insertSheet('Log_Presensi');
        }
        ensureLogHeaders(logSheet);

        var rows = logSheet.getDataRange().getValues();
        var keyMap = {};
        var lastContentRow = 1;
        for (var i = 1; i < rows.length; i++) {
          var rowHasContent = false;
          for (var c = 0; c < rows[i].length; c++) {
            if (rows[i][c] !== '' && rows[i][c] !== null && rows[i][c] !== undefined) {
              rowHasContent = true;
              break;
            }
          }
          if (rowHasContent) {
            lastContentRow = i + 1;
          }
          var rNama = String(rows[i][4] || '').trim().toLowerCase();
          var rTanggal = formatDate(rows[i][2]).trim();
          if (rNama && rTanggal) {
            keyMap[rNama + '_' + rTanggal] = i + 1;
          }
        }

        var updatedCount = 0;
        var insertedCount = 0;
        var appendBatch = [];
        var pendingBatchIdx = {};

        for (var k = 0; k < logs.length; k++) {
          var item = logs[k];
          if (!item.nama || !item.tanggal) continue;

          var itemKey = String(item.nama).trim().toLowerCase() + '_' + String(item.tanggal).trim();
          var nextId = item.id || ('ID-' + Date.now() + '-' + k);
          var timestamp = item.timestamp || new Date().toISOString();
          var bStaf = item.batasStaf ? ("'" + String(item.batasStaf).replace(/^'/, '')) : '';
          var bMengajar = item.batasMengajar ? ("'" + String(item.batasMengajar).replace(/^'/, '')) : '';
          var rowData = [
            nextId,
            timestamp,
            item.tanggal,
            item.hari,
            item.nama,
            item.jabatan || '-',
            item.mapelHariIni || '-',
            item.jamDatang || '-',
            item.status || 'Tepat Waktu',
            item.keterangan || '',
            item.peran || '',
            bStaf,
            item.statusStaf || '',
            bMengajar,
            item.statusMengajar || ''
          ];

          if (keyMap[itemKey]) {
            var targetRow = keyMap[itemKey];
            logSheet.getRange(targetRow, 1, 1, 15).setValues([rowData]);
            updatedCount++;
          } else if (pendingBatchIdx[itemKey] !== undefined) {
            appendBatch[pendingBatchIdx[itemKey]] = rowData;
          } else {
            pendingBatchIdx[itemKey] = appendBatch.length;
            appendBatch.push(rowData);
            insertedCount++;
          }
        }

        if (appendBatch.length > 0) {
          var startAppendRow = Math.max(lastContentRow, 1) + 1;
          logSheet.getRange(startAppendRow, 1, appendBatch.length, 15).setValues(appendBatch);
        }

        return createJsonResponse({
          status: 'success',
          message: 'Batch presensi berhasil diproses: ' + insertedCount + ' data baru, ' + updatedCount + ' data diperbarui.',
          inserted: insertedCount,
          updated: updatedCount,
          total: insertedCount + updatedCount
        });
      } finally {
        batchLock.releaseLock();
      }

    } else if (action === 'batchAutoAlpa') {
      var autoLogs = payload.logs || payload.data || [];
      if (!Array.isArray(autoLogs) || autoLogs.length === 0) {
        return createJsonResponse({ status: 'success', inserted: 0, skipped: 0, message: 'Tidak ada kandidat auto-alpa.' });
      }
      var autoLock = LockService.getScriptLock();
      try {
        autoLock.waitLock(30000);
      } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }
      try {
        var autoLogSheet = findSheetFlexible(ss, ['Log_Presensi', 'Log Presensi', 'Data_Presensi', 'Presensi', 'Log'], ['log_presensi', 'log presensi', 'data_presensi', 'presensi']);
        if (!autoLogSheet) {
          autoLogSheet = ss.insertSheet('Log_Presensi');
        }
        ensureLogHeaders(autoLogSheet);

        var existAutoRows = autoLogSheet.getDataRange().getValues();
        var existKeyMap = {};
        var lastAutoContentRow = 1;
        for (var ai = 1; ai < existAutoRows.length; ai++) {
          var rowAny = false;
          for (var ac = 0; ac < existAutoRows[ai].length; ac++) {
            if (existAutoRows[ai][ac] !== '' && existAutoRows[ai][ac] !== null && existAutoRows[ai][ac] !== undefined) {
              rowAny = true;
              break;
            }
          }
          if (rowAny) lastAutoContentRow = ai + 1;
          var aNama = String(existAutoRows[ai][4] || '').trim().toLowerCase();
          var aTgl = formatDate(existAutoRows[ai][2]).trim();
          if (aNama && aTgl) {
            existKeyMap[aNama + '_' + aTgl] = true;
          }
        }

        // Lindungi guru yang memiliki data Cuti aktif & lewati Hari Jumat / Hari Libur Sekolah
        var batchCfg = getSettingsData(ss) || {};
        var activeCutiList = getCutiData(ss).filter(function(c) {
          return !c.statusPengajuan || c.statusPengajuan === 'Aktif';
        });

        var toAppendAuto = [];
        var skippedAuto = 0;
        for (var al = 0; al < autoLogs.length; al++) {
          var alItem = autoLogs[al];
          if (!alItem || !alItem.nama || !alItem.tanggal) continue;
          var alNamaNorm = String(alItem.nama).trim().toLowerCase();
          var alTglStr = formatDate(alItem.tanggal).trim();
          if (isHolidayDateGs(alTglStr, batchCfg)) {
            skippedAuto++;
            continue;
          }
          var alKey = alNamaNorm + '_' + alTglStr;
          if (existKeyMap[alKey]) {
            skippedAuto++;
            continue;
          }
          var hasCutiOnDate = activeCutiList.some(function(c) {
            return String(c.nama || '').trim().toLowerCase() === alNamaNorm &&
              c.tanggalMulai && alTglStr >= c.tanggalMulai && alTglStr <= (c.tanggalSelesai || c.tanggalMulai);
          });
          if (hasCutiOnDate) {
            skippedAuto++;
            continue;
          }

          existKeyMap[alKey] = true;
          var alBStaf = alItem.batasStaf ? ("'" + String(alItem.batasStaf).replace(/^'/, '')) : '';
          var alBMengajar = alItem.batasMengajar ? ("'" + String(alItem.batasMengajar).replace(/^'/, '')) : '';
          toAppendAuto.push([
            alItem.id || ('AUTO-ALPA-' + alTglStr + '-' + al),
            alItem.timestamp || new Date().toISOString(),
            alTglStr,
            alItem.hari || '',
            String(alItem.nama).trim(),
            alItem.jabatan || '-',
            alItem.mapelHariIni || '-',
            alItem.jamDatang || '-',
            alItem.status || 'Alpa',
            alItem.keterangan || '[Otomatis Sistem: Tidak Hadir]',
            alItem.peran || '',
            alBStaf,
            alItem.statusStaf || 'Alpa',
            alBMengajar,
            alItem.statusMengajar || '-'
          ]);
        }

        if (toAppendAuto.length > 0) {
          var startAutoRow = Math.max(lastAutoContentRow, 1) + 1;
          autoLogSheet.getRange(startAutoRow, 1, toAppendAuto.length, 15).setValues(toAppendAuto);
        }

        return createJsonResponse({
          status: 'success',
          inserted: toAppendAuto.length,
          skipped: skippedAuto,
          message: 'Auto-Alpa selesai: ' + toAppendAuto.length + ' Tidak Hadir dicatat, ' + skippedAuto + ' sudah ada/cuti.'
        });
      } finally {
        autoLock.releaseLock();
      }

    } else if (action === 'deleteLog') {
      var logId = payload.id;
      var logSheet = findSheetFlexible(ss, ['Log_Presensi', 'Log Presensi', 'Data_Presensi', 'Presensi', 'Log'], ['log_presensi', 'log presensi', 'data_presensi', 'presensi']);
      if (logSheet) {
        var rows = logSheet.getDataRange().getValues();
        for (var i = 1; i < rows.length; i++) {
          if (String(rows[i][0]) === String(logId)) {
            logSheet.deleteRow(i + 1);
            return createJsonResponse({ status: 'success', message: 'Data berhasil dihapus dari Google Sheets.' });
          }
        }
      }
      return createJsonResponse({ status: 'error', message: 'ID Log tidak ditemukan.' });
      
    } else if (action === 'seedMaster') {
      var masterSheet = findSheetFlexible(ss, ['Master_Guru_Staf', 'Master Guru Staf', 'Master', 'Guru', 'Staf'], ['master', 'guru']);
      if (!masterSheet) {
        masterSheet = ss.insertSheet('Master_Guru_Staf');
      }
      var masterData = payload.masterData;
      
      // Preserve existing Device_ID bindings from the sheet so syncing master data never wipes registered phones
      var existingBindings = {};
      var oldData = masterSheet.getDataRange().getDisplayValues();
      if (oldData.length > 1) {
        var oldHdr = oldData[0].map(function(h) { return String(h).toLowerCase().trim(); });
        var oNama = oldHdr.findIndex(function(h) { return h.indexOf('nama') > -1; });
        var oDevId = oldHdr.findIndex(function(h) { return h === 'device_id' || h === 'device id' || h.indexOf('id perangkat') > -1; });
        var oDevInfo = oldHdr.findIndex(function(h) { return h === 'device_info' || h === 'device info' || h.indexOf('info perangkat') > -1; });
        var oDevAt = oldHdr.findIndex(function(h) { return h === 'device_registered_at' || h === 'device registered at' || h.indexOf('waktu daftar') > -1; });
        if (oNama === -1) oNama = 1;
        if (oDevId > -1) {
          for (var ei = 1; ei < oldData.length; ei++) {
            var eNamaKey = String(oldData[ei][oNama] || '').trim().toLowerCase();
            var eDevVal = String(oldData[ei][oDevId] || '').trim();
            if (eNamaKey && eDevVal) {
              existingBindings[eNamaKey] = {
                deviceId: eDevVal,
                deviceInfo: oDevInfo > -1 ? String(oldData[ei][oDevInfo] || '').trim() : '',
                deviceRegisteredAt: oDevAt > -1 ? String(oldData[ei][oDevAt] || '').trim() : ''
              };
            }
          }
        }
      }

      masterSheet.clearContents();
      masterSheet.appendRow([
        'No', 'Nama (Guru dan Staf)', 'Jabatan Struktural', 
        'Mapel Diampu - Sabtu', 'Mapel Diampu - Ahad', 'Mapel Diampu - Senin', 
        'Mapel Diampu - Selasa', 'Mapel Diampu - Rabu', 'Mapel Diampu - Kamis',
        'Kode Guru', 'Peran Presensi', 'No. WA',
        'Device_ID', 'Device_Info', 'Device_Registered_At'
      ]);
      
      for (var j = 0; j < masterData.length; j++) {
        var m = masterData[j];
        var rawWaSeed = (m.noWa !== undefined && m.noWa !== null) ? String(m.noWa).trim() : '';
        var safeWaSeed = rawWaSeed ? ("'" + rawWaSeed) : '';
        var mKeySeed = String(m.nama || '').trim().toLowerCase();
        var prevBind = existingBindings[mKeySeed] || {};
        var devIdSeed = (m.deviceId !== undefined && m.deviceId !== null && String(m.deviceId).trim()) ? String(m.deviceId).trim() : (prevBind.deviceId || '');
        var devInfoSeed = (m.deviceInfo !== undefined && m.deviceInfo !== null && String(m.deviceInfo).trim()) ? String(m.deviceInfo).trim() : (prevBind.deviceInfo || '');
        var devAtSeed = (m.deviceRegisteredAt !== undefined && m.deviceRegisteredAt !== null && String(m.deviceRegisteredAt).trim()) ? String(m.deviceRegisteredAt).trim() : (prevBind.deviceRegisteredAt || '');
        masterSheet.appendRow([
          m.no, m.nama, m.jabatan,
          m.mapelSabtu, m.mapelAhad, m.mapelSenin,
          m.mapelSelasa, m.mapelRabu, m.mapelKamis,
          (m.kodeGuru !== undefined && m.kodeGuru !== null) ? m.kodeGuru : '',
          (m.peran !== undefined && m.peran !== null) ? m.peran : '',
          safeWaSeed,
          devIdSeed,
          devInfoSeed,
          devAtSeed
        ]);
      }
      return createJsonResponse({ status: 'success', message: 'Master data berhasil diperbarui di Google Sheets.' });
    } else if (action === 'verifyPin') {
      try {
        var role = checkPin(payload.pin);
        if (!role) {
          return createJsonResponse({ status: 'error', message: 'PIN tidak sesuai! Silakan coba lagi.' });
        }
        return createJsonResponse({ status: 'success', role: role });
      } catch (err) {
        return createJsonResponse({ status: 'error', message: err.message || String(err) });
      }
    } else if (action === 'saveJadwal') {
      var authRole = null;
      try {
        authRole = checkPin(payload.pin);
      } catch (err) {
        return createJsonResponse({ status: 'error', message: err.message || String(err) });
      }
      if (authRole !== 'admin' && authRole !== 'kurikulum') {
        return createJsonResponse({ status: 'error', message: 'Akses ditolak: PIN tidak valid untuk menyimpan jadwal.' });
      }

      var rows = payload.rows;
      var tahunAjaran = String(payload.tahunAjaran || '2026/2027').trim();
      var semester = String(payload.semester || 'Ganjil').trim();
      var catatan = String(payload.catatan || '').trim();

      if (!Array.isArray(rows) || rows.length === 0) {
        return createJsonResponse({ status: 'error', message: 'Data baris jadwal kosong.' });
      }

      var validDays = ['Sabtu', 'Ahad', 'Senin', 'Selasa', 'Rabu', 'Kamis'];
      var validSessions = ['Jam I-II', 'Jam III-IV', 'Jam V-VI'];
      var errors = [];

      var classSlotMap = {};
      var teacherSlotMap = {};

      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        var rowNum = i + 1;

        var hari = String(r.hari || '').trim();
        var sesi = String(r.sesi || '').trim();
        var kelas = String(r.kelas || '').trim();
        var rawKode = r.kodeGuru;
        var kodeGuru = parseInt(String(rawKode || ''), 10);
        var namaGuru = String(r.namaGuru || '').trim();
        var mapel = String(r.namaMapel || r.kodeMapel || r.mapel || r.mataPelajaran || '').trim();

        // Field wajib
        if (!hari || !sesi || !kelas || (rawKode === undefined || rawKode === null || rawKode === '') || !namaGuru || !mapel) {
          errors.push('Baris ' + rowNum + ': Field wajib tidak lengkap (Hari, Sesi, Kelas, Kode Guru, Nama Guru, Mata Pelajaran wajib terisi).');
        }

        // Kode guru angka
        if (isNaN(kodeGuru) || kodeGuru <= 0) {
          errors.push('Baris ' + rowNum + ': Kode Guru harus berupa angka bulat positif.');
        }

        // Hari dalam {Sabtu, Ahad, Senin, Selasa, Rabu, Kamis}
        if (validDays.indexOf(hari) === -1) {
          errors.push('Baris ' + rowNum + ': Hari "' + hari + '" tidak valid. Pilihan: ' + validDays.join(', ') + '.');
        }

        // Sesi dalam {Jam I-II, Jam III-IV, Jam V-VI}
        if (validSessions.indexOf(sesi) === -1) {
          errors.push('Baris ' + rowNum + ': Sesi "' + sesi + '" tidak valid. Pilihan: ' + validSessions.join(', ') + '.');
        }

        // TIDAK ada duplikat (hari, sesi, kelas)
        var classKey = hari.toLowerCase() + '|' + sesi.toLowerCase() + '|' + kelas.toLowerCase();
        if (classSlotMap[classKey]) {
          errors.push('Baris ' + rowNum + ': Duplikat slot untuk Kelas ' + kelas + ' pada ' + hari + ' (' + sesi + '). Sudah diisi di baris ' + classSlotMap[classKey] + '.');
        } else {
          classSlotMap[classKey] = rowNum;
        }

        // TIDAK ada guru yang sama di dua kelas pada (hari, sesi) yang sama
        if (!isNaN(kodeGuru) && kodeGuru > 0 && hari && sesi) {
          var teacherKey = hari.toLowerCase() + '|' + sesi.toLowerCase() + '|' + kodeGuru;
          if (teacherSlotMap[teacherKey]) {
            var prevConflict = teacherSlotMap[teacherKey];
            errors.push('Baris ' + rowNum + ': Guru [' + kodeGuru + '] ' + namaGuru + ' mengajar di dua kelas sekaligus (' + prevConflict.kelas + ' dan ' + kelas + ') pada ' + hari + ' (' + sesi + '). Tabrakan dengan baris ' + prevConflict.rowNum + '.');
          } else {
            teacherSlotMap[teacherKey] = { kelas: kelas, rowNum: rowNum };
          }
        }
      }

      if (errors.length > 0) {
        return createJsonResponse({
          status: 'error',
          message: 'Validasi jadwal gagal (' + errors.length + ' kesalahan ditemukan). Seluruh simpanan ditolak.',
          errors: errors
        });
      }

      // Validasi berhasil -> Gunakan LockService
      var lock = LockService.getScriptLock();
      try {
        lock.waitLock(30000);
      } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk memproses simpan jadwal lain. Coba beberapa saat lagi.' });
      }

      try {
        var jadwalSheet = findJadwalPelajaranSheetGs(ss);
        if (!jadwalSheet) {
          jadwalSheet = ss.insertSheet('Jadwal_Pelajaran');
        }

        var headerCols = [
          'tahun_ajaran', 'semester', 'hari', 'sesi', 'jam_mulai', 'jam_selesai',
          'kelas', 'kode_guru', 'nama_guru', 'kode_mapel', 'nama_mapel'
        ];

        // Baca baris lama di Jadwal_Pelajaran
        var oldValues = jadwalSheet.getDataRange().getValues();
        var matchingOldRows = [];
        var otherTermRows = [];

        if (oldValues.length > 1) {
          var hRow = oldValues[0].map(function(h) { return String(h).toLowerCase().trim().replace(/[\\s\\-]+/g, '_'); });
          var cTahun = hRow.findIndex(function(h) { return h.indexOf('tahun') > -1; });
          var cSem = hRow.findIndex(function(h) { return h.indexOf('semester') > -1; });
          if (cTahun === -1) cTahun = 0;
          if (cSem === -1) cSem = 1;

          for (var r = 1; r < oldValues.length; r++) {
            var rowVals = oldValues[r];
            var isAllEmpty = true;
            for (var c = 0; c < rowVals.length; c++) {
              if (rowVals[c] && String(rowVals[c]).trim() !== '') {
                isAllEmpty = false;
                break;
              }
            }
            if (isAllEmpty) continue;

            var rTahun = String(rowVals[cTahun] || '').trim();
            var rSem = String(rowVals[cSem] || '').trim();

            if (rTahun.toLowerCase() === tahunAjaran.toLowerCase() && rSem.toLowerCase() === semester.toLowerCase()) {
              matchingOldRows.push(rowVals);
            } else {
              otherTermRows.push(rowVals);
            }
          }
        }

        // Arsipkan baris lama semester itu ke sheet 'Jadwal_Riwayat'
        // (kolom yang sama + diarsipkan_pada + oleh)
        if (matchingOldRows.length > 0) {
          var riwayatSheet = findSheetFlexible(ss, ['Jadwal_Riwayat'], ['riwayat']);
          if (!riwayatSheet) {
            riwayatSheet = ss.insertSheet('Jadwal_Riwayat');
          }
          if (riwayatSheet.getLastRow() === 0) {
            riwayatSheet.appendRow([
              'tahun_ajaran', 'semester', 'hari', 'sesi', 'jam_mulai', 'jam_selesai',
              'kelas', 'kode_guru', 'nama_guru', 'kode_mapel', 'nama_mapel',
              'diarsipkan_pada', 'oleh'
            ]);
          }

          var archiveStamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss');
          var archiveRows = [];
          for (var a = 0; a < matchingOldRows.length; a++) {
            var oldR = matchingOldRows[a];
            var row11 = [];
            for (var colIdx = 0; colIdx < 11; colIdx++) {
              row11.push(oldR[colIdx] !== undefined ? oldR[colIdx] : '');
            }
            row11.push(archiveStamp);
            row11.push(authRole);
            archiveRows.push(row11);
          }
          var lastArchiveRow = riwayatSheet.getLastRow();
          riwayatSheet.getRange(lastArchiveRow + 1, 1, archiveRows.length, 13).setValues(archiveRows);
        }

        // Siapkan baris baru dengan 11 kolom:
        // tahun_ajaran, jam_mulai, jam_selesai ditulis sebagai teks (awalan apostrof)
        var newFormattedRows = [];
        for (var s = 0; s < rows.length; s++) {
          var item = rows[s];
          var jMulai = String(item.jamMulai || '').trim();
          var jSelesai = String(item.jamSelesai || '').trim();
          if ((!jMulai || !jSelesai) && item.jam) {
            var p = String(item.jam).split('-');
            if (p.length === 2) {
              if (!jMulai) jMulai = p[0].trim().replace('.', ':');
              if (!jSelesai) jSelesai = p[1].trim().replace('.', ':');
            }
          }
          if (!jMulai || !jSelesai) {
            var sLabel = String(item.sesi || '').toLowerCase();
            if (sLabel.indexOf('i-ii') > -1) { jMulai = '07:30'; jSelesai = '08:30'; }
            else if (sLabel.indexOf('iii-iv') > -1) { jMulai = '08:30'; jSelesai = '09:30'; }
            else if (sLabel.indexOf('v-vi') > -1) { jMulai = '10:00'; jSelesai = '11:00'; }
          }

          var mapelName = String(item.namaMapel || item.mapel || item.mataPelajaran || item.kodeMapel || '-').trim();
          var mapelCode = String(item.kodeMapel || item.mapel || item.namaMapel || '-').trim();

          newFormattedRows.push([
            "'" + tahunAjaran,
            semester,
            String(item.hari || '').trim(),
            String(item.sesi || '').trim(),
            "'" + jMulai,
            "'" + jSelesai,
            String(item.kelas || '').trim(),
            parseInt(item.kodeGuru, 10),
            String(item.namaGuru || '').trim(),
            mapelCode,
            mapelName
          ]);
        }

        // Gabungkan baris term lain yang tidak disentuh + baris baru term ini
        var allRowsToWrite = [headerCols];
        for (var o = 0; o < otherTermRows.length; o++) {
          var oRow = otherTermRows[o];
          var oRow11 = [];
          for (var cI = 0; cI < 11; cI++) {
            oRow11.push(oRow[cI] !== undefined ? oRow[cI] : '');
          }
          allRowsToWrite.push(oRow11);
        }
        for (var n = 0; n < newFormattedRows.length; n++) {
          allRowsToWrite.push(newFormattedRows[n]);
        }

        // Tulis sekaligus dengan setValues (batch, bukan satu per satu)
        jadwalSheet.clearContents();
        jadwalSheet.getRange(1, 1, allRowsToWrite.length, 11).setValues(allRowsToWrite);

        // Catat ke sheet 'Jadwal_Log' (waktu, peran, tahunAjaran, semester, jumlah baris, catatan)
        var logJadwalSheet = findSheetFlexible(ss, ['Jadwal_Log'], ['jadwal_log', 'log_jadwal']);
        if (!logJadwalSheet) {
          logJadwalSheet = ss.insertSheet('Jadwal_Log');
        }
        if (logJadwalSheet.getLastRow() === 0) {
          logJadwalSheet.appendRow(['waktu', 'peran', 'tahun_ajaran', 'semester', 'jumlah_baris', 'catatan']);
        }
        var logStamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss');
        logJadwalSheet.appendRow([
          logStamp,
          authRole,
          "'" + tahunAjaran,
          semester,
          rows.length,
          catatan || '-'
        ]);

        var syncInfo = sinkronkanJadwalKeMasterGuru(ss);
        var syncNote = (syncInfo && syncInfo.updatedRows > 0)
          ? ' Master_Guru_Staf otomatis diperbarui (' + syncInfo.updatedRows + ' guru).'
          : '';

        return createJsonResponse({
          status: 'success',
          message: 'Jadwal Pelajaran berhasil disimpan (' + rows.length + ' baris untuk ' + tahunAjaran + ' ' + semester + '). Baris lama diarsipkan ke Jadwal_Riwayat.' + syncNote,
          count: rows.length,
          masterSync: syncInfo
        });
      } finally {
        lock.releaseLock();
      }

    } else if (action === 'getJadwal') {
      var jResult = getJadwalData(ss);
      return createJsonResponse({
        status: 'success',
        rows: jResult.rows,
        jadwal: jResult.rows,
        jadwalAktif: jResult.jadwalAktif,
        terms: jResult.terms
      });

    } else if (action === 'setJadwalAktif') {
      var authRole = null;
      try {
        authRole = checkPin(payload.pin);
      } catch (err) {
        return createJsonResponse({ status: 'error', message: err.message || String(err) });
      }
      if (authRole !== 'admin' && authRole !== 'kurikulum') {
        return createJsonResponse({ status: 'error', message: 'Akses ditolak: PIN tidak valid untuk mengatur term aktif.' });
      }

      var thn = String(payload.tahunAjaran || '').trim();
      var sem = String(payload.semester || '').trim();
      if (!thn || !sem) {
        return createJsonResponse({ status: 'error', message: 'Tahun Ajaran dan Semester wajib diisi.' });
      }

      var settingsSheet = findSheetFlexible(ss, ['Pengaturan_Aplikasi', 'Pengaturan Aplikasi', 'Pengaturan', 'Settings'], ['pengaturan', 'setting']);
      if (!settingsSheet) {
        settingsSheet = ss.insertSheet('Pengaturan_Aplikasi');
        settingsSheet.appendRow(['Key', 'Value']);
      }

      var sRows = settingsSheet.getDataRange().getValues();
      var foundThn = false;
      var foundSem = false;
      for (var sr = 1; sr < sRows.length; sr++) {
        var k = String(sRows[sr][0] || '').trim();
        if (k === 'jadwalTahunAjaran') {
          settingsSheet.getRange(sr + 1, 2).setValue("'" + thn);
          foundThn = true;
        } else if (k === 'jadwalSemester') {
          settingsSheet.getRange(sr + 1, 2).setValue("'" + sem);
          foundSem = true;
        }
      }
      if (!foundThn) {
        settingsSheet.appendRow(['jadwalTahunAjaran', "'" + thn]);
      }
      if (!foundSem) {
        settingsSheet.appendRow(['jadwalSemester', "'" + sem]);
      }

      var syncAktifInfo = sinkronkanJadwalKeMasterGuru(ss, thn, sem);

      return createJsonResponse({
        status: 'success',
        message: 'Term aktif jadwal berhasil diatur ke ' + thn + ' ' + sem + '.' + (syncAktifInfo && syncAktifInfo.updatedRows > 0 ? (' Master_Guru_Staf otomatis disesuaikan (' + syncAktifInfo.updatedRows + ' guru).') : ''),
        jadwalAktif: { tahunAjaran: thn, semester: sem },
        masterSync: syncAktifInfo
      });
    } else if (action === 'saveSettings') {
      var newSettings = payload.settings || payload.data || {};
      var settingsSheet = findSheetFlexible(ss, ['Pengaturan_Aplikasi', 'Pengaturan Aplikasi', 'Pengaturan', 'Settings'], ['pengaturan', 'setting']);
      if (!settingsSheet) {
        settingsSheet = ss.insertSheet('Pengaturan_Aplikasi');
      }
      settingsSheet.clearContents();
      settingsSheet.appendRow(['Key', 'Value']);
      var keys = Object.keys(newSettings);
      for (var s = 0; s < keys.length; s++) {
        var key = keys[s];
        // Jangan pernah simpan webAppUrl atau adminPin ke Sheets
        if (key !== 'webAppUrl' && key !== 'adminPin') {
          var rawVal = newSettings[key];
          if (rawVal === undefined || rawVal === null) continue;
          var val = (typeof rawVal === 'object') ? JSON.stringify(rawVal) : String(rawVal);
          // waktu, tanggal, dan koordinat disimpan sebagai teks agar tidak rusak oleh locale Sheets
          if (
            key === 'jamMasukThreshold' ||
            key === 'autoAlpaBatasAkhirJam' ||
            key === 'waReminderJam' ||
            key === 'waMorningBriefJam' ||
            key === 'waEveningBriefJam' ||
            key === 'quotaTanggalMulai' ||
            key === 'autoAlpaMulaiTanggal' ||
            key === 'schoolLatitude' ||
            key === 'schoolLongitude'
          ) {
            settingsSheet.appendRow([key, "'" + val]);
          } else {
            settingsSheet.appendRow([key, val]);
          }
        }
      }
      if (newSettings.jadwalTahunAjaran || newSettings.jadwalSemester) {
        sinkronkanJadwalKeMasterGuru(
          ss,
          newSettings.jadwalTahunAjaran ? String(newSettings.jadwalTahunAjaran).trim() : '',
          newSettings.jadwalSemester ? String(newSettings.jadwalSemester).trim() : ''
        );
      }
      return createJsonResponse({ status: 'success', message: 'Pengaturan berhasil disimpan di Google Sheets.' });
    } else if (action === 'saveCuti') {
      var cData = payload.data || payload;
      if (!cData || !cData.nama || !cData.tanggalMulai || !cData.tanggalSelesai) {
        return createJsonResponse({ status: 'error', message: 'Field Nama, Tanggal Mulai, dan Tanggal Selesai cuti wajib diisi.' });
      }

      var cutiLock = LockService.getScriptLock();
      try {
        cutiLock.waitLock(30000);
      } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }

      try {
        var cutiSheet = ensureCutiSheet(ss);
        var cutiId = String(cData.id || ('CUTI-REC-' + Date.now())).trim();
        var rowVals = [
          cutiId,
          String(cData.waktuPengajuan || Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss')),
          String(cData.nama).trim(),
          String(cData.jabatan || '-').trim(),
          String(cData.peran || '-').trim(),
          String(cData.jenisCuti || 'Cuti').trim(),
          "'" + String(cData.tanggalMulai).trim(),
          "'" + String(cData.tanggalSelesai).trim(),
          Number(cData.jumlahHariEfektif) || 1,
          String(cData.cakupan || 'wajib_hadir').trim(),
          String(cData.guruPengganti || '-').trim() || '-',
          String(cData.nomorSurat || '-').trim() || '-',
          String(cData.catatan || '-').trim() || '-',
          String(cData.statusPengajuan || 'Aktif').trim()
        ];

        var existingRows = cutiSheet.getDataRange().getValues();
        var targetCutiRow = -1;
        for (var ci = 1; ci < existingRows.length; ci++) {
          if (String(existingRows[ci][0] || '').trim() === cutiId) {
            targetCutiRow = ci + 1;
            break;
          }
        }

        if (targetCutiRow > -1) {
          cutiSheet.getRange(targetCutiRow, 1, 1, 14).setValues([rowVals]);
        } else {
          cutiSheet.appendRow(rowVals);
        }

        return createJsonResponse({
          status: 'success',
          message: 'Data pengajuan cuti berhasil disimpan ke sheet Data_Cuti.',
          id: cutiId
        });
      } finally {
        cutiLock.releaseLock();
      }
    } else if (action === 'deleteCuti') {
      var delId = String(payload.id || '').trim();
      var alsoDeleteLogs = payload.alsoDeleteLogs === true;
      var delNama = String(payload.nama || '').trim().toLowerCase();
      var delStart = String(payload.tanggalMulai || '').trim();
      var delEnd = String(payload.tanggalSelesai || '').trim();

      var delLock = LockService.getScriptLock();
      try {
        delLock.waitLock(30000);
      } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }

      try {
        var cutiSheetDel = findSheetFlexible(ss, ['Data_Cuti', 'Data Cuti'], ['cuti']);
        var deletedCutiRows = 0;
        if (cutiSheetDel && delId) {
          var cRows = cutiSheetDel.getDataRange().getValues();
          for (var cr = cRows.length - 1; cr >= 1; cr--) {
            if (String(cRows[cr][0] || '').trim() === delId) {
              cutiSheetDel.deleteRow(cr + 1);
              deletedCutiRows++;
            }
          }
        }

        var deletedLogRows = 0;
        if (alsoDeleteLogs && delNama && delStart && delEnd) {
          var logSheetDel = findSheetFlexible(ss, ['Log_Presensi', 'Log Presensi', 'Data_Presensi', 'Presensi', 'Log'], ['log_presensi', 'log presensi', 'data_presensi', 'presensi']);
          if (logSheetDel) {
            var lRows = logSheetDel.getDataRange().getValues();
            for (var lr = lRows.length - 1; lr >= 1; lr--) {
              var lNama = String(lRows[lr][4] || '').trim().toLowerCase();
              var lTgl = formatDate(lRows[lr][2]).trim();
              var lSt = String(lRows[lr][8] || '').trim().toLowerCase();
              if (lNama === delNama && lSt === 'cuti' && lTgl >= delStart && lTgl <= delEnd) {
                logSheetDel.deleteRow(lr + 1);
                deletedLogRows++;
              }
            }
          }
        }

        return createJsonResponse({
          status: 'success',
          message: 'Data cuti berhasil dihapus (' + deletedCutiRows + ' catatan cuti, ' + deletedLogRows + ' baris Log_Presensi).',
          deletedCutiRows: deletedCutiRows,
          deletedLogRows: deletedLogRows
        });
      } finally {
        delLock.releaseLock();
      }
    } else if (action === 'batchSaveCuti') {
      var records = payload.records || payload.data || [];
      if (!Array.isArray(records) || records.length === 0) {
        return createJsonResponse({ status: 'error', message: 'Tidak ada data cuti untuk disinkronkan.' });
      }
      var bCutiLock = LockService.getScriptLock();
      try {
        bCutiLock.waitLock(30000);
      } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }
      try {
        var bCutiSheet = ensureCutiSheet(ss);
        var existCuti = bCutiSheet.getDataRange().getValues();
        var existIdMap = {};
        var existSigMap = {};
        for (var ei = 1; ei < existCuti.length; ei++) {
          var eId = String(existCuti[ei][0] || '').trim();
          var eNama = String(existCuti[ei][2] || '').trim().toLowerCase();
          var eMulai = formatDate(existCuti[ei][6]).trim();
          var eSelesai = formatDate(existCuti[ei][7]).trim();
          if (eId) existIdMap[eId] = ei + 1;
          if (eNama && eMulai) existSigMap[eNama + '|' + eMulai + '|' + eSelesai] = ei + 1;
        }
        var bAppend = [];
        var bUpdated = 0;
        for (var bi = 0; bi < records.length; bi++) {
          var rec = records[bi];
          if (!rec || !rec.nama || !rec.tanggalMulai) continue;
          var rId = String(rec.id || ('CUTI-REC-' + Date.now() + '-' + bi)).trim();
          var rMulai = String(rec.tanggalMulai).trim();
          var rSelesai = String(rec.tanggalSelesai || rMulai).trim();
          var rSig = String(rec.nama).trim().toLowerCase() + '|' + rMulai + '|' + rSelesai;
          var rowArr = [
            rId,
            String(rec.waktuPengajuan || Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss')),
            String(rec.nama).trim(),
            String(rec.jabatan || '-').trim(),
            String(rec.peran || '-').trim(),
            String(rec.jenisCuti || 'Cuti').trim(),
            "'" + rMulai,
            "'" + rSelesai,
            Number(rec.jumlahHariEfektif) || 1,
            String(rec.cakupan || 'wajib_hadir').trim(),
            String(rec.guruPengganti || '-').trim() || '-',
            String(rec.nomorSurat || '-').trim() || '-',
            String(rec.catatan || '-').trim() || '-',
            String(rec.statusPengajuan || 'Aktif').trim()
          ];
          var targetR = existIdMap[rId] || existSigMap[rSig] || -1;
          if (targetR > -1) {
            bCutiSheet.getRange(targetR, 1, 1, 14).setValues([rowArr]);
            bUpdated++;
          } else {
            bAppend.push(rowArr);
            existIdMap[rId] = 999999;
            existSigMap[rSig] = 999999;
          }
        }
        if (bAppend.length > 0) {
          var startCRow = Math.max(bCutiSheet.getLastRow(), 1) + 1;
          bCutiSheet.getRange(startCRow, 1, bAppend.length, 14).setValues(bAppend);
        }
        return createJsonResponse({
          status: 'success',
          message: 'Sinkronisasi Data_Cuti selesai: ' + bAppend.length + ' ditambahkan, ' + bUpdated + ' diperbarui.',
          inserted: bAppend.length,
          updated: bUpdated
        });
      } finally {
        bCutiLock.releaseLock();
      }
    } else if (action === 'revokeCuti') {
      var revId = String(payload.id || '').trim();
      var revNama = String(payload.nama || '').trim().toLowerCase();
      var revEffectiveDate = String(payload.effectiveDate || '').trim();
      var revOldEnd = String(payload.oldTanggalSelesai || '').trim();
      var revNewEnd = String(payload.newTanggalSelesai || '').trim();
      var revNewDays = payload.newJumlahHariEfektif !== undefined ? Number(payload.newJumlahHariEfektif) : null;
      var revStatus = String(payload.statusPengajuan || 'Dicabut').trim();
      var revCatatan = payload.catatan !== undefined ? String(payload.catatan) : null;

      if (!revNama || !revEffectiveDate) {
        return createJsonResponse({ status: 'error', message: 'Field nama dan effectiveDate wajib diisi untuk mencabut cuti.' });
      }

      var revLock = LockService.getScriptLock();
      try {
        revLock.waitLock(30000);
      } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }

      try {
        var cutiSheetRev = ensureCutiSheet(ss);
        var revRows = cutiSheetRev.getDataRange().getValues();
        var updatedCutiRows = 0;
        for (var ri = 1; ri < revRows.length; ri++) {
          var rowId = String(revRows[ri][0] || '').trim();
          var rowNama = String(revRows[ri][2] || '').trim().toLowerCase();
          var rowMulai = formatDate(revRows[ri][6]).trim();
          var rowSelesai = formatDate(revRows[ri][7]).trim();
          var matchesId = revId && rowId === revId;
          var matchesSig = !revId && rowNama === revNama && (!revOldEnd || rowSelesai === revOldEnd || (revEffectiveDate >= rowMulai && revEffectiveDate <= rowSelesai));
          if (matchesId || matchesSig) {
            if (revNewEnd) {
              cutiSheetRev.getRange(ri + 1, 8).setValue("'" + revNewEnd);
            }
            if (revNewDays !== null && !isNaN(revNewDays)) {
              cutiSheetRev.getRange(ri + 1, 9).setValue(revNewDays);
            }
            if (revCatatan !== null) {
              cutiSheetRev.getRange(ri + 1, 13).setValue(revCatatan || '-');
            }
            cutiSheetRev.getRange(ri + 1, 14).setValue(revStatus);
            updatedCutiRows++;
            break;
          }
        }

        var logSheetRev = findSheetFlexible(ss, ['Log_Presensi', 'Log Presensi', 'Data_Presensi', 'Presensi', 'Log'], ['log_presensi', 'log presensi', 'data_presensi', 'presensi']);
        var deletedRevLogs = 0;
        if (logSheetRev) {
          var lRevRows = logSheetRev.getDataRange().getValues();
          for (var lri = lRevRows.length - 1; lri >= 1; lri--) {
            var lRevNama = String(lRevRows[lri][4] || '').trim().toLowerCase();
            var lRevTgl = formatDate(lRevRows[lri][2]).trim();
            var lRevSt = String(lRevRows[lri][8] || '').trim().toLowerCase();
            if (
              lRevNama === revNama &&
              lRevSt === 'cuti' &&
              lRevTgl >= revEffectiveDate &&
              (!revOldEnd || lRevTgl <= revOldEnd)
            ) {
              logSheetRev.deleteRow(lri + 1);
              deletedRevLogs++;
            }
          }
        }

        return createJsonResponse({
          status: 'success',
          message: 'Cuti berhasil dicabut/diaktifkan kembali (' + updatedCutiRows + ' catatan Data_Cuti diperbarui, ' + deletedRevLogs + ' baris Cuti mulai ' + revEffectiveDate + ' dihapus dari Log_Presensi).',
          updatedCutiRows: updatedCutiRows,
          deletedLogRows: deletedRevLogs
        });
      } finally {
        revLock.releaseLock();
      }
    } else if (action === 'saveSp') {
      var sData = payload.data || payload;
      if (!sData || !sData.nama || !sData.nomorSurat) {
        return createJsonResponse({ status: 'error', message: 'Field Nama dan Nomor Surat wajib diisi.' });
      }
      var spLock = LockService.getScriptLock();
      try {
        spLock.waitLock(30000);
      } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }
      try {
        var spSheet = ensureSpSheet(ss);
        var spId = String(sData.id || ('SP-REC-' + Date.now())).trim();
        var spRows = spSheet.getDataRange().getValues();
        if (spSheet.getLastColumn() < 28 && spSheet.getLastRow() >= 1) {
          spSheet.getRange(1, 28).setValue('Rincian Pelanggaran');
        }
        var spRowVals = [
          spId,
          String(sData.waktuDibuat || Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone() || 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss')),
          "'" + String(sData.nomorSurat).trim(),
          "'" + String(sData.tanggalSurat || '').trim(),
          String(sData.tahap || 'Teguran / Pembinaan I').trim(),
          String(sData.jenisDokumen || 'berita_acara_pembinaan').trim(),
          String(sData.penerbit || 'Waka Kurikulum').trim(),
          Number(sData.urutanKe) || 1,
          String(sData.nama).trim(),
          "'" + String(sData.nipNty || '-').trim(),
          String(sData.jabatan || '-').trim(),
          String(sData.mataPelajaran || '-').trim(),
          String(sData.lokasiPertemuan || 'Ruang Kurikulum SMP Nurul Abror Al-Robbaniyin').trim(),
          String(sData.alasanUtama || '-').trim(),
          sData.tanggalRapatAbsen ? ("'" + String(sData.tanggalRapatAbsen).trim()) : '',
          String(sData.periodeBulan || '-').trim(),
          String(sData.persentaseKehadiran || '-').trim(),
          String(sData.pelanggaranLainnya || '-').trim(),
          String(sData.catatanKlarifikasi || '-').trim(),
          sData.disertaiPemanggilan === true || String(sData.disertaiPemanggilan) === 'true' ? 'YA' : 'TIDAK',
          sData.tanggalPemanggilan ? ("'" + String(sData.tanggalPemanggilan).trim()) : '',
          sData.jamPemanggilan ? ("'" + String(sData.jamPemanggilan).trim()) : '',
          String(sData.tempatPemanggilan || '-').trim(),
          String(sData.riwayatTerkait || '-').trim(),
          String(sData.namaPenandatangan || '-').trim(),
          "'" + String(sData.nipPenandatangan || '-').trim(),
          String(sData.statusTindakLanjut || 'Diterbitkan').trim(),
          String(sData.rincianPelanggaran || '-').trim()
        ];

        var targetSpRow = -1;
        for (var si = 1; si < spRows.length; si++) {
          if (String(spRows[si][0] || '').trim() === spId) {
            targetSpRow = si + 1;
            break;
          }
        }
        if (targetSpRow > -1) {
          spSheet.getRange(targetSpRow, 1, 1, 28).setValues([spRowVals]);
        } else {
          spSheet.appendRow(spRowVals);
        }
        return createJsonResponse({
          status: 'success',
          message: 'Catatan & Nomor Surat SP/Pembinaan tersimpan ke sheet Data_SP.',
          id: spId
        });
      } finally {
        spLock.releaseLock();
      }
    } else if (action === 'deleteSp') {
      var delSpId = String(payload.id || '').trim();
      if (!delSpId) {
        return createJsonResponse({ status: 'error', message: 'ID surat wajib diisi.' });
      }
      var delSpLock = LockService.getScriptLock();
      try {
        delSpLock.waitLock(30000);
      } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }
      try {
        var spSheetDel = findSheetFlexible(ss, ['Data_SP', 'Data SP'], ['data_sp', 'surat_peringatan']);
        var deletedSpRows = 0;
        if (spSheetDel) {
          var sRows = spSheetDel.getDataRange().getValues();
          for (var sr = sRows.length - 1; sr >= 1; sr--) {
            if (String(sRows[sr][0] || '').trim() === delSpId) {
              spSheetDel.deleteRow(sr + 1);
              deletedSpRows++;
            }
          }
        }
        return createJsonResponse({
          status: 'success',
          message: 'Catatan SP/Pembinaan berhasil dihapus (' + deletedSpRows + ' baris).',
          deletedSpRows: deletedSpRows
        });
      } finally {
        delSpLock.releaseLock();
      }
    } else if (action === 'saveKegiatanPanitia') {
      var panLock = LockService.getScriptLock();
      try { panLock.waitLock(30000); } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }
      try {
        var panItems = Array.isArray(payload.records) ? payload.records : (Array.isArray(payload.data) ? payload.data : []);
        var panSheet = ensureKegiatanPanitiaSheet(ss);
        panSheet.clearContents();
        panSheet.appendRow(['ID', 'Jabatan_Panitia', 'Nama', 'Uraian_Tugas', 'Jam_Hadir_Khusus', 'Aktif']);
        if (panItems.length > 0) {
          var panRows = panItems.map(function(p, idx) {
            return [
              String(p.id || ('PAN-' + (idx + 1))),
              String(p.jabatanPanitia || 'Anggota').trim(),
              String(p.nama || '').trim(),
              String(p.uraianTugas || '-').trim(),
              p.jamHadirKhusus ? ("'" + String(p.jamHadirKhusus).trim()) : '',
              p.aktif === false ? 'false' : 'true'
            ];
          });
          panSheet.getRange(2, 1, panRows.length, 6).setValues(panRows);
        }
        return createJsonResponse({ status: 'success', message: 'Susunan Panitia Kegiatan berhasil disimpan ke sheet Kegiatan_Panitia (' + panItems.length + ' orang).' });
      } finally {
        panLock.releaseLock();
      }
    } else if (action === 'saveKegiatanJadwal') {
      var kjLock = LockService.getScriptLock();
      try { kjLock.waitLock(30000); } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }
      try {
        var kjItems = Array.isArray(payload.records) ? payload.records : (Array.isArray(payload.data) ? payload.data : []);
        var kjSheet = ensureKegiatanJadwalSheet(ss);
        kjSheet.clearContents();
        kjSheet.appendRow(['ID', 'Tanggal', 'Hari', 'Jam_Ke', 'Ruang', 'Mata_Pelajaran', 'Nama_Pengawas', 'Waktu_Mulai', 'Waktu_Selesai', 'Jam_Hadir_Khusus']);
        if (kjItems.length > 0) {
          var kjRows = kjItems.map(function(s, idx) {
            return [
              String(s.id || ('KEG-J-' + (idx + 1))),
              "'" + String(s.tanggal || '').trim(),
              String(s.hari || '').trim(),
              Number(s.jamKe) || 1,
              String(s.ruang || '-').trim(),
              String(s.mataPelajaran || '-').trim(),
              String(s.namaPengawas || '').trim(),
              "'" + String(s.waktuMulai || '07:30').trim(),
              "'" + String(s.waktuSelesai || '09:00').trim(),
              s.jamHadirKhusus ? ("'" + String(s.jamHadirKhusus).trim()) : ''
            ];
          });
          kjSheet.getRange(2, 1, kjRows.length, 10).setValues(kjRows);
        }
        return createJsonResponse({ status: 'success', message: 'Jadwal Pengawas Kegiatan berhasil disimpan ke sheet Kegiatan_Jadwal (' + kjItems.length + ' baris).' });
      } finally {
        kjLock.releaseLock();
      }
    } else if (action === 'saveKegiatanLog') {
      var klData = payload.data || payload;
      if (!klData || !klData.nama || !klData.tanggal) {
        return createJsonResponse({ status: 'error', message: 'Nama dan Tanggal presensi kegiatan wajib diisi.' });
      }
      var klLock = LockService.getScriptLock();
      try { klLock.waitLock(30000); } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }
      try {
        var klSheet = ensureKegiatanLogSheet(ss);
        var klId = String(klData.id || ('KEG-LOG-' + Date.now()));
        var klRow = [
          klId,
          String(klData.timestamp || Utilities.formatDate(new Date(), getSchoolTimeZone(ss), 'yyyy-MM-dd HH:mm:ss')),
          String(klData.kegiatanId || 'ASAS').trim(),
          String(klData.namaKegiatan || 'Kegiatan Sekolah').trim(),
          "'" + String(klData.tanggal).trim(),
          String(klData.hari || '').trim(),
          String(klData.nama).trim(),
          String(klData.peranKegiatan || 'Pengawas').trim(),
          String(klData.detailTugas || '-').trim(),
          klData.jamDatang && klData.jamDatang !== '-' ? ("'" + String(klData.jamDatang).trim()) : '-',
          klData.batasHadir ? ("'" + String(klData.batasHadir).trim()) : '',
          String(klData.status || 'Tepat Waktu').trim(),
          String(klData.keterangan || '').trim(),
          String(klData.metodePresensi || 'Manual').trim(),
          String(klData.koordinatLokasi || '').trim(),
          String(klData.penggantiUntuk || '').trim()
        ];
        var klExisting = klSheet.getDataRange().getValues();
        var klKey = normalizeKegiatanKeyGs(klData.nama) + '_' + String(klData.tanggal).trim();
        var klTargetRow = -1;
        for (var ki = 1; ki < klExisting.length; ki++) {
          var exKey = normalizeKegiatanKeyGs(klExisting[ki][6]) + '_' + formatDate(klExisting[ki][4]);
          if (String(klExisting[ki][0] || '').trim() === klId || exKey === klKey) {
            klTargetRow = ki + 1;
            break;
          }
        }
        if (klTargetRow > 0) {
          klSheet.getRange(klTargetRow, 1, 1, 16).setValues([klRow]);
        } else {
          klSheet.appendRow(klRow);
        }
        return createJsonResponse({ status: 'success', message: 'Presensi kegiatan tersimpan ke sheet Log_Presensi_Kegiatan.', id: klId });
      } finally {
        klLock.releaseLock();
      }
    } else if (action === 'batchSaveKegiatanLogs') {
      var klList = Array.isArray(payload.logs) ? payload.logs : (Array.isArray(payload.data) ? payload.data : []);
      var klAutoOnly = payload.autoAlpaOnly === true;
      if (klList.length === 0) {
        return createJsonResponse({ status: 'success', inserted: 0, updated: 0, message: 'Tidak ada data presensi kegiatan.' });
      }
      var klBatchLock = LockService.getScriptLock();
      try { klBatchLock.waitLock(30000); } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }
      try {
        var klBSheet = ensureKegiatanLogSheet(ss);
        var klBRows = klBSheet.getDataRange().getValues();
        var klMap = {};
        for (var kbi = 1; kbi < klBRows.length; kbi++) {
          var kKey = normalizeKegiatanKeyGs(klBRows[kbi][6]) + '_' + formatDate(klBRows[kbi][4]);
          if (kKey !== '_') klMap[kKey] = kbi + 1;
        }
        var klIns = 0;
        var klUpd = 0;
        var klAppend = [];
        for (var kbj = 0; kbj < klList.length; kbj++) {
          var it = klList[kbj];
          if (!it || !it.nama || !it.tanggal) continue;
          var itKey = normalizeKegiatanKeyGs(it.nama) + '_' + String(it.tanggal).trim();
          var itRow = [
            String(it.id || ('KEG-LOG-' + Date.now() + '-' + kbj)),
            String(it.timestamp || Utilities.formatDate(new Date(), getSchoolTimeZone(ss), 'yyyy-MM-dd HH:mm:ss')),
            String(it.kegiatanId || 'ASAS').trim(),
            String(it.namaKegiatan || 'Kegiatan Sekolah').trim(),
            "'" + String(it.tanggal).trim(),
            String(it.hari || '').trim(),
            String(it.nama).trim(),
            String(it.peranKegiatan || 'Pengawas').trim(),
            String(it.detailTugas || '-').trim(),
            it.jamDatang && it.jamDatang !== '-' ? ("'" + String(it.jamDatang).trim()) : '-',
            it.batasHadir ? ("'" + String(it.batasHadir).trim()) : '',
            String(it.status || 'Tepat Waktu').trim(),
            String(it.keterangan || '').trim(),
            String(it.metodePresensi || 'Manual').trim(),
            String(it.koordinatLokasi || '').trim(),
            String(it.penggantiUntuk || '').trim()
          ];
          if (klMap[itKey]) {
            if (!klAutoOnly) {
              klBSheet.getRange(klMap[itKey], 1, 1, 16).setValues([itRow]);
              klUpd++;
            }
          } else {
            klAppend.push(itRow);
            klMap[itKey] = 999999;
            klIns++;
          }
        }
        if (klAppend.length > 0) {
          var klStart = Math.max(klBSheet.getLastRow(), 1) + 1;
          klBSheet.getRange(klStart, 1, klAppend.length, 16).setValues(klAppend);
        }
        return createJsonResponse({
          status: 'success',
          inserted: klIns,
          updated: klUpd,
          message: 'Presensi kegiatan tersimpan: ' + klIns + ' baru, ' + klUpd + ' diperbarui.'
        });
      } finally {
        klBatchLock.releaseLock();
      }
    } else if (action === 'deleteKegiatanLog') {
      var delKlId = String(payload.id || '').trim();
      var klDelLock = LockService.getScriptLock();
      try { klDelLock.waitLock(30000); } catch (lockErr) {
        return createJsonResponse({ status: 'error', message: 'Server sedang sibuk. Coba beberapa saat lagi.' });
      }
      try {
        var klDelSheet = ensureKegiatanLogSheet(ss);
        var dRows = klDelSheet.getDataRange().getValues();
        var dCount = 0;
        for (var dr = dRows.length - 1; dr >= 1; dr--) {
          if (String(dRows[dr][0] || '').trim() === delKlId) {
            klDelSheet.deleteRow(dr + 1);
            dCount++;
          }
        }
        return createJsonResponse({ status: 'success', deleted: dCount, message: 'Log kegiatan dihapus (' + dCount + ' baris).' });
      } finally {
        klDelLock.releaseLock();
      }
    } else if (action === 'sendWaReminder') {
      var remRes = kirimPengingatWaBelumAbsenSekarang(
        payload.forceSend === true,
        payload.customMessage ? String(payload.customMessage) : '',
        payload.appPublicUrl ? String(payload.appPublicUrl) : '',
        payload.mode ? String(payload.mode) : 'belum_absen',
        payload.targetDate ? String(payload.targetDate) : ''
      );
      return createJsonResponse(remRes);
    } else if (action === 'saveMengajar') {
      var mRec = payload.data || {};
      if (!mRec.tanggal || !mRec.sesi || !mRec.kelas) {
        return createJsonResponse({ status: 'error', message: 'Field tanggal, sesi, dan kelas wajib diisi.' });
      }
      var mSaveLock = LockService.getScriptLock();
      mSaveLock.waitLock(10000);
      try {
        var savedMengajar = upsertMengajarLogGs(ss, mRec);
        return createJsonResponse({
          status: 'success',
          data: savedMengajar,
          message: 'Presensi mengajar ' + savedMengajar.kelas + ' (' + savedMengajar.sesi + ') tersimpan di Log_Presensi_Mengajar.'
        });
      } finally {
        mSaveLock.releaseLock();
      }
    } else if (action === 'deleteMengajar') {
      var mDelId = String(payload.id || '').trim();
      if (!mDelId) return createJsonResponse({ status: 'error', message: 'ID wajib diisi.' });
      var mDelLock = LockService.getScriptLock();
      mDelLock.waitLock(10000);
      try {
        var mDelCount = deleteMengajarLogGs(ss, mDelId);
        return createJsonResponse({ status: 'success', deleted: mDelCount, message: 'Log mengajar dihapus (' + mDelCount + ' baris).' });
      } finally {
        mDelLock.releaseLock();
      }
    } else if (action === 'sendWaPersonal') {
      var pRes = kirimWaPribadiSesiSekarang(
        payload.forceSend === true,
        payload.tanggal ? String(payload.tanggal) : '',
        payload.sesi ? String(payload.sesi) : '',
        payload.appPublicUrl ? String(payload.appPublicUrl) : ''
      );
      return createJsonResponse(pRes);
    } else if (action === 'registerDevice') {
      var devLock = LockService.getScriptLock();
      devLock.waitLock(10000);
      try {
        var regRes = registerDeviceGs(ss, payload);
        return createJsonResponse(regRes);
      } finally {
        devLock.releaseLock();
      }
    } else if (action === 'resetDeviceBinding') {
      var resetRole = null;
      try {
        resetRole = checkPin(payload.pin);
      } catch (err) {
        return createJsonResponse({ status: 'error', message: err.message || String(err) });
      }
      if (resetRole !== 'admin') {
        return createJsonResponse({ status: 'error', message: 'Reset perangkat hanya diizinkan untuk Admin (PIN Admin tidak valid).' });
      }
      var rstLock = LockService.getScriptLock();
      rstLock.waitLock(10000);
      try {
        var rstRes = resetDeviceBindingGs(ss, payload);
        return createJsonResponse(rstRes);
      } finally {
        rstLock.releaseLock();
      }
    } else if (action === 'installAutoTriggers') {
      try {
        pasangTriggerAutoAlpaOtomatis();
        pasangTriggerPengingatWa0830();
        pasangTriggerWaPribadiMengajar();
        return createJsonResponse({
          status: 'success',
          installed: true,
          waGatewayStatus: getWaGatewayStatus(ss),
          message: 'Semua trigger otomatis (Auto-Alpa, Pengingat Grup WA 06:00/08:30/19:00, dan WA Pribadi Mengajar tiap 5 menit) berhasil dipasang.'
        });
      } catch (trigErr) {
        return createJsonResponse({
          status: 'error',
          installed: false,
          message: 'Izin ScriptApp belum diberikan dari editor Apps Script. Buka Ekstensi > Apps Script, pilih fungsi pasangkanSemuaTriggerOtomatis di menu atas, lalu klik Jalankan (Run) 1 kali untuk menyetujui izin Google. Detail: ' + String(trigErr)
        });
      }
    }
    
    return createJsonResponse({ status: 'error', message: 'Aksi tidak dikenali.' });
  } catch (error) {
    return createJsonResponse({ status: 'error', message: error.toString() });
  }
}

/**
 * Jalankan fungsi ini secara manual di editor Apps Script (tombol Run/Jalankan)
 * untuk membuat seluruh sheet (termasuk Data_Cuti & Data_SP) dan memigrasikan data cuti dari Log_Presensi.
 */
function setupDanCekDatabase() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('Spreadsheet aktif tidak ditemukan. Buka Apps Script melalui Google Sheet: Ekstensi > Apps Script.');
  }
  ensureSheets(ss);
  var syncRes = sinkronkanJadwalKeMasterGuru(ss);
  var cutiList = getCutiData(ss);
  var spList = getSpData(ss);
  var logList = getLogData(ss);
  Logger.log('=== CEK DATABASE PRESENSI ===');
  Logger.log('Spreadsheet: ' + ss.getName());
  Logger.log('Jumlah Log_Presensi: ' + logList.length);
  Logger.log('Jumlah Data_Cuti: ' + cutiList.length);
  Logger.log('Jumlah Data_SP: ' + spList.length);
  Logger.log('Sinkron Jadwal -> Master Guru: ' + JSON.stringify(syncRes));
  return {
    spreadsheet: ss.getName(),
    logsCount: logList.length,
    cutiCount: cutiList.length,
    spCount: spList.length,
    masterSync: syncRes
  };
}

/**
 * Jalankan fungsi ini SEKALI di editor Apps Script untuk mengaktifkan
 * Trigger Otomatis setiap 15 menit yang mencatat "Tidak Hadir / Alpa"
 * setelah melewati 90 menit dari jam masuk / jadwal wajib hadir (meski browser tidak dibuka).
 */
function pasangTriggerAutoAlpaOtomatis() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'prosesAutoAlpaHarian') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('prosesAutoAlpaHarian')
    .timeBased()
    .everyMinutes(15)
    .create();
  Logger.log('Trigger otomatis prosesAutoAlpaHarian (setiap 15 menit) berhasil diaktifkan.');
}

function parseTimeMinutesGs(str) {
  if (!str) return null;
  var m = String(str).match(/(\\d{1,2})[:.](\\d{2})/);
  if (!m) return null;
  var h = parseInt(m[1], 10);
  var min = parseInt(m[2], 10);
  if (isNaN(h) || isNaN(min) || h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function formatMinutesGs(mins) {
  var h = Math.floor(mins / 60);
  var m = mins % 60;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}

function getSchoolTimeZone(ss) {
  var rawTz = ss ? String(ss.getSpreadsheetTimeZone() || '').trim() : '';
  if (!rawTz || rawTz === 'GMT' || rawTz === 'UTC' || rawTz.indexOf('America/') === 0 || rawTz.indexOf('US/') === 0 || rawTz.indexOf('Europe/') === 0) {
    return 'Asia/Jakarta';
  }
  return rawTz;
}

function getHariFromIsoGs(isoDate) {
  var parts = String(isoDate || '').trim().split('-');
  if (parts.length !== 3) return '';
  var d = new Date(Date.UTC(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10)));
  var dayNames = ['Ahad', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  return dayNames[d.getUTCDay()] || '';
}

function addDaysToIsoGs(isoDate, deltaDays) {
  var parts = String(isoDate || '').trim().split('-');
  if (parts.length !== 3) return '';
  var d = new Date(Date.UTC(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10) + (deltaDays || 0)));
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}

function resolveAppPublicUrlGs(ss, customAppUrl, cfg) {
  var props = PropertiesService.getScriptProperties();
  var candidates = [
    customAppUrl,
    cfg && cfg.waAppPublicUrl,
    props.getProperty('APP_PUBLIC_URL'),
    'https://wibisono85.github.io/PRESENSI/'
  ];
  for (var i = 0; i < candidates.length; i++) {
    var u = String(candidates[i] || '').trim();
    if (!u) continue;
    if (u.indexOf('ais-dev-') > -1 || u.indexOf('ais-pre-') > -1 || u.indexOf('localhost') > -1 || u.indexOf('127.0.0.1') > -1) {
      continue;
    }
    return u;
  }
  return 'https://wibisono85.github.io/PRESENSI/';
}

function getJakartaNowParts(ss) {
  var tz = getSchoolTimeZone(ss);
  var now = new Date();
  var todayISO = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  var isoDay = parseInt(Utilities.formatDate(now, tz, 'u'), 10); // 1=Senin..5=Jumat,6=Sabtu,7=Ahad
  var isoDayMap = { 1: 'Senin', 2: 'Selasa', 3: 'Rabu', 4: 'Kamis', 5: 'Jumat', 6: 'Sabtu', 7: 'Ahad' };
  var hariIni = isoDayMap[isoDay] || getHariFromIsoGs(todayISO);
  var hh = parseInt(Utilities.formatDate(now, tz, 'HH'), 10) || 0;
  var mm = parseInt(Utilities.formatDate(now, tz, 'mm'), 10) || 0;
  return {
    tz: tz,
    now: now,
    todayISO: todayISO,
    hariIni: hariIni,
    nowMins: hh * 60 + mm
  };
}

function parseHolidayListGs(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map(function(d) { return String(d || '').trim(); }).filter(function(d) { return /^\\d{4}-\\d{2}-\\d{2}$/.test(d); });
  }
  var str = String(raw || '').trim();
  if (!str) return [];
  var items = [];
  if (str.charAt(0) === '[') {
    try {
      var parsed = JSON.parse(str);
      if (Array.isArray(parsed)) items = parsed;
    } catch (e) {
      items = str.split(/[\\s,;]+/);
    }
  } else {
    items = str.split(/[\\s,;]+/);
  }
  return items.map(function(d) { return String(d || '').trim(); }).filter(function(d) { return /^\\d{4}-\\d{2}-\\d{2}$/.test(d); });
}

function isHolidayDateGs(isoDate, cfg) {
  var clean = String(isoDate || '').trim();
  if (!clean) return false;
  if (getHariFromIsoGs(clean) === 'Jumat') return true;
  var list = parseHolidayListGs(cfg ? cfg.hariLibur : '');
  return list.indexOf(clean) > -1;
}

/**
 * Mengisi otomatis status "Alpa / Tidak Hadir" bagi Guru & Staf wajib hadir
 * yang belum melakukan presensi melebihi grace period (default +90 menit).
 */
function prosesAutoAlpaHarian() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return 0;
  ensureSheets(ss);

  var cfg = getSettingsData(ss) || {};
  if (String(cfg.autoAlpaEnabled || 'true').toLowerCase() === 'false') {
    return 0;
  }

  var nowParts = getJakartaNowParts(ss);
  var todayISO = nowParts.todayISO;
  var hariIni = nowParts.hariIni;
  if (hariIni === 'Jumat' || isHolidayDateGs(todayISO, cfg)) return 0;

  var startDate = String(cfg.autoAlpaMulaiTanggal || todayISO).trim();
  if (startDate && todayISO < startDate) return 0;

  var graceMenit = parseInt(String(cfg.autoAlpaGraceMenit || '90'), 10);
  if (isNaN(graceMenit) || graceMenit < 15) graceMenit = 90;
  var threshold = String(cfg.jamMasukThreshold || '07:25').trim() || '07:25';
  var toleransiGuru = parseInt(String(cfg.guruToleransiMenit || '0'), 10) || 0;
  var guruTanpaJadwalWajib = String(cfg.guruTanpaJadwalWajibHadir || 'false').toLowerCase() === 'true';
  var cutoffMode = String(cfg.autoAlpaCutoffMode || 'setelah_jam_masuk').trim();
  var batasAkhirJam = String(cfg.autoAlpaBatasAkhirJam || '09:00').trim();

  var overrides = {};
  if (cfg.attendanceRuleOverrides) {
    try { overrides = JSON.parse(cfg.attendanceRuleOverrides); } catch (e) {}
  }

  var nowMins = nowParts.nowMins;
  var masterList = getMasterData(ss);
  var cutiList = getCutiData(ss).filter(function(c) { return !c.statusPengajuan || c.statusPengajuan === 'Aktif'; });

  // Evaluasi Mode Kegiatan / Ujian Khusus (mis. ASAS) jika aktif pada todayISO
  var kCfg = parseKegiatanConfigGs(cfg);
  var isKegiatanToday = isKegiatanActiveOnDateGs(todayISO, kCfg, cfg);
  var kegiatanAlpaAdded = 0;
  if (isKegiatanToday) {
    var kGrace = parseInt(String(kCfg.graceMenitAutoAlpa || graceMenit || 90), 10) || 90;
    var kDuties = getDailyKegiatanDutiesGs(ss, todayISO, kCfg, masterList);
    var kLogs = getKegiatanLogsData(ss);
    var kExistMap = {};
    for (var kli = 0; kli < kLogs.length; kli++) {
      if (kLogs[kli].tanggal === todayISO && kLogs[kli].nama) {
        kExistMap[normalizeKegiatanKeyGs(kLogs[kli].nama)] = true;
      }
    }
    var kAppend = [];
    for (var kdi = 0; kdi < kDuties.length; kdi++) {
      var kd = kDuties[kdi];
      if (kExistMap[kd.personKey]) continue;
      var kOnCuti = cutiList.some(function(c) {
        return normalizeKegiatanKeyGs(c.nama) === kd.personKey &&
          c.tanggalMulai && todayISO >= c.tanggalMulai && todayISO <= (c.tanggalSelesai || c.tanggalMulai);
      });
      if (kOnCuti) continue;
      var kBatasMins = parseTimeMinutesGs(kd.batasHadir) || 440;
      var kDeadMins = kBatasMins + kGrace;
      if (nowMins <= kDeadMins) continue;
      var kDeadStr = formatMinutesGs(kDeadMins);
      var kSlug = kd.personKey.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28);
      kAppend.push([
        'KEG-ALPA-' + todayISO + '-' + kSlug,
        todayISO + ' ' + kDeadStr + ':00',
        String(kCfg.id || 'ASAS'),
        String(kCfg.namaKegiatan || 'Kegiatan Sekolah'),
        "'" + todayISO,
        hariIni,
        kd.nama,
        kd.peranKegiatan,
        kd.detailTugas,
        '-',
        "'" + kd.batasHadir,
        'Alpa',
        '[Otomatis Kegiatan] Tidak mengisi presensi ' + (kCfg.namaKegiatan || 'Kegiatan') + ' hingga ' + kDeadStr + ' WIB (+' + kGrace + ' mnt dari batas ' + kd.batasHadir + ' WIB).',
        'Manual',
        '',
        ''
      ]);
    }
    if (kAppend.length > 0) {
      var klSheetAuto = ensureKegiatanLogSheet(ss);
      var klLast = Math.max(klSheetAuto.getLastRow(), 1);
      klSheetAuto.getRange(klLast + 1, 1, kAppend.length, 16).setValues(kAppend);
      kegiatanAlpaAdded = kAppend.length;
    }
    if (String(kCfg.modeRegulerSelamaKegiatan || 'ganti_jadwal_kegiatan') === 'ganti_jadwal_kegiatan') {
      return kegiatanAlpaAdded;
    }
  }

  var logs = getLogData(ss);
  var jRes = getJadwalData(ss);
  var jadwalRows = jRes.rows || [];
  var activeTahun = jRes.jadwalAktif ? jRes.jadwalAktif.tahunAjaran : '';
  var activeSem = jRes.jadwalAktif ? jRes.jadwalAktif.semester : '';

  var existMap = {};
  for (var li = 0; li < logs.length; li++) {
    if (logs[li].tanggal === todayISO && logs[li].nama) {
      existMap[String(logs[li].nama).trim().toLowerCase()] = true;
    }
  }

  var toAppend = [];
  for (var mi = 0; mi < masterList.length; mi++) {
    var m = masterList[mi];
    var nama = String(m.nama || '').trim();
    if (!nama) continue;
    var norm = nama.toLowerCase();
    if (existMap[norm]) continue;

    var onCuti = cutiList.some(function(c) {
      return String(c.nama || '').trim().toLowerCase() === norm &&
        c.tanggalMulai && todayISO >= c.tanggalMulai && todayISO <= (c.tanggalSelesai || c.tanggalMulai);
    });
    if (onCuti) continue;

    var jabLower = String(m.jabatan || '').toLowerCase();
    var isBk = jabLower.indexOf('bk') > -1 || jabLower.indexOf('bimbingan') > -1 || jabLower.indexOf('konseling') > -1;
    var kodeGuru = m.kodeGuru ? parseInt(String(m.kodeGuru), 10) : 0;

    var todaySlots = jadwalRows.filter(function(s) {
      if (activeTahun && s.tahunAjaran && s.tahunAjaran !== activeTahun) return false;
      if (activeSem && s.semester && s.semester !== activeSem) return false;
      if (String(s.hari || '').toLowerCase() !== hariIni.toLowerCase()) return false;
      if (kodeGuru > 0 && s.kodeGuru === kodeGuru) return true;
      return String(s.namaGuru || '').trim().toLowerCase() === norm;
    });

    var hasSlotAnyDay = jadwalRows.some(function(s) {
      if (activeTahun && s.tahunAjaran && s.tahunAjaran !== activeTahun) return false;
      if (activeSem && s.semester && s.semester !== activeSem) return false;
      if (kodeGuru > 0 && s.kodeGuru === kodeGuru) return true;
      return String(s.namaGuru || '').trim().toLowerCase() === norm;
    });

    var rawPeran = String(m.peran || '').trim();
    var ruleMode = overrides[norm] || '';
    if (!ruleMode) {
      if (rawPeran === 'Guru') ruleMode = 'sesuai_jadwal';
      else if (rawPeran === 'Staf' || rawPeran === 'Guru BK') ruleMode = 'wajib_harian';
      else if (rawPeran === 'Guru+Staf' || rawPeran === 'Guru BK+Mengajar') ruleMode = 'ganda';
      else if (isBk) ruleMode = hasSlotAnyDay ? 'ganda' : 'wajib_harian';
      else if (hasSlotAnyDay) {
        var isStruk = /kepala sekolah|waka|kurikulum|kesiswaan|sarpras|humas|tu|tata usaha|ops|operator|keuangan|bendahara/i.test(jabLower);
        ruleMode = isStruk ? 'ganda' : 'sesuai_jadwal';
      } else {
        var isStrukNoSlot = /kepala sekolah|wakil kepala|wakasek|waka|kurikulum|kesiswaan|sarpras|humas|tata usaha|subag|staf|staff|operator|keuangan|bendahara|satpam|keamanan|penjaga|kebersihan|teknisi|perpustakaan|pustakawan|\\btu\\b|\\bops\\b/i.test(jabLower);
        var isGuruJabatan = /guru|wali kelas|pengajar|mapel/i.test(jabLower);
        ruleMode = (!isStrukNoSlot && isGuruJabatan) ? 'sesuai_jadwal' : 'wajib_harian';
      }
    }

    var hasTeachingToday = todaySlots.length > 0;
    if (isKegiatanToday && String(kCfg.modeRegulerSelamaKegiatan || '') === 'paralel_staf_tetap' && ruleMode !== 'wajib_harian') {
      continue;
    }
    var wajibHadir = (ruleMode === 'wajib_harian' || ruleMode === 'ganda') ? true : (hasTeachingToday || guruTanpaJadwalWajib);
    if (!wajibHadir) continue;

    var firstSlotStart = null;
    for (var si = 0; si < todaySlots.length; si++) {
      var jm = parseTimeMinutesGs(todaySlots[si].jamMulai);
      if (jm !== null && (firstSlotStart === null || jm < firstSlotStart)) {
        firstSlotStart = jm;
      }
    }

    var entryMins = parseTimeMinutesGs(threshold) || 445;
    if (ruleMode === 'sesuai_jadwal' && firstSlotStart !== null) {
      entryMins = Math.max(0, firstSlotStart - toleransiGuru);
    } else if (ruleMode === 'ganda' && firstSlotStart !== null) {
      entryMins = Math.min(entryMins, Math.max(0, firstSlotStart - toleransiGuru));
    }

    var deadlineMins = entryMins + graceMenit;
    if (cutoffMode === 'batas_akhir_tetap' && batasAkhirJam) {
      var fMins = parseTimeMinutesGs(batasAkhirJam);
      if (fMins !== null) {
        deadlineMins = ruleMode === 'sesuai_jadwal'
          ? Math.max(fMins, entryMins + graceMenit)
          : Math.max(fMins, entryMins + 30);
      }
    }

    if (nowMins <= deadlineMins) continue;

    var alpaStatus = ruleMode === 'sesuai_jadwal'
      ? 'Alpa (Jadwal Mengajar)'
      : (isBk ? 'Alpa (Wajib Hadir Guru BK)' : 'Alpa (Wajib Hadir Staf)');
    var deadlineStr = formatMinutesGs(deadlineMins);
    var entryStr = formatMinutesGs(entryMins);
    var slug = norm.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32);

    toAppend.push([
      'AUTO-ALPA-' + todayISO + '-' + slug,
      todayISO + ' ' + deadlineStr + ':00',
      todayISO,
      hariIni,
      nama,
      m.jabatan || '-',
      hasTeachingToday ? todaySlots.map(function(s) { return s.sesi + ': ' + s.namaMapel + ' (' + s.kelas + ')'; }).join(', ') : (isBk ? 'Tugas Bimbingan & Konseling (Guru BK)' : 'Tugas Kantor / Operasional Sekolah'),
      '-',
      alpaStatus,
      '[Otomatis Sistem: Tidak Hadir] Tidak mengisi presensi hingga batas maksimal ' + deadlineStr + ' WIB (+' + graceMenit + ' menit dari jam masuk ' + entryStr + ' WIB).',
      rawPeran || (isBk ? (hasSlotAnyDay ? 'Guru BK+Mengajar' : 'Guru BK') : (ruleMode === 'sesuai_jadwal' ? 'Guru' : (ruleMode === 'ganda' ? 'Guru+Staf' : 'Staf'))),
      (ruleMode === 'wajib_harian' || ruleMode === 'ganda') ? ("'" + threshold) : '',
      (ruleMode === 'wajib_harian' || ruleMode === 'ganda') ? 'Alpa' : '-',
      hasTeachingToday ? ("'" + formatMinutesGs(Math.max(0, (firstSlotStart || 450) - toleransiGuru))) : '',
      hasTeachingToday ? 'Alpa' : '-'
    ]);
  }

  if (toAppend.length > 0) {
    var logSheet = findSheetFlexible(ss, ['Log_Presensi', 'Log Presensi', 'Data_Presensi', 'Presensi', 'Log'], ['log_presensi', 'log presensi', 'data_presensi', 'presensi']);
    ensureLogHeaders(logSheet);
    var lastRow = Math.max(logSheet.getLastRow(), 1);
    logSheet.getRange(lastRow + 1, 1, toAppend.length, 15).setValues(toAppend);
  }
  return toAppend.length;
}

/**
 * Jalankan fungsi ini SEKALI di editor Apps Script untuk mengaktifkan
 * Pengingat Otomatis ke Grup WhatsApp Sekolah setiap pukul 08:30 WIB
 * (memerlukan WA_GATEWAY_TOKEN & WA_GROUP_ID di Script Properties / Pengaturan).
 */
function pasangTriggerPengingatWa0830() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'cekDanKirimPengingatWa0830') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('cekDanKirimPengingatWa0830')
    .timeBased()
    .everyMinutes(15)
    .create();
  Logger.log('Trigger otomatis cekDanKirimPengingatWa0830 (setiap 15 menit, kirim 1x/hari tepat setelah pukul 08:30 WIB) berhasil diaktifkan.');
}

function pasangTriggerWaPribadiMengajar() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'cekDanKirimWaPribadiMengajar') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('cekDanKirimWaPribadiMengajar')
    .timeBased()
    .everyMinutes(5)
    .create();
  Logger.log('Trigger otomatis cekDanKirimWaPribadiMengajar (setiap 5 menit, kirim 5 menit sebelum sesi dimulai) berhasil diaktifkan.');
}

function pasangkanSemuaTriggerOtomatis() {
  pasangTriggerAutoAlpaOtomatis();
  pasangTriggerPengingatWa0830();
  pasangTriggerWaPribadiMengajar();
  Logger.log('Semua trigger otomatis (Auto-Alpa, Pengingat Grup WA 06:00/08:30/19:00, dan WA Pribadi Mengajar tiap 5 menit) berhasil diaktifkan.');
}

function getWaGatewayStatus(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties();
  var cfg = (ss ? getSettingsData(ss) : null) || {};
  var provider = String(props.getProperty('WA_GATEWAY_PROVIDER') || cfg.waGatewayProvider || 'fonnte').trim().toLowerCase();
  var gatewayUrl = String(props.getProperty('WA_GATEWAY_URL') || cfg.waGatewayUrl || '').trim();
  var token = String(props.getProperty('WA_GATEWAY_TOKEN') || '').trim();
  var groupId = String(props.getProperty('WA_GROUP_ID') || cfg.waGroupId || '').trim();
  var lastSentDate = String(props.getProperty('LAST_WA_REMINDER_DATE') || '').trim();
  var lastStatus = String(props.getProperty('LAST_WA_REMINDER_STATUS') || '').trim();
  var lastMorningDate = String(props.getProperty('LAST_WA_MORNING_DATE') || '').trim();
  var lastMorningStatus = String(props.getProperty('LAST_WA_MORNING_STATUS') || '').trim();
  var lastEveningDate = String(props.getProperty('LAST_WA_EVENING_DATE') || '').trim();
  var lastEveningStatus = String(props.getProperty('LAST_WA_EVENING_STATUS') || '').trim();
  var lastPersonalDate = String(props.getProperty('LAST_WA_PERSONAL_DATE') || '').trim();
  var lastPersonalStatus = String(props.getProperty('LAST_WA_PERSONAL_STATUS') || '').trim();
  var lastAutoDebug = String(props.getProperty('LAST_WA_AUTO_DEBUG') || '').trim();

  var effectiveUrl = gatewayUrl || (provider === 'fonnte' ? 'https://api.fonnte.com/send' : '');
  var hasAuth = provider === 'webhook' ? Boolean(effectiveUrl) : Boolean(token && effectiveUrl && groupId);
  if (provider === 'webhook' && !groupId) {
    // Custom webhook (n8n/Make/bot) may hardcode target group internally
    hasAuth = Boolean(effectiveUrl);
  }

  var waTriggerInstalled = null;
  var waPersonalTriggerInstalled = null;
  var autoAlpaTriggerInstalled = null;
  var triggerCheckError = '';
  try {
    var triggers = ScriptApp.getProjectTriggers();
    waTriggerInstalled = false;
    waPersonalTriggerInstalled = false;
    autoAlpaTriggerInstalled = false;
    for (var ti = 0; ti < triggers.length; ti++) {
      var fn = triggers[ti].getHandlerFunction();
      if (fn === 'cekDanKirimPengingatWa0830') waTriggerInstalled = true;
      if (fn === 'cekDanKirimWaPribadiMengajar') waPersonalTriggerInstalled = true;
      if (fn === 'prosesAutoAlpaHarian') autoAlpaTriggerInstalled = true;
    }
  } catch (trigErr) {
    triggerCheckError = String(trigErr);
  }

  return {
    configured: hasAuth,
    provider: provider,
    hasToken: Boolean(token),
    hasGroupId: Boolean(groupId),
    hasGatewayUrl: Boolean(effectiveUrl),
    lastSentDate: lastSentDate,
    lastStatus: lastStatus,
    lastMorningDate: lastMorningDate,
    lastMorningStatus: lastMorningStatus,
    lastEveningDate: lastEveningDate,
    lastEveningStatus: lastEveningStatus,
    lastPersonalDate: lastPersonalDate,
    lastPersonalStatus: lastPersonalStatus,
    lastAutoDebug: lastAutoDebug,
    waTriggerInstalled: waTriggerInstalled,
    waPersonalTriggerInstalled: waPersonalTriggerInstalled,
    autoAlpaTriggerInstalled: autoAlpaTriggerInstalled,
    triggerCheckError: triggerCheckError
  };
}

function buildWaReminder0830Data(ss, customAppUrl) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheets(ss);

  var cfg = getSettingsData(ss) || {};
  var nowParts = getJakartaNowParts(ss);
  var todayISO = nowParts.todayISO;
  var hariIni = nowParts.hariIni;
  var reminderJam = String(cfg.waReminderJam || '08:30').trim() || '08:30';
  var reminderMins = parseTimeMinutesGs(reminderJam);
  if (reminderMins === null) reminderMins = 510;

  if (hariIni === 'Jumat' || isHolidayDateGs(todayISO, cfg)) {
    return {
      isHoliday: true,
      tanggal: todayISO,
      hari: hariIni,
      reminderJam: reminderJam,
      totalBelumAbsen: 0,
      segeraAlpaList: [],
      jadwalSiangList: [],
      penggantiList: [],
      messageText: hariIni === 'Jumat'
        ? 'Hari Jumat adalah hari libur sekolah. Tidak ada pengingat presensi.'
        : 'Tanggal ' + todayISO + ' (' + hariIni + ') terdaftar sebagai hari libur sekolah. Tidak ada pengingat presensi.'
    };
  }

  var graceMenit = parseInt(String(cfg.autoAlpaGraceMenit || '90'), 10);
  if (isNaN(graceMenit) || graceMenit < 15) graceMenit = 90;
  var threshold = String(cfg.jamMasukThreshold || '07:25').trim() || '07:25';
  var toleransiGuru = parseInt(String(cfg.guruToleransiMenit || '0'), 10) || 0;
  var guruTanpaJadwalWajib = String(cfg.guruTanpaJadwalWajibHadir || 'false').toLowerCase() === 'true';
  var cutoffMode = String(cfg.autoAlpaCutoffMode || 'setelah_jam_masuk').trim();
  var batasAkhirJam = String(cfg.autoAlpaBatasAkhirJam || '09:00').trim();
  var overrides = {};
  if (cfg.attendanceRuleOverrides) {
    try { overrides = JSON.parse(cfg.attendanceRuleOverrides); } catch (e) {}
  }

  var masterList = getMasterData(ss);
  var cutiList = getCutiData(ss).filter(function(c) { return !c.statusPengajuan || c.statusPengajuan === 'Aktif'; });

  var kCfgRem = parseKegiatanConfigGs(cfg);
  if (isKegiatanActiveOnDateGs(todayISO, kCfgRem, cfg)) {
    var kRemDuties = getDailyKegiatanDutiesGs(ss, todayISO, kCfgRem, masterList);
    var kRemLogs = getKegiatanLogsData(ss);
    var kRemExist = {};
    for (var kr = 0; kr < kRemLogs.length; kr++) {
      if (kRemLogs[kr].tanggal === todayISO && kRemLogs[kr].nama) {
        kRemExist[normalizeKegiatanKeyGs(kRemLogs[kr].nama)] = true;
      }
    }
    var kPanBelum = [];
    var kPengBelum = [];
    for (var kd2 = 0; kd2 < kRemDuties.length; kd2++) {
      var itemD = kRemDuties[kd2];
      if (kRemExist[itemD.personKey]) continue;
      var kOnCuti2 = cutiList.some(function(c) {
        return normalizeKegiatanKeyGs(c.nama) === itemD.personKey &&
          c.tanggalMulai && todayISO >= c.tanggalMulai && todayISO <= (c.tanggalSelesai || c.tanggalMulai);
      });
      if (kOnCuti2) continue;
      if (itemD.peranKegiatan === 'Panitia' || itemD.peranKegiatan === 'Panitia & Pengawas') {
        kPanBelum.push(itemD);
      } else {
        kPengBelum.push(itemD);
      }
    }
    var kTotalBelum = kPanBelum.length + kPengBelum.length;
    var kAppUrl = resolveAppPublicUrlGs(ss, customAppUrl, cfg);
    var kLines = [
      "Assalamu'alaikum Wr. Wb.",
      '*PENGINGAT PRESENSI ' + String(kCfgRem.namaKegiatan || 'KEGIATAN').toUpperCase() + '*',
      'SMP Nurul Abror Al-Robbaniyin',
      'Hari/Tgl: ' + hariIni + ', ' + todayISO,
      ''
    ];
    if (kTotalBelum === 0) {
      kLines.push('Alhamdulillah, seluruh Panitia & Pengawas yang bertugas hari ini sudah tercatat presensi.');
      kLines.push("Terima kasih. Wassalamu'alaikum Wr. Wb.");
    } else {
      if (kPanBelum.length > 0) {
        kLines.push('📋 *PANITIA BELUM PRESENSI — WAJIB HADIR (Batas ' + (kCfgRem.jamHadirPanitia || '07:00') + ' WIB):*');
        for (var kp = 0; kp < kPanBelum.length; kp++) {
          kLines.push((kp + 1) + '. *' + kPanBelum[kp].nama + '* — *WAJIB HADIR* (' + kPanBelum[kp].detailTugas + ' | Batas ' + kPanBelum[kp].batasHadir + ' WIB)');
        }
        kLines.push('');
      }
      if (kPengBelum.length > 0) {
        kLines.push('🏫 *PENGAWAS RUANG BELUM PRESENSI — WAJIB HADIR (Batas ' + (kCfgRem.jamHadirPengawas || '07:20') + ' WIB):*');
        for (var kpg = 0; kpg < kPengBelum.length; kpg++) {
          kLines.push((kpg + 1) + '. *' + kPengBelum[kpg].nama + '* — *WAJIB HADIR* (' + kPengBelum[kpg].detailTugas + ' | Batas ' + kPengBelum[kpg].batasHadir + ' WIB)');
        }
        kLines.push('');
      }
      kLines.push('Mohon segera melakukan scan presensi di sekolah atau ajukan Izin/Sakit/Tugas dari Presensi Mandiri jika berhalangan.');
      if (kAppUrl) kLines.push('🔗 Link Presensi: ' + kAppUrl);
      kLines.push('');
      kLines.push("Terima kasih. Wassalamu'alaikum Wr. Wb.");
    }
    return {
      isHoliday: false,
      tanggal: todayISO,
      hari: hariIni,
      reminderJam: reminderJam,
      totalBelumAbsen: kTotalBelum,
      segeraAlpaList: kPanBelum.concat(kPengBelum).map(function(x) {
        return { nama: x.nama, peran: x.peranKegiatan, ringkasanJadwal: x.detailTugas, jamMasukSeharusnya: x.batasHadir };
      }),
      jadwalSiangList: [],
      penggantiList: [],
      messageText: kLines.join('\\n')
    };
  }

  var logs = getLogData(ss);
  var jRes = getJadwalData(ss);
  var jadwalRows = jRes.rows || [];
  var activeTahun = jRes.jadwalAktif ? jRes.jadwalAktif.tahunAjaran : '';
  var activeSem = jRes.jadwalAktif ? jRes.jadwalAktif.semester : '';

  var existMap = {};
  for (var li = 0; li < logs.length; li++) {
    if (logs[li].tanggal === todayISO && logs[li].nama) {
      existMap[String(logs[li].nama).trim().toLowerCase()] = true;
    }
  }

  var segeraAlpaList = [];
  var jadwalSiangList = [];
  var penggantiList = [];
  var masterDutyByName = {};

  for (var mi = 0; mi < masterList.length; mi++) {
    var m = masterList[mi];
    var nama = String(m.nama || '').trim();
    if (!nama) continue;
    var norm = nama.toLowerCase();

    var jabLower = String(m.jabatan || '').toLowerCase();
    var isBk = jabLower.indexOf('bk') > -1 || jabLower.indexOf('bimbingan') > -1 || jabLower.indexOf('konseling') > -1;
    var kodeGuru = m.kodeGuru ? parseInt(String(m.kodeGuru), 10) : 0;

    var todaySlots = jadwalRows.filter(function(s) {
      if (activeTahun && s.tahunAjaran && s.tahunAjaran !== activeTahun) return false;
      if (activeSem && s.semester && s.semester !== activeSem) return false;
      if (String(s.hari || '').toLowerCase() !== hariIni.toLowerCase()) return false;
      if (kodeGuru > 0 && s.kodeGuru === kodeGuru) return true;
      return String(s.namaGuru || '').trim().toLowerCase() === norm;
    });

    var hasSlotAnyDay = jadwalRows.some(function(s) {
      if (activeTahun && s.tahunAjaran && s.tahunAjaran !== activeTahun) return false;
      if (activeSem && s.semester && s.semester !== activeSem) return false;
      if (kodeGuru > 0 && s.kodeGuru === kodeGuru) return true;
      return String(s.namaGuru || '').trim().toLowerCase() === norm;
    });

    var rawPeran = String(m.peran || '').trim();
    var ruleMode = overrides[norm] || '';
    if (!ruleMode) {
      if (rawPeran === 'Guru') ruleMode = 'sesuai_jadwal';
      else if (rawPeran === 'Staf' || rawPeran === 'Guru BK') ruleMode = 'wajib_harian';
      else if (rawPeran === 'Guru+Staf' || rawPeran === 'Guru BK+Mengajar') ruleMode = 'ganda';
      else if (isBk) ruleMode = hasSlotAnyDay ? 'ganda' : 'wajib_harian';
      else if (hasSlotAnyDay) {
        var isStruk = /kepala sekolah|waka|kurikulum|kesiswaan|sarpras|humas|tu|tata usaha|ops|operator|keuangan|bendahara/i.test(jabLower);
        ruleMode = isStruk ? 'ganda' : 'sesuai_jadwal';
      } else {
        var isStrukNoSlot = /kepala sekolah|wakil kepala|wakasek|waka|kurikulum|kesiswaan|sarpras|humas|tata usaha|subag|staf|staff|operator|keuangan|bendahara|satpam|keamanan|penjaga|kebersihan|teknisi|perpustakaan|pustakawan|\\btu\\b|\\bops\\b/i.test(jabLower);
        var isGuruJabatan = /guru|wali kelas|pengajar|mapel/i.test(jabLower);
        ruleMode = (!isStrukNoSlot && isGuruJabatan) ? 'sesuai_jadwal' : 'wajib_harian';
      }
    }

    var hasTeachingToday = todaySlots.length > 0;
    var isDailyDuty = (ruleMode === 'wajib_harian' || ruleMode === 'ganda');
    masterDutyByName[norm] = {
      hasTeachingToday: hasTeachingToday,
      isDailyDuty: isDailyDuty,
      todaySlots: todaySlots
    };

    if (existMap[norm]) continue;

    var onCuti = cutiList.some(function(c) {
      return String(c.nama || '').trim().toLowerCase() === norm &&
        c.tanggalMulai && todayISO >= c.tanggalMulai && todayISO <= (c.tanggalSelesai || c.tanggalMulai);
    });
    if (onCuti) continue;

    var wajibHadir = isDailyDuty ? true : (hasTeachingToday || guruTanpaJadwalWajib);
    if (!wajibHadir) continue;

    var firstSlotStart = null;
    for (var si = 0; si < todaySlots.length; si++) {
      var jm = parseTimeMinutesGs(todaySlots[si].jamMulai);
      if (jm !== null && (firstSlotStart === null || jm < firstSlotStart)) {
        firstSlotStart = jm;
      }
    }

    var entryMins = parseTimeMinutesGs(threshold) || 445;
    if (ruleMode === 'sesuai_jadwal' && firstSlotStart !== null) {
      entryMins = Math.max(0, firstSlotStart - toleransiGuru);
    } else if (ruleMode === 'ganda' && firstSlotStart !== null) {
      entryMins = Math.min(entryMins, Math.max(0, firstSlotStart - toleransiGuru));
    }

    var deadlineMins = entryMins + graceMenit;
    if (cutoffMode === 'batas_akhir_tetap' && batasAkhirJam) {
      var fMins = parseTimeMinutesGs(batasAkhirJam);
      if (fMins !== null) {
        deadlineMins = ruleMode === 'sesuai_jadwal'
          ? Math.max(fMins, entryMins + graceMenit)
          : Math.max(fMins, entryMins + 30);
      }
    }

    var peranLabel = rawPeran || (isBk ? (hasSlotAnyDay ? 'Guru BK+Mengajar' : 'Guru BK') : (ruleMode === 'sesuai_jadwal' ? 'Guru' : (ruleMode === 'ganda' ? 'Guru+Staf' : 'Staf')));
    var jadwalLabel = hasTeachingToday
      ? todaySlots.map(function(s) { return s.sesi + ': ' + s.namaMapel + ' (' + s.kelas + ')'; }).join(', ')
      : (isBk ? 'Wajib Hadir Guru BK' : 'Wajib Hadir Harian');

    var objItem = {
      nama: nama,
      peran: peranLabel,
      hasTeachingToday: hasTeachingToday,
      ringkasanJadwal: jadwalLabel,
      jamMasukSeharusnya: formatMinutesGs(entryMins),
      deadlineTime: formatMinutesGs(deadlineMins)
    };

    if (entryMins <= reminderMins) {
      segeraAlpaList.push(objItem);
    } else {
      jadwalSiangList.push(objItem);
    }
  }

  // Sertakan guru pengganti aktif HANYA jika guru yang digantikan memang memiliki jadwal/tugas hari ini
  for (var ci = 0; ci < cutiList.length; ci++) {
    var c = cutiList[ci];
    if (!c.tanggalMulai || todayISO < c.tanggalMulai || todayISO > (c.tanggalSelesai || c.tanggalMulai)) continue;
    var rawPengganti = String(c.guruPengganti || '').trim();
    if (!rawPengganti || rawPengganti === '-') continue;

    var cutiNorm = String(c.nama || '').trim().toLowerCase();
    var cutiDuty = masterDutyByName[cutiNorm];
    if (cutiDuty && !cutiDuty.hasTeachingToday && !cutiDuty.isDailyDuty) continue;

    var parts = rawPengganti.split(/[;|\\/\\n]+|,(?!\\s*(?:S\\.|M\\.|Drs?\\.?|H\\.|Hj\\.|A\\.Md|Lc|Ph\\.D|Pd|Ag|Kom|Mat|SE|SH|MM|BA|SS|Fil))/i);
    for (var pi = 0; pi < parts.length; pi++) {
      var seg = String(parts[pi] || '').trim();
      if (!seg) continue;

      var classMatch = seg.match(/\\b(KELAS\\s+[0-9A-Za-z-]+(?:\\s*(?:&|dan|s\\/d|-)\\s*[0-9A-Za-z-]+)?)\\b/i);
      var classNote = classMatch ? classMatch[1].trim() : '';
      var subName = classMatch ? seg.replace(classMatch[0], '').trim() : seg;
      subName = subName.replace(/^[\\s,.\\-–—•()]+|[\\s,.\\-–—•()]+$/g, '').trim();
      if (!subName || subName.length < 3) continue;
      if (/^(?:-|tugas\\s*lks|lks|tugas\\s*mandiri|mandiri|tugas\\s*kelas|tidak\\s*ada|belum\\s*ada|tanpa\\s*pengganti|kosong|none)$/i.test(subName)) continue;

      if (cutiDuty && classNote) {
        if (!cutiDuty.hasTeachingToday) continue;
        var noteNumMatch = classNote.toUpperCase().replace(/\\bVIII\\b/g, '8').replace(/\\bVII\\b/g, '7').replace(/\\bIX\\b/g, '9').match(/[789][A-Z]?/g);
        if (noteNumMatch && noteNumMatch.length > 0) {
          var hasMatchingClass = cutiDuty.todaySlots.some(function(sl) {
            var k = String(sl.kelas || '').toUpperCase().replace(/\\bVIII\\b/g, '8').replace(/\\bVII\\b/g, '7').replace(/\\bIX\\b/g, '9').replace(/\\s+/g, '');
            return noteNumMatch.some(function(tok) { return k.indexOf(tok) > -1; });
          });
          if (!hasMatchingClass) continue;
        }
      }

      var subNorm = subName.toLowerCase();
      if (existMap[subNorm]) continue;
      var subDuty = masterDutyByName[subNorm];
      if (subDuty && (subDuty.hasTeachingToday || subDuty.isDailyDuty || guruTanpaJadwalWajib)) continue;

      penggantiList.push({
        nama: subName,
        ringkasanJadwal: 'Menggantikan ' + c.nama + (classNote ? ' (' + classNote + ')' : '')
      });
      existMap[subNorm] = true;
    }
  }

  var totalBelum = segeraAlpaList.length + jadwalSiangList.length + penggantiList.length;
  var appUrl = resolveAppPublicUrlGs(ss, customAppUrl, cfg);

  var lines = [
    "Assalamu'alaikum Wr. Wb.",
    '*PENGINGAT PRESENSI GURU & STAF (PKL. ' + reminderJam + ' WIB)*',
    'SMP Nurul Abror Al-Robbaniyin',
    'Hari/Tgl: ' + hariIni + ', ' + todayISO,
    ''
  ];

  if (totalBelum === 0) {
    lines.push('Alhamdulillah, seluruh guru & staf wajib hadir hari ini sudah tercatat presensi.');
    lines.push("Terima kasih. Wassalamu'alaikum Wr. Wb.");
  } else {
    if (segeraAlpaList.length > 0) {
      lines.push('⚠️ *BELUM PRESENSI — WAJIB HADIR (Segera Sebelum Auto-Alpa +' + graceMenit + ' mnt):*');
      for (var u = 0; u < segeraAlpaList.length; u++) {
        var ui = segeraAlpaList[u];
        var infoTxt = ui.hasTeachingToday ? ui.ringkasanJadwal : ui.peran;
        lines.push((u + 1) + '. *' + ui.nama + '* — *WAJIB HADIR* (' + infoTxt + ' | Tutup Auto: *' + ui.deadlineTime + ' WIB*)');
      }
      lines.push('');
    }
    if (jadwalSiangList.length > 0) {
      lines.push('🕒 *BELUM PRESENSI — WAJIB HADIR (Jadwal Mengajar Siang Hari Ini):*');
      for (var l = 0; l < jadwalSiangList.length; l++) {
        var li2 = jadwalSiangList[l];
        lines.push((l + 1) + '. *' + li2.nama + '* — *WAJIB HADIR* — ' + li2.ringkasanJadwal + ' (Masuk ' + li2.jamMasukSeharusnya + ' WIB, Tutup Auto ' + li2.deadlineTime + ' WIB)');
      }
      lines.push('');
    }
    if (penggantiList.length > 0) {
      lines.push('🔄 *BELUM PRESENSI — WAJIB HADIR (Guru Pengganti Sementara):*');
      for (var p = 0; p < penggantiList.length; p++) {
        lines.push((p + 1) + '. *' + penggantiList[p].nama + '* — *WAJIB HADIR* (' + penggantiList[p].ringkasanJadwal + ')');
      }
      lines.push('');
    }
    lines.push('Mohon segera melakukan presensi di sekolah agar tidak tercatat *Tidak Hadir / Alpa* secara otomatis oleh sistem.');
    lines.push('Jika berhalangan (*Izin / Sakit / Dinas Luar*), silakan ajukan langsung dari rumah melalui Presensi Mandiri (tanpa GPS) & cantumkan tugas untuk siswa.');
    if (appUrl) {
      lines.push('🔗 Link Presensi: ' + appUrl);
    }
    lines.push('');
    lines.push("Terima kasih atas perhatiannya. Wassalamu'alaikum Wr. Wb.");
  }

  return {
    isHoliday: false,
    tanggal: todayISO,
    hari: hariIni,
    reminderJam: reminderJam,
    reminderMins: reminderMins,
    totalBelumAbsen: totalBelum,
    segeraAlpaList: segeraAlpaList,
    jadwalSiangList: jadwalSiangList,
    penggantiList: penggantiList,
    messageText: lines.join('\\n')
  };
}

function sendWaViaGateway(ss, messageText, meta) {
  var props = PropertiesService.getScriptProperties();
  var cfg = (ss ? getSettingsData(ss) : null) || {};

  var provider = String(props.getProperty('WA_GATEWAY_PROVIDER') || cfg.waGatewayProvider || 'fonnte').trim().toLowerCase();
  var gatewayUrl = String(props.getProperty('WA_GATEWAY_URL') || cfg.waGatewayUrl || '').trim();
  var token = String(props.getProperty('WA_GATEWAY_TOKEN') || '').trim();
  var groupId = String(props.getProperty('WA_GROUP_ID') || cfg.waGroupId || '').trim();
  var groupLink = String(cfg.whatsappGroupUrl || 'https://chat.whatsapp.com/B8rLv6MTwFeHVf8Ejm70jC').trim();

  if (!gatewayUrl && provider === 'fonnte') {
    gatewayUrl = 'https://api.fonnte.com/send';
  }

  if (!gatewayUrl) {
    return { status: 'error', sent: false, message: 'URL WA Gateway belum dikonfigurasi di Script Properties (WA_GATEWAY_URL) atau Pengaturan.' };
  }

  if (provider !== 'webhook') {
    if (!token) {
      return { status: 'error', sent: false, message: 'WA_GATEWAY_TOKEN belum diisi di Script Properties Apps Script.' };
    }
    if (!groupId) {
      return { status: 'error', sent: false, message: 'ID Grup WA (WA_GROUP_ID, contoh: 120363xxx@g.us) belum diisi di Pengaturan atau Script Properties.' };
    }
  }

  var options = {
    method: 'post',
    muteHttpExceptions: true
  };

  if (provider === 'fonnte') {
    options.headers = { Authorization: token };
    options.payload = {
      target: groupId,
      message: messageText
    };
  } else if (provider === 'wablas') {
    options.headers = { Authorization: token };
    options.contentType = 'application/json';
    options.payload = JSON.stringify({
      phone: groupId,
      message: messageText,
      isGroup: true
    });
  } else {
    if (token) {
      options.headers = { Authorization: 'Bearer ' + token };
    }
    options.contentType = 'application/json';
    options.payload = JSON.stringify({
      groupId: groupId,
      groupLink: groupLink,
      message: messageText,
      tanggal: meta && meta.tanggal ? meta.tanggal : '',
      hari: meta && meta.hari ? meta.hari : '',
      belumAbsenCount: meta && meta.totalBelumAbsen !== undefined ? meta.totalBelumAbsen : 0
    });
  }

  try {
    var response = UrlFetchApp.fetch(gatewayUrl, options);
    var code = response.getResponseCode();
    var body = response.getContentText();
    var ok = code >= 200 && code < 300;
    var parsedBody = null;
    try { parsedBody = JSON.parse(body); } catch (e) {}
    if (ok && parsedBody && parsedBody.status === false) {
      ok = false;
    }
    var reasonText = parsedBody && (parsedBody.reason || parsedBody.message) ? String(parsedBody.reason || parsedBody.message) : body;
    return {
      status: ok ? 'success' : 'error',
      sent: ok,
      httpCode: code,
      gatewayResponse: body,
      message: ok
        ? 'Pengingat WA berhasil dikirim otomatis ke grup sekolah melalui ' + provider.toUpperCase() + '.'
        : 'Gateway menolak pengiriman (' + provider.toUpperCase() + ' HTTP ' + code + '): ' + reasonText
    };
  } catch (err) {
    return {
      status: 'error',
      sent: false,
      message: 'Gagal menghubungi WA Gateway: ' + (err.message || String(err))
    };
  }
}

function buildWaBriefDataGs(ss, mode, targetISOOverride, customAppUrl) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheets(ss);

  var cfg = getSettingsData(ss) || {};
  var nowParts = getJakartaNowParts(ss);
  var todayISO = nowParts.todayISO;
  var targetISO = (targetISOOverride && String(targetISOOverride).trim())
    ? String(targetISOOverride).trim()
    : (mode === 'malam_1900' ? addDaysToIsoGs(todayISO, 1) : todayISO);
  var targetHari = getHariFromIsoGs(targetISO) || nowParts.hariIni;

  if (targetHari === 'Jumat' || isHolidayDateGs(targetISO, cfg)) {
    return {
      isHoliday: true,
      skippedByScope: false,
      tanggal: targetISO,
      todayISO: todayISO,
      hari: targetHari,
      totalTargets: 0,
      totalBelumAbsen: 0,
      messageText: 'Tanggal ' + targetISO + ' (' + targetHari + ') adalah hari libur sekolah. Tidak ada jadwal pengingat.'
    };
  }

  var briefScope = String(cfg.waBriefScope || 'kegiatan_dan_reguler').trim();
  var kCfg = parseKegiatanConfigGs(cfg);
  var kegiatanActive = isKegiatanActiveOnDateGs(targetISO, kCfg, cfg);
  var appUrl = resolveAppPublicUrlGs(ss, customAppUrl, cfg);

  if (!kegiatanActive && briefScope === 'kegiatan_saja') {
    return {
      isHoliday: false,
      skippedByScope: true,
      tanggal: targetISO,
      todayISO: todayISO,
      hari: targetHari,
      totalTargets: 0,
      totalBelumAbsen: 0,
      messageText: 'Pengingat jadwal 06:00/19:00 diatur khusus saat periode Kegiatan/Ujian aktif.'
    };
  }

  var masterList = getMasterData(ss);

  if (kegiatanActive) {
    var panList = getKegiatanPanitiaData(ss);
    var jadList = getKegiatanJadwalData(ss);
    var duties = getDailyKegiatanDutiesGs(ss, targetISO, kCfg, masterList);
    var panitiaDuties = [];
    var pengawasDuties = [];
    for (var di = 0; di < duties.length; di++) {
      var dt = duties[di];
      if (dt.peranKegiatan === 'Panitia' || dt.peranKegiatan === 'Panitia & Pengawas') panitiaDuties.push(dt);
      if (dt.peranKegiatan === 'Pengawas' || dt.peranKegiatan === 'Panitia & Pengawas') pengawasDuties.push(dt);
    }

    var slotsTarget = jadList.filter(function(s) { return s.tanggal === targetISO; });
    slotsTarget.sort(function(a, b) {
      if (a.jamKe !== b.jamKe) return a.jamKe - b.jamKe;
      var na = parseInt(String(a.ruang).replace(/[^0-9]/g, ''), 10) || 999;
      var nb = parseInt(String(b.ruang).replace(/[^0-9]/g, ''), 10) || 999;
      if (na !== nb) return na - nb;
      return String(a.ruang).localeCompare(String(b.ruang));
    });

    var kNamaUpp = String(kCfg.namaKegiatan || 'KEGIATAN SEKOLAH').toUpperCase();
    var jamPanDef = String(kCfg.jamHadirPanitia || '07:00').trim() || '07:00';
    var jamPengDef = String(kCfg.jamHadirPengawas || '07:20').trim() || '07:20';

    if (mode === 'malam_1900') {
      var eLines = [
        "Assalamu'alaikum Wr. Wb.",
        '*PENGINGAT JADWAL TUGAS BESOK — ' + kNamaUpp + '*',
        'SMP Nurul Abror Al-Robbaniyin',
        '🗓️ Besok: *' + targetHari + ', ' + targetISO + '*',
        ''
      ];
      if (duties.length === 0) {
        eLines.push('Belum ada petugas Panitia atau Pengawas terjadwal pada ' + targetHari + ', ' + targetISO + '.');
        eLines.push("Wassalamu'alaikum Wr. Wb.");
        return {
          isHoliday: false,
          skippedByScope: false,
          tanggal: targetISO,
          todayISO: todayISO,
          hari: targetHari,
          totalTargets: 0,
          totalBelumAbsen: 0,
          messageText: eLines.join('\\n')
        };
      }

      if (panitiaDuties.length > 0) {
        eLines.push('📋 *Panitia Bertugas (Hadir maks. ' + jamPanDef + ' WIB):*');
        var panRank = 0;
        for (var pi = 0; pi < panList.length; pi++) {
          if (!panList[pi].aktif) continue;
          panRank++;
          var pJam = panList[pi].jamHadirKhusus || jamPanDef;
          eLines.push(panRank + '. *' + panList[pi].nama + '* — ' + (panList[pi].jabatanPanitia || 'Panitia') + ' (' + pJam + ' WIB)');
        }
        eLines.push('');
      }

      if (slotsTarget.length > 0) {
        eLines.push('🏫 *Jadwal Pengawas Ruang Besok (Hadir maks. ' + jamPengDef + ' WIB):*');
        var jamSeen = {};
        var jamKeys = [];
        for (var si = 0; si < slotsTarget.length; si++) {
          var jk = slotsTarget[si].jamKe;
          if (!jamSeen[jk]) { jamSeen[jk] = []; jamKeys.push(jk); }
          jamSeen[jk].push(slotsTarget[si]);
        }
        jamKeys.sort(function(a, b) { return a - b; });
        for (var jki = 0; jki < jamKeys.length; jki++) {
          var jCode = jamKeys[jki];
          var jArr = jamSeen[jCode];
          var firstSl = jArr[0];
          eLines.push('• *Jam ' + jCode + '* (' + firstSl.waktuMulai + '–' + firstSl.waktuSelesai + ' WIB):');
          for (var jsi = 0; jsi < jArr.length; jsi++) {
            var sl = jArr[jsi];
            eLines.push('   - ' + sl.ruang + ': *' + sl.namaPengawas + '* (' + sl.mataPelajaran + ')');
          }
        }
        eLines.push('');
      }

      eLines.push('Mohon Bapak/Ibu Panitia & Pengawas mempersiapkan diri malam ini dan hadir tepat waktu sesuai jadwal besok.');
      eLines.push('Apabila besok berhalangan, mohon segera koordinasi dengan Ketua Panitia/Kurikulum atau ajukan melalui Presensi Mandiri.');
      if (appUrl) eLines.push('🔗 Link Presensi: ' + appUrl);
      eLines.push('');
      eLines.push("Selamat beristirahat. Wassalamu'alaikum Wr. Wb.");

      return {
        isHoliday: false,
        skippedByScope: false,
        tanggal: targetISO,
        todayISO: todayISO,
        hari: targetHari,
        totalTargets: duties.length,
        totalBelumAbsen: duties.length,
        messageText: eLines.join('\\n')
      };
    }

    // mode === 'pagi_0600' (Kegiatan)
    var mLines = [
      "Assalamu'alaikum Wr. Wb.",
      '*PENGINGAT PAGI & KESIAPAN TUGAS — ' + kNamaUpp + '*',
      'SMP Nurul Abror Al-Robbaniyin',
      '🗓️ Hari Ini: *' + targetHari + ', ' + targetISO + '*',
      '',
      '⏰ *Batas Kedatangan Hari Ini:*',
      '• Panitia (' + panitiaDuties.length + ' org): paling lambat pukul *' + jamPanDef + ' WIB*',
      '• Pengawas Ruang (' + pengawasDuties.length + ' org): paling lambat pukul *' + jamPengDef + ' WIB*',
      ''
    ];
    if (panitiaDuties.length > 0) {
      mLines.push('📋 *PANITIA BERTUGAS HARI INI — WAJIB HADIR:*');
      var panMoRank = 0;
      for (var pmi = 0; pmi < panList.length; pmi++) {
        if (!panList[pmi].aktif) continue;
        panMoRank++;
        var pmJam = panList[pmi].jamHadirKhusus || jamPanDef;
        mLines.push(panMoRank + '. *' + panList[pmi].nama + '* — *WAJIB HADIR* (' + (panList[pmi].jabatanPanitia || 'Panitia') + ' | ' + pmJam + ' WIB)');
      }
      mLines.push('');
    }
    if (pengawasDuties.length > 0) {
      mLines.push('🏫 *PENGAWAS BERTUGAS HARI INI — WAJIB HADIR:*');
      for (var pgi = 0; pgi < pengawasDuties.length; pgi++) {
        var pg = pengawasDuties[pgi];
        var mySlots = slotsTarget.filter(function(s) { return normalizeKegiatanKeyGs(s.namaPengawas) === pg.personKey; });
        var slotTxt = mySlots.map(function(s) { return 'J' + s.jamKe + ' ' + s.ruang; }).join(', ');
        mLines.push((pgi + 1) + '. *' + pg.nama + '* — *WAJIB HADIR*' + (slotTxt ? ' (' + slotTxt + ')' : ''));
      }
      mLines.push('');
    }
    if (targetISO === todayISO) {
      var kLogsMo = getKegiatanLogsData(ss);
      var kExistMo = {};
      for (var klm = 0; klm < kLogsMo.length; klm++) {
        if (kLogsMo[klm].tanggal === todayISO && kLogsMo[klm].nama) {
          kExistMo[normalizeKegiatanKeyGs(kLogsMo[klm].nama)] = true;
        }
      }
      var kBelumMo = [];
      for (var kdm = 0; kdm < duties.length; kdm++) {
        if (!kExistMo[duties[kdm].personKey]) {
          kBelumMo.push(duties[kdm]);
        }
      }
      if (kBelumMo.length > 0) {
        mLines.push('⚠️ *BELUM ABSEN — WAJIB HADIR (' + kBelumMo.length + ' org):*');
        for (var kbm = 0; kbm < kBelumMo.length; kbm++) {
          mLines.push((kbm + 1) + '. *' + kBelumMo[kbm].nama + '* — *WAJIB HADIR* (' + kBelumMo[kbm].peranKegiatan + ' | Batas ' + kBelumMo[kbm].batasHadir + ' WIB)');
        }
        mLines.push('');
      }
    }
    mLines.push('Mohon segera bersiap dan jangan lupa melakukan *scan presensi* setibanya di sekolah.');
    if (appUrl) mLines.push('🔗 Link Presensi: ' + appUrl);
    mLines.push('');
    mLines.push("Selamat bertugas, semoga lancar. Wassalamu'alaikum Wr. Wb.");

    return {
      isHoliday: false,
      skippedByScope: false,
      tanggal: targetISO,
      todayISO: todayISO,
      hari: targetHari,
      totalTargets: duties.length,
      totalBelumAbsen: duties.length,
      messageText: mLines.join('\\n')
    };
  }

  // Regular teaching day (Semester 2 / Hari KBM Reguler)
  var threshold = String(cfg.jamMasukThreshold || '07:25').trim() || '07:25';
  var toleransiGuru = parseInt(String(cfg.guruToleransiMenit || '0'), 10) || 0;
  var guruTanpaJadwalWajib = String(cfg.guruTanpaJadwalWajibHadir || 'false').toLowerCase() === 'true';
  var overrides = {};
  if (cfg.attendanceRuleOverrides) {
    try { overrides = JSON.parse(cfg.attendanceRuleOverrides); } catch (e) {}
  }
  var cutiList = getCutiData(ss).filter(function(c) { return !c.statusPengajuan || c.statusPengajuan === 'Aktif'; });
  var jRes = getJadwalData(ss);
  var jadwalRows = jRes.rows || [];
  var activeTahun = jRes.jadwalAktif ? jRes.jadwalAktif.tahunAjaran : '';
  var activeSem = jRes.jadwalAktif ? jRes.jadwalAktif.semester : '';

  var guruMengajar = [];
  var stafWajibList = [];

  for (var mi = 0; mi < masterList.length; mi++) {
    var m = masterList[mi];
    var nama = String(m.nama || '').trim();
    if (!nama) continue;
    var norm = nama.toLowerCase();

    var onCuti = cutiList.some(function(c) {
      return String(c.nama || '').trim().toLowerCase() === norm &&
        c.tanggalMulai && targetISO >= c.tanggalMulai && targetISO <= (c.tanggalSelesai || c.tanggalMulai);
    });
    if (onCuti) continue;

    var jabLower = String(m.jabatan || '').toLowerCase();
    var isBk = jabLower.indexOf('bk') > -1 || jabLower.indexOf('bimbingan') > -1 || jabLower.indexOf('konseling') > -1;
    var kodeGuru = m.kodeGuru ? parseInt(String(m.kodeGuru), 10) : 0;

    var daySlots = jadwalRows.filter(function(s) {
      if (activeTahun && s.tahunAjaran && s.tahunAjaran !== activeTahun) return false;
      if (activeSem && s.semester && s.semester !== activeSem) return false;
      if (String(s.hari || '').toLowerCase() !== targetHari.toLowerCase()) return false;
      if (kodeGuru > 0 && s.kodeGuru === kodeGuru) return true;
      return String(s.namaGuru || '').trim().toLowerCase() === norm;
    });
    var hasSlotAnyDay = jadwalRows.some(function(s) {
      if (activeTahun && s.tahunAjaran && s.tahunAjaran !== activeTahun) return false;
      if (activeSem && s.semester && s.semester !== activeSem) return false;
      if (kodeGuru > 0 && s.kodeGuru === kodeGuru) return true;
      return String(s.namaGuru || '').trim().toLowerCase() === norm;
    });

    var rawPeran = String(m.peran || '').trim();
    var ruleMode = overrides[norm] || '';
    if (!ruleMode) {
      if (rawPeran === 'Guru') ruleMode = 'sesuai_jadwal';
      else if (rawPeran === 'Staf' || rawPeran === 'Guru BK') ruleMode = 'wajib_harian';
      else if (rawPeran === 'Guru+Staf' || rawPeran === 'Guru BK+Mengajar') ruleMode = 'ganda';
      else if (isBk) ruleMode = hasSlotAnyDay ? 'ganda' : 'wajib_harian';
      else if (hasSlotAnyDay) {
        var isStruk = /kepala sekolah|waka|kurikulum|kesiswaan|sarpras|humas|tu|tata usaha|ops|operator|keuangan|bendahara/i.test(jabLower);
        ruleMode = isStruk ? 'ganda' : 'sesuai_jadwal';
      } else {
        var isStrukNoSlot = /kepala sekolah|wakil kepala|wakasek|waka|kurikulum|kesiswaan|sarpras|humas|tata usaha|subag|staf|staff|operator|keuangan|bendahara|satpam|keamanan|penjaga|kebersihan|teknisi|perpustakaan|pustakawan|\\btu\\b|\\bops\\b/i.test(jabLower);
        var isGuruJab = /guru|wali kelas|pengajar|mapel/i.test(jabLower);
        ruleMode = (!isStrukNoSlot && isGuruJab) ? 'sesuai_jadwal' : 'wajib_harian';
      }
    }

    var hasTeaching = daySlots.length > 0;
    var isDailyDuty = (ruleMode === 'wajib_harian' || ruleMode === 'ganda');
    if (!isDailyDuty && !hasTeaching && !guruTanpaJadwalWajib) continue;

    if (hasTeaching) {
      var firstStart = null;
      for (var dsi = 0; dsi < daySlots.length; dsi++) {
        var jm = parseTimeMinutesGs(daySlots[dsi].jamMulai);
        if (jm !== null && (firstStart === null || jm < firstStart)) firstStart = jm;
      }
      var entryMins = parseTimeMinutesGs(threshold) || 445;
      if (ruleMode === 'sesuai_jadwal' && firstStart !== null) {
        entryMins = Math.max(0, firstStart - toleransiGuru);
      } else if (ruleMode === 'ganda' && firstStart !== null) {
        entryMins = Math.min(entryMins, Math.max(0, firstStart - toleransiGuru));
      }
      guruMengajar.push({
        nama: nama,
        ringkasan: daySlots.map(function(s) { return s.sesi + ': ' + s.namaMapel + ' (' + s.kelas + ')'; }).join(', '),
        jamMasuk: formatMinutesGs(entryMins),
        entryMins: entryMins,
        isDailyAlso: (ruleMode === 'ganda')
      });
    } else {
      var cleanJab = String(m.jabatan || '').trim();
      var sLabel = (cleanJab && cleanJab !== '-')
        ? cleanJab
        : (isBk ? 'Guru BK' : (ruleMode === 'sesuai_jadwal' ? 'Wajib Hadir Harian' : (rawPeran || 'Staf')));
      stafWajibList.push({
        nama: nama,
        keterangan: sLabel
      });
    }
  }

  guruMengajar.sort(function(a, b) {
    if (a.entryMins !== b.entryMins) return a.entryMins - b.entryMins;
    return a.nama.localeCompare(b.nama);
  });

  stafWajibList.sort(function(a, b) {
    return a.nama.localeCompare(b.nama);
  });

  var totalTargetsReg = guruMengajar.length + stafWajibList.length;

  if (mode === 'malam_1900') {
    var rEvLines = [
      "Assalamu'alaikum Wr. Wb.",
      '*PENGINGAT JADWAL MENGAJAR BESOK*',
      'SMP Nurul Abror Al-Robbaniyin',
      '🗓️ Besok: *' + targetHari + ', ' + targetISO + '*',
      ''
    ];
    if (guruMengajar.length > 0) {
      rEvLines.push('📚 *GURU TERJADWAL MENGAJAR BESOK — WAJIB HADIR (' + guruMengajar.length + ' org):*');
      for (var gi = 0; gi < guruMengajar.length; gi++) {
        var evDailyTag = guruMengajar[gi].isDailyAlso ? ' • *WAJIB HADIR HARIAN*' : '';
        rEvLines.push((gi + 1) + '. *' + guruMengajar[gi].nama + '* — ' + guruMengajar[gi].ringkasan + ' (Masuk ' + guruMengajar[gi].jamMasuk + ' WIB' + evDailyTag + ')');
      }
      rEvLines.push('');
    }
    if (stafWajibList.length > 0) {
      rEvLines.push('🏢 *GURU / STAF WAJIB HADIR BESOK (' + stafWajibList.length + ' org, maks. ' + threshold + ' WIB):*');
      for (var sei = 0; sei < stafWajibList.length; sei++) {
        rEvLines.push((sei + 1) + '. *' + stafWajibList[sei].nama + '* — *WAJIB HADIR* (' + stafWajibList[sei].keterangan + ')');
      }
      rEvLines.push('');
    }
    rEvLines.push('Mohon mempersiapkan perangkat pembelajaran malam ini. Jika besok berhalangan hadir, silakan ajukan Izin/Sakit & tugas siswa melalui Presensi Mandiri.');
    if (appUrl) rEvLines.push('🔗 Link Presensi: ' + appUrl);
    rEvLines.push('');
    rEvLines.push("Selamat beristirahat. Wassalamu'alaikum Wr. Wb.");

    return {
      isHoliday: false,
      skippedByScope: false,
      tanggal: targetISO,
      todayISO: todayISO,
      hari: targetHari,
      totalTargets: totalTargetsReg,
      totalBelumAbsen: totalTargetsReg,
      messageText: rEvLines.join('\\n')
    };
  }

  // mode === 'pagi_0600' (Regular)
  var morningTeachers = guruMengajar.filter(function(g) { return g.entryMins <= 480; });
  var lateTeachers = guruMengajar.filter(function(g) { return g.entryMins > 480; });
  var rMoLines = [
    "Assalamu'alaikum Wr. Wb.",
    '*PENGINGAT PAGI KEHADIRAN GURU & STAF*',
    'SMP Nurul Abror Al-Robbaniyin',
    '🗓️ Hari Ini: *' + targetHari + ', ' + targetISO + '*',
    ''
  ];
  if (stafWajibList.length > 0) {
    rMoLines.push('🏢 *GURU / STAF WAJIB HADIR HARI INI (' + stafWajibList.length + ' org, batas ' + threshold + ' WIB):*');
    for (var smi = 0; smi < stafWajibList.length; smi++) {
      rMoLines.push((smi + 1) + '. *' + stafWajibList[smi].nama + '* — *WAJIB HADIR* (' + stafWajibList[smi].keterangan + ')');
    }
    rMoLines.push('');
  }
  if (morningTeachers.length > 0) {
    rMoLines.push('📚 *GURU MENGAJAR JAM PERTAMA — WAJIB HADIR (' + morningTeachers.length + ' org):*');
    for (var mgi = 0; mgi < morningTeachers.length; mgi++) {
      var moDailyTag = morningTeachers[mgi].isDailyAlso ? ' • *WAJIB HADIR HARIAN*' : '';
      rMoLines.push((mgi + 1) + '. *' + morningTeachers[mgi].nama + '* — ' + morningTeachers[mgi].ringkasan + ' (' + morningTeachers[mgi].jamMasuk + ' WIB' + moDailyTag + ')');
    }
    rMoLines.push('');
  }
  if (lateTeachers.length > 0) {
    rMoLines.push('🕒 *GURU MENGAJAR SESI BERIKUTNYA — WAJIB HADIR (' + lateTeachers.length + ' org):* ' + lateTeachers.map(function(g) { return '*' + g.nama + '* (' + g.jamMasuk + ')'; }).join(', '));
    rMoLines.push('');
  }
  if (targetISO === todayISO) {
    var rLogsMo = getLogData(ss);
    var rExistMo = {};
    for (var rlm = 0; rlm < rLogsMo.length; rlm++) {
      if (rLogsMo[rlm].tanggal === todayISO && rLogsMo[rlm].nama) {
        rExistMo[String(rLogsMo[rlm].nama).trim().toLowerCase()] = true;
      }
    }
    var rBelumMo = [];
    for (var rsb = 0; rsb < stafWajibList.length; rsb++) {
      if (!rExistMo[String(stafWajibList[rsb].nama).trim().toLowerCase()]) {
        rBelumMo.push({ nama: stafWajibList[rsb].nama, info: stafWajibList[rsb].keterangan });
      }
    }
    for (var rgb = 0; rgb < guruMengajar.length; rgb++) {
      if (!rExistMo[String(guruMengajar[rgb].nama).trim().toLowerCase()]) {
        rBelumMo.push({ nama: guruMengajar[rgb].nama, info: guruMengajar[rgb].ringkasan + ' • ' + guruMengajar[rgb].jamMasuk + ' WIB' });
      }
    }
    if (rBelumMo.length > 0) {
      rMoLines.push('⚠️ *BELUM ABSEN — WAJIB HADIR (' + rBelumMo.length + ' org):*');
      for (var rbi = 0; rbi < rBelumMo.length; rbi++) {
        rMoLines.push((rbi + 1) + '. *' + rBelumMo[rbi].nama + '* — *WAJIB HADIR* (' + rBelumMo[rbi].info + ')');
      }
      rMoLines.push('');
    }
  }
  rMoLines.push('Mohon segera bersiap dan melakukan *scan presensi* setibanya di sekolah sebelum batas waktu masuk.');
  if (appUrl) rMoLines.push('🔗 Link Presensi: ' + appUrl);
  rMoLines.push('');
  rMoLines.push("Semangat bertugas hari ini! Wassalamu'alaikum Wr. Wb.");

  return {
    isHoliday: false,
    skippedByScope: false,
    tanggal: targetISO,
    todayISO: todayISO,
    hari: targetHari,
    totalTargets: totalTargetsReg,
    totalBelumAbsen: totalTargetsReg,
    messageText: rMoLines.join('\\n')
  };
}

function kirimPengingatWaBelumAbsenSekarang(forceSend, customMessage, customAppUrl, mode, targetDate) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return { status: 'error', sent: false, message: 'Spreadsheet tidak ditemukan.' };
  var props = PropertiesService.getScriptProperties();
  var jamLog = Utilities.formatDate(new Date(), getSchoolTimeZone(ss), 'HH:mm:ss');
  var effectiveMode = (mode === 'pagi_0600' || mode === 'malam_1900') ? mode : 'belum_absen';

  if (effectiveMode === 'pagi_0600' || effectiveMode === 'malam_1900') {
    var bData = buildWaBriefDataGs(ss, effectiveMode, targetDate, customAppUrl);
    if ((bData.isHoliday || bData.skippedByScope || bData.totalTargets === 0) && !forceSend) {
      return {
        status: 'success',
        sent: false,
        totalBelumAbsen: 0,
        message: bData.messageText,
        preview: bData.messageText
      };
    }
    var bMsg = (customMessage && String(customMessage).trim()) ? String(customMessage).trim() : bData.messageText;
    var bGw = sendWaViaGateway(ss, bMsg, bData);
    var datePropKey = effectiveMode === 'malam_1900' ? 'LAST_WA_EVENING_DATE' : 'LAST_WA_MORNING_DATE';
    var statusPropKey = effectiveMode === 'malam_1900' ? 'LAST_WA_EVENING_STATUS' : 'LAST_WA_MORNING_STATUS';
    var modeLabel = effectiveMode === 'malam_1900' ? 'Pengingat Malam H-1 (19:00)' : 'Pengingat Pagi (06:00)';
    var runDayISO = bData.todayISO || getJakartaNowParts(ss).todayISO;
    if (bGw.sent) {
      if (!forceSend) {
        props.setProperty(datePropKey, runDayISO);
      }
      var sText = (forceSend ? '[Manual] ' : '[Otomatis] ') + modeLabel + ' terkirim untuk jadwal ' + bData.tanggal + ' pada ' + runDayISO + ' ' + jamLog + ' WIB';
      props.setProperty(statusPropKey, sText);
      props.setProperty('LAST_WA_REMINDER_STATUS', sText);
    } else {
      props.setProperty(statusPropKey, 'Gagal ' + modeLabel + ' pada ' + runDayISO + ' ' + jamLog + ': ' + bGw.message);
    }
    return {
      status: bGw.status,
      sent: bGw.sent,
      totalBelumAbsen: bData.totalTargets,
      message: bGw.message,
      preview: bMsg
    };
  }

  var data = buildWaReminder0830Data(ss, customAppUrl);
  if (data.isHoliday && !forceSend) {
    return { status: 'success', sent: false, totalBelumAbsen: 0, message: data.messageText, preview: data.messageText };
  }
  if (data.totalBelumAbsen === 0 && !forceSend) {
    return { status: 'success', sent: false, totalBelumAbsen: 0, message: 'Semua guru/staf wajib hadir sudah presensi. Tidak perlu mengirim pengingat.', preview: data.messageText };
  }
  var msgToSend = (customMessage && String(customMessage).trim()) ? String(customMessage).trim() : data.messageText;
  var gwRes = sendWaViaGateway(ss, msgToSend, data);
  if (gwRes.sent) {
    // Hanya tandai LAST_WA_REMINDER_DATE jika dipicu otomatis (bukan uji kirim manual) agar tes pagi tidak memblokir jadwal 08:30
    if (!forceSend) {
      props.setProperty('LAST_WA_REMINDER_DATE', data.tanggal);
    }
    props.setProperty(
      'LAST_WA_REMINDER_STATUS',
      (forceSend ? '[Manual] ' : '[Otomatis] ') + 'Terkirim (' + data.totalBelumAbsen + ' belum absen) pada ' + data.tanggal + ' ' + jamLog + ' WIB'
    );
  } else {
    props.setProperty('LAST_WA_REMINDER_STATUS', 'Gagal pada ' + data.tanggal + ' ' + jamLog + ': ' + gwRes.message);
  }
  return {
    status: gwRes.status,
    sent: gwRes.sent,
    totalBelumAbsen: data.totalBelumAbsen,
    message: gwRes.message,
    preview: msgToSend
  };
}

function cekDanKirimPengingatWa0830() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return 0;
  ensureSheets(ss);

  var props = PropertiesService.getScriptProperties();
  var cfg = getSettingsData(ss) || {};
  var nowParts = getJakartaNowParts(ss);
  var todayISO = nowParts.todayISO;
  var nowMins = nowParts.nowMins;
  var jamStr = formatMinutesGs(nowMins);
  var isTodayHoliday = (nowParts.hariIni === 'Jumat' || isHolidayDateGs(todayISO, cfg));

  var gwStatus = getWaGatewayStatus(ss);
  if (!gwStatus.configured) {
    props.setProperty('LAST_WA_AUTO_DEBUG', todayISO + ' ' + jamStr + ' WIB: Gagal — WA_GATEWAY_TOKEN atau WA_GROUP_ID belum lengkap.');
    return 0;
  }

  var sentCount = 0;
  var debugNotes = [];

  // 1. Pengingat Pagi Hari H (Default 06:00 WIB)
  var morningEnabled = String(cfg.waMorningBriefEnabled || 'true').toLowerCase() !== 'false';
  if (morningEnabled && !isTodayHoliday && props.getProperty('LAST_WA_MORNING_DATE') !== todayISO) {
    var mJam = String(cfg.waMorningBriefJam || '06:00').trim() || '06:00';
    var mTarget = parseTimeMinutesGs(mJam);
    if (mTarget === null) mTarget = 360; // 06:00
    if (nowMins >= mTarget && nowMins <= mTarget + 75) {
      var mRes = kirimPengingatWaBelumAbsenSekarang(false, '', '', 'pagi_0600', todayISO);
      if (mRes.sent) sentCount++;
      debugNotes.push('Pagi ' + mJam + ': ' + (mRes.message || 'Diproses'));
    }
  }

  // 2. Pengingat Belum Absen Hari H (Default 08:30 WIB)
  var reminderEnabled = String(cfg.waReminderEnabled || 'true').toLowerCase() !== 'false';
  if (reminderEnabled && !isTodayHoliday && props.getProperty('LAST_WA_REMINDER_DATE') !== todayISO) {
    var reminderJam = String(cfg.waReminderJam || '08:30').trim() || '08:30';
    var targetMins = parseTimeMinutesGs(reminderJam);
    if (targetMins === null) targetMins = 510; // 08:30
    if (nowMins >= targetMins && nowMins <= targetMins + 75) {
      var res = kirimPengingatWaBelumAbsenSekarang(false, '', '', 'belum_absen', todayISO);
      if (res.sent) sentCount++;
      debugNotes.push('BelumAbsen ' + reminderJam + ': ' + (res.message || 'Diproses'));
    }
  }

  // 3. Pengingat Malam H-1 Jadwal Besok (Default 19:00 WIB)
  // Catatan penting: dijalankan berdasarkan hari BESOK, jadi Jumat 19:00 WIB tetap mengirim jadwal Sabtu besok!
  var eveningEnabled = String(cfg.waEveningBriefEnabled || 'true').toLowerCase() !== 'false';
  if (eveningEnabled && props.getProperty('LAST_WA_EVENING_DATE') !== todayISO) {
    var eJam = String(cfg.waEveningBriefJam || '19:00').trim() || '19:00';
    var eTarget = parseTimeMinutesGs(eJam);
    if (eTarget === null) eTarget = 1140; // 19:00
    if (nowMins >= eTarget && nowMins <= eTarget + 75) {
      var eRes = kirimPengingatWaBelumAbsenSekarang(false, '', '', 'malam_1900', '');
      if (eRes.sent) sentCount++;
      debugNotes.push('Malam ' + eJam + ': ' + (eRes.message || 'Diproses'));
    }
  }

  if (debugNotes.length > 0) {
    props.setProperty('LAST_WA_AUTO_DEBUG', todayISO + ' ' + jamStr + ' WIB: ' + debugNotes.join(' | '));
  } else {
    var nextHint = isTodayHoliday
      ? 'Hari ini libur (slot malam tetap cek jadwal besok pukul ' + String(cfg.waEveningBriefJam || '19:00') + ').'
      : 'Menunggu jadwal kirim berikutnya (' + String(cfg.waMorningBriefJam || '06:00') + ' / ' + String(cfg.waReminderJam || '08:30') + ' / ' + String(cfg.waEveningBriefJam || '19:00') + ' WIB).';
    props.setProperty('LAST_WA_AUTO_DEBUG', todayISO + ' ' + jamStr + ' WIB: Trigger aktif — ' + nextHint);
  }
  return sentCount;
}

function findSheetFlexible(ss, targetNames, keywords) {
  if (!ss) {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  }
  if (!ss) {
    return null;
  }
  for (var i = 0; i < targetNames.length; i++) {
    var sh = ss.getSheetByName(targetNames[i]);
    if (sh) return sh;
  }
  var sheets = ss.getSheets();
  for (var s = 0; s < sheets.length; s++) {
    var name = sheets[s].getName().toLowerCase();
    for (var k = 0; k < keywords.length; k++) {
      if (name.indexOf(keywords[k].toLowerCase()) > -1) {
        return sheets[s];
      }
    }
  }
  return null;
}

function ensureSheets(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return;
  var masterSheet = findSheetFlexible(ss, ['Master_Guru_Staf', 'Master Guru Staf', 'Master', 'Guru', 'Staf'], ['master', 'guru']);
  if (!masterSheet) {
    masterSheet = ss.insertSheet('Master_Guru_Staf');
    masterSheet.appendRow([
      'No', 'Nama (Guru dan Staf)', 'Jabatan Struktural', 
      'Mapel Diampu - Sabtu', 'Mapel Diampu - Ahad', 'Mapel Diampu - Senin', 
      'Mapel Diampu - Selasa', 'Mapel Diampu - Rabu', 'Mapel Diampu - Kamis',
      'Kode Guru', 'Peran Presensi', 'No. WA',
      'Device_ID', 'Device_Info', 'Device_Registered_At'
    ]);
  }
  
  var logSheet = findSheetFlexible(ss, ['Log_Presensi', 'Log Presensi', 'Data_Presensi', 'Presensi', 'Log'], ['log_presensi', 'log presensi', 'data_presensi', 'presensi']);
  if (!logSheet) {
    logSheet = ss.insertSheet('Log_Presensi');
    logSheet.appendRow([
      'ID', 'Timestamp', 'Tanggal', 'Hari', 'Nama', 
      'Jabatan', 'Mapel Diampu Hari Ini', 'Jam Datang', 'Status', 'Keterangan',
      'Peran', 'Batas Staf', 'Status Staf', 'Batas Mengajar', 'Status Mengajar'
    ]);
  } else {
    ensureLogHeaders(logSheet);
  }

  var jadwalSheet = findJadwalPelajaranSheetGs(ss);
  if (!jadwalSheet) {
    jadwalSheet = ss.insertSheet('Jadwal_Pelajaran');
    jadwalSheet.appendRow([
      'tahun_ajaran', 'semester', 'hari', 'sesi', 'jam_mulai', 'jam_selesai',
      'kelas', 'kode_guru', 'nama_guru', 'kode_mapel', 'nama_mapel'
    ]);
  }
  ensureJadwalImportSheet(ss);

  var settingsSheet = findSheetFlexible(ss, ['Pengaturan_Aplikasi', 'Pengaturan Aplikasi', 'Pengaturan', 'Settings'], ['pengaturan', 'setting']);
  if (!settingsSheet) {
    settingsSheet = ss.insertSheet('Pengaturan_Aplikasi');
    settingsSheet.appendRow(['Key', 'Value']);
  }

  ensureCutiSheet(ss);
  ensureSpSheet(ss);
  ensureKegiatanPanitiaSheet(ss);
  ensureKegiatanJadwalSheet(ss);
  ensureKegiatanLogSheet(ss);
  ensureMengajarLogSheet(ss);
}

function ensureMengajarLogSheet(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return null;
  var sh = findSheetFlexible(ss, ['Log_Presensi_Mengajar', 'Log Presensi Mengajar'], ['log_presensi_mengajar', 'presensi_mengajar']);
  if (!sh) {
    sh = ss.insertSheet('Log_Presensi_Mengajar');
    sh.appendRow([
      'ID', 'Timestamp', 'Tanggal', 'Hari', 'Sesi', 'Jam_Mulai', 'Jam_Selesai',
      'Kelas', 'Mapel', 'Kode_Guru_Terjadwal', 'Nama_Guru_Terjadwal',
      'Nama_Guru_Pengajar', 'Is_Pengganti', 'Pengganti_Untuk',
      'Jam_Scan', 'Batas_Tepat_Waktu', 'Status', 'Materi',
      'Siswa_Sakit', 'Siswa_Izin', 'Siswa_Alpa', 'Catatan',
      'Koordinat_Lokasi', 'Metode'
    ]);
  }
  return sh;
}

function normalizeSesiMengajarGs(sesi) {
  var s = String(sesi || '').toLowerCase();
  if (s.indexOf('iii-iv') > -1 || s.indexOf('3-4') > -1 || s.indexOf('iii - iv') > -1 || s.indexOf('3 - 4') > -1) return 'Jam III-IV';
  if (s.indexOf('v-vi') > -1 || s.indexOf('5-6') > -1 || s.indexOf('v - vi') > -1 || s.indexOf('5 - 6') > -1) return 'Jam V-VI';
  return 'Jam I-II';
}

function normalizeClassCompactGs(cls) {
  var c = String(cls || '').trim().replace(/\\s+/g, '').toUpperCase();
  c = c.replace(/^VIII/i, '8').replace(/^VII/i, '7').replace(/^IX/i, '9');
  return c;
}

function normalizePhoneWaGs(raw) {
  var digits = String(raw || '').replace(/\\D/g, '');
  if (!digits) return '';
  if (digits.charAt(0) === '0') {
    digits = '62' + digits.substring(1);
  } else if (digits.charAt(0) === '8') {
    digits = '62' + digits;
  } else if (digits.indexOf('62') !== 0 && digits.length >= 9 && digits.length <= 13) {
    digits = '62' + digits;
  }
  if (digits.length < 10 || digits.length > 16) return '';
  return digits;
}

function getMengajarLogsData(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return [];
  var sh = ensureMengajarLogSheet(ss);
  if (!sh) return [];
  var lastRow = sh.getLastRow();
  if (lastRow <= 1) return [];
  var rows = sh.getRange(2, 1, lastRow - 1, 24).getDisplayValues();
  var result = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!r[2] && !r[7]) continue;
    var isPengganti = String(r[12] || '').toLowerCase() === 'true' || String(r[12] || '').toLowerCase() === 'ya';
    result.push({
      id: String(r[0] || ''),
      timestamp: String(r[1] || ''),
      tanggal: normalizeDateValue(r[2]) || String(r[2] || '').trim(),
      hari: String(r[3] || ''),
      sesi: normalizeSesiMengajarGs(r[4]),
      jamMulai: String(r[5] || '').replace(/^'/, ''),
      jamSelesai: String(r[6] || '').replace(/^'/, ''),
      kelas: String(r[7] || '').trim().toUpperCase(),
      mapel: String(r[8] || ''),
      kodeGuruTerjadwal: r[9] ? (parseInt(String(r[9]), 10) || undefined) : undefined,
      namaGuruTerjadwal: String(r[10] || ''),
      namaGuruPengajar: String(r[11] || ''),
      isPengganti: isPengganti,
      penggantiUntuk: String(r[13] || ''),
      jamScan: String(r[14] || '').replace(/^'/, ''),
      batasTepatWaktu: String(r[15] || '').replace(/^'/, ''),
      status: String(r[16] || 'Tepat Waktu'),
      materi: String(r[17] || ''),
      siswaSakit: parseInt(String(r[18] || '0'), 10) || 0,
      siswaIzin: parseInt(String(r[19] || '0'), 10) || 0,
      siswaAlpa: parseInt(String(r[20] || '0'), 10) || 0,
      catatan: String(r[21] || ''),
      koordinatLokasi: String(r[22] || ''),
      metode: String(r[23] || 'QR Kelas + GPS')
    });
  }
  return result;
}

function upsertMengajarLogGs(ss, rec) {
  var sh = ensureMengajarLogSheet(ss);
  var tz = getSchoolTimeZone(ss);
  var nowStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm:ss');
  var tanggal = normalizeDateValue(rec.tanggal) || String(rec.tanggal || '').trim();
  var sesi = normalizeSesiMengajarGs(rec.sesi);
  var kelas = String(rec.kelas || '').trim().toUpperCase();
  var recId = String(rec.id || ('MJR-' + tanggal + '-' + sesi.replace(/[^A-Za-z0-9]/g, '') + '-' + normalizeClassCompactGs(kelas)));
  var rowValues = [
    recId,
    rec.timestamp ? String(rec.timestamp) : nowStr,
    tanggal,
    String(rec.hari || ''),
    sesi,
    rec.jamMulai ? ("'" + String(rec.jamMulai)) : '',
    rec.jamSelesai ? ("'" + String(rec.jamSelesai)) : '',
    kelas,
    String(rec.mapel || ''),
    rec.kodeGuruTerjadwal ? Number(rec.kodeGuruTerjadwal) : '',
    String(rec.namaGuruTerjadwal || ''),
    String(rec.namaGuruPengajar || ''),
    rec.isPengganti ? 'Ya' : 'Tidak',
    String(rec.penggantiUntuk || ''),
    rec.jamScan ? ("'" + String(rec.jamScan)) : '',
    rec.batasTepatWaktu ? ("'" + String(rec.batasTepatWaktu)) : '',
    String(rec.status || 'Tepat Waktu'),
    String(rec.materi || ''),
    parseInt(String(rec.siswaSakit || '0'), 10) || 0,
    parseInt(String(rec.siswaIzin || '0'), 10) || 0,
    parseInt(String(rec.siswaAlpa || '0'), 10) || 0,
    String(rec.catatan || ''),
    String(rec.koordinatLokasi || ''),
    String(rec.metode || 'QR Kelas + GPS')
  ];

  var lastRow = sh.getLastRow();
  var matchRow = -1;
  if (lastRow > 1) {
    var existing = sh.getRange(2, 1, lastRow - 1, 8).getDisplayValues();
    var targetCompact = normalizeClassCompactGs(kelas);
    for (var i = 0; i < existing.length; i++) {
      var eId = String(existing[i][0] || '').trim();
      var eTgl = normalizeDateValue(existing[i][2]) || String(existing[i][2] || '').trim();
      var eSesi = normalizeSesiMengajarGs(existing[i][4]);
      var eKelas = normalizeClassCompactGs(existing[i][7]);
      if (eId === recId || (eTgl === tanggal && eSesi === sesi && eKelas === targetCompact)) {
        matchRow = i + 2;
        break;
      }
    }
  }
  if (matchRow > 0) {
    sh.getRange(matchRow, 1, 1, 24).setValues([rowValues]);
  } else {
    sh.appendRow(rowValues);
  }
  return {
    id: recId,
    timestamp: rowValues[1],
    tanggal: tanggal,
    hari: rowValues[3],
    sesi: sesi,
    jamMulai: String(rec.jamMulai || ''),
    jamSelesai: String(rec.jamSelesai || ''),
    kelas: kelas,
    mapel: rowValues[8],
    kodeGuruTerjadwal: rec.kodeGuruTerjadwal ? Number(rec.kodeGuruTerjadwal) : undefined,
    namaGuruTerjadwal: rowValues[10],
    namaGuruPengajar: rowValues[11],
    isPengganti: Boolean(rec.isPengganti),
    penggantiUntuk: rowValues[13],
    jamScan: String(rec.jamScan || ''),
    batasTepatWaktu: String(rec.batasTepatWaktu || ''),
    status: rowValues[16],
    materi: rowValues[17],
    siswaSakit: rowValues[18],
    siswaIzin: rowValues[19],
    siswaAlpa: rowValues[20],
    catatan: rowValues[21],
    koordinatLokasi: rowValues[22],
    metode: rowValues[23]
  };
}

function deleteMengajarLogGs(ss, id) {
  var sh = ensureMengajarLogSheet(ss);
  var lastRow = sh.getLastRow();
  if (lastRow <= 1) return 0;
  var ids = sh.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
  var deleted = 0;
  for (var i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0] || '').trim() === id) {
      sh.deleteRow(i + 2);
      deleted++;
    }
  }
  return deleted;
}

function sendWaPersonalToPhone(ss, rawPhone, messageText, meta) {
  var phone = normalizePhoneWaGs(rawPhone);
  if (!phone) {
    return { status: 'error', sent: false, message: 'Nomor WA tidak valid atau kosong.' };
  }
  var props = PropertiesService.getScriptProperties();
  var cfg = (ss ? getSettingsData(ss) : null) || {};
  var provider = String(props.getProperty('WA_GATEWAY_PROVIDER') || cfg.waGatewayProvider || 'fonnte').trim().toLowerCase();
  var gatewayUrl = String(props.getProperty('WA_GATEWAY_URL') || cfg.waGatewayUrl || '').trim();
  var token = String(props.getProperty('WA_GATEWAY_TOKEN') || '').trim();

  if (!gatewayUrl && provider === 'fonnte') {
    gatewayUrl = 'https://api.fonnte.com/send';
  }
  if (!gatewayUrl) {
    return { status: 'error', sent: false, message: 'URL WA Gateway belum dikonfigurasi.' };
  }
  if (provider !== 'webhook' && !token) {
    return { status: 'error', sent: false, message: 'WA_GATEWAY_TOKEN belum diisi di Script Properties.' };
  }

  var options = {
    method: 'post',
    muteHttpExceptions: true
  };
  if (provider === 'fonnte') {
    options.headers = { Authorization: token };
    options.payload = { target: phone, message: messageText };
  } else if (provider === 'wablas') {
    options.headers = { Authorization: token };
    options.contentType = 'application/json';
    options.payload = JSON.stringify({ phone: phone, message: messageText, isGroup: false });
  } else {
    if (token) options.headers = { Authorization: 'Bearer ' + token };
    options.contentType = 'application/json';
    options.payload = JSON.stringify({
      target: phone,
      phone: phone,
      isGroup: false,
      message: messageText,
      meta: meta || {}
    });
  }

  try {
    var response = UrlFetchApp.fetch(gatewayUrl, options);
    var code = response.getResponseCode();
    var body = response.getContentText();
    var ok = code >= 200 && code < 300;
    var parsed = null;
    try { parsed = JSON.parse(body); } catch (e) {}
    if (ok && parsed && parsed.status === false) ok = false;
    var reason = parsed && (parsed.reason || parsed.message) ? String(parsed.reason || parsed.message) : body;
    return { status: ok ? 'success' : 'error', sent: ok, message: ok ? 'Terkirim ke ' + phone : ('HTTP ' + code + ': ' + reason) };
  } catch (err) {
    return { status: 'error', sent: false, message: 'Gagal kirim WA: ' + String(err) };
  }
}

function getMengajarSessionsMetaGs() {
  return [
    { sesi: 'Jam I-II', jamMulai: '07:30', jamSelesai: '08:30', startMins: 450 },
    { sesi: 'Jam III-IV', jamMulai: '08:30', jamSelesai: '09:30', startMins: 510 },
    { sesi: 'Jam V-VI', jamMulai: '10:00', jamSelesai: '11:00', startMins: 600 }
  ];
}

function buildWaPersonalSessionDataGs(ss, targetISO, targetSesi, customAppUrl) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  var cfg = getSettingsData(ss) || {};
  var nowParts = getJakartaNowParts(ss);
  var iso = targetISO && String(targetISO).trim() ? String(targetISO).trim() : nowParts.todayISO;
  var hariNames = ['Ahad', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  var dateObj = new Date(iso + 'T12:00:00+07:00');
  var hari = hariNames[dateObj.getDay()];

  var leadMenit = parseInt(String(cfg.waPersonalLeadMenit || '5'), 10);
  if (isNaN(leadMenit) || leadMenit < 0) leadMenit = 5;
  var toleransiMenit = parseInt(String(cfg.mengajarToleransiMenit || '15'), 10);
  if (isNaN(toleransiMenit) || toleransiMenit < 0) toleransiMenit = 15;

  var sessions = getMengajarSessionsMetaGs();
  var chosenMeta = sessions[0];
  if (targetSesi) {
    var normSesi = normalizeSesiMengajarGs(targetSesi);
    for (var si = 0; si < sessions.length; si++) {
      if (sessions[si].sesi === normSesi) { chosenMeta = sessions[si]; break; }
    }
  } else {
    var nm = nowParts.nowMins;
    if (nm >= 8 * 60 + 25 && nm < 9 * 60 + 55) chosenMeta = sessions[1];
    else if (nm >= 9 * 60 + 55) chosenMeta = sessions[2];
  }

  if (hari === 'Jumat' || isHolidayDateGs(iso, cfg)) {
    return { isHoliday: true, tanggal: iso, hari: hari, sesi: chosenMeta.sesi, eligible: [], excluded: [] };
  }

  var activeYear = String(cfg.jadwalTahunAjaran || '').trim();
  var activeSem = String(cfg.jadwalSemester || '').trim();
  var jData = getJadwalData(ss);
  var allSlots = jData.rows || [];
  var termSlots = allSlots.filter(function(s) {
    if (activeYear && activeSem) {
      return String(s.tahunAjaran || '').trim().toLowerCase() === activeYear.toLowerCase() &&
             String(s.semester || '').trim().toLowerCase() === activeSem.toLowerCase();
    }
    return true;
  });
  if (termSlots.length === 0) termSlots = allSlots;

  var sessionSlots = termSlots.filter(function(s) {
    return String(s.hari || '').trim().toLowerCase() === hari.toLowerCase() &&
           normalizeSesiMengajarGs(s.sesi) === chosenMeta.sesi;
  });

  var masterList = getMasterData(ss);
  var dailyLogs = getLogData(ss).filter(function(l) { return l.tanggal === iso; });
  var cutiList = getCutiData(ss).filter(function(c) {
    return String(c.statusPengajuan || '').toLowerCase() === 'aktif' &&
           c.tanggalMulai <= iso && c.tanggalSelesai >= iso;
  });
  var mengajarLogs = getMengajarLogsData(ss).filter(function(r) {
    return r.tanggal === iso && normalizeSesiMengajarGs(r.sesi) === chosenMeta.sesi;
  });

  var batasTepatWaktu = formatMinutesGs(chosenMeta.startMins + toleransiMenit);
  var appBase = String(customAppUrl || cfg.waAppPublicUrl || 'https://wibisono85.github.io/PRESENSI/').replace(/\\/?$/, '/');
  var qrSecret = String(cfg.schoolQrSecret || 'SMP-NA-PRESENSI-2026');

  var eligible = [];
  var excluded = [];
  var seen = {};

  for (var i = 0; i < sessionSlots.length; i++) {
    var slot = sessionSlots[i];
    var masterMatch = null;
    for (var mi = 0; mi < masterList.length; mi++) {
      var m = masterList[mi];
      if (slot.kodeGuru && m.kodeGuru && Number(m.kodeGuru) === Number(slot.kodeGuru)) {
        masterMatch = m; break;
      }
      if (normalizeKegiatanKeyGs(m.nama) === normalizeKegiatanKeyGs(slot.namaGuru)) {
        masterMatch = m; break;
      }
    }
    var nama = masterMatch ? masterMatch.nama : String(slot.namaGuru || '-');
    var key = normalizeKegiatanKeyGs(nama) || String(slot.kodeGuru || nama);
    if (seen[key]) continue;
    seen[key] = true;

    var kelas = String(slot.kelas || '').trim().toUpperCase();
    var mapel = String(slot.namaMapel || slot.kodeMapel || '-');

    // 1. Sudah scan masuk kelas?
    var alreadyScanned = false;
    for (var rIdx = 0; rIdx < mengajarLogs.length; rIdx++) {
      var mr = mengajarLogs[rIdx];
      if (normalizeClassCompactGs(mr.kelas) === normalizeClassCompactGs(kelas) ||
          normalizeKegiatanKeyGs(mr.namaGuruTerjadwal) === key ||
          normalizeKegiatanKeyGs(mr.namaGuruPengajar) === key) {
        alreadyScanned = true;
        excluded.push({ nama: nama, kelas: kelas, mapel: mapel, alasan: 'Sudah scan kelas (' + mr.jamScan + ' WIB)' });
        break;
      }
    }
    if (alreadyScanned) continue;

    // 2. Cuti aktif?
    var activeCuti = null;
    for (var ci = 0; ci < cutiList.length; ci++) {
      if (normalizeKegiatanKeyGs(cutiList[ci].nama) === key) {
        activeCuti = cutiList[ci]; break;
      }
    }
    if (activeCuti) {
      excluded.push({ nama: nama, kelas: kelas, mapel: mapel, alasan: 'Cuti (' + activeCuti.jenisCuti + ')' });
      continue;
    }

    // 3. Izin / Sakit / Dinas Luar / Alpa di Log_Presensi hari ini?
    var excuseStatus = '';
    for (var li = 0; li < dailyLogs.length; li++) {
      if (normalizeKegiatanKeyGs(dailyLogs[li].nama) === key) {
        var st = String(dailyLogs[li].status || '').trim();
        if (st === 'Cuti' || st === 'Izin' || st === 'Sakit' || st === 'Dinas Luar' || st.indexOf('Alpa') === 0) {
          excuseStatus = st;
        }
        break;
      }
    }
    if (excuseStatus) {
      excluded.push({ nama: nama, kelas: kelas, mapel: mapel, alasan: excuseStatus });
      continue;
    }

    // 4. Nomor WA tersedia?
    var phone = masterMatch ? normalizePhoneWaGs(masterMatch.noWa) : '';
    if (!phone) {
      excluded.push({ nama: nama, kelas: kelas, mapel: mapel, alasan: 'No. WA belum diisi di Master' });
      continue;
    }

    var directLink = appBase + '?action=kelas&kelas=' + encodeURIComponent(kelas) + '&token=' + encodeURIComponent(qrSecret);
    var msgLines = [
      "Assalamu'alaikum Wr. Wb.",
      'Yth. *' + nama + '*,',
      '',
      'Pengingat mengajar *' + leadMenit + ' menit lagi*:',
      '• Sesi: *' + chosenMeta.sesi + '* (' + chosenMeta.jamMulai + '–' + chosenMeta.jamSelesai + ' WIB)',
      '• Kelas: *' + kelas + '*',
      '• Mapel: *' + mapel + '*',
      '• Batas tepat waktu: *' + batasTepatWaktu + ' WIB* (toleransi ' + toleransiMenit + ' menit)',
      '',
      'Saat tiba di kelas, silakan scan *QR Kelas ' + kelas + '* dan isi jurnal singkat melalui aplikasi:',
      directLink,
      '',
      'Terima kasih. _Sistem Presensi Mengajar SMP Nurul Abror Al-Robbaniyin_'
    ];

    eligible.push({
      nama: nama,
      key: key,
      noWa: phone,
      kelas: kelas,
      mapel: mapel,
      sesi: chosenMeta.sesi,
      jamMulai: chosenMeta.jamMulai,
      jamSelesai: chosenMeta.jamSelesai,
      batasTepatWaktu: batasTepatWaktu,
      pesan: msgLines.join('\\n')
    });
  }

  return {
    isHoliday: false,
    tanggal: iso,
    hari: hari,
    sesi: chosenMeta.sesi,
    batasTepatWaktu: batasTepatWaktu,
    eligible: eligible,
    excluded: excluded
  };
}

function kirimWaPribadiSesiSekarang(forceSend, targetISO, targetSesi, customAppUrl) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return { status: 'error', sentCount: 0, message: 'Spreadsheet tidak ditemukan.' };
  var props = PropertiesService.getScriptProperties();
  var tz = getSchoolTimeZone(ss);
  var jamLog = Utilities.formatDate(new Date(), tz, 'HH:mm:ss');
  var data = buildWaPersonalSessionDataGs(ss, targetISO, targetSesi, customAppUrl);
  if (data.isHoliday && !forceSend) {
    return { status: 'success', sentCount: 0, skippedCount: 0, message: 'Hari libur, tidak ada pengingat WA pribadi.', eligibleCount: 0, excludedCount: 0 };
  }
  var sesiSlug = String(data.sesi || '').replace(/[^A-Za-z0-9]/g, '');
  var sentCount = 0;
  var skippedCount = 0;
  var failCount = 0;
  var lastErr = '';

  for (var i = 0; i < data.eligible.length; i++) {
    var item = data.eligible[i];
    var dedupKey = 'WA_PERSONAL_SENT_' + data.tanggal + '_' + sesiSlug + '_' + item.key;
    if (!forceSend && props.getProperty(dedupKey) === '1') {
      skippedCount++;
      continue;
    }
    var res = sendWaPersonalToPhone(ss, item.noWa, item.pesan, {
      tanggal: data.tanggal, sesi: data.sesi, kelas: item.kelas, nama: item.nama
    });
    if (res.sent) {
      sentCount++;
      props.setProperty(dedupKey, '1');
    } else {
      failCount++;
      lastErr = res.message;
    }
    if (i < data.eligible.length - 1) {
      Utilities.sleep(1500);
    }
  }

  var summaryMsg = (forceSend ? '[Manual] ' : '[Otomatis] ') + data.sesi + ' (' + data.tanggal + ' ' + jamLog + ' WIB): ' +
    sentCount + ' terkirim, ' + skippedCount + ' dilewati (sudah terkirim), ' +
    data.excluded.length + ' dikecualikan' + (failCount > 0 ? (', ' + failCount + ' gagal (' + lastErr + ')') : '') + '.';
  props.setProperty('LAST_WA_PERSONAL_DATE', data.tanggal);
  props.setProperty('LAST_WA_PERSONAL_STATUS', summaryMsg);

  return {
    status: failCount > 0 && sentCount === 0 ? 'error' : 'success',
    sentCount: sentCount,
    skippedCount: skippedCount,
    failCount: failCount,
    excludedCount: data.excluded.length,
    message: summaryMsg
  };
}

function cekDanKirimWaPribadiMengajar() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return 0;
  ensureSheets(ss);
  var cfg = getSettingsData(ss) || {};
  var enabled = String(cfg.waPersonalEnabled || 'true').toLowerCase() !== 'false';
  if (!enabled) return 0;

  var nowParts = getJakartaNowParts(ss);
  var todayISO = nowParts.todayISO;
  var nowMins = nowParts.nowMins;
  if (nowParts.hariIni === 'Jumat' || isHolidayDateGs(todayISO, cfg)) return 0;

  var leadMenit = parseInt(String(cfg.waPersonalLeadMenit || '5'), 10);
  if (isNaN(leadMenit) || leadMenit < 0) leadMenit = 5;

  var sessions = getMengajarSessionsMetaGs();
  var totalSent = 0;
  for (var i = 0; i < sessions.length; i++) {
    var meta = sessions[i];
    var fireStart = meta.startMins - leadMenit;
    var fireEnd = meta.startMins + 10;
    if (nowMins >= fireStart && nowMins <= fireEnd) {
      var res = kirimWaPribadiSesiSekarang(false, todayISO, meta.sesi, '');
      totalSent += (res.sentCount || 0);
    }
  }
  return totalSent;
}

function ensureKegiatanPanitiaSheet(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return null;
  var sh = findSheetFlexible(ss, ['Kegiatan_Panitia', 'Kegiatan Panitia'], ['kegiatan_panitia']);
  if (!sh) {
    sh = ss.insertSheet('Kegiatan_Panitia');
    sh.appendRow(['ID', 'Jabatan_Panitia', 'Nama', 'Uraian_Tugas', 'Jam_Hadir_Khusus', 'Aktif']);
  }
  return sh;
}

function ensureKegiatanJadwalSheet(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return null;
  var sh = findSheetFlexible(ss, ['Kegiatan_Jadwal', 'Kegiatan Jadwal'], ['kegiatan_jadwal']);
  if (!sh) {
    sh = ss.insertSheet('Kegiatan_Jadwal');
    sh.appendRow(['ID', 'Tanggal', 'Hari', 'Jam_Ke', 'Ruang', 'Mata_Pelajaran', 'Nama_Pengawas', 'Waktu_Mulai', 'Waktu_Selesai', 'Jam_Hadir_Khusus']);
  }
  return sh;
}

function ensureKegiatanLogSheet(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return null;
  var sh = findSheetFlexible(ss, ['Log_Presensi_Kegiatan', 'Log Presensi Kegiatan'], ['log_presensi_kegiatan', 'presensi_kegiatan']);
  if (!sh) {
    sh = ss.insertSheet('Log_Presensi_Kegiatan');
    sh.appendRow([
      'ID', 'Timestamp', 'ID_Kegiatan', 'Nama_Kegiatan', 'Tanggal', 'Hari', 'Nama',
      'Peran_Kegiatan', 'Detail_Tugas', 'Jam_Datang', 'Batas_Hadir', 'Status',
      'Keterangan', 'Metode_Presensi', 'Koordinat_Lokasi', 'Pengganti_Untuk'
    ]);
  }
  return sh;
}

function normalizeKegiatanKeyGs(name) {
  var s = String(name || '').toLowerCase()
    .replace(/,\\s*(?:s\\.[a-z.]+|m\\.[a-z.]+|a\\.md(?:\\.[a-z]+)?|drs?\\.?|ph\\.?d|lc\\.?|se|sh|ss|ba|mm|md\\.?)\\b.*/gi, '')
    .replace(/\\bkepala\\s+sekolah\\b/g, ' ')
    .replace(/\\b(?:al|ust|ustadz|ustadzah|ibu|bapak|bpk|h|hj|drs|dra)\\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/syaiful/g, 'saiful')
    .replace(/qurroul/g, 'qurrotul')
    .replace(/hos\\s+saimah/g, 'hossaimah')
    .replace(/ariyantini/g, 'ariantini')
    .replace(/qomariyah/g, 'qomariah')
    .replace(/zakki/g, 'zaki')
    .replace(/habibuddin/g, 'habibudin')
    .replace(/mukarrom/g, 'mukarom')
    .replace(/\\s+/g, ' ')
    .trim();
  return s;
}

function parseKegiatanConfigGs(cfg) {
  if (!cfg || !cfg.kegiatanConfig) return null;
  if (typeof cfg.kegiatanConfig === 'object') return cfg.kegiatanConfig;
  try {
    return JSON.parse(String(cfg.kegiatanConfig));
  } catch (e) {
    return null;
  }
}

function isKegiatanActiveOnDateGs(isoDate, kCfg, cfg) {
  if (!kCfg || !kCfg.aktif || !isoDate) return false;
  if (isHolidayDateGs(isoDate, cfg)) return false;
  var m = String(kCfg.tanggalMulai || '').trim();
  var s = String(kCfg.tanggalSelesai || '').trim();
  if (!m || !s) return false;
  return isoDate >= m && isoDate <= s;
}

function getKegiatanPanitiaData(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return [];
  var sh = findSheetFlexible(ss, ['Kegiatan_Panitia', 'Kegiatan Panitia'], ['kegiatan_panitia']);
  if (!sh || sh.getLastRow() <= 1) return [];
  var rows = sh.getDataRange().getDisplayValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var nama = String(rows[i][2] || '').trim();
    if (!nama) continue;
    out.push({
      id: String(rows[i][0] || ('PAN-' + i)).trim(),
      jabatanPanitia: String(rows[i][1] || 'Anggota').trim(),
      nama: nama,
      uraianTugas: String(rows[i][3] || '-').trim(),
      jamHadirKhusus: String(rows[i][4] || '').replace(/^'/, '').trim(),
      aktif: String(rows[i][5] || 'true').toLowerCase() !== 'false'
    });
  }
  return out;
}

function getKegiatanJadwalData(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return [];
  var sh = findSheetFlexible(ss, ['Kegiatan_Jadwal', 'Kegiatan Jadwal'], ['kegiatan_jadwal']);
  if (!sh || sh.getLastRow() <= 1) return [];
  var rows = sh.getDataRange().getDisplayValues();
  var rawRows = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var namaP = String(rows[i][6] || '').trim();
    if (!namaP) continue;
    var tgl = formatDate(rawRows[i][1] || rows[i][1]);
    out.push({
      id: String(rows[i][0] || ('KEG-J-' + i)).trim(),
      tanggal: tgl,
      hari: String(rows[i][2] || getHariFromIsoGs(tgl)).trim(),
      jamKe: parseInt(String(rows[i][3] || '1'), 10) || 1,
      ruang: String(rows[i][4] || '-').trim(),
      mataPelajaran: String(rows[i][5] || '-').trim(),
      namaPengawas: namaP,
      waktuMulai: formatTime(rawRows[i][7] || rows[i][7]),
      waktuSelesai: formatTime(rawRows[i][8] || rows[i][8]),
      jamHadirKhusus: String(rows[i][9] || '').replace(/^'/, '').trim()
    });
  }
  return out;
}

function getKegiatanLogsData(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return [];
  var sh = findSheetFlexible(ss, ['Log_Presensi_Kegiatan', 'Log Presensi Kegiatan'], ['log_presensi_kegiatan', 'presensi_kegiatan']);
  if (!sh || sh.getLastRow() <= 1) return [];
  var rows = sh.getDataRange().getDisplayValues();
  var rawRows = sh.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var nama = String(rows[i][6] || '').trim();
    if (!nama) continue;
    out.push({
      id: String(rows[i][0] || ('KEG-LOG-' + i)).trim(),
      timestamp: String(rows[i][1] || '').trim(),
      kegiatanId: String(rows[i][2] || 'ASAS').trim(),
      namaKegiatan: String(rows[i][3] || 'Kegiatan Sekolah').trim(),
      tanggal: formatDate(rawRows[i][4] || rows[i][4]),
      hari: String(rows[i][5] || '').trim(),
      nama: nama,
      peranKegiatan: String(rows[i][7] || 'Pengawas').trim(),
      detailTugas: String(rows[i][8] || '-').trim(),
      jamDatang: formatTime(rawRows[i][9] || rows[i][9]),
      batasHadir: formatTime(rawRows[i][10] || rows[i][10]),
      status: String(rows[i][11] || 'Tepat Waktu').trim(),
      keterangan: String(rows[i][12] || '').trim(),
      metodePresensi: String(rows[i][13] || 'Manual').trim(),
      koordinatLokasi: String(rows[i][14] || '').trim(),
      penggantiUntuk: String(rows[i][15] || '').trim()
    });
  }
  return out;
}

function getDailyKegiatanDutiesGs(ss, isoDate, kCfg, masterList) {
  var panList = getKegiatanPanitiaData(ss);
  var jadList = getKegiatanJadwalData(ss);
  var defPanJam = String(kCfg.jamHadirPanitia || '07:00').trim() || '07:00';
  var defPengJam = String(kCfg.jamHadirPengawas || '07:20').trim() || '07:20';
  var masterMap = {};
  for (var m = 0; m < (masterList || []).length; m++) {
    if (masterList[m].nama) {
      masterMap[normalizeKegiatanKeyGs(masterList[m].nama)] = masterList[m].nama;
    }
  }
  var dutyMap = {};
  var keys = [];
  function ensureEntry(rawName) {
    var k = normalizeKegiatanKeyGs(rawName);
    var canonical = masterMap[k] || String(rawName || '').trim();
    if (!dutyMap[k]) {
      dutyMap[k] = { personKey: k, nama: canonical, pan: null, slots: [] };
      keys.push(k);
    }
    return dutyMap[k];
  }
  for (var pi = 0; pi < panList.length; pi++) {
    if (!panList[pi].aktif) continue;
    var ep = ensureEntry(panList[pi].nama);
    ep.pan = panList[pi];
  }
  for (var ji = 0; ji < jadList.length; ji++) {
    if (jadList[ji].tanggal !== isoDate) continue;
    var ej = ensureEntry(jadList[ji].namaPengawas);
    ej.slots.push(jadList[ji]);
  }
  var result = [];
  for (var ki = 0; ki < keys.length; ki++) {
    var d = dutyMap[keys[ki]];
    var hasPan = Boolean(d.pan);
    var hasPeng = d.slots.length > 0;
    if (!hasPan && !hasPeng) continue;
    var peran = (hasPan && hasPeng) ? 'Panitia & Pengawas' : (hasPan ? 'Panitia' : 'Pengawas');
    var details = [];
    if (hasPan) details.push('Panitia: ' + d.pan.jabatanPanitia);
    if (hasPeng) {
      details.push('Pengawas ' + d.slots.map(function(sl) {
        return 'Jam ' + sl.jamKe + ' ' + sl.ruang + ' (' + sl.mataPelajaran + ')';
      }).join(' • '));
    }
    var panMins = hasPan ? (parseTimeMinutesGs(d.pan.jamHadirKhusus || defPanJam) || 420) : null;
    var pengMins = null;
    if (hasPeng) {
      pengMins = parseTimeMinutesGs(defPengJam) || 440;
      if (String(kCfg.modeJamPengawas || '') === 'sesuai_sesi_pertama') {
        var minStart = null;
        for (var si = 0; si < d.slots.length; si++) {
          var sm = parseTimeMinutesGs(d.slots[si].waktuMulai);
          if (sm !== null && (minStart === null || sm < minStart)) minStart = sm;
        }
        if (minStart !== null) pengMins = Math.max(0, minStart - 10);
      }
    }
    var minBatas = (panMins !== null && pengMins !== null) ? Math.min(panMins, pengMins) : (panMins !== null ? panMins : pengMins);
    result.push({
      personKey: d.personKey,
      nama: d.nama,
      peranKegiatan: peran,
      detailTugas: details.join(' | '),
      batasHadir: formatMinutesGs(minBatas || 440)
    });
  }
  return result;
}

function ensureSpSheet(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return null;
  var spSheet = findSheetFlexible(ss, ['Data_SP', 'Data SP'], ['data_sp', 'surat_peringatan']);
  if (!spSheet) {
    spSheet = ss.insertSheet('Data_SP');
    spSheet.appendRow([
      'ID Surat', 'Waktu Dibuat', 'Nomor Surat', 'Tanggal Surat', 'Tahap',
      'Jenis Dokumen', 'Penerbit', 'Urutan Ke', 'Nama', 'NIP / NTY',
      'Jabatan', 'Mata Pelajaran', 'Lokasi Pertemuan', 'Alasan Utama',
      'Tanggal Rapat Absen', 'Periode Bulan', 'Persentase Kehadiran',
      'Pelanggaran Lainnya', 'Catatan Klarifikasi', 'Disertai Pemanggilan',
      'Tanggal Pemanggilan', 'Jam Pemanggilan', 'Tempat Pemanggilan',
      'Riwayat Terkait', 'Penandatangan', 'NIP Penandatangan', 'Status Tindak Lanjut',
      'Rincian Pelanggaran'
    ]);
  }
  return spSheet;
}

function ensureCutiSheet(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return null;
  var cutiSheet = findSheetFlexible(ss, ['Data_Cuti', 'Data Cuti'], ['cuti']);
  if (!cutiSheet) {
    cutiSheet = ss.insertSheet('Data_Cuti');
    cutiSheet.appendRow([
      'ID Cuti', 'Waktu Pengajuan', 'Nama', 'Jabatan', 'Peran',
      'Jenis Cuti', 'Tanggal Mulai', 'Tanggal Selesai', 'Jumlah Hari Efektif',
      'Cakupan', 'Guru Pengganti', 'Nomor Surat', 'Catatan', 'Status Pengajuan'
    ]);
  }
  if (cutiSheet.getLastRow() <= 1) {
    backfillCutiFromLogs(ss, cutiSheet);
  }
  return cutiSheet;
}

function backfillCutiFromLogs(ss, cutiSheet) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return 0;
  if (!cutiSheet) {
    cutiSheet = findSheetFlexible(ss, ['Data_Cuti', 'Data Cuti'], ['cuti']);
  }
  if (!cutiSheet || cutiSheet.getLastRow() > 1) return 0;

  var logs = getLogData(ss);
  var cutiLogs = [];
  for (var i = 0; i < logs.length; i++) {
    if (String(logs[i].status || '').trim().toLowerCase() === 'cuti') {
      cutiLogs.push(logs[i]);
    }
  }
  if (cutiLogs.length === 0) return 0;

  var groups = {};
  var groupKeys = [];
  for (var j = 0; j < cutiLogs.length; j++) {
    var l = cutiLogs[j];
    var ket = String(l.keterangan || '').trim();
    var gKey = String(l.nama || '').trim().toLowerCase() + '||' + ket;
    if (!groups[gKey]) {
      groups[gKey] = [];
      groupKeys.push(gKey);
    }
    groups[gKey].push(l);
  }

  var rowsToInsert = [];
  for (var g = 0; g < groupKeys.length; g++) {
    var list = groups[groupKeys[g]];
    list.sort(function(a, b) { return String(a.tanggal).localeCompare(String(b.tanggal)); });
    var first = list[0];
    var last = list[list.length - 1];
    var fKet = String(first.keterangan || '').trim();
    var jenisMatch = fKet.match(/^\\[([^\\]]+)\\]/);
    var jenisCuti = jenisMatch ? jenisMatch[1].trim() : 'Cuti';
    var penggantiMatch = fKet.match(/Pengganti\\/Tugas:\\s*([^•]+)/i);
    var suratMatch = fKet.match(/Surat:\\s*([^•]+)/i);
    var catatanMatch = fKet.match(/Ket:\\s*([^•]+)/i);
    var autoId = 'CUTI-MIG-' + (g + 1) + '-' + String(first.tanggal || '').replace(/[^\\d]/g, '');

    rowsToInsert.push([
      autoId,
      String(first.timestamp || (first.tanggal + ' 07:00:00')),
      String(first.nama || '').trim(),
      String(first.jabatan || '-').trim(),
      String(first.peran || 'Guru').trim(),
      jenisCuti,
      "'" + String(first.tanggal || '').trim(),
      "'" + String(last.tanggal || first.tanggal || '').trim(),
      list.length,
      list.length > 1 ? 'wajib_hadir' : 'harian',
      penggantiMatch ? penggantiMatch[1].trim() : '-',
      suratMatch ? suratMatch[1].trim() : '-',
      catatanMatch ? catatanMatch[1].trim() : (jenisMatch ? '-' : (fKet || '-')),
      'Aktif'
    ]);
  }

  if (rowsToInsert.length > 0) {
    cutiSheet.getRange(2, 1, rowsToInsert.length, 14).setValues(rowsToInsert);
  }
  return rowsToInsert.length;
}

function ensureStatusDropdownValidation(sheet, statusCol) {
  if (!sheet) return;
  var col = statusCol || 9;
  var defaultStatuses = [
    'Tepat Waktu',
    'Terlambat',
    'Izin',
    'Sakit',
    'Cuti',
    'Dinas Luar',
    'Alpa',
    'Alpa (Jadwal Mengajar)',
    'Alpa (Wajib Hadir Staf)',
    'Alpa (Wajib Hadir Guru BK)'
  ];
  var maxDataRow = Math.max(sheet.getMaxRows(), 500);
  var sampleCell = sheet.getRange(2, col, 1, 1);
  var existingRule = sampleCell.getDataValidation();
  if (existingRule && existingRule.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) {
    var args = existingRule.getCriteriaValues();
    var existingList = Array.isArray(args[0]) ? args[0] : [];
    var hasCuti = existingList.some(function(v) { return String(v).trim().toLowerCase() === 'cuti'; });
    var hasBkAlpa = existingList.some(function(v) { return String(v).trim().toLowerCase() === 'alpa (wajib hadir guru bk)'; });
    if (hasCuti && hasBkAlpa && existingRule.getAllowInvalid()) {
      return;
    }
    var merged = [];
    var seen = {};
    for (var i = 0; i < existingList.length; i++) {
      var item = String(existingList[i] || '').trim();
      if (item && !seen[item.toLowerCase()]) {
        seen[item.toLowerCase()] = true;
        merged.push(item);
      }
    }
    for (var j = 0; j < defaultStatuses.length; j++) {
      var def = defaultStatuses[j];
      if (!seen[def.toLowerCase()]) {
        seen[def.toLowerCase()] = true;
        merged.push(def);
      }
    }
    var updatedRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(merged, true)
      .setAllowInvalid(true)
      .build();
    sheet.getRange(2, col, maxDataRow - 1, 1).setDataValidation(updatedRule);
  } else if (!existingRule) {
    var newRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(defaultStatuses, true)
      .setAllowInvalid(true)
      .build();
    sheet.getRange(2, col, maxDataRow - 1, 1).setDataValidation(newRule);
  }
}

function ensureLogHeaders(sheet) {
  if (!sheet) return;
  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      'ID', 'Timestamp', 'Tanggal', 'Hari', 'Nama',
      'Jabatan', 'Mapel Diampu Hari Ini', 'Jam Datang', 'Status', 'Keterangan',
      'Peran', 'Batas Staf', 'Status Staf', 'Batas Mengajar', 'Status Mengajar'
    ]);
    ensureStatusDropdownValidation(sheet, 9);
    return;
  }
  var lastCol = sheet.getLastColumn();
  var numColsToCheck = Math.max(lastCol, 15);
  var headerValues = sheet.getRange(1, 1, 1, numColsToCheck).getDisplayValues()[0];
  var newHeaders = ['Peran', 'Batas Staf', 'Status Staf', 'Batas Mengajar', 'Status Mengajar'];
  for (var c = 0; c < 5; c++) {
    var colIdx = 10 + c; // 10 is 0-indexed column 11 (K)
    if (!headerValues[colIdx] || String(headerValues[colIdx]).trim() === '') {
      sheet.getRange(1, colIdx + 1).setValue(newHeaders[c]);
    }
  }
  var statusCol1Based = 9;
  for (var hc = 0; hc < headerValues.length; hc++) {
    var hText = String(headerValues[hc] || '').toLowerCase().trim();
    if (hText.indexOf('status') > -1 && hText.indexOf('staf') === -1 && hText.indexOf('ajar') === -1) {
      statusCol1Based = hc + 1;
      break;
    }
  }
  ensureStatusDropdownValidation(sheet, statusCol1Based);
}

function checkPin(pin) {
  var props = PropertiesService.getScriptProperties();
  var pinAdmin = props.getProperty('PIN_ADMIN');
  var pinKurikulum = props.getProperty('PIN_KURIKULUM');

  if (!pinAdmin && !pinKurikulum) {
    throw new Error('PIN server belum diatur di Script Properties');
  }

  var cache = CacheService.getScriptCache();
  var lockKey = 'PIN_LOCKOUT_UNTIL';
  var failKey = 'PIN_FAIL_COUNT';

  var isLocked = cache.get(lockKey);
  if (isLocked) {
    throw new Error('Terlalu banyak percobaan PIN salah (5 kali). Percobaan ditolak selama 10 menit demi keamanan.');
  }

  var inputPin = (pin !== undefined && pin !== null) ? String(pin).trim() : '';
  if (!inputPin) {
    return null;
  }

  var adminPinTrimmed = pinAdmin ? String(pinAdmin).trim() : '';
  var kurikulumPinTrimmed = pinKurikulum ? String(pinKurikulum).trim() : '';

  if (adminPinTrimmed && inputPin === adminPinTrimmed) {
    cache.remove(failKey);
    return 'admin';
  }

  if (kurikulumPinTrimmed && inputPin === kurikulumPinTrimmed) {
    cache.remove(failKey);
    return 'kurikulum';
  }

  // PIN salah: catat ke cache anti-tebak
  var fails = parseInt(cache.get(failKey) || '0', 10) + 1;
  if (fails >= 5) {
    cache.put(lockKey, 'LOCKED', 600); // 10 menit
    cache.remove(failKey);
    throw new Error('Terlalu banyak percobaan PIN salah (5 kali). Percobaan ditolak selama 10 menit.');
  } else {
    cache.put(failKey, String(fails), 600);
    return null;
  }
}

function getSettingsData(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return null;
  var sheet = findSheetFlexible(ss, ['Pengaturan_Aplikasi', 'Pengaturan Aplikasi', 'Pengaturan', 'Settings'], ['pengaturan', 'setting']);
  if (!sheet) return null;
  var rows = sheet.getDataRange().getValues();
  if (rows.length <= 1) return null;
  var tz = ss.getSpreadsheetTimeZone() || 'Asia/Jakarta';
  var obj = {};
  for (var i = 1; i < rows.length; i++) {
    var k = String(rows[i][0] || '').trim();
    var v = rows[i][1];
    if (v instanceof Date) {
      if (v.getFullYear() <= 1900) {
        v = Utilities.formatDate(v, tz, 'HH:mm');
      } else {
        v = Utilities.formatDate(v, tz, 'yyyy-MM-dd');
      }
    } else {
      v = String(v || '').trim();
    }
    // PIN divalidasi HANYA di server Apps Script, tidak boleh dikembalikan dari Sheets
    if (k && k !== 'adminPin' && k !== 'PIN_ADMIN' && k !== 'PIN_KURIKULUM') {
      obj[k] = v;
    }
  }
  return obj;
}

function getMasterData(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return [];
  var sheet = findSheetFlexible(ss, ['Master_Guru_Staf', 'Master Guru Staf', 'Master', 'Guru', 'Staf', 'Data Guru'], ['master', 'guru', 'staf']);
  if (!sheet && ss.getSheets().length > 0) sheet = ss.getSheets()[0];
  if (!sheet) return [];
  var rows = sheet.getDataRange().getValues();
  var displayRows = sheet.getDataRange().getDisplayValues();
  if (rows.length <= 1) return [];

  var headerRow = rows[0].map(function(h) { return String(h).toLowerCase().trim(); });
  var colNo = headerRow.findIndex(function(h) { return h === 'no'; });
  var colNama = headerRow.findIndex(function(h) { return h.indexOf('nama') > -1; });
  var colJabatan = headerRow.findIndex(function(h) { return h.indexOf('jabatan') > -1; });

  var colSabtu = headerRow.findIndex(function(h) { return h.indexOf('sabtu') > -1; });
  var colAhad = headerRow.findIndex(function(h) { return h.indexOf('ahad') > -1 || h.indexOf('minggu') > -1; });
  var colSenin = headerRow.findIndex(function(h) { return h.indexOf('senin') > -1; });
  var colSelasa = headerRow.findIndex(function(h) { return h.indexOf('selasa') > -1; });
  var colRabu = headerRow.findIndex(function(h) { return h.indexOf('rabu') > -1; });
  var colKamis = headerRow.findIndex(function(h) { return h.indexOf('kamis') > -1; });
  var colKodeGuru = headerRow.findIndex(function(h) { return h.indexOf('kode guru') > -1; });
  var colPeran = headerRow.findIndex(function(h) { return h.indexOf('peran') > -1; });
  var colNoWa = headerRow.findIndex(function(h) {
    return h.indexOf('no. wa') > -1 || h.indexOf('no wa') > -1 || h.indexOf('whatsapp') > -1 ||
           h === 'wa' || h.indexOf('no hp') > -1 || h.indexOf('no. hp') > -1 || h.indexOf('telepon') > -1;
  });
  var colDeviceId = headerRow.findIndex(function(h) {
    return h === 'device_id' || h === 'device id' || h.indexOf('id perangkat') > -1;
  });
  var colDeviceInfo = headerRow.findIndex(function(h) {
    return h === 'device_info' || h === 'device info' || h.indexOf('info perangkat') > -1;
  });
  var colDeviceRegAt = headerRow.findIndex(function(h) {
    return h === 'device_registered_at' || h === 'device registered at' || h.indexOf('waktu daftar') > -1;
  });

  if (colNama === -1) colNama = 1;
  if (colJabatan === -1) colJabatan = 2;
  if (colNo === -1) colNo = 0;

  if (colSabtu === -1) colSabtu = 3;
  if (colAhad === -1) colAhad = 4;
  if (colSenin === -1) colSenin = 5;
  if (colSelasa === -1) colSelasa = 6;
  if (colRabu === -1) colRabu = 7;
  if (colKamis === -1) colKamis = 8;

  var result = [];
  for (var i = 1; i < rows.length; i++) {
    var r = displayRows[i] || rows[i];
    var namaVal = r[colNama] !== undefined ? String(r[colNama]).trim() : '';
    if (namaVal && namaVal.toLowerCase() !== 'nama' && namaVal.toLowerCase() !== 'nama (guru dan staf)') {
      var rawKodeGuru = colKodeGuru > -1 && r[colKodeGuru] !== undefined ? String(r[colKodeGuru]).trim() : '';
      var numKodeGuru = rawKodeGuru ? parseInt(rawKodeGuru, 10) : '';
      if (typeof numKodeGuru === 'number' && isNaN(numKodeGuru)) numKodeGuru = '';
      var peranVal = colPeran > -1 && r[colPeran] !== undefined ? String(r[colPeran]).trim() : '';
      var noWaVal = colNoWa > -1 && r[colNoWa] !== undefined ? String(r[colNoWa]).replace(/^'/, '').trim() : '';
      var devIdVal = colDeviceId > -1 && r[colDeviceId] !== undefined ? String(r[colDeviceId]).trim() : '';
      var devInfoVal = colDeviceInfo > -1 && r[colDeviceInfo] !== undefined ? String(r[colDeviceInfo]).trim() : '';
      var devRegAtVal = colDeviceRegAt > -1 && r[colDeviceRegAt] !== undefined ? String(r[colDeviceRegAt]).trim() : '';

      result.push({
        no: r[colNo] || i,
        nama: namaVal,
        jabatan: String(r[colJabatan] || '-'),
        kodeGuru: numKodeGuru,
        peran: peranVal,
        noWa: noWaVal,
        deviceId: devIdVal,
        deviceInfo: devInfoVal,
        deviceRegisteredAt: devRegAtVal,
        mapelSabtu: String(r[colSabtu] || '-'),
        mapelAhad: String(r[colAhad] || '-'),
        mapelSenin: String(r[colSenin] || '-'),
        mapelSelasa: String(r[colSelasa] || '-'),
        mapelRabu: String(r[colRabu] || '-'),
        mapelKamis: String(r[colKamis] || '-')
      });
    }
  }
  return result;
}

function ensureMasterDeviceHeadersGs(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var headerVals = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  var lower = headerVals.map(function(h) { return String(h).toLowerCase().trim(); });

  var findIdx = function(fn) {
    for (var k = 0; k < lower.length; k++) {
      if (fn(lower[k])) return k;
    }
    return -1;
  };

  var colNo = findIdx(function(h) { return h === 'no'; });
  var colNama = findIdx(function(h) { return h.indexOf('nama') > -1; });
  var colDeviceId = findIdx(function(h) { return h === 'device_id' || h === 'device id' || h.indexOf('id perangkat') > -1; });
  var colDeviceInfo = findIdx(function(h) { return h === 'device_info' || h === 'device info' || h.indexOf('info perangkat') > -1; });
  var colDeviceRegAt = findIdx(function(h) { return h === 'device_registered_at' || h === 'device registered at' || h.indexOf('waktu daftar') > -1; });

  if (colNo === -1) colNo = 0;
  if (colNama === -1) colNama = 1;

  var nextCol = lastCol;
  if (colDeviceId === -1) {
    nextCol++;
    sheet.getRange(1, nextCol).setValue('Device_ID');
    colDeviceId = nextCol - 1;
  }
  if (colDeviceInfo === -1) {
    nextCol++;
    sheet.getRange(1, nextCol).setValue('Device_Info');
    colDeviceInfo = nextCol - 1;
  }
  if (colDeviceRegAt === -1) {
    nextCol++;
    sheet.getRange(1, nextCol).setValue('Device_Registered_At');
    colDeviceRegAt = nextCol - 1;
  }

  return {
    colNo: colNo,
    colNama: colNama,
    colDeviceId: colDeviceId,
    colDeviceInfo: colDeviceInfo,
    colDeviceRegAt: colDeviceRegAt
  };
}

function registerDeviceGs(ss, payload) {
  var deviceId = String(payload.deviceId || '').trim();
  var deviceInfo = String(payload.deviceInfo || 'Perangkat').trim();
  var namaReq = String(payload.nama || '').trim();
  var noReq = payload.no !== undefined && payload.no !== null && String(payload.no).trim() !== '' ? String(payload.no).trim() : '';

  if (!deviceId || deviceId.length < 8) {
    return { status: 'error', message: 'ID Perangkat tidak valid.' };
  }
  if (!namaReq && !noReq) {
    return { status: 'error', message: 'Nama guru/staf wajib diisi.' };
  }

  var sheet = findSheetFlexible(ss, ['Master_Guru_Staf', 'Master Guru Staf', 'Master', 'Guru', 'Staf', 'Data Guru'], ['master', 'guru', 'staf']);
  if (!sheet) {
    return { status: 'error', message: 'Sheet Master_Guru_Staf tidak ditemukan.' };
  }

  var cols = ensureMasterDeviceHeadersGs(sheet);
  var rows = sheet.getDataRange().getDisplayValues();
  if (rows.length <= 1) {
    return { status: 'error', message: 'Data Master_Guru_Staf masih kosong.' };
  }

  var targetRowIdx = -1;
  var targetNama = '';
  var targetNo = '';
  var reqLower = namaReq.toLowerCase();

  for (var i = 1; i < rows.length; i++) {
    var rowNama = String(rows[i][cols.colNama] || '').trim();
    var rowNo = String(rows[i][cols.colNo] || '').trim();
    var rowDevId = String(rows[i][cols.colDeviceId] || '').trim();

    if (rowDevId && rowDevId === deviceId) {
      var isSameTarget = (namaReq && rowNama.toLowerCase() === reqLower) || (!namaReq && noReq && rowNo === noReq);
      if (!isSameTarget) {
        return {
          status: 'error',
          code: 'PHONE_BOUND_OTHER',
          message: 'HP ini sudah terdaftar permanen untuk ' + rowNama + '. Tidak dapat didaftarkan untuk guru lain.'
        };
      }
    }

    if (targetRowIdx === -1) {
      if ((namaReq && rowNama.toLowerCase() === reqLower) || (!namaReq && noReq && rowNo === noReq)) {
        targetRowIdx = i;
        targetNama = rowNama;
        targetNo = rowNo;
      }
    }
  }

  if (targetRowIdx === -1) {
    return { status: 'error', message: 'Nama "' + (namaReq || noReq) + '" tidak ditemukan di Master_Guru_Staf.' };
  }

  var existingDev = String(rows[targetRowIdx][cols.colDeviceId] || '').trim();
  var existingInfo = String(rows[targetRowIdx][cols.colDeviceInfo] || '').trim();
  var existingAt = String(rows[targetRowIdx][cols.colDeviceRegAt] || '').trim();

  if (existingDev && existingDev !== deviceId) {
    return {
      status: 'error',
      code: 'TEACHER_BOUND_OTHER',
      message: 'Akun ' + targetNama + ' sudah terdaftar di perangkat lain' + (existingInfo ? ' (' + existingInfo + ')' : '') + '. Hubungi Admin untuk Reset HP.'
    };
  }

  if (existingDev === deviceId) {
    return {
      status: 'success',
      alreadyRegistered: true,
      data: {
        no: targetNo,
        nama: targetNama,
        deviceId: existingDev,
        deviceInfo: existingInfo || deviceInfo,
        deviceRegisteredAt: existingAt
      },
      message: 'HP ini sudah terdaftar untuk ' + targetNama + '.'
    };
  }

  var nowStr = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm:ss');
  var sheetRow = targetRowIdx + 1;
  sheet.getRange(sheetRow, cols.colDeviceId + 1).setValue(deviceId);
  sheet.getRange(sheetRow, cols.colDeviceInfo + 1).setValue(deviceInfo);
  sheet.getRange(sheetRow, cols.colDeviceRegAt + 1).setValue(nowStr);

  return {
    status: 'success',
    data: {
      no: targetNo,
      nama: targetNama,
      deviceId: deviceId,
      deviceInfo: deviceInfo,
      deviceRegisteredAt: nowStr
    },
    message: 'HP (' + deviceInfo + ') berhasil didaftarkan permanen untuk ' + targetNama + '.'
  };
}

function resetDeviceBindingGs(ss, payload) {
  var namaReq = String(payload.nama || '').trim();
  var noReq = payload.no !== undefined && payload.no !== null && String(payload.no).trim() !== '' ? String(payload.no).trim() : '';

  if (!namaReq && !noReq) {
    return { status: 'error', message: 'Nama guru/staf yang akan direset wajib diisi.' };
  }

  var sheet = findSheetFlexible(ss, ['Master_Guru_Staf', 'Master Guru Staf', 'Master', 'Guru', 'Staf', 'Data Guru'], ['master', 'guru', 'staf']);
  if (!sheet) {
    return { status: 'error', message: 'Sheet Master_Guru_Staf tidak ditemukan.' };
  }

  var cols = ensureMasterDeviceHeadersGs(sheet);
  var rows = sheet.getDataRange().getDisplayValues();
  var reqLower = namaReq.toLowerCase();

  for (var i = 1; i < rows.length; i++) {
    var rowNama = String(rows[i][cols.colNama] || '').trim();
    var rowNo = String(rows[i][cols.colNo] || '').trim();
    if ((namaReq && rowNama.toLowerCase() === reqLower) || (!namaReq && noReq && rowNo === noReq)) {
      var sheetRow = i + 1;
      sheet.getRange(sheetRow, cols.colDeviceId + 1).setValue('');
      sheet.getRange(sheetRow, cols.colDeviceInfo + 1).setValue('');
      sheet.getRange(sheetRow, cols.colDeviceRegAt + 1).setValue('');
      return {
        status: 'success',
        data: { no: rowNo, nama: rowNama },
        message: 'Perangkat untuk ' + rowNama + ' berhasil direset. Guru dapat mendaftarkan HP barunya.'
      };
    }
  }

  return { status: 'error', message: 'Data "' + (namaReq || noReq) + '" tidak ditemukan di Master_Guru_Staf.' };
}

function getJadwalData(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return { rows: [], jadwalAktif: null, terms: [] };
  var sheet = findJadwalPelajaranSheetGs(ss);
  var settings = getSettingsData(ss) || {};
  var activeYear = settings.jadwalTahunAjaran ? String(settings.jadwalTahunAjaran).trim() : '';
  var activeSem = settings.jadwalSemester ? String(settings.jadwalSemester).trim() : '';

  if (!sheet) {
    return {
      rows: [],
      jadwalAktif: activeYear && activeSem ? { tahunAjaran: activeYear, semester: activeSem } : null,
      terms: []
    };
  }

  var displayRows = sheet.getDataRange().getDisplayValues();
  if (displayRows.length <= 1) {
    return {
      rows: [],
      jadwalAktif: activeYear && activeSem ? { tahunAjaran: activeYear, semester: activeSem } : null,
      terms: []
    };
  }

  var headerRow = displayRows[0].map(function(h) { 
    return String(h).toLowerCase().trim().replace(/[\\s\\-]+/g, '_'); 
  });

  var colTahun = headerRow.findIndex(function(h) { return h.indexOf('tahun') > -1; });
  var colSemester = headerRow.findIndex(function(h) { return h.indexOf('semester') > -1; });
  var colHari = headerRow.findIndex(function(h) { return h.indexOf('hari') > -1; });
  var colSesi = headerRow.findIndex(function(h) { return h.indexOf('sesi') > -1; });
  var colJamMulai = headerRow.findIndex(function(h) { return h.indexOf('jam_mulai') > -1 || h.indexOf('mulai') > -1; });
  var colJamSelesai = headerRow.findIndex(function(h) { return h.indexOf('jam_selesai') > -1 || h.indexOf('selesai') > -1; });
  var colKelas = headerRow.findIndex(function(h) { return h.indexOf('kelas') > -1; });
  var colKodeGuru = headerRow.findIndex(function(h) { return h.indexOf('kode_guru') > -1 || h.indexOf('kodeguru') > -1; });
  var colNamaGuru = headerRow.findIndex(function(h) { return h.indexOf('nama_guru') > -1 || h.indexOf('guru') > -1; });
  var colKodeMapel = headerRow.findIndex(function(h) { return h.indexOf('kode_mapel') > -1 || h.indexOf('kodemapel') > -1; });
  var colNamaMapel = headerRow.findIndex(function(h) { return h.indexOf('nama_mapel') > -1 || h.indexOf('mapel') > -1; });

  var rows = [];
  var termMap = {};
  var terms = [];

  for (var i = 1; i < displayRows.length; i++) {
    var r = displayRows[i];
    var isAllEmpty = true;
    for (var k = 0; k < r.length; k++) {
      if (r[k] && String(r[k]).trim() !== '') {
        isAllEmpty = false;
        break;
      }
    }
    if (isAllEmpty) continue;

    var rawKodeGuru = colKodeGuru > -1 && r[colKodeGuru] !== undefined ? String(r[colKodeGuru]).trim() : '';
    var parsedKode = rawKodeGuru ? parseInt(rawKodeGuru, 10) : 0;
    if (isNaN(parsedKode)) parsedKode = 0;

    var rTahun = colTahun > -1 && r[colTahun] !== undefined ? String(r[colTahun]).trim() : '';
    var rSem = colSemester > -1 && r[colSemester] !== undefined ? String(r[colSemester]).trim() : '';
    var jMulai = colJamMulai > -1 && r[colJamMulai] !== undefined ? String(r[colJamMulai]).trim() : '';
    var jSelesai = colJamSelesai > -1 && r[colJamSelesai] !== undefined ? String(r[colJamSelesai]).trim() : '';
    var kMapel = colKodeMapel > -1 && r[colKodeMapel] !== undefined ? String(r[colKodeMapel]).trim() : '';
    var nMapel = colNamaMapel > -1 && r[colNamaMapel] !== undefined ? String(r[colNamaMapel]).trim() : '';

    if (rTahun && rSem) {
      var tKey = rTahun.toLowerCase() + '|' + rSem.toLowerCase();
      if (!termMap[tKey]) {
        termMap[tKey] = true;
        terms.push({ tahunAjaran: rTahun, semester: rSem });
      }
    }

    rows.push({
      tahunAjaran: rTahun,
      semester: rSem,
      hari: colHari > -1 && r[colHari] !== undefined ? String(r[colHari]).trim() : '',
      sesi: colSesi > -1 && r[colSesi] !== undefined ? String(r[colSesi]).trim() : '',
      jamMulai: jMulai,
      jamSelesai: jSelesai,
      jam: (jMulai && jSelesai) ? (jMulai + ' - ' + jSelesai) : '',
      kelas: colKelas > -1 && r[colKelas] !== undefined ? String(r[colKelas]).trim() : '',
      kodeGuru: parsedKode,
      namaGuru: colNamaGuru > -1 && r[colNamaGuru] !== undefined ? String(r[colNamaGuru]).trim() : '',
      kodeMapel: kMapel || nMapel || '-',
      namaMapel: nMapel || kMapel || '-'
    });
  }

  var finalActiveTerm = null;
  if (activeYear && activeSem) {
    finalActiveTerm = { tahunAjaran: activeYear, semester: activeSem };
  } else if (terms.length > 0) {
    finalActiveTerm = terms[0];
  }

  return {
    rows: rows,
    jadwalAktif: finalActiveTerm,
    terms: terms
  };
}

function getCutiData(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    Logger.log('Spreadsheet aktif tidak ditemukan. Buka Apps Script melalui Google Sheet: Ekstensi > Apps Script.');
    return [];
  }
  var sheet = ensureCutiSheet(ss);
  if (!sheet) return [];
  var rows = sheet.getDataRange().getValues();
  var displayRows = sheet.getDataRange().getDisplayValues();
  if (rows.length <= 1) return [];

  var result = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    var d = displayRows[i] || [];
    var namaVal = String(d[2] !== undefined && d[2] !== '' ? d[2] : (r[2] || '')).trim();
    if (!namaVal) continue;

    var tglMulai = d[6] ? formatDate(d[6]) : formatDate(r[6]);
    var tglSelesai = d[7] ? formatDate(d[7]) : formatDate(r[7]);
    var jmlHari = parseInt(String(d[8] || r[8] || '1'), 10);
    if (isNaN(jmlHari) || jmlHari < 1) jmlHari = 1;

    result.push({
      id: String(d[0] || r[0] || ('CUTI-' + i)).trim(),
      waktuPengajuan: String(d[1] || r[1] || '').trim(),
      nama: namaVal,
      jabatan: String(d[3] || r[3] || '-').trim(),
      peran: String(d[4] || r[4] || '-').trim(),
      jenisCuti: String(d[5] || r[5] || 'Cuti').trim(),
      tanggalMulai: tglMulai,
      tanggalSelesai: tglSelesai || tglMulai,
      jumlahHariEfektif: jmlHari,
      cakupan: String(d[9] || r[9] || 'wajib_hadir').trim(),
      guruPengganti: String(d[10] || r[10] || '').trim(),
      nomorSurat: String(d[11] || r[11] || '').trim(),
      catatan: String(d[12] || r[12] || '').trim(),
      statusPengajuan: String(d[13] || r[13] || 'Aktif').trim()
    });
  }
  Logger.log('getCutiData berhasil membaca ' + result.length + ' baris cuti.');
  return result;
}

function getSpData(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return [];
  var sheet = ensureSpSheet(ss);
  if (!sheet) return [];
  var rows = sheet.getDataRange().getValues();
  var displayRows = sheet.getDataRange().getDisplayValues();
  if (rows.length <= 1) return [];

  var result = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    var d = displayRows[i] || [];
    var namaVal = String(d[8] !== undefined && d[8] !== '' ? d[8] : (r[8] || '')).trim();
    if (!namaVal) continue;

    var tglSurat = d[3] ? formatDate(d[3]) : formatDate(r[3]);
    var tglRapat = d[14] ? formatDate(d[14]) : formatDate(r[14]);
    var tglPanggil = d[20] ? formatDate(d[20]) : formatDate(r[20]);
    var urutan = parseInt(String(d[7] || r[7] || '1'), 10);
    if (isNaN(urutan) || urutan < 1) urutan = 1;

    var rawPemanggilan = String(d[19] || r[19] || '').trim().toUpperCase();
    var disertaiPemanggilan = rawPemanggilan === 'YA' || rawPemanggilan === 'TRUE';

    result.push({
      id: String(d[0] || r[0] || ('SP-' + i)).trim(),
      waktuDibuat: String(d[1] || r[1] || '').trim(),
      nomorSurat: String(d[2] || r[2] || '').replace(/^'/, '').trim(),
      tanggalSurat: tglSurat,
      tahap: String(d[4] || r[4] || 'Teguran / Pembinaan I').trim(),
      jenisDokumen: String(d[5] || r[5] || 'berita_acara_pembinaan').trim(),
      penerbit: String(d[6] || r[6] || 'Waka Kurikulum').trim(),
      urutanKe: urutan,
      nama: namaVal,
      nipNty: String(d[9] || r[9] || '-').replace(/^'/, '').trim(),
      jabatan: String(d[10] || r[10] || '-').trim(),
      mataPelajaran: String(d[11] || r[11] || '-').trim(),
      lokasiPertemuan: String(d[12] || r[12] || 'Ruang Kurikulum SMP Nurul Abror Al-Robbaniyin').trim(),
      alasanUtama: String(d[13] || r[13] || '').trim(),
      tanggalRapatAbsen: tglRapat,
      periodeBulan: String(d[15] || r[15] || '').trim(),
      persentaseKehadiran: String(d[16] || r[16] || '').trim(),
      pelanggaranLainnya: String(d[17] || r[17] || '').trim(),
      catatanKlarifikasi: String(d[18] || r[18] || '').trim(),
      disertaiPemanggilan: disertaiPemanggilan,
      tanggalPemanggilan: tglPanggil,
      jamPemanggilan: String(d[21] || r[21] || '').replace(/^'/, '').trim(),
      tempatPemanggilan: String(d[22] || r[22] || '').trim(),
      riwayatTerkait: String(d[23] || r[23] || '').trim(),
      namaPenandatangan: String(d[24] || r[24] || '').trim(),
      nipPenandatangan: String(d[25] || r[25] || '').replace(/^'/, '').trim(),
      statusTindakLanjut: String(d[26] || r[26] || 'Diterbitkan').trim(),
      rincianPelanggaran: String(d[27] || r[27] || '').trim()
    });
  }
  return result;
}

function getLogData(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return [];
  var sheet = findSheetFlexible(ss, ['Log_Presensi', 'Log Presensi', 'Data_Presensi', 'Presensi', 'Log'], ['log_presensi', 'log presensi', 'data_presensi', 'presensi']);
  if (!sheet && ss.getSheets().length > 0) sheet = ss.getSheets()[0];
  if (!sheet) return [];
  ensureLogHeaders(sheet);

  var rows = sheet.getDataRange().getValues();
  var displayRows = sheet.getDataRange().getDisplayValues();
  if (rows.length <= 1) return [];

  var headerRow = rows[0].map(function(h) { return String(h).toLowerCase().trim(); });
  var colNama = headerRow.findIndex(function(h) { return h === 'nama' || h.indexOf('nama') > -1; });
  var colTanggal = headerRow.findIndex(function(h) { return h === 'tanggal' || h.indexOf('tgl') > -1 || h.indexOf('tanggal') > -1; });
  
  // Find Jam Datang specifically without matching Timestamp column
  var colJam = -1;
  for (var c = 0; c < headerRow.length; c++) {
    var h = headerRow[c];
    if (h.indexOf('jam') > -1 && h.indexOf('time') === -1) {
      colJam = c;
      break;
    }
  }
  if (colJam === -1) {
    for (var c = 0; c < headerRow.length; c++) {
      if (headerRow[c].indexOf('waktu datang') > -1) {
        colJam = c;
        break;
      }
    }
  }
  if (colJam === -1) colJam = 7;

  var colStatus = headerRow.findIndex(function(h) { return h === 'status' || h.indexOf('status') > -1; });
  var colJabatan = headerRow.findIndex(function(h) { return h.indexOf('jabatan') > -1; });
  var colMapel = headerRow.findIndex(function(h) { return h.indexOf('mapel') > -1; });
  var colHari = headerRow.findIndex(function(h) { return h === 'hari'; });
  var colId = headerRow.findIndex(function(h) { return h === 'id'; });
  var colTimestamp = headerRow.findIndex(function(h) { return h.indexOf('time') > -1 || h.indexOf('timestamp') > -1; });
  var colKet = headerRow.findIndex(function(h) { return h.indexOf('keterangan') > -1 || h.indexOf('ket') > -1; });

  var colPeran = headerRow.findIndex(function(h) { return h.indexOf('peran') > -1; });
  var colBatasStaf = headerRow.findIndex(function(h) { return h.indexOf('batas') > -1 && h.indexOf('staf') > -1; });
  var colStatusStaf = headerRow.findIndex(function(h) { return h.indexOf('status') > -1 && h.indexOf('staf') > -1; });
  var colBatasMengajar = headerRow.findIndex(function(h) { return h.indexOf('batas') > -1 && (h.indexOf('ajar') > -1 || h.indexOf('guru') > -1); });
  var colStatusMengajar = headerRow.findIndex(function(h) { return h.indexOf('status') > -1 && (h.indexOf('ajar') > -1 || h.indexOf('guru') > -1); });

  if (colNama === -1) colNama = 4;
  if (colTanggal === -1) colTanggal = 2;
  if (colStatus === -1) colStatus = 8;
  if (colJabatan === -1) colJabatan = 5;
  if (colMapel === -1) colMapel = 6;
  if (colHari === -1) colHari = 3;
  if (colId === -1) colId = 0;
  if (colTimestamp === -1) colTimestamp = 1;
  if (colKet === -1) colKet = 9;

  var result = [];
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    var d = displayRows[i] || [];
    var namaVal = d[colNama] !== undefined ? String(d[colNama]).trim() : (r[colNama] !== undefined ? String(r[colNama]).trim() : '');
    var tglVal = d[colTanggal] ? formatDate(d[colTanggal]) : formatDate(r[colTanggal]);
    var rawJam = d[colJam] !== undefined && d[colJam] !== '' ? d[colJam] : r[colJam];
    var jamVal = formatTime(rawJam);

    var rawBatasStaf = colBatasStaf > -1 ? (d[colBatasStaf] !== undefined && d[colBatasStaf] !== '' ? d[colBatasStaf] : r[colBatasStaf]) : '';
    var rawBatasMengajar = colBatasMengajar > -1 ? (d[colBatasMengajar] !== undefined && d[colBatasMengajar] !== '' ? d[colBatasMengajar] : r[colBatasMengajar]) : '';
    var cleanBatasStaf = rawBatasStaf ? formatTime(String(rawBatasStaf).replace(/^'/, '')) : '';
    var cleanBatasMengajar = rawBatasMengajar ? formatTime(String(rawBatasMengajar).replace(/^'/, '')) : '';

    if (namaVal || tglVal || r[colId] || d[colId]) {
      result.push({
        id: String(d[colId] || r[colId] || ('LOG-' + i)),
        timestamp: String(d[colTimestamp] || r[colTimestamp] || new Date().toISOString()),
        tanggal: tglVal,
        hari: String(d[colHari] || r[colHari] || ''),
        nama: namaVal,
        jabatan: String(d[colJabatan] || r[colJabatan] || '-'),
        mapelHariIni: String(d[colMapel] || r[colMapel] || '-'),
        jamDatang: jamVal,
        status: String(d[colStatus] || r[colStatus] || 'Tepat Waktu'),
        keterangan: String(d[colKet] || r[colKet] || ''),
        peran: colPeran > -1 && (d[colPeran] || r[colPeran]) ? String(d[colPeran] || r[colPeran]).trim() : undefined,
        batasStaf: cleanBatasStaf && cleanBatasStaf !== '-' ? cleanBatasStaf : undefined,
        statusStaf: colStatusStaf > -1 && (d[colStatusStaf] || r[colStatusStaf]) ? String(d[colStatusStaf] || r[colStatusStaf]).trim() : undefined,
        batasMengajar: cleanBatasMengajar && cleanBatasMengajar !== '-' ? cleanBatasMengajar : undefined,
        statusMengajar: colStatusMengajar > -1 && (d[colStatusMengajar] || r[colStatusMengajar]) ? String(d[colStatusMengajar] || r[colStatusMengajar]).trim() : undefined
      });
    }
  }
  return result;
}

function formatTime(val) {
  if (!val) return '-';
  if (val instanceof Date) {
    return Utilities.formatDate(val, getSchoolTimeZone(SpreadsheetApp.getActiveSpreadsheet()), 'HH:mm');
  }
  var str = String(val).trim();
  if (!str || str === '-') return '-';

  var timeMatch = str.match(/(\\d{1,2}):(\\d{2})/);
  if (timeMatch) {
    var h = String(timeMatch[1]).padStart(2, '0');
    var m = String(timeMatch[2]).padStart(2, '0');
    return h + ':' + m;
  }

  return str;
}

function formatDate(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, getSchoolTimeZone(SpreadsheetApp.getActiveSpreadsheet()), 'yyyy-MM-dd');
  }
  var str = String(val).trim();
  if (str.indexOf('T') > -1) {
    str = str.split('T')[0];
  }
  var isoMatch = str.match(/^(\\d{4})[/-](\\d{1,2})[/-](\\d{1,2})/);
  if (isoMatch) {
    return isoMatch[1] + '-' + String(isoMatch[2]).padStart(2, '0') + '-' + String(isoMatch[3]).padStart(2, '0');
  }
  var dmyMatch = str.match(/^(\\d{1,2})[/-](\\d{1,2})[/-](\\d{4})/);
  if (dmyMatch) {
    return dmyMatch[3] + '-' + String(dmyMatch[2]).padStart(2, '0') + '-' + String(dmyMatch[1]).padStart(2, '0');
  }
  return str;
}

function createJsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// OTOMATISASI DATABASE JADWAL SPREADSHEET (SINGLE SOURCE OF TRUTH)
// =========================================================================

var KODE_GURU_BUILTIN_GS = {
  1: 'Indi Aunullah, SS. S.Fil',
  2: 'Ahmad Erfan',
  3: 'Drs. H. Imam Bustomi, M.Pd',
  4: 'Sulaiman, S.Pd',
  5: 'Ahmad Zaini, S.Pd.I, M.Pd',
  6: 'Hariyanto, S.Pd',
  7: 'Saiful Amir, S.Pd',
  8: 'Muhtadi, S.Pd.I, M.Pd',
  9: 'Basrawi, S.Pd',
  10: 'Ust. Mukarrom',
  11: 'Ridwan Rohman, S.Pd, M.Pd',
  12: 'Syaiful Anam, S.Pd',
  13: 'Habibudin, S.Pd, M.Pd',
  14: 'Ainur Rofiqi, S.Pd',
  15: 'Ahmad Zakki, S.Kom',
  16: 'Dr. Hirtsul Arifin, S.Kom, M.Pd',
  17: 'Halik, S.Pd',
  18: 'HJ. Rupiyati, S.Pd',
  19: 'Dra. HJ. Qurrotul Faizah, M.Pd.I',
  20: 'Surotul Faizah, S.Pd.I',
  21: 'Dian Ariantini, S.Pd',
  22: 'Anisatut Toyyibah',
  23: 'Wiwin Dwi Mustika, S.Pd',
  24: 'Ulfah Al-Aluf, S.Pd.I',
  25: 'Nurul Qomariah, S.Pd',
  26: 'Fariqoh Ahmad',
  27: 'Nila Husniyah, S.Pd',
  28: "Syarifatun Nisa', S.Mat",
  29: 'Fatimah Citra Handayani',
  30: 'Ismil Asiffin, S.Pd',
  31: 'Riska Ayu Susanti, S.Pd',
  32: 'Hossaimah, S.Pd.I'
};

function findJadwalPelajaranSheetGs(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return null;
  var exact = ['Jadwal_Pelajaran', 'Jadwal Pelajaran', 'Jadwal'];
  for (var i = 0; i < exact.length; i++) {
    var sh = ss.getSheetByName(exact[i]);
    if (sh) return sh;
  }
  var sheets = ss.getSheets();
  for (var s = 0; s < sheets.length; s++) {
    var n = sheets[s].getName().toLowerCase();
    if (
      n.indexOf('jadwal') > -1 &&
      n.indexOf('riwayat') === -1 &&
      n.indexOf('log') === -1 &&
      n.indexOf('kegiatan') === -1 &&
      n.indexOf('siap') === -1 &&
      n.indexOf('salin') === -1
    ) {
      return sheets[s];
    }
  }
  return null;
}

function ensureJadwalImportSheet(ss) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return null;
  var sh = findSheetFlexible(ss, ['Jadwal_SIAP_SALIN', 'Jadwal Siap Salin', 'SIAP SALIN', 'SIAP_SALIN'], ['siap_salin', 'siap salin']);
  if (!sh) {
    sh = ss.insertSheet('Jadwal_SIAP_SALIN');
    sh.appendRow(['HARI', 'JAM KE', 'WAKTU', 'KELAS', 'MATA PELAJARAN', 'GURU']);
  }
  return sh;
}

function normalizeGuruKeyForJadwalGs(name) {
  if (!name) return '';
  var s = String(name).toLowerCase();
  var patterns = [
    /\\bs\\.pd\\.i\\b/g,
    /\\bm\\.pd\\.i\\b/g,
    /\\bs\\.pd\\b/g,
    /\\bm\\.pd\\b/g,
    /\\bs\\.kom\\b/g,
    /\\bs\\.mat\\b/g,
    /\\bs\\.fil\\b/g,
    /\\bss\\b/g,
    /\\bs\\.e\\b/g,
    /\\ba\\.md\\b/g,
    /\\bdrs\\b/g,
    /\\bdra\\b/g,
    /\\bdr\\b/g,
    /\\bust\\b/g,
    /\\bustadz\\b/g,
    /\\bhj\\b/g,
    /\\bh\\b/g
  ];
  for (var i = 0; i < patterns.length; i++) {
    s = s.replace(patterns[i], ' ');
  }
  s = s.replace(/[.,'"\\x60\\-\\/\\\\()]/g, ' ');
  return s.replace(/\\s+/g, ' ').trim();
}

function toTitleCaseMapelGs(mapel) {
  var raw = String(mapel || '').trim();
  if (!raw || raw === '-') return '-';
  var upper = raw.toUpperCase();
  if (['IPA', 'IPS', 'TIK', 'PKN', 'PPKN', 'BK', 'PJOK', 'SBK'].indexOf(upper) > -1) {
    return upper;
  }
  if (upper === 'FIQH' || upper === 'FIQIH') {
    return 'Fiqih';
  }
  var words = raw.toLowerCase().split(/\\s+/);
  var out = [];
  for (var i = 0; i < words.length; i++) {
    if (words[i]) {
      out.push(words[i].charAt(0).toUpperCase() + words[i].slice(1));
    }
  }
  return out.join(' ') || '-';
}

function formatKelasCompactGs(cls) {
  var c = String(cls || '').trim().replace(/\\s+/g, '').toUpperCase();
  c = c.replace(/^VIII/, '8').replace(/^VII/, '7').replace(/^IX/, '9');
  return c;
}

function formatKelasStandardGs(cls) {
  var c = String(cls || '').trim().toUpperCase().replace(/^KELAS\\s*/i, '').replace(/\\s+/g, ' ');
  var m = c.match(/^(VIII|VII|IX|[789])\\s*([A-H])$/);
  if (!m) return String(cls || '').trim();
  var lv = m[1];
  if (lv === '7') lv = 'VII';
  else if (lv === '8') lv = 'VIII';
  else if (lv === '9') lv = 'IX';
  return lv + ' ' + m[2];
}

function getSessionOrderGs(sesi) {
  var s = String(sesi || '').toLowerCase();
  if (s.indexOf('i-ii') > -1 || s.indexOf('1-2') > -1 || s.indexOf('1 - 2') > -1 || s.indexOf('i - ii') > -1) return 1;
  if (s.indexOf('iii-iv') > -1 || s.indexOf('3-4') > -1 || s.indexOf('3 - 4') > -1 || s.indexOf('iii - iv') > -1) return 2;
  if (s.indexOf('v-vi') > -1 || s.indexOf('vi-vii') > -1 || s.indexOf('5-6') > -1 || s.indexOf('6-7') > -1 || s.indexOf('v - vi') > -1) return 3;
  return 99;
}

function normalizeSesiLabelGs(sesi) {
  var ord = getSessionOrderGs(sesi);
  if (ord === 1) return 'Jam I-II';
  if (ord === 2) return 'Jam III-IV';
  if (ord === 3) return 'Jam V-VI';
  return String(sesi || '').trim();
}

function normalizeHariTitleGs(hari) {
  var h = String(hari || '').trim().toLowerCase();
  if (h === 'sabtu') return 'Sabtu';
  if (h === 'ahad' || h === 'minggu') return 'Ahad';
  if (h === 'senin') return 'Senin';
  if (h === 'selasa') return 'Selasa';
  if (h === 'rabu') return 'Rabu';
  if (h === 'kamis') return 'Kamis';
  return '';
}

function mapJamKeToSesiGs(jamKe, waktu) {
  var j = String(jamKe || '').trim().toUpperCase().replace(/\\s+/g, '');
  var w = String(waktu || '').trim().replace(/\\./g, ':');
  if (j === 'I' || j === 'II' || j === 'I-II' || j === '1' || j === '2' || j === '1-2') {
    return { sesi: 'Jam I-II', jamMulai: '07:30', jamSelesai: '08:30', ord: 1 };
  }
  if (j === 'III' || j === 'IV' || j === 'III-IV' || j === '3' || j === '4' || j === '3-4') {
    return { sesi: 'Jam III-IV', jamMulai: '08:30', jamSelesai: '09:30', ord: 2 };
  }
  if (j === 'V' || j === 'VI' || j === 'VII' || j === 'V-VI' || j === 'VI-VII' || j === '5' || j === '6' || j === '7' || j === '5-6' || j === '6-7') {
    return { sesi: 'Jam V-VI', jamMulai: '10:00', jamSelesai: '11:00', ord: 3 };
  }
  if (w.indexOf('07:') > -1 || w.indexOf('08:00') > -1) {
    return { sesi: 'Jam I-II', jamMulai: '07:30', jamSelesai: '08:30', ord: 1 };
  }
  if (w.indexOf('08:30') > -1 || w.indexOf('09:') > -1) {
    return { sesi: 'Jam III-IV', jamMulai: '08:30', jamSelesai: '09:30', ord: 2 };
  }
  if (w.indexOf('10:') > -1 || w.indexOf('11:') > -1) {
    return { sesi: 'Jam V-VI', jamMulai: '10:00', jamSelesai: '11:00', ord: 3 };
  }
  return null;
}

function buildTeacherLookupGs(ss) {
  var byCode = {};
  var byNormName = {};

  var builtinKeys = Object.keys(KODE_GURU_BUILTIN_GS);
  for (var bi = 0; bi < builtinKeys.length; bi++) {
    var bCode = parseInt(builtinKeys[bi], 10);
    var bName = KODE_GURU_BUILTIN_GS[bCode];
    var bNorm = normalizeGuruKeyForJadwalGs(bName);
    byCode[bCode] = { kodeGuru: bCode, nama: bName };
    if (bNorm) byNormName[bNorm] = { kodeGuru: bCode, nama: bName };
  }

  var masterSheet = findSheetFlexible(ss, ['Master_Guru_Staf', 'Master Guru Staf', 'Master', 'Guru', 'Staf', 'Data Guru'], ['master', 'guru', 'staf']);
  if (masterSheet && masterSheet.getLastRow() > 1) {
    var dRows = masterSheet.getDataRange().getDisplayValues();
    var hRow = dRows[0].map(function(h) { return String(h).toLowerCase().trim(); });
    var cNama = hRow.findIndex(function(h) { return h.indexOf('nama') > -1; });
    var cKode = hRow.findIndex(function(h) { return h.indexOf('kode guru') > -1; });
    if (cNama === -1) cNama = 1;
    for (var r = 1; r < dRows.length; r++) {
      var nm = String(dRows[r][cNama] || '').trim();
      if (!nm || nm.toLowerCase() === 'nama' || nm.toLowerCase() === 'nama (guru dan staf)') continue;
      var norm = normalizeGuruKeyForJadwalGs(nm);
      var kVal = (cKode > -1 && dRows[r][cKode]) ? parseInt(String(dRows[r][cKode]).trim(), 10) : 0;
      if (isNaN(kVal) || kVal <= 0) {
        kVal = byNormName[norm] ? byNormName[norm].kodeGuru : 0;
      }
      if (kVal > 0) {
        byCode[kVal] = { kodeGuru: kVal, nama: nm };
      }
      if (norm) {
        byNormName[norm] = { kodeGuru: kVal, nama: nm };
      }
    }
  }

  return { byCode: byCode, byNormName: byNormName };
}

/**
 * Menghitung ulang kolom Mapel Diampu (Sabtu s/d Kamis) di Master_Guru_Staf
 * secara otomatis dari Jadwal_Pelajaran sesuai Tahun Ajaran & Semester aktif.
 * Aman dijalankan berulang kali dan tidak pernah mengubah Log_Presensi.
 */
function sinkronkanJadwalKeMasterGuru(ss, overrideTahun, overrideSemester) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return { updatedRows: 0, message: 'Spreadsheet tidak ditemukan.' };

  var masterSheet = findSheetFlexible(ss, ['Master_Guru_Staf', 'Master Guru Staf', 'Master', 'Guru', 'Staf', 'Data Guru'], ['master', 'guru', 'staf']);
  if (!masterSheet || masterSheet.getLastRow() <= 1) {
    return { updatedRows: 0, message: 'Sheet Master_Guru_Staf kosong.' };
  }

  var jRes = getJadwalData(ss);
  var allRows = jRes.rows || [];
  if (allRows.length === 0) {
    return { updatedRows: 0, skippedEmptyTerm: true, message: 'Jadwal_Pelajaran masih kosong. Master_Guru_Staf tidak diubah.' };
  }

  var activeYear = String(overrideTahun || (jRes.jadwalAktif ? jRes.jadwalAktif.tahunAjaran : '') || '').trim();
  var activeSem = String(overrideSemester || (jRes.jadwalAktif ? jRes.jadwalAktif.semester : '') || '').trim();

  var termRows = allRows.filter(function(s) {
    if (activeYear && s.tahunAjaran && String(s.tahunAjaran).trim().toLowerCase() !== activeYear.toLowerCase()) return false;
    if (activeSem && s.semester && String(s.semester).trim().toLowerCase() !== activeSem.toLowerCase()) return false;
    return true;
  });

  if (termRows.length === 0) {
    return {
      updatedRows: 0,
      skippedEmptyTerm: true,
      tahunAjaran: activeYear,
      semester: activeSem,
      message: 'Belum ada baris jadwal di Jadwal_Pelajaran untuk term aktif ' + activeYear + ' ' + activeSem + '.'
    };
  }

  var byKey = {};
  var daysOrder = ['sabtu', 'ahad', 'senin', 'selasa', 'rabu', 'kamis'];

  function pushSlotToKey(key, dayLower, slotObj) {
    if (!key) return;
    if (!byKey[key]) byKey[key] = {};
    if (!byKey[key][dayLower]) byKey[key][dayLower] = [];
    byKey[key][dayLower].push(slotObj);
  }

  for (var i = 0; i < termRows.length; i++) {
    var slot = termRows[i];
    var dayTitle = normalizeHariTitleGs(slot.hari);
    if (!dayTitle) continue;
    var dayLower = dayTitle.toLowerCase();
    var slotObj = {
      ord: getSessionOrderGs(slot.sesi),
      sesiLabel: normalizeSesiLabelGs(slot.sesi),
      mapelLabel: toTitleCaseMapelGs(slot.namaMapel || slot.kodeMapel),
      kelasLabel: formatKelasCompactGs(slot.kelas)
    };
    if (slot.kodeGuru && slot.kodeGuru > 0) {
      pushSlotToKey('kode:' + slot.kodeGuru, dayLower, slotObj);
    }
    var nKey = normalizeGuruKeyForJadwalGs(slot.namaGuru);
    if (nKey) {
      pushSlotToKey('name:' + nKey, dayLower, slotObj);
    }
  }

  function formatDaySlotsGs(list) {
    if (!list || list.length === 0) return '-';
    var sorted = list.slice().sort(function(a, b) {
      if (a.ord !== b.ord) return a.ord - b.ord;
      return String(a.kelasLabel).localeCompare(String(b.kelasLabel));
    });
    var seen = {};
    var parts = [];
    for (var si = 0; si < sorted.length; si++) {
      var item = sorted[si];
      var txt = item.sesiLabel + ': ' + item.mapelLabel + ' (' + item.kelasLabel + ')';
      if (!seen[txt]) {
        seen[txt] = true;
        parts.push(txt);
      }
    }
    return parts.length > 0 ? parts.join(', ') : '-';
  }

  var lookup = buildTeacherLookupGs(ss);
  var rawVals = masterSheet.getDataRange().getValues();
  var dispVals = masterSheet.getDataRange().getDisplayValues();
  var hRow = dispVals[0].map(function(h) { return String(h).toLowerCase().trim(); });

  var cNama = hRow.findIndex(function(h) { return h.indexOf('nama') > -1; });
  var cSabtu = hRow.findIndex(function(h) { return h.indexOf('sabtu') > -1; });
  var cAhad = hRow.findIndex(function(h) { return h.indexOf('ahad') > -1 || h.indexOf('minggu') > -1; });
  var cSenin = hRow.findIndex(function(h) { return h.indexOf('senin') > -1; });
  var cSelasa = hRow.findIndex(function(h) { return h.indexOf('selasa') > -1; });
  var cRabu = hRow.findIndex(function(h) { return h.indexOf('rabu') > -1; });
  var cKamis = hRow.findIndex(function(h) { return h.indexOf('kamis') > -1; });
  var cKodeGuru = hRow.findIndex(function(h) { return h.indexOf('kode guru') > -1; });

  if (cNama === -1) cNama = 1;
  if (cSabtu === -1) cSabtu = 3;
  if (cAhad === -1) cAhad = 4;
  if (cSenin === -1) cSenin = 5;
  if (cSelasa === -1) cSelasa = 6;
  if (cRabu === -1) cRabu = 7;
  if (cKamis === -1) cKamis = 8;

  var dayColIndices = [cSabtu, cAhad, cSenin, cSelasa, cRabu, cKamis];
  var updatedRows = 0;

  for (var r = 1; r < rawVals.length; r++) {
    var rowDisp = dispVals[r] || [];
    var rowRaw = rawVals[r] || [];
    var namaGuru = String(rowDisp[cNama] || '').trim();
    if (!namaGuru || namaGuru.toLowerCase() === 'nama' || namaGuru.toLowerCase() === 'nama (guru dan staf)') continue;

    var normGuru = normalizeGuruKeyForJadwalGs(namaGuru);
    var kodeCell = cKodeGuru > -1 ? parseInt(String(rowDisp[cKodeGuru] || '').trim(), 10) : 0;
    if (isNaN(kodeCell) || kodeCell <= 0) {
      kodeCell = lookup.byNormName[normGuru] ? lookup.byNormName[normGuru].kodeGuru : 0;
    }

    var teacherDays = (kodeCell > 0 && byKey['kode:' + kodeCell])
      ? byKey['kode:' + kodeCell]
      : (normGuru && byKey['name:' + normGuru] ? byKey['name:' + normGuru] : {});

    var rowChanged = false;
    if (cKodeGuru > -1 && kodeCell > 0 && (!rowDisp[cKodeGuru] || String(rowDisp[cKodeGuru]).trim() === '')) {
      masterSheet.getRange(r + 1, cKodeGuru + 1).setValue(kodeCell);
      rowChanged = true;
    }

    var newDayStrings = [];
    var dayBlockChanged = false;
    for (var di = 0; di < daysOrder.length; di++) {
      var dKey = daysOrder[di];
      var colIdx = dayColIndices[di];
      var formattedStr = formatDaySlotsGs(teacherDays[dKey]);
      var curStr = String(rowRaw[colIdx] !== undefined ? rowRaw[colIdx] : (rowDisp[colIdx] || '')).trim() || '-';
      if (curStr !== formattedStr) {
        dayBlockChanged = true;
      }
      newDayStrings.push(formattedStr);
    }

    if (dayBlockChanged) {
      // Kolom Sabtu..Kamis selalu berurutan 6 kolom (D..I) pada Master_Guru_Staf
      var contiguous = (cAhad === cSabtu + 1 && cSenin === cSabtu + 2 && cSelasa === cSabtu + 3 && cRabu === cSabtu + 4 && cKamis === cSabtu + 5);
      if (contiguous) {
        masterSheet.getRange(r + 1, cSabtu + 1, 1, 6).setValues([newDayStrings]);
      } else {
        for (var ci = 0; ci < 6; ci++) {
          masterSheet.getRange(r + 1, dayColIndices[ci] + 1).setValue(newDayStrings[ci]);
        }
      }
      rowChanged = true;
    }

    if (rowChanged) updatedRows++;
  }

  return {
    updatedRows: updatedRows,
    tahunAjaran: activeYear,
    semester: activeSem,
    slotsUsed: termRows.length,
    message: 'Sinkronisasi selesai: ' + updatedRows + ' baris guru diperbarui sesuai jadwal ' + (activeYear || '-') + ' ' + (activeSem || '') + '.'
  };
}

/**
 * Mengonversi format 6 kolom dari sheet 'Jadwal_SIAP_SALIN'
 * (HARI | JAM KE | WAKTU | KELAS | MATA PELAJARAN | GURU)
 * menjadi 11 kolom resmi 'Jadwal_Pelajaran' (menggabungkan jam I+II, III+IV, VI+VII -> Jam V-VI),
 * mengarsipkan term lama ke 'Jadwal_Riwayat', dan langsung menyinkronkan 'Master_Guru_Staf'.
 */
function imporJadwalDariSiapSalin(ss, tahunAjaran, semester, activateTerm, actorRole) {
  if (!ss) ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) return { status: 'error', message: 'Spreadsheet tidak ditemukan.' };

  var importSheet = ensureJadwalImportSheet(ss);
  var rawRows = importSheet.getDataRange().getDisplayValues();
  if (!rawRows || rawRows.length === 0) {
    return { status: 'error', message: 'Sheet Jadwal_SIAP_SALIN masih kosong. Tempelkan data 6 kolom (HARI s/d GURU) terlebih dahulu.' };
  }

  var firstRowLower = rawRows[0].map(function(h) { return String(h || '').toLowerCase().trim(); });
  var hasHeader = firstRowLower.some(function(h) { return h === 'hari' || h.indexOf('jam ke') > -1 || h === 'guru'; });
  var startRow = hasHeader ? 1 : 0;

  var cHari = 0;
  var cJamKe = 1;
  var cWaktu = 2;
  var cKelas = 3;
  var cMapel = 4;
  var cGuru = 5;
  if (hasHeader) {
    var ih = firstRowLower.findIndex(function(h) { return h === 'hari'; });
    var ij = firstRowLower.findIndex(function(h) { return h.indexOf('jam') > -1; });
    var iw = firstRowLower.findIndex(function(h) { return h.indexOf('waktu') > -1; });
    var ik = firstRowLower.findIndex(function(h) { return h.indexOf('kelas') > -1; });
    var im = firstRowLower.findIndex(function(h) { return h.indexOf('pelajaran') > -1 || h.indexOf('mapel') > -1; });
    var ig = firstRowLower.findIndex(function(h) { return h.indexOf('guru') > -1; });
    if (ih > -1) cHari = ih;
    if (ij > -1) cJamKe = ij;
    if (iw > -1) cWaktu = iw;
    if (ik > -1) cKelas = ik;
    if (im > -1) cMapel = im;
    if (ig > -1) cGuru = ig;
  }

  var cfg = getSettingsData(ss) || {};
  var targetTahun = String(tahunAjaran || cfg.jadwalTahunAjaran || '2026/2027').trim();
  var targetSem = String(semester || cfg.jadwalSemester || 'Genap').trim();

  var lookup = buildTeacherLookupGs(ss);
  var slotMap = {};
  var slotList = [];
  var unmatchedTeachers = {};

  for (var r = startRow; r < rawRows.length; r++) {
    var row = rawRows[r];
    var hariTitle = normalizeHariTitleGs(row[cHari]);
    if (!hariTitle) continue;
    var rawGuru = String(row[cGuru] || '').trim();
    var rawKelas = String(row[cKelas] || '').trim();
    var rawMapel = String(row[cMapel] || '').trim();
    if (!rawGuru || !rawKelas || !rawMapel) continue;

    var sesiInfo = mapJamKeToSesiGs(row[cJamKe], row[cWaktu]);
    if (!sesiInfo) continue;

    var kelasStd = formatKelasStandardGs(rawKelas);
    var kelasComp = formatKelasCompactGs(kelasStd);
    var slotKey = hariTitle + '|' + sesiInfo.sesi + '|' + kelasComp;

    var normGuru = normalizeGuruKeyForJadwalGs(rawGuru);
    var matched = normGuru ? lookup.byNormName[normGuru] : null;
    var kodeGuru = matched && matched.kodeGuru ? matched.kodeGuru : 0;
    var namaGuru = matched && matched.nama ? matched.nama : rawGuru;
    if (!kodeGuru) {
      unmatchedTeachers[rawGuru] = true;
    }

    var mapelTitle = toTitleCaseMapelGs(rawMapel);
    if (!slotMap[slotKey]) {
      slotMap[slotKey] = {
        hari: hariTitle,
        sesi: sesiInfo.sesi,
        ord: sesiInfo.ord,
        jamMulai: sesiInfo.jamMulai,
        jamSelesai: sesiInfo.jamSelesai,
        kelas: kelasStd,
        kelasComp: kelasComp,
        kodeGuru: kodeGuru,
        namaGuru: namaGuru,
        kodeMapel: mapelTitle,
        namaMapel: mapelTitle
      };
      slotList.push(slotMap[slotKey]);
    }
  }

  if (slotList.length === 0) {
    return { status: 'error', message: 'Tidak ada baris jadwal valid yang ditemukan di sheet Jadwal_SIAP_SALIN.' };
  }

  var dayRank = { 'Sabtu': 1, 'Ahad': 2, 'Senin': 3, 'Selasa': 4, 'Rabu': 5, 'Kamis': 6 };
  slotList.sort(function(a, b) {
    var da = dayRank[a.hari] || 99;
    var db = dayRank[b.hari] || 99;
    if (da !== db) return da - db;
    if (a.ord !== b.ord) return a.ord - b.ord;
    return String(a.kelasComp).localeCompare(String(b.kelasComp));
  });

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return { status: 'error', message: 'Server sibuk memproses kunci database. Coba lagi sebentar.' };
  }

  try {
    var jadwalSheet = findJadwalPelajaranSheetGs(ss);
    if (!jadwalSheet) {
      jadwalSheet = ss.insertSheet('Jadwal_Pelajaran');
    }
    var headerCols = [
      'tahun_ajaran', 'semester', 'hari', 'sesi', 'jam_mulai', 'jam_selesai',
      'kelas', 'kode_guru', 'nama_guru', 'kode_mapel', 'nama_mapel'
    ];

    var oldValues = jadwalSheet.getDataRange().getValues();
    var matchingOldRows = [];
    var otherTermRows = [];

    if (oldValues.length > 1) {
      var hRow = oldValues[0].map(function(h) { return String(h).toLowerCase().trim().replace(/[\\s\\-]+/g, '_'); });
      var cTahun = hRow.findIndex(function(h) { return h.indexOf('tahun') > -1; });
      var cSem = hRow.findIndex(function(h) { return h.indexOf('semester') > -1; });
      if (cTahun === -1) cTahun = 0;
      if (cSem === -1) cSem = 1;

      for (var oi = 1; oi < oldValues.length; oi++) {
        var rVals = oldValues[oi];
        var empty = true;
        for (var ci = 0; ci < rVals.length; ci++) {
          if (rVals[ci] && String(rVals[ci]).trim() !== '') { empty = false; break; }
        }
        if (empty) continue;
        var rT = String(rVals[cTahun] || '').trim();
        var rS = String(rVals[cSem] || '').trim();
        if (rT.toLowerCase() === targetTahun.toLowerCase() && rS.toLowerCase() === targetSem.toLowerCase()) {
          matchingOldRows.push(rVals);
        } else {
          otherTermRows.push(rVals);
        }
      }
    }

    if (matchingOldRows.length > 0) {
      var riwayatSheet = findSheetFlexible(ss, ['Jadwal_Riwayat'], ['riwayat']);
      if (!riwayatSheet) riwayatSheet = ss.insertSheet('Jadwal_Riwayat');
      if (riwayatSheet.getLastRow() === 0) {
        riwayatSheet.appendRow([
          'tahun_ajaran', 'semester', 'hari', 'sesi', 'jam_mulai', 'jam_selesai',
          'kelas', 'kode_guru', 'nama_guru', 'kode_mapel', 'nama_mapel',
          'diarsipkan_pada', 'oleh'
        ]);
      }
      var arcStamp = Utilities.formatDate(new Date(), getSchoolTimeZone(ss), 'yyyy-MM-dd HH:mm:ss');
      var arcRows = [];
      for (var ai = 0; ai < matchingOldRows.length; ai++) {
        var oRow = matchingOldRows[ai];
        var a11 = [];
        for (var colI = 0; colI < 11; colI++) {
          a11.push(oRow[colI] !== undefined ? oRow[colI] : '');
        }
        a11.push(arcStamp);
        a11.push(actorRole || 'Impor SIAP SALIN');
        arcRows.push(a11);
      }
      riwayatSheet.getRange(riwayatSheet.getLastRow() + 1, 1, arcRows.length, 13).setValues(arcRows);
    }

    var allOut = [headerCols];
    for (var ot = 0; ot < otherTermRows.length; ot++) {
      var otRow = [];
      for (var cI = 0; cI < 11; cI++) {
        otRow.push(otherTermRows[ot][cI] !== undefined ? otherTermRows[ot][cI] : '');
      }
      allOut.push(otRow);
    }
    for (var si = 0; si < slotList.length; si++) {
      var sl = slotList[si];
      allOut.push([
        "'" + targetTahun,
        targetSem,
        sl.hari,
        sl.sesi,
        "'" + sl.jamMulai,
        "'" + sl.jamSelesai,
        sl.kelas,
        sl.kodeGuru > 0 ? sl.kodeGuru : '',
        sl.namaGuru,
        sl.kodeMapel,
        sl.namaMapel
      ]);
    }

    jadwalSheet.clearContents();
    jadwalSheet.getRange(1, 1, allOut.length, 11).setValues(allOut);

    var logJadwalSheet = findSheetFlexible(ss, ['Jadwal_Log'], ['jadwal_log', 'log_jadwal']);
    if (!logJadwalSheet) logJadwalSheet = ss.insertSheet('Jadwal_Log');
    if (logJadwalSheet.getLastRow() === 0) {
      logJadwalSheet.appendRow(['waktu', 'peran', 'tahun_ajaran', 'semester', 'jumlah_baris', 'catatan']);
    }
    logJadwalSheet.appendRow([
      Utilities.formatDate(new Date(), getSchoolTimeZone(ss), 'yyyy-MM-dd HH:mm:ss'),
      actorRole || 'Impor SIAP SALIN',
      "'" + targetTahun,
      targetSem,
      slotList.length,
      'Impor otomatis dari sheet Jadwal_SIAP_SALIN'
    ]);

    if (activateTerm !== false) {
      var settingsSheet = findSheetFlexible(ss, ['Pengaturan_Aplikasi', 'Pengaturan Aplikasi', 'Pengaturan', 'Settings'], ['pengaturan', 'setting']);
      if (!settingsSheet) {
        settingsSheet = ss.insertSheet('Pengaturan_Aplikasi');
        settingsSheet.appendRow(['Key', 'Value']);
      }
      var sVals = settingsSheet.getDataRange().getValues();
      var fThn = false;
      var fSem = false;
      for (var sr = 1; sr < sVals.length; sr++) {
        var k = String(sVals[sr][0] || '').trim();
        if (k === 'jadwalTahunAjaran') {
          settingsSheet.getRange(sr + 1, 2).setValue("'" + targetTahun);
          fThn = true;
        } else if (k === 'jadwalSemester') {
          settingsSheet.getRange(sr + 1, 2).setValue("'" + targetSem);
          fSem = true;
        }
      }
      if (!fThn) settingsSheet.appendRow(['jadwalTahunAjaran', "'" + targetTahun]);
      if (!fSem) settingsSheet.appendRow(['jadwalSemester', "'" + targetSem]);
    }

    var syncResult = sinkronkanJadwalKeMasterGuru(ss, activateTerm !== false ? targetTahun : '', activateTerm !== false ? targetSem : '');
    var unmatchedList = Object.keys(unmatchedTeachers);

    return {
      status: 'success',
      importedSlots: slotList.length,
      tahunAjaran: targetTahun,
      semester: targetSem,
      activated: activateTerm !== false,
      unmatchedTeachers: unmatchedList,
      masterSync: syncResult,
      message: 'Berhasil mengimpor ' + slotList.length + ' sesi ke Jadwal_Pelajaran (' + targetTahun + ' ' + targetSem + ') dan menyinkronkan ' + (syncResult.updatedRows || 0) + ' baris guru di Master_Guru_Staf.'
    };
  } finally {
    lock.releaseLock();
  }
}

function onOpen(e) {
  try {
    SpreadsheetApp.getUi()
      .createMenu('📅 Presensi Sekolah')
      .addItem('🔄 Sinkronkan Jadwal Aktif → Master Guru', 'menuSinkronkanJadwalKeMaster')
      .addItem('📥 Impor Jadwal_SIAP_SALIN → Jadwal_Pelajaran', 'menuImporJadwalSiapSalin')
      .addSeparator()
      .addItem('⚙️ Siapkan / Cek Semua Sheet Database', 'menuSetupDanCekDatabase')
      .addItem('⚡ Aktifkan Semua Trigger Otomatis (WA Grup, WA Pribadi & Auto-Alpa)', 'menuPasangkanSemuaTrigger')
      .addToUi();
  } catch (err) {
    Logger.log('onOpen menu skip: ' + String(err));
  }
}

function onEdit(e) {
  try {
    if (!e || !e.range) return;
    var sh = e.range.getSheet();
    var shName = String(sh.getName() || '').toLowerCase().trim();
    var ss = e.source || SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return;

    var isJadwalSheet = (
      shName === 'jadwal_pelajaran' ||
      shName === 'jadwal pelajaran' ||
      shName === 'jadwal' ||
      (shName.indexOf('jadwal') > -1 && shName.indexOf('riwayat') === -1 && shName.indexOf('log') === -1 && shName.indexOf('kegiatan') === -1 && shName.indexOf('siap') === -1 && shName.indexOf('salin') === -1)
    );

    if (isJadwalSheet) {
      if (e.range.getRow() === 1 && e.range.getNumRows() === 1) return;
      var res = sinkronkanJadwalKeMasterGuru(ss);
      if (res && !res.skippedEmptyTerm) {
        ss.toast('✅ Master_Guru_Staf otomatis diperbarui (' + (res.updatedRows || 0) + ' guru).', 'Presensi Sekolah', 4);
      }
      return;
    }

    if (shName.indexOf('pengaturan') > -1 || shName.indexOf('setting') > -1) {
      var startR = e.range.getRow();
      var numR = e.range.getNumRows();
      var keyVals = sh.getRange(startR, 1, numR, 1).getDisplayValues();
      var touchedTerm = false;
      for (var i = 0; i < keyVals.length; i++) {
        var k = String(keyVals[i][0] || '').trim();
        if (k === 'jadwalTahunAjaran' || k === 'jadwalSemester') {
          touchedTerm = true;
          break;
        }
      }
      if (touchedTerm) {
        var syncR = sinkronkanJadwalKeMasterGuru(ss);
        ss.toast('🔄 ' + (syncR.message || 'Master_Guru_Staf disinkronkan.'), 'Presensi Sekolah', 5);
      }
      return;
    }

    if (shName.indexOf('siap_salin') > -1 || shName.indexOf('siap salin') > -1) {
      ss.toast('💡 Data SIAP SALIN berubah. Jika sudah selesai menempel jadwal, klik menu "📅 Presensi Sekolah > 📥 Impor Jadwal_SIAP_SALIN".', 'Presensi Sekolah', 6);
    }
  } catch (err) {
    Logger.log('onEdit sync error: ' + String(err));
  }
}

function menuSinkronkanJadwalKeMaster() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ui = SpreadsheetApp.getUi();
  ensureSheets(ss);
  var res = sinkronkanJadwalKeMasterGuru(ss);
  ui.alert('Sinkronisasi Jadwal → Master Guru', res.message || 'Selesai.', ui.ButtonSet.OK);
}

function menuImporJadwalSiapSalin() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ui = SpreadsheetApp.getUi();
  ensureSheets(ss);
  var cfg = getSettingsData(ss) || {};

  var pTahun = ui.prompt(
    'Impor Jadwal_SIAP_SALIN (Langkah 1/2)',
    'Masukkan Tahun Ajaran untuk jadwal di sheet Jadwal_SIAP_SALIN (misal: 2026/2027):',
    ui.ButtonSet.OK_CANCEL
  );
  if (pTahun.getSelectedButton() !== ui.Button.OK) return;
  var thn = String(pTahun.getResponseText() || cfg.jadwalTahunAjaran || '2026/2027').trim();
  if (!thn) thn = '2026/2027';

  var defaultSem = String(cfg.jadwalSemester || '').toLowerCase() === 'ganjil' ? 'Genap' : (cfg.jadwalSemester || 'Genap');
  var pSem = ui.prompt(
    'Impor Jadwal_SIAP_SALIN (Langkah 2/2)',
    'Masukkan Semester untuk jadwal ini (Ganjil / Genap). Saat ini aktif: ' + (cfg.jadwalSemester || '-') + '. Saran: ' + defaultSem,
    ui.ButtonSet.OK_CANCEL
  );
  if (pSem.getSelectedButton() !== ui.Button.OK) return;
  var sem = String(pSem.getResponseText() || defaultSem).trim();
  if (!sem) sem = defaultSem;

  var confirmActivate = ui.alert(
    'Aktifkan Term Sekarang?',
    'Apakah "' + thn + ' Semester ' + sem + '" langsung dijadikan Jadwal Aktif di Pengaturan_Aplikasi & Master_Guru_Staf?',
    ui.ButtonSet.YES_NO_CANCEL
  );
  if (confirmActivate === ui.Button.CANCEL) return;
  var doActivate = (confirmActivate === ui.Button.YES);

  var res = imporJadwalDariSiapSalin(ss, thn, sem, doActivate, 'Menu Spreadsheet');
  if (res.status === 'success') {
    var warnTxt = (res.unmatchedTeachers && res.unmatchedTeachers.length > 0)
      ? '\\n\\n⚠️ Nama guru belum memiliki Kode Guru: ' + res.unmatchedTeachers.join(', ')
      : '';
    ui.alert('Impor Jadwal Berhasil', res.message + warnTxt, ui.ButtonSet.OK);
  } else {
    ui.alert('Impor Gagal', res.message || 'Terjadi kesalahan.', ui.ButtonSet.OK);
  }
}

function menuSetupDanCekDatabase() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ui = SpreadsheetApp.getUi();
  var info = setupDanCekDatabase();
  ui.alert(
    'Database Siap',
    'Spreadsheet: ' + info.spreadsheet +
    '\\n• Log_Presensi: ' + info.logsCount + ' baris' +
    '\\n• Data_Cuti: ' + info.cutiCount + ' baris' +
    '\\n• Data_SP: ' + info.spCount + ' baris' +
    '\\n• Sinkron Master Guru: ' + ((info.masterSync && info.masterSync.message) || '-'),
    ui.ButtonSet.OK
  );
}

function menuPasangkanSemuaTrigger() {
  var ui = SpreadsheetApp.getUi();
  pasangkanSemuaTriggerOtomatis();
  ui.alert(
    'Trigger Otomatis Aktif',
    'Trigger Auto-Alpa (tiap 15 menit) & Pengingat WA (06:00, 08:30, 19:00 WIB) telah diaktifkan.',
    ui.ButtonSet.OK
  );
}
`;

// Storage keys
const STORAGE_KEY_WEB_APP = 'smp_nurul_abror_webapp_url';
const STORAGE_KEY_SHEET_URL = 'smp_nurul_abror_sheet_url';
const STORAGE_KEY_THRESHOLD = 'smp_nurul_abror_threshold';
const STORAGE_KEY_LOGS = 'smp_nurul_abror_local_logs';
const STORAGE_KEY_CUTI = 'smp_nurul_abror_local_cuti';
const STORAGE_KEY_HAS_REMOTE_CUTI = 'smp_nurul_abror_has_remote_cuti';
const STORAGE_KEY_SP = 'smp_nurul_abror_local_sp_v1';
const STORAGE_KEY_HAS_REMOTE_SP = 'smp_nurul_abror_has_remote_sp_v1';
const STORAGE_KEY_MASTER = 'smp_nurul_abror_local_master';
const STORAGE_KEY_GURU_TOLERANSI = 'smp_nurul_abror_guru_toleransi_menit_v1';
const STORAGE_KEY_GURU_TANPA_JADWAL = 'smp_nurul_abror_guru_tanpa_jadwal_wajib_hadir_v1';
const STORAGE_KEY_QUOTA_PERIODE = 'smp_nurul_abror_quota_periode';
const STORAGE_KEY_QUOTA_IZIN = 'smp_nurul_abror_quota_izin';
const STORAGE_KEY_QUOTA_SAKIT = 'smp_nurul_abror_quota_sakit';
const STORAGE_KEY_QUOTA_ALPA = 'smp_nurul_abror_quota_alpa';
const STORAGE_KEY_QUOTA_DINAS = 'smp_nurul_abror_quota_dinas';
const STORAGE_KEY_QUOTA_START = 'smp_nurul_abror_quota_start';
const STORAGE_KEY_SCHOOL_LAT = 'smp_nurul_abror_school_lat';
const STORAGE_KEY_SCHOOL_LNG = 'smp_nurul_abror_school_lng';
const STORAGE_KEY_SCHOOL_RADIUS = 'smp_nurul_abror_school_radius';
const STORAGE_KEY_SCHOOL_QR_SECRET = 'smp_nurul_abror_school_qr_secret';
const STORAGE_KEY_REQ_LOCATION = 'smp_nurul_abror_req_location';
const STORAGE_KEY_REQ_DEVICE_LOCK = 'smp_nurul_abror_req_device_lock';
const STORAGE_KEY_KEBIJAKAN = 'smp_nurul_abror_kebijakan_kehadiran';
export const STORAGE_KEY_JADWAL_TAHUN = 'smp_nurul_abror_jadwal_tahun_ajaran';
export const STORAGE_KEY_JADWAL_SEMESTER = 'smp_nurul_abror_jadwal_semester';
const STORAGE_KEY_ATTENDANCE_OVERRIDES = 'smp_nurul_abror_attendance_rule_overrides_v1';
const STORAGE_KEY_AUTO_ALPA_ENABLED = 'smp_nurul_abror_auto_alpa_enabled_v1';
const STORAGE_KEY_AUTO_ALPA_GRACE = 'smp_nurul_abror_auto_alpa_grace_v1';
const STORAGE_KEY_AUTO_ALPA_MODE = 'smp_nurul_abror_auto_alpa_mode_v1';
const STORAGE_KEY_AUTO_ALPA_BATAS_JAM = 'smp_nurul_abror_auto_alpa_batas_jam_v1';
const STORAGE_KEY_AUTO_ALPA_MULAI = 'smp_nurul_abror_auto_alpa_mulai_v1';
const STORAGE_KEY_HARI_LIBUR = 'smp_nurul_abror_hari_libur_v1';
const STORAGE_KEY_WA_GROUP_URL = 'smp_nurul_abror_wa_group_url_v1';
const STORAGE_KEY_WA_REMINDER_ENABLED = 'smp_nurul_abror_wa_reminder_enabled_v1';
const STORAGE_KEY_WA_REMINDER_JAM = 'smp_nurul_abror_wa_reminder_jam_v1';
const STORAGE_KEY_WA_MORNING_ENABLED = 'smp_nurul_abror_wa_morning_enabled_v1';
const STORAGE_KEY_WA_MORNING_JAM = 'smp_nurul_abror_wa_morning_jam_v1';
const STORAGE_KEY_WA_EVENING_ENABLED = 'smp_nurul_abror_wa_evening_enabled_v1';
const STORAGE_KEY_WA_EVENING_JAM = 'smp_nurul_abror_wa_evening_jam_v1';
const STORAGE_KEY_WA_BRIEF_SCOPE = 'smp_nurul_abror_wa_brief_scope_v1';
const STORAGE_KEY_WA_GATEWAY_PROVIDER = 'smp_nurul_abror_wa_gateway_provider_v1';
const STORAGE_KEY_WA_GATEWAY_URL = 'smp_nurul_abror_wa_gateway_url_v1';
const STORAGE_KEY_WA_GROUP_ID = 'smp_nurul_abror_wa_group_id_v1';
const STORAGE_KEY_WA_APP_URL = 'smp_nurul_abror_wa_app_url_v1';
const STORAGE_KEY_KEGIATAN_CONFIG = 'smp_nurul_abror_kegiatan_config_v1';
const STORAGE_KEY_KEGIATAN_PANITIA = 'smp_nurul_abror_kegiatan_panitia_v1';
const STORAGE_KEY_KEGIATAN_JADWAL = 'smp_nurul_abror_kegiatan_jadwal_v1';
const STORAGE_KEY_KEGIATAN_LOGS = 'smp_nurul_abror_kegiatan_logs_v1';
const STORAGE_KEY_HAS_REMOTE_KEGIATAN = 'smp_nurul_abror_has_remote_kegiatan_v1';
const STORAGE_KEY_MENGAJAR_LOGS = 'smp_nurul_abror_mengajar_logs_v1';
const STORAGE_KEY_WA_PERSONAL_ENABLED = 'smp_nurul_abror_wa_personal_enabled_v1';
const STORAGE_KEY_WA_PERSONAL_LEAD = 'smp_nurul_abror_wa_personal_lead_v1';
const STORAGE_KEY_MENGAJAR_TOLERANSI = 'smp_nurul_abror_mengajar_toleransi_v1';

export const DEFAULT_WHATSAPP_GROUP_URL = 'https://chat.whatsapp.com/B8rLv6MTwFeHVf8Ejm70jC';
export const DEFAULT_APP_PUBLIC_URL = 'https://wibisono85.github.io/PRESENSI/';

export function resolveAppPublicUrl(url?: string): string {
  const trimmed = (url || '').trim();
  if (
    !trimmed ||
    trimmed.includes('ais-dev-') ||
    trimmed.includes('ais-pre-') ||
    trimmed.includes('localhost') ||
    trimmed.includes('127.0.0.1')
  ) {
    return DEFAULT_APP_PUBLIC_URL;
  }
  return trimmed;
}

export interface WaGatewayStatus {
  configured: boolean;
  provider?: string;
  hasToken?: boolean;
  hasGroupId?: boolean;
  hasGatewayUrl?: boolean;
  lastSentDate?: string;
  lastStatus?: string;
  lastMorningDate?: string;
  lastMorningStatus?: string;
  lastEveningDate?: string;
  lastEveningStatus?: string;
  lastPersonalDate?: string;
  lastPersonalStatus?: string;
  lastAutoDebug?: string;
  waTriggerInstalled?: boolean | null;
  waPersonalTriggerInstalled?: boolean | null;
  autoAlpaTriggerInstalled?: boolean | null;
  triggerCheckError?: string;
}

export const MASTER_SCHEMA_VERSION_KEY = 'smp_nurul_abror_master_schema_v3';
export const CURRENT_MASTER_SCHEMA_VERSION = 'v2026_10_12_jadwal_fiqih_zaini_v8_permanent';
export const STORAGE_KEY_MASTER_SOURCE = 'smp_nurul_abror_master_source';

export function getMasterDataSourceLabel(settings?: AppSettings): 'Sumber: Google Sheets' | 'Sumber: Data bawaan aplikasi' {
  if (typeof window === 'undefined') return 'Sumber: Data bawaan aplikasi';
  const source = localStorage.getItem(STORAGE_KEY_MASTER_SOURCE);
  const webApp = settings?.webAppUrl || localStorage.getItem(STORAGE_KEY_WEB_APP);
  return (source === 'sheets' && Boolean(webApp)) ? 'Sumber: Google Sheets' : 'Sumber: Data bawaan aplikasi';
}

export function getRawMapelByDay(teacher?: MasterGuruStaf | null, day?: string): string {
  if (!teacher) return '-';
  switch (day) {
    case 'Sabtu': return teacher.mapelSabtu || '-';
    case 'Ahad': return teacher.mapelAhad || '-';
    case 'Senin': return teacher.mapelSenin || '-';
    case 'Selasa': return teacher.mapelSelasa || '-';
    case 'Rabu': return teacher.mapelRabu || '-';
    case 'Kamis': return teacher.mapelKamis || '-';
    default: return '-';
  }
}

/**
 * Standardizes and locks teacher roster data to guarantee absolute integrity
 * Prevents remote Google Sheets empty/legacy cells from overwriting official schedules
 */
export function normalizeMasterGuruStaf(rawList: MasterGuruStaf[]): MasterGuruStaf[] {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return DEFAULT_MASTER_GURU_STAF;
  }

  const seenNames = new Set<string>();
  const seenNos = new Set<number>();
  let maxNo = 0;

  for (const g of rawList) {
    if (typeof g.no === 'number' && !isNaN(g.no) && g.no > maxNo) {
      maxNo = g.no;
    }
  }

  const result: MasterGuruStaf[] = [];

  for (let idx = 0; idx < rawList.length; idx++) {
    const g = rawList[idx];
    if (!g || !g.nama) continue;
    const cleanName = g.nama.trim();
    if (!cleanName) continue;

    const normKey = cleanName.toLowerCase();
    if (seenNames.has(normKey)) {
      // Skip duplicate entries with identical teacher name
      continue;
    }
    seenNames.add(normKey);

    const copy = { ...g, nama: cleanName };
    const nameLower = normKey;

    // Guru 5: Ahmad Zaini, S.Pd.I, M.Pd (hanya isi fallback jika kolom remote kosong)
    if (copy.no === 5 || nameLower.includes('zaini')) {
      copy.nama = 'Ahmad Zaini, S.Pd.I, M.Pd';
      copy.jabatan = 'Guru Fiqh & Agama';
      copy.kodeUnik = 'NA-GURU-005';
      if (!copy.mapelSenin) {
        copy.mapelSenin = 'Jam I-II: Fiqih (8B), Jam III-IV: Fiqih (7A), Jam V-VI: Fiqih (7B)';
      }
      if (!copy.mapelSabtu) {
        copy.mapelSabtu = 'Jam I-II: Tauhid (9A), Jam III-IV: Tauhid (9C), Jam V-VI: Tauhid (9B)';
      }
      if (!copy.mapelAhad) {
        copy.mapelAhad = 'Jam I-II: Fiqih (8A), Jam III-IV: Tauhid (9D), Jam V-VI: Fiqih (7B)';
      }
      if (!copy.mapelRabu) {
        copy.mapelRabu = 'Jam I-II: Fiqih (8B), Jam III-IV: Fiqih (7A), Jam V-VI: Fiqih (8A)';
      }
      if (!copy.mapelSelasa) copy.mapelSelasa = '-';
      if (!copy.mapelKamis) copy.mapelKamis = '-';
      if (!copy.no || copy.no === 5 || !seenNos.has(5)) {
        copy.no = 5;
      }
    }

    // Guru 22: Anisatut Toyyibah (hanya isi fallback jika kolom remote kosong)
    if (copy.no === 22 || nameLower.includes('anisatut')) {
      copy.nama = 'Anisatut Toyyibah';
      copy.jabatan = 'Guru Akhlak (Kode 22K) & Wali Kelas 8D';
      copy.kodeUnik = 'NA-GURU-022';
      if (!copy.mapelSabtu) {
        copy.mapelSabtu = 'Jam 3-4: K (7D)';
      }
      if (!copy.no || copy.no === 22 || !seenNos.has(22)) {
        copy.no = 22;
      }
    }

    // Ensure copy.no is a strictly unique number across the entire list
    let assignedNo = typeof copy.no === 'number' && !isNaN(copy.no) && copy.no > 0 ? copy.no : (idx + 1);
    if (seenNos.has(assignedNo)) {
      maxNo += 1;
      assignedNo = maxNo;
    }
    copy.no = assignedNo;
    seenNos.add(assignedNo);

    if (copy.kodeGuru === undefined || copy.kodeGuru === null) {
      const resolvedKode = cariKodeGuru(copy);
      if (resolvedKode !== null) {
        copy.kodeGuru = resolvedKode;
      }
    }

    // Biarkan peran kosong agar evaluator cerdas (determineTeacherPeran / resolveTeacherAttendanceRule)
    // dapat membedakan Guru, Guru BK, Guru+Staf, dan Staf secara akurat sesuai jadwal & jabatan.

    result.push(copy);
  }

  return result;
}

export const EMBEDDED_SCHOOL_WEB_APP_URL =
  'https://script.google.com/macros/s/AKfycbxanzklAO_XqaPzW69abtrrxtk10fsDivr6VF9xgeDUnF1ZWVlw7D0_ijDyOnAQregD/exec';
export const DEFAULT_WEB_APP_URL =
  (((import.meta as any).env?.VITE_WEB_APP_URL as string) || '').trim() || EMBEDDED_SCHOOL_WEB_APP_URL;
export const DEFAULT_SHEET_URL = (((import.meta as any).env?.VITE_SHEET_URL as string) || '').trim();

export function getStoredSettings(): AppSettings {
  if (typeof window !== 'undefined') {
    // Pastikan tidak ada PIN tersimpan di localStorage browser sesuai kepatuhan keamanan
    localStorage.removeItem('smp_nurul_abror_admin_pin');

    // Jika dibuka melalui tautan cepat (?webAppUrl=https://script.google.com/...), simpan otomatis ke perangkat
    try {
      const params = new URLSearchParams(window.location.search);
      const urlParam = (params.get('webAppUrl') || params.get('webapp') || '').trim();
      if (urlParam && urlParam.startsWith('https://script.google.com/')) {
        localStorage.setItem(STORAGE_KEY_WEB_APP, urlParam);
      }
      const sheetParam = (params.get('sheetUrl') || '').trim();
      if (sheetParam && sheetParam.startsWith('https://docs.google.com/spreadsheets/')) {
        localStorage.setItem(STORAGE_KEY_SHEET_URL, sheetParam);
      }
    } catch (e) {
      // ignore invalid URL params
    }
  }

  const storedWebApp = (typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WEB_APP) || '' : '').trim();
  const webAppUrl = storedWebApp && storedWebApp.startsWith('https://script.google.com/')
    ? storedWebApp
    : DEFAULT_WEB_APP_URL;
  const sheetUrl = (typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_SHEET_URL) || '' : '').trim() || DEFAULT_SHEET_URL;
  const jamMasukThreshold = localStorage.getItem(STORAGE_KEY_THRESHOLD) || '07:25';
  const guruToleransiMenit = parseInt(localStorage.getItem(STORAGE_KEY_GURU_TOLERANSI) || '0', 10);
  const guruTanpaJadwalWajibHadir = localStorage.getItem(STORAGE_KEY_GURU_TANPA_JADWAL) === 'true';
  const kebijakanKehadiran = (localStorage.getItem(STORAGE_KEY_KEBIJAKAN) as 'instruksi_kepala_sekolah' | 'sesuai_jadwal_mengajar') || 'instruksi_kepala_sekolah';
  const quotaPeriode = (localStorage.getItem(STORAGE_KEY_QUOTA_PERIODE) as 'Bulanan' | 'Semester') || 'Bulanan';
  const quotaIzin = parseInt(localStorage.getItem(STORAGE_KEY_QUOTA_IZIN) || '3', 10);
  const quotaSakit = parseInt(localStorage.getItem(STORAGE_KEY_QUOTA_SAKIT) || '5', 10);
  const quotaAlpa = parseInt(localStorage.getItem(STORAGE_KEY_QUOTA_ALPA) || '1', 10);
  const quotaDinasLuar = parseInt(localStorage.getItem(STORAGE_KEY_QUOTA_DINAS) || '5', 10);
  const quotaTanggalMulai = localStorage.getItem(STORAGE_KEY_QUOTA_START) || `${new Date().getFullYear()}-07-01`;

  const schoolLatitude = normalizeCoordinate(
    localStorage.getItem(STORAGE_KEY_SCHOOL_LAT),
    'lat',
    DEFAULT_SCHOOL_COORDS.latitude
  );
  const schoolLongitude = normalizeCoordinate(
    localStorage.getItem(STORAGE_KEY_SCHOOL_LNG),
    'lng',
    DEFAULT_SCHOOL_COORDS.longitude
  );
  const schoolRadiusMeters = parseInt(localStorage.getItem(STORAGE_KEY_SCHOOL_RADIUS) || '100', 10);
  const schoolQrSecret = localStorage.getItem(STORAGE_KEY_SCHOOL_QR_SECRET) || 'SMP-NA-PRESENSI-2026';
  const requireLocation = localStorage.getItem(STORAGE_KEY_REQ_LOCATION) !== 'false';
  const requireDeviceLock = localStorage.getItem(STORAGE_KEY_REQ_DEVICE_LOCK) !== 'false';
  const jadwalTahunAjaran = localStorage.getItem(STORAGE_KEY_JADWAL_TAHUN) || undefined;
  const jadwalSemester = localStorage.getItem(STORAGE_KEY_JADWAL_SEMESTER) || undefined;
  let attendanceRuleOverrides: Record<string, AttendanceRuleMode> = {};
  try {
    const rawOverrides = localStorage.getItem(STORAGE_KEY_ATTENDANCE_OVERRIDES);
    if (rawOverrides) {
      const parsedOverrides = JSON.parse(rawOverrides);
      if (parsedOverrides && typeof parsedOverrides === 'object' && !Array.isArray(parsedOverrides)) {
        for (const [k, v] of Object.entries(parsedOverrides)) {
          if (v === 'sesuai_jadwal' || v === 'wajib_harian' || v === 'ganda') {
            attendanceRuleOverrides[k] = v;
          }
        }
      }
    }
  } catch (e) {
    attendanceRuleOverrides = {};
  }

  const autoAlpaEnabled = typeof window !== 'undefined'
    ? localStorage.getItem(STORAGE_KEY_AUTO_ALPA_ENABLED) !== 'false'
    : true;
  const autoAlpaGraceMenit = typeof window !== 'undefined'
    ? (parseInt(localStorage.getItem(STORAGE_KEY_AUTO_ALPA_GRACE) || '90', 10) || 90)
    : 90;
  const rawAutoMode = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_AUTO_ALPA_MODE) : null;
  const autoAlpaCutoffMode: 'setelah_jam_masuk' | 'batas_akhir_tetap' =
    rawAutoMode === 'batas_akhir_tetap' ? 'batas_akhir_tetap' : 'setelah_jam_masuk';
  const autoAlpaBatasAkhirJam = (typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_AUTO_ALPA_BATAS_JAM) : null) || '09:00';
  let autoAlpaMulaiTanggal = typeof window !== 'undefined' ? (localStorage.getItem(STORAGE_KEY_AUTO_ALPA_MULAI) || '') : '';
  if (!autoAlpaMulaiTanggal && typeof window !== 'undefined') {
    const nowD = new Date();
    autoAlpaMulaiTanggal = `${nowD.getFullYear()}-${String(nowD.getMonth() + 1).padStart(2, '0')}-${String(nowD.getDate()).padStart(2, '0')}`;
    localStorage.setItem(STORAGE_KEY_AUTO_ALPA_MULAI, autoAlpaMulaiTanggal);
  }
  const hariLibur = typeof window !== 'undefined'
    ? normalizeHolidayDates(localStorage.getItem(STORAGE_KEY_HARI_LIBUR))
    : [];
  const whatsappGroupUrl =
    (typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WA_GROUP_URL) : null) ||
    DEFAULT_WHATSAPP_GROUP_URL;
  const waReminderEnabled = typeof window !== 'undefined'
    ? localStorage.getItem(STORAGE_KEY_WA_REMINDER_ENABLED) !== 'false'
    : true;
  const waReminderJam = (typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WA_REMINDER_JAM) : null) || '08:30';
  const waMorningBriefEnabled = typeof window !== 'undefined'
    ? localStorage.getItem(STORAGE_KEY_WA_MORNING_ENABLED) !== 'false'
    : true;
  const waMorningBriefJam = (typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WA_MORNING_JAM) : null) || '06:00';
  const waEveningBriefEnabled = typeof window !== 'undefined'
    ? localStorage.getItem(STORAGE_KEY_WA_EVENING_ENABLED) !== 'false'
    : true;
  const waEveningBriefJam = (typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WA_EVENING_JAM) : null) || '19:00';
  const rawBriefScope = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WA_BRIEF_SCOPE) : null;
  const waBriefScope: 'kegiatan_dan_reguler' | 'kegiatan_saja' =
    rawBriefScope === 'kegiatan_saja' ? 'kegiatan_saja' : 'kegiatan_dan_reguler';
  const rawProvider = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WA_GATEWAY_PROVIDER) : null;
  const waGatewayProvider: 'fonnte' | 'wablas' | 'webhook' =
    rawProvider === 'wablas' || rawProvider === 'webhook' ? rawProvider : 'fonnte';
  const waGatewayUrl = (typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WA_GATEWAY_URL) : null) || '';
  const waGroupId = (typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WA_GROUP_ID) : null) || '';
  const waAppPublicUrl = resolveAppPublicUrl(
    typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WA_APP_URL) || undefined : undefined
  );
  const waPersonalEnabled = typeof window !== 'undefined'
    ? localStorage.getItem(STORAGE_KEY_WA_PERSONAL_ENABLED) !== 'false'
    : true;
  const rawLead = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_WA_PERSONAL_LEAD) : null;
  const waPersonalLeadMenit = rawLead !== null && !isNaN(parseInt(rawLead, 10)) ? Math.max(0, parseInt(rawLead, 10)) : 5;
  const rawTol = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_MENGAJAR_TOLERANSI) : null;
  const mengajarToleransiMenit = rawTol !== null && !isNaN(parseInt(rawTol, 10)) ? Math.max(0, parseInt(rawTol, 10)) : 15;

  const rawKegiatanCfg = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY_KEGIATAN_CONFIG) : null;
  let kegiatanConfig: KegiatanConfig = { ...DEFAULT_ASAS_CONFIG };
  if (rawKegiatanCfg) {
    try {
      const parsed = JSON.parse(rawKegiatanCfg);
      if (parsed && typeof parsed === 'object') {
        kegiatanConfig = { ...DEFAULT_ASAS_CONFIG, ...parsed };
      }
    } catch {}
  }

  return {
    webAppUrl,
    sheetUrl,
    jamMasukThreshold,
    guruToleransiMenit,
    guruTanpaJadwalWajibHadir,
    kebijakanKehadiran,
    quotaPeriode,
    quotaIzin,
    quotaSakit,
    quotaAlpa,
    quotaDinasLuar,
    quotaTanggalMulai,
    schoolLatitude,
    schoolLongitude,
    schoolRadiusMeters,
    schoolQrSecret,
    requireLocation,
    requireDeviceLock,
    jadwalTahunAjaran,
    jadwalSemester,
    attendanceRuleOverrides,
    autoAlpaEnabled,
    autoAlpaGraceMenit,
    autoAlpaCutoffMode,
    autoAlpaBatasAkhirJam,
    autoAlpaMulaiTanggal,
    hariLibur,
    whatsappGroupUrl,
    waReminderEnabled,
    waReminderJam,
    waMorningBriefEnabled,
    waMorningBriefJam,
    waEveningBriefEnabled,
    waEveningBriefJam,
    waBriefScope,
    waGatewayProvider,
    waGatewayUrl,
    waGroupId,
    waAppPublicUrl,
    waPersonalEnabled,
    waPersonalLeadMenit,
    mengajarToleransiMenit,
    kegiatanConfig
  };
}

export function saveStoredSettings(settings: Partial<AppSettings>) {
  if (settings.webAppUrl !== undefined) localStorage.setItem(STORAGE_KEY_WEB_APP, settings.webAppUrl.trim());
  if (settings.sheetUrl !== undefined) localStorage.setItem(STORAGE_KEY_SHEET_URL, settings.sheetUrl.trim());
  if (settings.jamMasukThreshold !== undefined) localStorage.setItem(STORAGE_KEY_THRESHOLD, settings.jamMasukThreshold.trim());
  if (settings.guruToleransiMenit !== undefined) localStorage.setItem(STORAGE_KEY_GURU_TOLERANSI, String(settings.guruToleransiMenit));
  if (settings.guruTanpaJadwalWajibHadir !== undefined) localStorage.setItem(STORAGE_KEY_GURU_TANPA_JADWAL, String(settings.guruTanpaJadwalWajibHadir));
  if (settings.kebijakanKehadiran !== undefined) localStorage.setItem(STORAGE_KEY_KEBIJAKAN, settings.kebijakanKehadiran);
  if (settings.quotaPeriode !== undefined) localStorage.setItem(STORAGE_KEY_QUOTA_PERIODE, settings.quotaPeriode);
  if (settings.quotaIzin !== undefined) localStorage.setItem(STORAGE_KEY_QUOTA_IZIN, String(settings.quotaIzin));
  if (settings.quotaSakit !== undefined) localStorage.setItem(STORAGE_KEY_QUOTA_SAKIT, String(settings.quotaSakit));
  if (settings.quotaAlpa !== undefined) localStorage.setItem(STORAGE_KEY_QUOTA_ALPA, String(settings.quotaAlpa));
  if (settings.quotaDinasLuar !== undefined) localStorage.setItem(STORAGE_KEY_QUOTA_DINAS, String(settings.quotaDinasLuar));
  if (settings.quotaTanggalMulai !== undefined) localStorage.setItem(STORAGE_KEY_QUOTA_START, settings.quotaTanggalMulai);
  if (settings.schoolLatitude !== undefined) localStorage.setItem(STORAGE_KEY_SCHOOL_LAT, String(settings.schoolLatitude));
  if (settings.schoolLongitude !== undefined) localStorage.setItem(STORAGE_KEY_SCHOOL_LNG, String(settings.schoolLongitude));
  if (settings.schoolRadiusMeters !== undefined) localStorage.setItem(STORAGE_KEY_SCHOOL_RADIUS, String(settings.schoolRadiusMeters));
  if (settings.schoolQrSecret !== undefined) localStorage.setItem(STORAGE_KEY_SCHOOL_QR_SECRET, settings.schoolQrSecret);
  if (settings.requireLocation !== undefined) localStorage.setItem(STORAGE_KEY_REQ_LOCATION, String(settings.requireLocation));
  if (settings.requireDeviceLock !== undefined) localStorage.setItem(STORAGE_KEY_REQ_DEVICE_LOCK, String(settings.requireDeviceLock));
  if (settings.jadwalTahunAjaran !== undefined) localStorage.setItem(STORAGE_KEY_JADWAL_TAHUN, settings.jadwalTahunAjaran.trim());
  if (settings.jadwalSemester !== undefined) localStorage.setItem(STORAGE_KEY_JADWAL_SEMESTER, settings.jadwalSemester.trim());
  if (settings.attendanceRuleOverrides !== undefined) {
    localStorage.setItem(STORAGE_KEY_ATTENDANCE_OVERRIDES, JSON.stringify(settings.attendanceRuleOverrides || {}));
  }
  if (settings.autoAlpaEnabled !== undefined) localStorage.setItem(STORAGE_KEY_AUTO_ALPA_ENABLED, String(settings.autoAlpaEnabled));
  if (settings.autoAlpaGraceMenit !== undefined) localStorage.setItem(STORAGE_KEY_AUTO_ALPA_GRACE, String(settings.autoAlpaGraceMenit));
  if (settings.autoAlpaCutoffMode !== undefined) localStorage.setItem(STORAGE_KEY_AUTO_ALPA_MODE, settings.autoAlpaCutoffMode);
  if (settings.autoAlpaBatasAkhirJam !== undefined) localStorage.setItem(STORAGE_KEY_AUTO_ALPA_BATAS_JAM, settings.autoAlpaBatasAkhirJam.trim());
  if (settings.autoAlpaMulaiTanggal !== undefined) localStorage.setItem(STORAGE_KEY_AUTO_ALPA_MULAI, settings.autoAlpaMulaiTanggal.trim());
  if (settings.hariLibur !== undefined) localStorage.setItem(STORAGE_KEY_HARI_LIBUR, JSON.stringify(normalizeHolidayDates(settings.hariLibur)));
  if (settings.whatsappGroupUrl !== undefined) localStorage.setItem(STORAGE_KEY_WA_GROUP_URL, settings.whatsappGroupUrl.trim());
  if (settings.waReminderEnabled !== undefined) localStorage.setItem(STORAGE_KEY_WA_REMINDER_ENABLED, String(settings.waReminderEnabled));
  if (settings.waReminderJam !== undefined) localStorage.setItem(STORAGE_KEY_WA_REMINDER_JAM, settings.waReminderJam.trim());
  if (settings.waMorningBriefEnabled !== undefined) localStorage.setItem(STORAGE_KEY_WA_MORNING_ENABLED, String(settings.waMorningBriefEnabled));
  if (settings.waMorningBriefJam !== undefined) localStorage.setItem(STORAGE_KEY_WA_MORNING_JAM, settings.waMorningBriefJam.trim());
  if (settings.waEveningBriefEnabled !== undefined) localStorage.setItem(STORAGE_KEY_WA_EVENING_ENABLED, String(settings.waEveningBriefEnabled));
  if (settings.waEveningBriefJam !== undefined) localStorage.setItem(STORAGE_KEY_WA_EVENING_JAM, settings.waEveningBriefJam.trim());
  if (settings.waBriefScope !== undefined) localStorage.setItem(STORAGE_KEY_WA_BRIEF_SCOPE, settings.waBriefScope);
  if (settings.waGatewayProvider !== undefined) localStorage.setItem(STORAGE_KEY_WA_GATEWAY_PROVIDER, settings.waGatewayProvider);
  if (settings.waGatewayUrl !== undefined) localStorage.setItem(STORAGE_KEY_WA_GATEWAY_URL, settings.waGatewayUrl.trim());
  if (settings.waGroupId !== undefined) localStorage.setItem(STORAGE_KEY_WA_GROUP_ID, settings.waGroupId.trim());
  if (settings.waAppPublicUrl !== undefined) localStorage.setItem(STORAGE_KEY_WA_APP_URL, settings.waAppPublicUrl.trim());
  if (settings.waPersonalEnabled !== undefined) localStorage.setItem(STORAGE_KEY_WA_PERSONAL_ENABLED, String(settings.waPersonalEnabled));
  if (settings.waPersonalLeadMenit !== undefined) localStorage.setItem(STORAGE_KEY_WA_PERSONAL_LEAD, String(settings.waPersonalLeadMenit));
  if (settings.mengajarToleransiMenit !== undefined) localStorage.setItem(STORAGE_KEY_MENGAJAR_TOLERANSI, String(settings.mengajarToleransiMenit));
  if (settings.kegiatanConfig !== undefined) localStorage.setItem(STORAGE_KEY_KEGIATAN_CONFIG, JSON.stringify(settings.kegiatanConfig));
}

export function resetMasterDataToOfficial(): MasterGuruStaf[] {
  saveLocalMasterData(DEFAULT_MASTER_GURU_STAF);
  localStorage.setItem(MASTER_SCHEMA_VERSION_KEY, CURRENT_MASTER_SCHEMA_VERSION);
  localStorage.setItem(STORAGE_KEY_MASTER_SOURCE, 'default');
  return DEFAULT_MASTER_GURU_STAF;
}

export function getLocalMasterData(): MasterGuruStaf[] {
  const currentVersion = localStorage.getItem(MASTER_SCHEMA_VERSION_KEY);
  const stored = localStorage.getItem(STORAGE_KEY_MASTER);

  // If master data is uninitialized or from an older version, refresh to official 38 list with 22K updated
  if (currentVersion !== CURRENT_MASTER_SCHEMA_VERSION || !stored) {
    return resetMasterDataToOfficial();
  }

  try {
    const parsed = JSON.parse(stored);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const normalized = normalizeMasterGuruStaf(parsed);
      saveLocalMasterData(normalized);
      return normalized;
    }
  } catch (e) {
    console.error(e);
  }

  return resetMasterDataToOfficial();
}

export function saveLocalMasterData(master: MasterGuruStaf[]) {
  localStorage.setItem(STORAGE_KEY_MASTER, JSON.stringify(master));
}

function normalizeStatus(statusRaw: string): StatusPresensi {
  const s = (statusRaw || '').trim().toLowerCase();
  if (s === 'tepat waktu' || s === 'tepat') return 'Tepat Waktu';
  if (s === 'terlambat' || s === 'telat') return 'Terlambat';
  if (s === 'izin' || s === 'ijin') return 'Izin';
  if (s === 'sakit') return 'Sakit';
  if (s === 'cuti' || s.startsWith('cuti')) return 'Cuti';
  if (s === 'alpa (jadwal mengajar)') return 'Alpa (Jadwal Mengajar)';
  if (s === 'alpa (wajib hadir staf)') return 'Alpa (Wajib Hadir Staf)';
  if (s === 'alpa (wajib hadir guru bk)') return 'Alpa (Wajib Hadir Guru BK)';
  if (s === 'alpa' || s === 'alpha' || s === 'tanpa keterangan') return 'Alpa';
  if (s === 'dinas luar' || s === 'dinas') return 'Dinas Luar';
  return 'Tepat Waktu';
}

function sanitizeLogTime(log: LogPresensi): LogPresensi {
  if (!log) return log;
  const cleanNama = (log.nama || '').trim().replace(/\s+/g, ' ');
  const cleanStatus = normalizeStatus(log.status);

  let cleanTanggal = (log.tanggal || '').trim();
  if (cleanTanggal.includes('T')) {
    cleanTanggal = cleanTanggal.split('T')[0];
  }
  const isoMatch = cleanTanggal.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (isoMatch) {
    cleanTanggal = `${isoMatch[1]}-${String(isoMatch[2]).padStart(2, '0')}-${String(isoMatch[3]).padStart(2, '0')}`;
  } else {
    const dmyMatch = cleanTanggal.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (dmyMatch) {
      cleanTanggal = `${dmyMatch[3]}-${String(dmyMatch[2]).padStart(2, '0')}-${String(dmyMatch[1]).padStart(2, '0')}`;
    }
  }

  let cleanJam = log.jamDatang || '-';
  if (cleanJam && cleanJam !== '-') {
    const parsed = parseAndFormat24hTime(cleanJam);
    if (parsed.isValid && parsed.formatted) {
      cleanJam = parsed.formatted;
    }
  }

  const cleanBatasStaf = log.batasStaf ? String(log.batasStaf).replace(/^'/, '').trim() : undefined;
  const cleanBatasMengajar = log.batasMengajar ? String(log.batasMengajar).replace(/^'/, '').trim() : undefined;

  return {
    ...log,
    nama: cleanNama,
    status: cleanStatus,
    tanggal: cleanTanggal,
    jamDatang: cleanJam,
    peran: log.peran ? String(log.peran).trim() : undefined,
    batasStaf: cleanBatasStaf && cleanBatasStaf !== '-' ? cleanBatasStaf : undefined,
    statusStaf: log.statusStaf ? String(log.statusStaf).trim() : undefined,
    batasMengajar: cleanBatasMengajar && cleanBatasMengajar !== '-' ? cleanBatasMengajar : undefined,
    statusMengajar: log.statusMengajar ? String(log.statusMengajar).trim() : undefined
  };
}

export function getLocalLogs(): LogPresensi[] {
  const stored = localStorage.getItem(STORAGE_KEY_LOGS);
  if (stored) {
    try {
      const parsed: LogPresensi[] = JSON.parse(stored);
      return parsed.map(sanitizeLogTime);
    } catch (e) {
      console.error(e);
    }
  }
  return [];
}

export function saveLocalLogs(logs: LogPresensi[]) {
  const cleaned = logs.map(sanitizeLogTime);
  localStorage.setItem(STORAGE_KEY_LOGS, JSON.stringify(cleaned));
}

function parseRemoteSettings(raw: Record<string, any>): Partial<AppSettings> {
  const result: Partial<AppSettings> = {};
  if (raw.jamMasukThreshold) {
    const rawVal = String(raw.jamMasukThreshold).trim();
    const parsed = parseAndFormat24hTime(rawVal);
    result.jamMasukThreshold = parsed.isValid && parsed.formatted ? parsed.formatted : rawVal;
  }
  if (raw.guruToleransiMenit !== undefined) {
    result.guruToleransiMenit = parseInt(String(raw.guruToleransiMenit), 10) || 0;
  }
  if (raw.guruTanpaJadwalWajibHadir !== undefined) {
    result.guruTanpaJadwalWajibHadir = raw.guruTanpaJadwalWajibHadir === true || String(raw.guruTanpaJadwalWajibHadir).toLowerCase() === 'true';
  }
  if (raw.quotaPeriode === 'Bulanan' || raw.quotaPeriode === 'Semester') result.quotaPeriode = raw.quotaPeriode;
  if (raw.quotaIzin !== undefined) result.quotaIzin = parseInt(String(raw.quotaIzin), 10) || 3;
  if (raw.quotaSakit !== undefined) result.quotaSakit = parseInt(String(raw.quotaSakit), 10) || 5;
  if (raw.quotaAlpa !== undefined) result.quotaAlpa = parseInt(String(raw.quotaAlpa), 10) || 1;
  if (raw.quotaDinasLuar !== undefined) result.quotaDinasLuar = parseInt(String(raw.quotaDinasLuar), 10) || 5;
  if (raw.quotaTanggalMulai) result.quotaTanggalMulai = String(raw.quotaTanggalMulai).trim();
  if (raw.sheetUrl) result.sheetUrl = String(raw.sheetUrl).trim();
  if (raw.schoolLatitude !== undefined) {
    result.schoolLatitude = normalizeCoordinate(raw.schoolLatitude, 'lat', DEFAULT_SCHOOL_COORDS.latitude);
  }
  if (raw.schoolLongitude !== undefined) {
    result.schoolLongitude = normalizeCoordinate(raw.schoolLongitude, 'lng', DEFAULT_SCHOOL_COORDS.longitude);
  }
  if (raw.schoolRadiusMeters !== undefined) result.schoolRadiusMeters = parseInt(String(raw.schoolRadiusMeters), 10);
  if (raw.schoolQrSecret !== undefined) result.schoolQrSecret = String(raw.schoolQrSecret);
  if (raw.requireLocation !== undefined) result.requireLocation = raw.requireLocation === true || raw.requireLocation === 'true';
  if (raw.requireDeviceLock !== undefined) result.requireDeviceLock = raw.requireDeviceLock === true || raw.requireDeviceLock === 'true';
  if (raw.jadwalTahunAjaran) result.jadwalTahunAjaran = String(raw.jadwalTahunAjaran).trim();
  if (raw.jadwalSemester) result.jadwalSemester = String(raw.jadwalSemester).trim();
  if (raw.attendanceRuleOverrides !== undefined) {
    try {
      const parsed = typeof raw.attendanceRuleOverrides === 'string'
        ? JSON.parse(raw.attendanceRuleOverrides)
        : raw.attendanceRuleOverrides;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const cleanMap: Record<string, AttendanceRuleMode> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (v === 'sesuai_jadwal' || v === 'wajib_harian' || v === 'ganda') {
            cleanMap[k] = v;
          }
        }
        result.attendanceRuleOverrides = cleanMap;
      }
    } catch (e) {
      // ignore invalid remote JSON
    }
  }
  if (raw.autoAlpaEnabled !== undefined) {
    result.autoAlpaEnabled = raw.autoAlpaEnabled === true || String(raw.autoAlpaEnabled).toLowerCase() === 'true';
  }
  if (raw.autoAlpaGraceMenit !== undefined) {
    result.autoAlpaGraceMenit = parseInt(String(raw.autoAlpaGraceMenit), 10) || 90;
  }
  if (raw.autoAlpaCutoffMode === 'setelah_jam_masuk' || raw.autoAlpaCutoffMode === 'batas_akhir_tetap') {
    result.autoAlpaCutoffMode = raw.autoAlpaCutoffMode;
  }
  if (raw.autoAlpaBatasAkhirJam) {
    const parsedJam = parseAndFormat24hTime(String(raw.autoAlpaBatasAkhirJam).trim());
    result.autoAlpaBatasAkhirJam = parsedJam.isValid && parsedJam.formatted ? parsedJam.formatted : String(raw.autoAlpaBatasAkhirJam).trim();
  }
  if (raw.autoAlpaMulaiTanggal) {
    result.autoAlpaMulaiTanggal = String(raw.autoAlpaMulaiTanggal).trim();
  }
  if (raw.hariLibur !== undefined) {
    result.hariLibur = normalizeHolidayDates(raw.hariLibur);
  }
  if (raw.whatsappGroupUrl) {
    result.whatsappGroupUrl = String(raw.whatsappGroupUrl).trim();
  }
  if (raw.waReminderEnabled !== undefined) {
    result.waReminderEnabled = raw.waReminderEnabled === true || String(raw.waReminderEnabled).toLowerCase() === 'true';
  }
  if (raw.waReminderJam) {
    const parsedRemJam = parseAndFormat24hTime(String(raw.waReminderJam).trim());
    result.waReminderJam = parsedRemJam.isValid && parsedRemJam.formatted ? parsedRemJam.formatted : String(raw.waReminderJam).trim();
  }
  if (raw.waMorningBriefEnabled !== undefined) {
    result.waMorningBriefEnabled = raw.waMorningBriefEnabled === true || String(raw.waMorningBriefEnabled).toLowerCase() === 'true';
  }
  if (raw.waMorningBriefJam) {
    const parsedMJam = parseAndFormat24hTime(String(raw.waMorningBriefJam).trim());
    result.waMorningBriefJam = parsedMJam.isValid && parsedMJam.formatted ? parsedMJam.formatted : String(raw.waMorningBriefJam).trim();
  }
  if (raw.waEveningBriefEnabled !== undefined) {
    result.waEveningBriefEnabled = raw.waEveningBriefEnabled === true || String(raw.waEveningBriefEnabled).toLowerCase() === 'true';
  }
  if (raw.waEveningBriefJam) {
    const parsedEJam = parseAndFormat24hTime(String(raw.waEveningBriefJam).trim());
    result.waEveningBriefJam = parsedEJam.isValid && parsedEJam.formatted ? parsedEJam.formatted : String(raw.waEveningBriefJam).trim();
  }
  if (raw.waBriefScope === 'kegiatan_dan_reguler' || raw.waBriefScope === 'kegiatan_saja') {
    result.waBriefScope = raw.waBriefScope;
  }
  if (raw.waGatewayProvider === 'fonnte' || raw.waGatewayProvider === 'wablas' || raw.waGatewayProvider === 'webhook') {
    result.waGatewayProvider = raw.waGatewayProvider;
  }
  if (raw.waGatewayUrl !== undefined) {
    result.waGatewayUrl = String(raw.waGatewayUrl).trim();
  }
  if (raw.waGroupId !== undefined) {
    result.waGroupId = String(raw.waGroupId).trim();
  }
  if (raw.waAppPublicUrl !== undefined) {
    result.waAppPublicUrl = resolveAppPublicUrl(String(raw.waAppPublicUrl));
  }
  if (raw.waPersonalEnabled !== undefined) {
    result.waPersonalEnabled = raw.waPersonalEnabled === true || String(raw.waPersonalEnabled).toLowerCase() === 'true';
  }
  if (raw.waPersonalLeadMenit !== undefined) {
    const parsedLead = parseInt(String(raw.waPersonalLeadMenit), 10);
    if (!isNaN(parsedLead) && parsedLead >= 0) result.waPersonalLeadMenit = parsedLead;
  }
  if (raw.mengajarToleransiMenit !== undefined) {
    const parsedTol = parseInt(String(raw.mengajarToleransiMenit), 10);
    if (!isNaN(parsedTol) && parsedTol >= 0) result.mengajarToleransiMenit = parsedTol;
  }
  if (raw.kegiatanConfig !== undefined) {
    try {
      const parsed = typeof raw.kegiatanConfig === 'string' ? JSON.parse(raw.kegiatanConfig) : raw.kegiatanConfig;
      if (parsed && typeof parsed === 'object') {
        result.kegiatanConfig = { ...DEFAULT_ASAS_CONFIG, ...parsed };
      }
    } catch {}
  }
  return result;
}

export function getLocalCutiData(): DataCutiRecord[] {
  if (typeof window === 'undefined') return [];
  const stored = localStorage.getItem(STORAGE_KEY_CUTI);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {
      console.error(e);
    }
  }
  return [];
}

export function saveLocalCutiData(list: DataCutiRecord[]) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEY_CUTI, JSON.stringify(list));
}

export function hasRemoteCutiSheetSupport(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(STORAGE_KEY_HAS_REMOTE_CUTI) === 'true';
}

export function getLocalSpData(): DataSpRecord[] {
  if (typeof window === 'undefined') return [];
  const stored = localStorage.getItem(STORAGE_KEY_SP);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {
      console.error(e);
    }
  }
  return [];
}

export function saveLocalSpData(list: DataSpRecord[]) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEY_SP, JSON.stringify(list));
}

export function hasRemoteSpSheetSupport(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(STORAGE_KEY_HAS_REMOTE_SP) === 'true';
}

export function getLocalKegiatanPanitia(): KegiatanPanitiaItem[] {
  if (typeof window === 'undefined') return OFFICIAL_ASAS_PANITIA;
  const stored = localStorage.getItem(STORAGE_KEY_KEGIATAN_PANITIA);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  saveLocalKegiatanPanitia(OFFICIAL_ASAS_PANITIA);
  return OFFICIAL_ASAS_PANITIA;
}

export function saveLocalKegiatanPanitia(list: KegiatanPanitiaItem[]) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEY_KEGIATAN_PANITIA, JSON.stringify(list));
}

export function getLocalKegiatanJadwal(): KegiatanPengawasSlot[] {
  if (typeof window === 'undefined') return OFFICIAL_ASAS_PENGAWAS;
  const stored = localStorage.getItem(STORAGE_KEY_KEGIATAN_JADWAL);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  saveLocalKegiatanJadwal(OFFICIAL_ASAS_PENGAWAS);
  return OFFICIAL_ASAS_PENGAWAS;
}

export function saveLocalKegiatanJadwal(list: KegiatanPengawasSlot[]) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEY_KEGIATAN_JADWAL, JSON.stringify(list));
}

export function getLocalKegiatanLogs(): KegiatanLogRecord[] {
  if (typeof window === 'undefined') return [];
  const stored = localStorage.getItem(STORAGE_KEY_KEGIATAN_LOGS);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return [];
}

export function saveLocalKegiatanLogs(list: KegiatanLogRecord[]) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(STORAGE_KEY_KEGIATAN_LOGS, JSON.stringify(list));
}

export function hasRemoteKegiatanSheetSupport(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem(STORAGE_KEY_HAS_REMOTE_KEGIATAN) === 'true';
}

/**
 * Extracts summary Cuti records from Log_Presensi rows (status === 'Cuti')
 * as a fallback when Data_Cuti sheet is not yet populated/deployed.
 */
export function deriveCutiFromLogs(
  logs: LogPresensi[],
  masterList?: MasterGuruStaf[]
): DataCutiRecord[] {
  const cutiLogs = logs.filter((l) => l.status === 'Cuti');
  if (cutiLogs.length === 0) return [];

  const groups = new Map<string, LogPresensi[]>();

  for (const log of cutiLogs) {
    const ket = (log.keterangan || '').trim();
    const jenisMatch = ket.match(/^\[([^\]]+)\]/);
    const jenis = jenisMatch ? jenisMatch[1].trim() : 'Cuti';
    // Group logs that share teacher + jenis + keterangan (multi-day leave shares identical keterangan)
    const groupKey = `${log.nama.trim().toLowerCase()}||${jenis}||${ket}`;
    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey)!.push(log);
  }

  const derived: DataCutiRecord[] = [];
  for (const [, groupLogs] of groups.entries()) {
    const sorted = [...groupLogs].sort((a, b) => a.tanggal.localeCompare(b.tanggal));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const ket = (first.keterangan || '').trim();
    const jenisMatch = ket.match(/^\[([^\]]+)\]/);
    const jenisCuti = jenisMatch ? jenisMatch[1].trim() : 'Cuti';
    const penggantiMatch = ket.match(/Pengganti\/Tugas:\s*([^•]+)/i);
    const suratMatch = ket.match(/Surat:\s*([^•]+)/i);
    const catatanMatch = ket.match(/Ket:\s*([^•]+)/i);
    const masterMatch = masterList?.find((m) => m.nama.trim().toLowerCase() === first.nama.trim().toLowerCase());

    derived.push({
      id: `DERIVED-${first.nama.trim().toLowerCase().replace(/\s+/g, '-')}-${first.tanggal}-${last.tanggal}`,
      waktuPengajuan: first.timestamp || `${first.tanggal} 07:00:00`,
      nama: first.nama,
      jabatan: first.jabatan || masterMatch?.jabatan || '-',
      peran: first.peran || masterMatch?.peran || 'Guru',
      jenisCuti,
      tanggalMulai: first.tanggal,
      tanggalSelesai: last.tanggal,
      jumlahHariEfektif: sorted.length,
      cakupan: sorted.length > 1 ? 'wajib_hadir' : 'harian',
      guruPengganti: penggantiMatch ? penggantiMatch[1].trim() : '-',
      nomorSurat: suratMatch ? suratMatch[1].trim() : '-',
      catatan: catatanMatch ? catatanMatch[1].trim() : (jenisMatch ? '-' : ket || '-'),
      statusPengajuan: 'Aktif'
    });
  }

  return derived.sort((a, b) => b.tanggalMulai.localeCompare(a.tanggalMulai));
}

/**
 * Syncs/Fetches data from Google Apps Script Web App or falls back to local storage.
 */
export async function fetchRemoteData(webAppUrl: string): Promise<{
  success: boolean;
  master: MasterGuruStaf[];
  logs: LogPresensi[];
  cuti?: DataCutiRecord[];
  hasRemoteCutiSheet?: boolean;
  sp?: DataSpRecord[];
  hasRemoteSpSheet?: boolean;
  kegiatanPanitia?: KegiatanPanitiaItem[];
  kegiatanJadwal?: KegiatanPengawasSlot[];
  kegiatanLogs?: KegiatanLogRecord[];
  hasRemoteKegiatanSheet?: boolean;
  mengajarLogs?: PresensiMengajarRecord[];
  settings?: Partial<AppSettings>;
  waGatewayStatus?: WaGatewayStatus;
  jadwal?: JadwalSlot[];
  jadwalAktif?: { tahunAjaran: string; semester: string };
  terms?: Array<{ tahunAjaran: string; semester: string }>;
  message?: string;
  httpStatus?: number;
}> {
  if (!webAppUrl) {
    const localLogs = getLocalLogs();
    const localCuti = getLocalCutiData();
    return {
      success: true,
      master: getLocalMasterData(),
      logs: localLogs,
      cuti: localCuti.length > 0 ? localCuti : deriveCutiFromLogs(localLogs),
      hasRemoteCutiSheet: false,
      sp: getLocalSpData(),
      hasRemoteSpSheet: false,
      kegiatanPanitia: getLocalKegiatanPanitia(),
      kegiatanJadwal: getLocalKegiatanJadwal(),
      kegiatanLogs: getLocalKegiatanLogs(),
      hasRemoteKegiatanSheet: false,
      mengajarLogs: getLocalMengajarLogs(),
      jadwal: getLocalJadwal(),
      message: 'Mode Demo/Lokal (Belum ada URL Apps Script)'
    };
  }

  try {
    const res = await fetch(webAppUrl, { method: 'GET', redirect: 'follow' });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {
      // not json
    }

    if (res.ok && json && json.status === 'success') {
      const isFromSheets = Boolean(json.master && Array.isArray(json.master) && json.master.length > 0);
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_MASTER_SOURCE, isFromSheets ? 'sheets' : 'default');
      }
      const rawMaster = isFromSheets ? json.master : getLocalMasterData();
      const master = normalizeMasterGuruStaf(rawMaster);
      const rawLogs: LogPresensi[] = json.logs || [];
      const logs = rawLogs.map(sanitizeLogTime);
      saveLocalMasterData(master);
      saveLocalLogs(logs);

      const hasRemoteCuti = Array.isArray(json.cuti);
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_HAS_REMOTE_CUTI, hasRemoteCuti ? 'true' : 'false');
      }
      let cutiList: DataCutiRecord[];
      if (hasRemoteCuti) {
        cutiList = json.cuti;
        saveLocalCutiData(cutiList);
      } else {
        cutiList = getLocalCutiData();
      }

      const hasRemoteSp = Array.isArray(json.sp);
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_HAS_REMOTE_SP, hasRemoteSp ? 'true' : 'false');
      }
      let spList: DataSpRecord[];
      if (hasRemoteSp) {
        spList = (json.sp as any[]).map((item) => ({
          id: String(item.id || ''),
          waktuDibuat: String(item.waktuDibuat || ''),
          nomorSurat: String(item.nomorSurat || ''),
          tanggalSurat: String(item.tanggalSurat || ''),
          tahap: (item.tahap || 'Teguran / Pembinaan I') as SpTahap,
          jenisDokumen: (item.jenisDokumen || 'berita_acara_pembinaan') as SpJenisDokumen,
          penerbit: (item.penerbit || 'Waka Kurikulum') as SpPenerbit,
          urutanKe: Number(item.urutanKe) || 1,
          nama: String(item.nama || ''),
          nipNty: String(item.nipNty || '-'),
          jabatan: String(item.jabatan || '-'),
          mataPelajaran: String(item.mataPelajaran || '-'),
          lokasiPertemuan: String(item.lokasiPertemuan || 'Ruang Kurikulum SMP Nurul Abror Al-Robbaniyin'),
          alasanUtama: String(item.alasanUtama || ''),
          tanggalRapatAbsen: String(item.tanggalRapatAbsen || ''),
          periodeBulan: String(item.periodeBulan || ''),
          persentaseKehadiran: String(item.persentaseKehadiran || ''),
          pelanggaranLainnya: String(item.pelanggaranLainnya || ''),
          catatanKlarifikasi: String(item.catatanKlarifikasi || ''),
          disertaiPemanggilan: Boolean(item.disertaiPemanggilan),
          tanggalPemanggilan: String(item.tanggalPemanggilan || ''),
          jamPemanggilan: String(item.jamPemanggilan || ''),
          tempatPemanggilan: String(item.tempatPemanggilan || ''),
          riwayatTerkait: String(item.riwayatTerkait || ''),
          rincianPelanggaran: String(item.rincianPelanggaran || ''),
          namaPenandatangan: String(item.namaPenandatangan || ''),
          nipPenandatangan: String(item.nipPenandatangan || ''),
          statusTindakLanjut: (item.statusTindakLanjut || 'Diterbitkan') as SpStatusTindakLanjut
        }));
        saveLocalSpData(spList);
      } else {
        spList = getLocalSpData();
      }

      if (json.jadwal && Array.isArray(json.jadwal) && json.jadwal.length > 0) {
        saveLocalJadwal(json.jadwal);
      }
      const jadwal = (json.jadwal && Array.isArray(json.jadwal) && json.jadwal.length > 0)
        ? json.jadwal
        : getLocalJadwal();

      let remoteSettings: Partial<AppSettings> | undefined = undefined;
      if (json.settings && typeof json.settings === 'object') {
        remoteSettings = parseRemoteSettings(json.settings);
      }
      if (json.jadwalAktif && typeof json.jadwalAktif === 'object') {
        if (!remoteSettings) remoteSettings = {};
        if (json.jadwalAktif.tahunAjaran) remoteSettings.jadwalTahunAjaran = String(json.jadwalAktif.tahunAjaran).trim();
        if (json.jadwalAktif.semester) remoteSettings.jadwalSemester = String(json.jadwalAktif.semester).trim();
      }
      if (remoteSettings) {
        saveStoredSettings(remoteSettings);
      }

      const hasRemoteKegiatan = Array.isArray(json.kegiatanPanitia) && Array.isArray(json.kegiatanJadwal);
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_HAS_REMOTE_KEGIATAN, hasRemoteKegiatan ? 'true' : 'false');
      }
      const kegiatanPanitia: KegiatanPanitiaItem[] =
        Array.isArray(json.kegiatanPanitia) && json.kegiatanPanitia.length > 0
          ? json.kegiatanPanitia
          : getLocalKegiatanPanitia();
      if (Array.isArray(json.kegiatanPanitia) && json.kegiatanPanitia.length > 0) {
        saveLocalKegiatanPanitia(kegiatanPanitia);
      }
      const kegiatanJadwal: KegiatanPengawasSlot[] =
        Array.isArray(json.kegiatanJadwal) && json.kegiatanJadwal.length > 0
          ? json.kegiatanJadwal
          : getLocalKegiatanJadwal();
      if (Array.isArray(json.kegiatanJadwal) && json.kegiatanJadwal.length > 0) {
        saveLocalKegiatanJadwal(kegiatanJadwal);
      }
      const kegiatanLogs: KegiatanLogRecord[] = Array.isArray(json.kegiatanLogs)
        ? json.kegiatanLogs
        : getLocalKegiatanLogs();
      if (Array.isArray(json.kegiatanLogs)) {
        saveLocalKegiatanLogs(kegiatanLogs);
      }
      const mengajarLogs: PresensiMengajarRecord[] = Array.isArray(json.mengajar)
        ? json.mengajar
        : getLocalMengajarLogs();
      if (Array.isArray(json.mengajar)) {
        saveLocalMengajarLogs(mengajarLogs);
      }

      return {
        success: true,
        master,
        logs,
        cuti: cutiList,
        hasRemoteCutiSheet: hasRemoteCuti,
        sp: spList,
        hasRemoteSpSheet: hasRemoteSp,
        kegiatanPanitia,
        kegiatanJadwal,
        kegiatanLogs,
        hasRemoteKegiatanSheet: hasRemoteKegiatan,
        mengajarLogs,
        settings: remoteSettings,
        waGatewayStatus: json.waGatewayStatus,
        jadwal,
        jadwalAktif: json.jadwalAktif,
        terms: json.terms,
        httpStatus: res.status
      };
    } else {
      const isHtml = /^\s*</.test(rawText);
      const errMsg = isHtml
        ? 'Google Apps Script mengembalikan halaman HTML/login Google. Pastikan Web App di-deploy dengan "Execute as: Me" dan "Who has access: Anyone (Siapa saja)".'
        : (json?.message || `Gagal mengambil data dari Google Apps Script (HTTP ${res.status}).`);
      return {
        success: false,
        httpStatus: res.status,
        master: getLocalMasterData(),
        logs: getLocalLogs(),
        cuti: getLocalCutiData(),
        hasRemoteCutiSheet: false,
        sp: getLocalSpData(),
        hasRemoteSpSheet: false,
        kegiatanPanitia: getLocalKegiatanPanitia(),
        kegiatanJadwal: getLocalKegiatanJadwal(),
        kegiatanLogs: getLocalKegiatanLogs(),
        hasRemoteKegiatanSheet: false,
        mengajarLogs: getLocalMengajarLogs(),
        jadwal: getLocalJadwal(),
        message: errMsg
      };
    }
  } catch (err: any) {
    console.warn('Apps Script fetch failed:', err);
    return {
      success: false,
      master: getLocalMasterData(),
      logs: getLocalLogs(),
      cuti: getLocalCutiData(),
      hasRemoteCutiSheet: false,
      sp: getLocalSpData(),
      hasRemoteSpSheet: false,
      kegiatanPanitia: getLocalKegiatanPanitia(),
      kegiatanJadwal: getLocalKegiatanJadwal(),
      kegiatanLogs: getLocalKegiatanLogs(),
      hasRemoteKegiatanSheet: false,
      mengajarLogs: getLocalMengajarLogs(),
      jadwal: getLocalJadwal(),
      message: `Koneksi ke Apps Script gagal: ${err.message || 'CORS / Network Error'}. Menggunakan data lokal.`
    };
  }
}

/**
 * Saves application settings to Google Apps Script backend and local storage.
 */
export async function postSaveSettings(
  webAppUrl: string,
  settings: Partial<AppSettings>
): Promise<{ success: boolean; syncedToSheet: boolean; message: string }> {
  // Always update local storage first
  saveStoredSettings(settings);

  if (!webAppUrl) {
    return {
      success: false,
      syncedToSheet: false,
      message: 'URL Google Apps Script Web App belum diatur. Pengaturan baru tersimpan di browser ini saja.'
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'saveSettings',
        settings
      })
    });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch {}

    if (res.ok && json && json.status === 'success') {
      return {
        success: true,
        syncedToSheet: true,
        message: json.message || 'Pengaturan berhasil disimpan & tersinkron ke Google Sheets.'
      };
    }

    const isHtml = /^\s*</.test(rawText);
    return {
      success: false,
      syncedToSheet: false,
      message: isHtml
        ? 'Pengaturan tersimpan di browser, tetapi GAGAL ke Google Sheets karena Apps Script meminta login Google. Pastikan Deploy disetel "Execute as: Me" & "Who has access: Anyone".'
        : `Pengaturan tersimpan di browser, tetapi gagal sync ke Google Sheets (${json?.message || `HTTP ${res.status}`}).`
    };
  } catch (e: any) {
    return {
      success: false,
      syncedToSheet: false,
      message: 'Pengaturan tersimpan di browser, tetapi GAGAL terhubung ke Google Sheets: ' + (e.message || 'Error jaringan / CORS')
    };
  }
}

/**
 * Submits a new attendance log entry to Apps Script or local storage.
 */
export async function postNewLog(
  webAppUrl: string,
  newLog: LogPresensi
): Promise<{ success: boolean; syncedToSheet: boolean; message: string; id?: string }> {
  const currentLogs = getLocalLogs();
  const newKey = `${newLog.nama.trim().toLowerCase()}_${newLog.tanggal.trim()}`;
  const updatedLogs = [newLog, ...currentLogs.filter(l => {
    const lKey = `${l.nama.trim().toLowerCase()}_${l.tanggal.trim()}`;
    return l.id !== newLog.id && lKey !== newKey;
  })];
  saveLocalLogs(updatedLogs);

  if (!webAppUrl) {
    return {
      success: false,
      syncedToSheet: false,
      message: `Presensi ${newLog.nama} jam ${newLog.jamDatang} baru tersimpan di HP/browser ini (URL Google Apps Script belum terhubung).`,
      id: newLog.id
    };
  }

  try {
    const payload = {
      action: 'addLog',
      data: newLog
    };

    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify(payload)
    });

    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      return {
        success: true,
        syncedToSheet: true,
        message: json.message || `Presensi ${newLog.nama} jam ${newLog.jamDatang} tersimpan ke Google Sheets.`,
        id: json.id || newLog.id
      };
    } else {
      const isHtml = /^\s*</.test(rawText);
      return {
        success: false,
        syncedToSheet: false,
        message: isHtml
          ? 'Tersimpan di HP/browser, tetapi GAGAL masuk ke Google Sheets karena Apps Script meminta login. Pastikan Deploy disetel "Execute as: Me" & "Who has access: Anyone".'
          : `Gagal simpan ke Google Sheet (HTTP ${res.status}): ${json?.message || 'Response tidak valid'}. Tersimpan di browser.`
      };
    }
  } catch (err: any) {
    return {
      success: false,
      syncedToSheet: false,
      message: `Gagal sync ke Google Sheets (${err.message || 'Koneksi Error'}). Tersimpan di browser.`
    };
  }
}

/**
 * Batch Upsert Logs to Google Apps Script
 */
export async function batchUpsertLogs(
  webAppUrl: string,
  logsToUpsert: LogPresensi[]
): Promise<{ success: boolean; message: string; updated?: number; inserted?: number }> {
  if (logsToUpsert.length === 0) {
    return { success: true, message: 'Tidak ada data untuk disimpan.' };
  }

  // Save/Upsert into local storage first
  const currentLogs = getLocalLogs();
  const logMap = new Map<string, LogPresensi>();
  for (const l of currentLogs) {
    const key = `${l.nama.trim().toLowerCase()}_${l.tanggal.trim()}`;
    logMap.set(key, l);
  }
  for (const newL of logsToUpsert) {
    const key = `${newL.nama.trim().toLowerCase()}_${newL.tanggal.trim()}`;
    logMap.set(key, newL);
  }
  const mergedLogs = Array.from(logMap.values());
  saveLocalLogs(mergedLogs);

  if (!webAppUrl) {
    return {
      success: true,
      message: `${logsToUpsert.length} data presensi tersimpan secara lokal (Mode Demo).`
    };
  }

  try {
    const payload = {
      action: 'batchUpsert',
      logs: logsToUpsert
    };

    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      return {
        success: true,
        message: json.message || `${logsToUpsert.length} data presensi berhasil tersimpan ke Google Sheets.`,
        updated: json.updated,
        inserted: json.inserted
      };
    } else {
      return {
        success: false,
        message: `HTTP ${res.status}: Gagal menyimpan batch ke Google Sheets (${json?.message || 'Format tidak dikenal'}). Tersimpan lokal.`
      };
    }
  } catch (err: any) {
    return {
      success: false,
      message: `Gagal sync Google Sheets (${err.message || 'Koneksi error'}). Tersimpan di browser.`
    };
  }
}

/**
 * Safely inserts Auto-Alpa logs ONLY when the teacher/date does not already exist in Log_Presensi.
 * Prevents overwriting recent scans during concurrent access.
 */
export async function postBatchAutoAlpa(
  webAppUrl: string,
  autoAlpaLogs: LogPresensi[]
): Promise<{ success: boolean; inserted: number; skipped: number; message: string }> {
  if (!autoAlpaLogs || autoAlpaLogs.length === 0) {
    return { success: true, inserted: 0, skipped: 0, message: 'Tidak ada data Auto-Alpa yang perlu dicatat.' };
  }

  // Merge insert-only into local storage first (never overwrite existing log for the same teacher & date)
  const currentLogs = getLocalLogs();
  const existingKeys = new Set(
    currentLogs.map((l) => `${l.nama.trim().toLowerCase()}_${l.tanggal.trim()}`)
  );
  const newEntries: LogPresensi[] = [];
  for (const item of autoAlpaLogs) {
    const k = `${item.nama.trim().toLowerCase()}_${item.tanggal.trim()}`;
    if (!existingKeys.has(k)) {
      existingKeys.add(k);
      newEntries.push(item);
    }
  }
  if (newEntries.length === 0) {
    return { success: true, inserted: 0, skipped: autoAlpaLogs.length, message: 'Semua sudah tercatat.' };
  }
  saveLocalLogs([...newEntries, ...currentLogs]);

  if (!webAppUrl) {
    return {
      success: true,
      inserted: newEntries.length,
      skipped: autoAlpaLogs.length - newEntries.length,
      message: `${newEntries.length} catatan Tidak Hadir otomatis disimpan (Mode Demo Lokal).`
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'batchAutoAlpa',
        logs: newEntries
      })
    });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      return {
        success: true,
        inserted: Number(json.inserted) || newEntries.length,
        skipped: Number(json.skipped) || 0,
        message: json.message || `${newEntries.length} catatan Tidak Hadir otomatis tersimpan ke Google Sheets.`
      };
    }

    // Fallback bila Code.gs di Sheets masih versi lama (belum mendukung batchAutoAlpa):
    // Fetch log terbaru dari Sheets agar tidak menimpa guru yang baru saja scan, lalu upsert yang benar-benar belum ada.
    const msg = String(json?.message || '');
    if (msg.toLowerCase().includes('aksi tidak dikenali')) {
      const targetUrl = webAppUrl.includes('?') ? `${webAppUrl}&action=logs` : `${webAppUrl}?action=logs`;
      const logsRes = await fetch(targetUrl, { method: 'GET', redirect: 'follow' });
      const logsJson = await logsRes.json().catch(() => null);
      if (logsRes.ok && logsJson && Array.isArray(logsJson.logs)) {
        const remoteKeys = new Set(
          (logsJson.logs as LogPresensi[]).map(
            (rl) => `${String(rl.nama || '').trim().toLowerCase()}_${String(rl.tanggal || '').trim()}`
          )
        );
        const stillMissing = newEntries.filter(
          (item) => !remoteKeys.has(`${item.nama.trim().toLowerCase()}_${item.tanggal.trim()}`)
        );
        if (stillMissing.length === 0) {
          saveLocalLogs((logsJson.logs as LogPresensi[]).map(sanitizeLogTime));
          return { success: true, inserted: 0, skipped: newEntries.length, message: 'Semua sudah tercatat di Google Sheets.' };
        }
        const upRes = await batchUpsertLogs(webAppUrl, stillMissing);
        return {
          success: upRes.success,
          inserted: upRes.inserted ?? stillMissing.length,
          skipped: newEntries.length - stillMissing.length,
          message: upRes.message
        };
      }
    }

    return {
      success: false,
      inserted: 0,
      skipped: 0,
      message: msg || `Gagal sync Auto-Alpa ke Sheets (HTTP ${res.status}).`
    };
  } catch (err: any) {
    return {
      success: false,
      inserted: 0,
      skipped: 0,
      message: `Gagal koneksi Auto-Alpa ke Sheets (${err.message || 'Error jaringan'}).`
    };
  }
}

/**
 * Diagnostic test: GET Master
 */
export async function testFetchMaster(webAppUrl: string): Promise<TestApiResponse> {
  if (!webAppUrl) {
    return {
      success: false,
      rawText: '',
      error: 'URL Google Apps Script Web App belum diisi di Pengaturan.'
    };
  }

  const targetUrl = webAppUrl.includes('?') ? `${webAppUrl}&action=master` : `${webAppUrl}?action=master`;

  try {
    const res = await fetch(targetUrl, { method: 'GET', redirect: 'follow' });
    const rawText = await res.text();
    let parsedData: any = null;
    try {
      parsedData = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok) {
      if (parsedData && parsedData.status === 'success') {
        return {
          success: true,
          httpStatus: res.status,
          statusText: res.statusText,
          rawText,
          parsedData
        };
      } else {
        return {
          success: false,
          httpStatus: res.status,
          statusText: res.statusText,
          rawText,
          parsedData,
          error: parsedData?.message || 'Aplikasi Web merespons tetapi mengembalikan status error.'
        };
      }
    } else {
      return {
        success: false,
        httpStatus: res.status,
        statusText: res.statusText,
        rawText,
        error: `HTTP Error Code ${res.status}: ${res.statusText}`
      };
    }
  } catch (err: any) {
    return {
      success: false,
      rawText: err.message || String(err),
      error: `Gagal terhubung ke Web App Apps Script: ${err.message || 'CORS / Network Error'}. Pastikan URL ber-akhiran /exec dan pengaturannya "Anyone".`
    };
  }
}

/**
 * Diagnostic test: POST Dummy
 */
export async function testPostDummy(webAppUrl: string): Promise<TestApiResponse> {
  if (!webAppUrl) {
    return {
      success: false,
      rawText: '',
      error: 'URL Google Apps Script Web App belum diisi di Pengaturan.'
    };
  }

  const dummyData: LogPresensi = {
    id: 'TEST-' + Date.now(),
    timestamp: new Date().toLocaleString('id-ID'),
    tanggal: new Date().toISOString().split('T')[0],
    hari: 'Sabtu',
    nama: 'GURU_TES_DIAGNOSTIK',
    jabatan: 'Guru Mata Pelajaran',
    mapelHariIni: 'Uji Koneksi',
    jamDatang: '07:00',
    status: 'Tepat Waktu',
    keterangan: 'Baris Uji Coba Diagnostik Koneksi'
  };

  const payload = {
    action: 'addLog',
    data: dummyData
  };

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    const rawText = await res.text();
    let parsedData: any = null;
    try {
      parsedData = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok) {
      if (parsedData && parsedData.status === 'success') {
        return {
          success: true,
          httpStatus: res.status,
          statusText: res.statusText,
          rawText,
          parsedData
        };
      } else {
        return {
          success: false,
          httpStatus: res.status,
          statusText: res.statusText,
          rawText,
          parsedData,
          error: parsedData?.message || 'Gagal menyimpan baris contoh ke Google Sheets.'
        };
      }
    } else {
      return {
        success: false,
        httpStatus: res.status,
        statusText: res.statusText,
        rawText,
        error: `HTTP Error Code ${res.status}: ${res.statusText}`
      };
    }
  } catch (err: any) {
    return {
      success: false,
      rawText: err.message || String(err),
      error: `Gagal mengirim data contoh: ${err.message || 'CORS / Network Error'}.`
    };
  }
}

/**
 * Deletes a log entry from Google Sheet & local storage.
 */
export async function deleteLogEntry(
  webAppUrl: string,
  logId: string
): Promise<{ success: boolean; message: string }> {
  const currentLogs = getLocalLogs();
  const updated = currentLogs.filter(l => l.id !== logId);
  saveLocalLogs(updated);

  if (!webAppUrl) {
    return { success: true, message: 'Log berhasil dihapus (Lokal).' };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'deleteLog', id: logId })
    });
    const json = await res.json();
    return { success: true, message: json.message || 'Log berhasil dihapus.' };
  } catch (err) {
    return { success: true, message: 'Dihapus dari penyimpanan lokal.' };
  }
}

/**
 * Sends and seeds entire master roster (32 teachers + schedules) to Google Sheets Master_Guru_Staf sheet
 */
export async function seedMasterDataToSheets(
  webAppUrl: string,
  masterData: MasterGuruStaf[]
): Promise<{ success: boolean; message: string }> {
  // Always update local storage
  saveLocalMasterData(masterData);

  if (!webAppUrl) {
    return {
      success: true,
      message: 'Master data berhasil disimpan di penyimpanan lokal (Mode Demo).'
    };
  }

  try {
    const payload = {
      action: 'seedMaster',
      masterData
    };

    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {
      // not json
    }

    if (res.ok && json && json.status === 'success') {
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_MASTER_SOURCE, 'sheets');
      }
      return {
        success: true,
        message: json.message || `${masterData.length} data guru dan roster jadwal berhasil disinkronkan ke Google Sheets.`
      };
    } else {
      return {
        success: false,
        message: `Gagal sinkronisasi ke Google Sheets (${json?.message || `HTTP ${res.status}`}).`
      };
    }
  } catch (err: any) {
    return {
      success: false,
      message: `Gagal terhubung ke Google Sheets (${err.message || 'Koneksi Error'}).`
    };
  }
}

/**
 * Verifies PIN against Google Apps Script backend.
 * PIN is verified solely against PropertiesService (PIN_ADMIN or PIN_KURIKULUM).
 * Returns { success: true, role: 'admin' | 'kurikulum' } or error message.
 * Does NOT return or expose PIN.
 */
export async function verifyPinRemote(
  webAppUrl: string,
  pin: string
): Promise<{ success: boolean; role?: 'admin' | 'kurikulum'; message?: string }> {
  if (!webAppUrl) {
    return {
      success: false,
      message: 'URL Google Apps Script belum diatur di Pengaturan Aplikasi.'
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'verifyPin',
        pin: pin.trim()
      })
    });

    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      return {
        success: true,
        role: json.role
      };
    } else {
      return {
        success: false,
        message: json?.message || `Gagal verifikasi PIN (HTTP ${res.status}).`
      };
    }
  } catch (err: any) {
    return {
      success: false,
      message: `Gagal terhubung ke Google Apps Script: ${err.message || 'Error Jaringan / CORS'}.`
    };
  }
}

/**
 * Saves schedule rows to Google Sheets (sheet Jadwal_Pelajaran) with automated archiving to Jadwal_Riwayat
 * and audit logging to Jadwal_Log.
 * Replaces only rows matching tahunAjaran + semester; other semesters are untouched.
 * Requires authorized PIN (admin or kurikulum role).
 */
export async function saveJadwalRemote(
  webAppUrl: string,
  pin: string,
  tahunAjaran: string,
  semester: string,
  rows: JadwalSlot[],
  catatan?: string
): Promise<{ success: boolean; message: string; errors?: string[]; count?: number }> {
  if (!webAppUrl) {
    return {
      success: false,
      message: 'URL Google Apps Script belum diatur di Pengaturan.'
    };
  }

  try {
    const payload = {
      action: 'saveJadwal',
      pin: pin.trim(),
      tahunAjaran,
      semester,
      rows,
      catatan: catatan || ''
    };

    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      return {
        success: true,
        message: json.message || 'Jadwal Pelajaran berhasil disimpan ke Google Sheets.',
        count: json.count
      };
    } else {
      return {
        success: false,
        message: json?.message || 'Gagal menyimpan jadwal.',
        errors: json?.errors
      };
    }
  } catch (err: any) {
    return {
      success: false,
      message: `Gagal mengirim jadwal: ${err.message || 'Error Jaringan'}.`
    };
  }
}

/**
 * Reads schedule from sheet Jadwal_Pelajaran on Google Sheets.
 * Returns all rows, active term (jadwalAktif), and list of available terms.
 */
export async function getJadwalRemote(
  webAppUrl: string,
  tahunAjaran?: string,
  semester?: string
): Promise<{
  success: boolean;
  status: 'success' | 'empty' | 'error';
  rows: JadwalSlot[];
  jadwalAktif?: { tahunAjaran: string; semester: string };
  terms?: Array<{ tahunAjaran: string; semester: string }>;
  message?: string;
}> {
  if (!webAppUrl) {
    return {
      success: false,
      status: 'error',
      rows: [],
      message: 'URL Google Apps Script belum diisi.'
    };
  }

  try {
    let url = webAppUrl.includes('?') ? `${webAppUrl}&action=getJadwal` : `${webAppUrl}?action=getJadwal`;
    if (tahunAjaran) url += `&tahunAjaran=${encodeURIComponent(tahunAjaran)}`;
    if (semester) url += `&semester=${encodeURIComponent(semester)}`;

    const res = await fetch(url, { method: 'GET', redirect: 'follow' });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json) {
      if (json.status === 'success') {
        const rows: JadwalSlot[] = json.rows || json.jadwal || [];
        if (rows.length > 0) {
          saveLocalJadwal(rows);
        }
        return {
          success: true,
          status: 'success',
          rows,
          jadwalAktif: json.jadwalAktif,
          terms: json.terms
        };
      } else if (json.status === 'empty') {
        return {
          success: true,
          status: 'empty',
          rows: [],
          jadwalAktif: json.jadwalAktif,
          terms: json.terms,
          message: json.message || 'Sheet Jadwal_Pelajaran masih kosong.'
        };
      }
    }

    return {
      success: false,
      status: 'error',
      rows: [],
      message: json?.message || `HTTP ${res.status}: Gagal memuat jadwal dari Google Sheets.`
    };
  } catch (err: any) {
    return {
      success: false,
      status: 'error',
      rows: [],
      message: err.message || 'Gagal terhubung ke Google Sheets untuk membaca jadwal.'
    };
  }
}

/**
 * Sets the active academic term (tahunAjaran & semester) in Google Sheets (Pengaturan_Aplikasi).
 * Requires authorized PIN (admin or kurikulum role).
 */
export async function setJadwalAktifRemote(
  webAppUrl: string,
  pin: string,
  tahunAjaran: string,
  semester: string
): Promise<{ success: boolean; message: string; jadwalAktif?: { tahunAjaran: string; semester: string } }> {
  if (!webAppUrl) {
    return {
      success: false,
      message: 'URL Google Apps Script belum diatur.'
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'setJadwalAktif',
        pin: pin.trim(),
        tahunAjaran: tahunAjaran.trim(),
        semester: semester.trim()
      })
    });
    const json = await res.json();
    if (json && json.status === 'success') {
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_JADWAL_TAHUN, tahunAjaran.trim());
        localStorage.setItem(STORAGE_KEY_JADWAL_SEMESTER, semester.trim());
      }
    }
    return {
      success: json.status === 'success',
      message: json.message || 'Term aktif berhasil diatur.',
      jadwalAktif: json.jadwalAktif
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Gagal mengatur term aktif: ${err.message || 'Error Jaringan'}.`
    };
  }
}

/**
 * Saves a summary leave record to sheet Data_Cuti & local storage.
 */
export async function postSaveCuti(
  webAppUrl: string,
  cutiRecord: DataCutiRecord
): Promise<{ success: boolean; syncedToSheet: boolean; needsScriptUpdate?: boolean; message: string }> {
  const current = getLocalCutiData();
  const updated = [cutiRecord, ...current.filter((c) => c.id !== cutiRecord.id)];
  saveLocalCutiData(updated);

  if (!webAppUrl) {
    return {
      success: true,
      syncedToSheet: false,
      message: 'Ringkasan cuti tersimpan secara lokal (Mode Demo).'
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'saveCuti',
        data: cutiRecord
      })
    });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_HAS_REMOTE_CUTI, 'true');
      }
      return {
        success: true,
        syncedToSheet: true,
        message: json.message || 'Data cuti tersimpan ke sheet Data_Cuti.'
      };
    }

    const msg = String(json?.message || '');
    const needsUpdate = msg.toLowerCase().includes('aksi tidak dikenali');
    return {
      success: true,
      syncedToSheet: false,
      needsScriptUpdate: needsUpdate,
      message: needsUpdate
        ? 'Catatan harian masuk ke Log_Presensi, namun Code.gs di Google Sheets perlu diperbarui agar tab Data_Cuti muncul.'
        : `Tersimpan lokal (${msg || `HTTP ${res.status}`}).`
    };
  } catch (err: any) {
    return {
      success: true,
      syncedToSheet: false,
      message: `Ringkasan cuti tersimpan di browser (${err.message || 'Error jaringan'}).`
    };
  }
}

/**
 * Deletes a leave record from Data_Cuti (and optionally removes matching Cuti rows from Log_Presensi).
 */
export async function deleteCutiRemote(
  webAppUrl: string,
  record: DataCutiRecord,
  alsoDeleteLogs: boolean = true
): Promise<{ success: boolean; message: string }> {
  const currentCuti = getLocalCutiData();
  saveLocalCutiData(currentCuti.filter((c) => c.id !== record.id));

  if (alsoDeleteLogs) {
    const targetName = record.nama.trim().toLowerCase();
    const currentLogs = getLocalLogs();
    const filteredLogs = currentLogs.filter((l) => {
      if (
        l.nama.trim().toLowerCase() === targetName &&
        l.status === 'Cuti' &&
        l.tanggal >= record.tanggalMulai &&
        l.tanggal <= record.tanggalSelesai
      ) {
        return false;
      }
      return true;
    });
    saveLocalLogs(filteredLogs);
  }

  if (!webAppUrl) {
    return { success: true, message: 'Data cuti dihapus dari penyimpanan lokal.' };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'deleteCuti',
        id: record.id,
        nama: record.nama,
        tanggalMulai: record.tanggalMulai,
        tanggalSelesai: record.tanggalSelesai,
        alsoDeleteLogs
      })
    });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      return { success: true, message: json.message || 'Data cuti berhasil dihapus dari Google Sheets.' };
    }
    return {
      success: true,
      message: json?.message || 'Dihapus dari daftar lokal (perbarui Code.gs jika ingin sinkronisasi penuh ke Data_Cuti).'
    };
  } catch (err: any) {
    return {
      success: true,
      message: 'Dihapus dari penyimpanan lokal.'
    };
  }
}

/**
 * Revokes / finishes an active Cuti early starting from `effectiveDate`:
 * - Updates Data_Cuti (`statusPengajuan = 'Dicabut'`, shortens `tanggalSelesai` to the day before return)
 * - Removes daily 'Cuti' rows from `Log_Presensi` for dates >= `effectiveDate` while preserving past days.
 * Includes automatic fallback (`postSaveCuti` + `deleteLogEntry`) if Code.gs hasn't been redeployed yet.
 */
export async function revokeCutiRemote(
  webAppUrl: string,
  params: {
    originalRecord: DataCutiRecord;
    updatedRecord: DataCutiRecord;
    effectiveDate: string;
  }
): Promise<{ success: boolean; syncedToSheet: boolean; needsScriptUpdate?: boolean; deletedLogCount: number; message: string }> {
  const { originalRecord, updatedRecord, effectiveDate } = params;
  const targetName = originalRecord.nama.trim().toLowerCase();
  const oldEnd = (originalRecord.tanggalSelesai || originalRecord.tanggalMulai).trim();

  // 1. Update local Data_Cuti list
  const currentCuti = getLocalCutiData();
  const nextCuti = [updatedRecord, ...currentCuti.filter((c) => c.id !== updatedRecord.id)];
  saveLocalCutiData(nextCuti);

  // 2. Remove matching 'Cuti' logs from local storage starting at effectiveDate
  const currentLogs = getLocalLogs();
  const logsToDeleteRemote: LogPresensi[] = [];
  const filteredLogs = currentLogs.filter((l) => {
    const isTargetCuti =
      l.nama.trim().toLowerCase() === targetName &&
      l.status === 'Cuti' &&
      l.tanggal >= effectiveDate &&
      (!oldEnd || l.tanggal <= oldEnd);
    if (isTargetCuti) {
      logsToDeleteRemote.push(l);
      return false;
    }
    return true;
  });
  saveLocalLogs(filteredLogs);

  if (!webAppUrl) {
    return {
      success: true,
      syncedToSheet: false,
      deletedLogCount: logsToDeleteRemote.length,
      message: `Cuti ${originalRecord.nama} dicabut mulai ${effectiveDate} (${logsToDeleteRemote.length} log Cuti lokal dihapus). Guru sudah dapat melakukan presensi normal.`
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'revokeCuti',
        id: originalRecord.id,
        nama: originalRecord.nama,
        effectiveDate,
        oldTanggalSelesai: oldEnd,
        newTanggalSelesai: updatedRecord.tanggalSelesai,
        newJumlahHariEfektif: updatedRecord.jumlahHariEfektif,
        statusPengajuan: updatedRecord.statusPengajuan,
        catatan: updatedRecord.catatan
      })
    });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      return {
        success: true,
        syncedToSheet: true,
        deletedLogCount: Number(json.deletedLogRows ?? logsToDeleteRemote.length),
        message:
          json.message ||
          `Cuti ${originalRecord.nama} berhasil dicabut mulai ${effectiveDate}. Presensi normal telah aktif kembali.`
      };
    }

    const msg = String(json?.message || '');
    if (msg.toLowerCase().includes('aksi tidak dikenali')) {
      // Fallback for older Code.gs deployments: save updated Data_Cuti + delete each removed Cuti log individually
      const saveRes = await postSaveCuti(webAppUrl, updatedRecord);
      let deletedCount = 0;
      for (const l of logsToDeleteRemote) {
        if (l.id) {
          await deleteLogEntry(webAppUrl, l.id);
          deletedCount++;
        }
      }
      return {
        success: true,
        syncedToSheet: saveRes.syncedToSheet,
        needsScriptUpdate: saveRes.needsScriptUpdate,
        deletedLogCount: deletedCount,
        message: `Cuti ${originalRecord.nama} berhasil dicabut mulai ${effectiveDate} (${deletedCount} baris log Cuti dihapus). Guru sudah aktif kembali untuk presensi.`
      };
    }

    return {
      success: true,
      syncedToSheet: false,
      deletedLogCount: logsToDeleteRemote.length,
      message: `Dicabut di aplikasi lokal (${msg || `HTTP ${res.status}`}).`
    };
  } catch (err: any) {
    return {
      success: true,
      syncedToSheet: false,
      deletedLogCount: logsToDeleteRemote.length,
      message: `Cuti dicabut di penyimpanan lokal (${err.message || 'Error jaringan'}).`
    };
  }
}


/**
 * Batch syncs summary Cuti records to sheet Data_Cuti in Google Sheets.
 */
export async function syncCutiRecordsRemote(
  webAppUrl: string,
  records: DataCutiRecord[]
): Promise<{ success: boolean; syncedToSheet: boolean; needsScriptUpdate?: boolean; message: string }> {
  if (!webAppUrl) {
    return {
      success: false,
      syncedToSheet: false,
      message: 'URL Google Apps Script belum diisi di menu Pengaturan Sheets.'
    };
  }
  if (!records || records.length === 0) {
    return {
      success: true,
      syncedToSheet: true,
      message: 'Tidak ada data cuti yang perlu disinkronkan.'
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'batchSaveCuti',
        records
      })
    });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_HAS_REMOTE_CUTI, 'true');
        const current = getLocalCutiData();
        const mergedMap = new Map<string, DataCutiRecord>();
        for (const c of current) {
          mergedMap.set(c.id, c);
        }
        for (const r of records) {
          mergedMap.set(r.id, r);
        }
        saveLocalCutiData(Array.from(mergedMap.values()));
      }
      return {
        success: true,
        syncedToSheet: true,
        message: json.message || `${records.length} data cuti berhasil disinkronkan ke tab Data_Cuti.`
      };
    }

    const msg = String(json?.message || '');
    const needsUpdate = msg.toLowerCase().includes('aksi tidak dikenali');
    return {
      success: false,
      syncedToSheet: false,
      needsScriptUpdate: needsUpdate,
      message: needsUpdate
        ? 'Apps Script Web App masih menjalankan versi lama. Salin ulang Code.gs lalu Deploy > Manage deployments > Edit > New version > Deploy.'
        : (msg || `Gagal sinkronisasi ke Google Sheets (HTTP ${res.status}).`)
    };
  } catch (err: any) {
    return {
      success: false,
      syncedToSheet: false,
      message: `Gagal terhubung ke Apps Script: ${err.message || 'Error jaringan'}.`
    };
  }
}

/**
 * Saves or updates an SP / Pembinaan record to Data_SP sheet and local storage.
 */
export async function postSaveSp(
  webAppUrl: string,
  spRecord: DataSpRecord
): Promise<{ success: boolean; syncedToSheet: boolean; needsScriptUpdate?: boolean; message: string }> {
  const current = getLocalSpData();
  const updated = [spRecord, ...current.filter((s) => s.id !== spRecord.id)];
  saveLocalSpData(updated);

  if (!webAppUrl) {
    return {
      success: true,
      syncedToSheet: false,
      message: 'Catatan & Nomor Surat tersimpan secara lokal (Mode Demo).'
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'saveSp',
        data: spRecord
      })
    });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_HAS_REMOTE_SP, 'true');
      }
      return {
        success: true,
        syncedToSheet: true,
        message: json.message || 'Nomor Surat & catatan SP tersimpan ke sheet Data_SP.'
      };
    }

    const msg = String(json?.message || '');
    const needsUpdate = msg.toLowerCase().includes('aksi tidak dikenali');
    return {
      success: true,
      syncedToSheet: false,
      needsScriptUpdate: needsUpdate,
      message: needsUpdate
        ? 'Tersimpan di browser ini. Perbarui Code.gs di Google Sheets agar otomatis membuat sheet Data_SP.'
        : `Tersimpan lokal (${msg || `HTTP ${res.status}`}).`
    };
  } catch (err: any) {
    return {
      success: true,
      syncedToSheet: false,
      message: `Catatan tersimpan di browser (${err.message || 'Error jaringan'}).`
    };
  }
}

/**
 * Deletes an SP / Pembinaan record from Data_SP sheet and local storage.
 */
export async function deleteSpRemote(
  webAppUrl: string,
  id: string
): Promise<{ success: boolean; message: string }> {
  const current = getLocalSpData();
  saveLocalSpData(current.filter((s) => s.id !== id));

  if (!webAppUrl) {
    return { success: true, message: 'Catatan surat dihapus dari penyimpanan lokal.' };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'deleteSp',
        id
      })
    });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json && json.status === 'success') {
      return { success: true, message: json.message || 'Catatan surat dihapus dari sheet Data_SP.' };
    }
    return {
      success: true,
      message: json?.message || 'Dihapus dari daftar lokal.'
    };
  } catch (err: any) {
    return {
      success: true,
      message: 'Dihapus dari penyimpanan lokal.'
    };
  }
}

/**
 * Triggers automatic WhatsApp Group reminder via Google Apps Script + WA Gateway (Fonnte/Wablas/Webhook).
 */
export async function sendWaReminderRemote(
  webAppUrl: string,
  params?: {
    forceSend?: boolean;
    customMessage?: string;
    appPublicUrl?: string;
    mode?: 'belum_absen' | 'pagi_0600' | 'malam_1900';
    targetDate?: string;
  }
): Promise<{ success: boolean; sent: boolean; totalBelumAbsen?: number; message: string; preview?: string }> {
  if (!webAppUrl) {
    return {
      success: false,
      sent: false,
      message: 'URL Google Apps Script Web App belum diatur di Pengaturan.'
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'sendWaReminder',
        forceSend: params?.forceSend === true,
        customMessage: params?.customMessage || '',
        appPublicUrl: params?.appPublicUrl || '',
        mode: params?.mode || 'belum_absen',
        targetDate: params?.targetDate || ''
      })
    });
    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch (e) {}

    if (res.ok && json) {
      const msg = String(json.message || '');
      if (msg.toLowerCase().includes('aksi tidak dikenali')) {
        return {
          success: false,
          sent: false,
          message: 'Code.gs di Google Apps Script belum diperbarui. Salin kode terbaru dari menu Pengaturan Sheets lalu Deploy > New version.'
        };
      }
      return {
        success: json.status === 'success',
        sent: Boolean(json.sent),
        totalBelumAbsen: json.totalBelumAbsen,
        message: msg || (json.sent ? 'Pengingat WA terkirim.' : 'Pengingat diproses.'),
        preview: json.preview
      };
    }

    return {
      success: false,
      sent: false,
      message: `Gagal menghubungi Apps Script (HTTP ${res.status}).`
    };
  } catch (err: any) {
    return {
      success: false,
      sent: false,
      message: `Gagal mengirim pengingat WA via Apps Script: ${err.message || 'Error jaringan'}.`
    };
  }
}

export async function installAutoTriggersRemote(
  webAppUrl: string
): Promise<{ success: boolean; installed: boolean; waGatewayStatus?: WaGatewayStatus; message: string }> {
  if (!webAppUrl) {
    return {
      success: false,
      installed: false,
      message: 'URL Google Apps Script Web App belum diatur.'
    };
  }
  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'installAutoTriggers' })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json) {
      return {
        success: json.status === 'success',
        installed: Boolean(json.installed),
        waGatewayStatus: json.waGatewayStatus,
        message: String(json.message || 'Proses pemasangan trigger selesai.')
      };
    }
    return {
      success: false,
      installed: false,
      message: `Gagal menghubungi Apps Script (HTTP ${res.status}).`
    };
  } catch (err: any) {
    return {
      success: false,
      installed: false,
      message: `Gagal memasang trigger otomatis: ${err.message || 'Error jaringan'}.`
    };
  }
}

export async function postSaveKegiatanPanitia(
  webAppUrl: string,
  records: KegiatanPanitiaItem[]
): Promise<{ success: boolean; syncedToSheet: boolean; needsScriptUpdate?: boolean; message: string }> {
  saveLocalKegiatanPanitia(records);
  if (!webAppUrl) {
    return { success: true, syncedToSheet: false, message: 'Susunan Panitia disimpan secara lokal.' };
  }
  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'saveKegiatanPanitia', records })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json && json.status === 'success') {
      if (typeof window !== 'undefined') localStorage.setItem(STORAGE_KEY_HAS_REMOTE_KEGIATAN, 'true');
      return { success: true, syncedToSheet: true, message: json.message || 'Susunan Panitia tersinkron ke Google Sheets.' };
    }
    const msg = String(json?.message || '');
    const needsUpdate = msg.toLowerCase().includes('aksi tidak dikenali');
    return {
      success: true,
      syncedToSheet: false,
      needsScriptUpdate: needsUpdate,
      message: needsUpdate
        ? 'Tersimpan lokal. Salin ulang kode Apps Script terbaru agar tab Kegiatan_Panitia otomatis terbuat di Google Sheets.'
        : (msg || `Tersimpan lokal (HTTP ${res.status}).`)
    };
  } catch (err: any) {
    return { success: true, syncedToSheet: false, message: `Tersimpan lokal (${err.message || 'Error jaringan'}).` };
  }
}

export async function postSaveKegiatanJadwal(
  webAppUrl: string,
  records: KegiatanPengawasSlot[]
): Promise<{ success: boolean; syncedToSheet: boolean; needsScriptUpdate?: boolean; message: string }> {
  saveLocalKegiatanJadwal(records);
  if (!webAppUrl) {
    return { success: true, syncedToSheet: false, message: 'Jadwal Pengawas disimpan secara lokal.' };
  }
  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'saveKegiatanJadwal', records })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json && json.status === 'success') {
      if (typeof window !== 'undefined') localStorage.setItem(STORAGE_KEY_HAS_REMOTE_KEGIATAN, 'true');
      return { success: true, syncedToSheet: true, message: json.message || 'Jadwal Pengawas tersinkron ke Google Sheets.' };
    }
    const msg = String(json?.message || '');
    const needsUpdate = msg.toLowerCase().includes('aksi tidak dikenali');
    return {
      success: true,
      syncedToSheet: false,
      needsScriptUpdate: needsUpdate,
      message: needsUpdate
        ? 'Tersimpan lokal. Salin ulang kode Apps Script terbaru agar tab Kegiatan_Jadwal otomatis terbuat di Google Sheets.'
        : (msg || `Tersimpan lokal (HTTP ${res.status}).`)
    };
  } catch (err: any) {
    return { success: true, syncedToSheet: false, message: `Tersimpan lokal (${err.message || 'Error jaringan'}).` };
  }
}

export async function postSaveKegiatanLog(
  webAppUrl: string,
  record: KegiatanLogRecord
): Promise<{ success: boolean; syncedToSheet: boolean; needsScriptUpdate?: boolean; message: string; id?: string }> {
  const current = getLocalKegiatanLogs();
  const normKey = `${record.nama.trim().toLowerCase()}_${record.tanggal.trim()}`;
  const updated = [
    record,
    ...current.filter((l) => l.id !== record.id && `${l.nama.trim().toLowerCase()}_${l.tanggal.trim()}` !== normKey)
  ];
  saveLocalKegiatanLogs(updated);

  if (!webAppUrl) {
    return { success: true, syncedToSheet: false, message: `Presensi kegiatan ${record.nama} tersimpan secara lokal.`, id: record.id };
  }
  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'saveKegiatanLog', data: record })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json && json.status === 'success') {
      return { success: true, syncedToSheet: true, message: json.message || 'Presensi kegiatan tersimpan ke Google Sheets.', id: json.id || record.id };
    }
    const msg = String(json?.message || '');
    const needsUpdate = msg.toLowerCase().includes('aksi tidak dikenali');
    return {
      success: true,
      syncedToSheet: false,
      needsScriptUpdate: needsUpdate,
      message: needsUpdate
        ? 'Tersimpan di browser. Perbarui kode Apps Script di Google Sheets agar sheet Log_Presensi_Kegiatan aktif.'
        : (msg || `Tersimpan di browser (HTTP ${res.status}).`),
      id: record.id
    };
  } catch (err: any) {
    return { success: true, syncedToSheet: false, message: `Tersimpan di browser (${err.message || 'Error jaringan'}).`, id: record.id };
  }
}

export async function postBatchSaveKegiatanLogs(
  webAppUrl: string,
  records: KegiatanLogRecord[],
  autoAlpaOnly: boolean = false
): Promise<{ success: boolean; syncedToSheet: boolean; inserted: number; updated: number; message: string }> {
  const current = getLocalKegiatanLogs();
  const map = new Map<string, KegiatanLogRecord>();
  for (const c of current) {
    map.set(`${c.nama.trim().toLowerCase()}_${c.tanggal.trim()}`, c);
  }
  let localInserted = 0;
  let localUpdated = 0;
  for (const r of records) {
    const k = `${r.nama.trim().toLowerCase()}_${r.tanggal.trim()}`;
    if (map.has(k)) {
      if (!autoAlpaOnly) {
        map.set(k, r);
        localUpdated++;
      }
    } else {
      map.set(k, r);
      localInserted++;
    }
  }
  saveLocalKegiatanLogs(Array.from(map.values()));

  if (!webAppUrl) {
    return {
      success: true,
      syncedToSheet: false,
      inserted: localInserted,
      updated: localUpdated,
      message: `${localInserted} baru, ${localUpdated} diperbarui secara lokal.`
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'batchSaveKegiatanLogs', logs: records, autoAlpaOnly })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json && json.status === 'success') {
      return {
        success: true,
        syncedToSheet: true,
        inserted: Number(json.inserted ?? localInserted),
        updated: Number(json.updated ?? localUpdated),
        message: json.message || 'Presensi kegiatan tersinkron ke Google Sheets.'
      };
    }
    return {
      success: true,
      syncedToSheet: false,
      inserted: localInserted,
      updated: localUpdated,
      message: json?.message || 'Tersimpan lokal (Apps Script perlu diperbarui untuk sinkronisasi sheet Log_Presensi_Kegiatan).'
    };
  } catch (err: any) {
    return {
      success: true,
      syncedToSheet: false,
      inserted: localInserted,
      updated: localUpdated,
      message: `Tersimpan lokal (${err.message || 'Error jaringan'}).`
    };
  }
}

export async function deleteKegiatanLogRemote(
  webAppUrl: string,
  id: string
): Promise<{ success: boolean; message: string }> {
  const current = getLocalKegiatanLogs();
  saveLocalKegiatanLogs(current.filter((l) => l.id !== id));
  if (!webAppUrl) return { success: true, message: 'Dihapus secara lokal.' };
  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'deleteKegiatanLog', id })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json && json.status === 'success') {
      return { success: true, message: json.message || 'Log kegiatan dihapus dari Google Sheets.' };
    }
    return { success: true, message: json?.message || 'Dihapus dari browser.' };
  } catch {
    return { success: true, message: 'Dihapus dari browser.' };
  }
}

// ============================================================
// PRESENSI MENGAJAR (JURNAL KELAS 16 ROMBEL) & WA PRIBADI
// ============================================================

export function getLocalMengajarLogs(): PresensiMengajarRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_MENGAJAR_LOGS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalMengajarLogs(logs: PresensiMengajarRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_MENGAJAR_LOGS, JSON.stringify(logs));
  } catch (e) {
    console.warn('Gagal menyimpan cache presensi mengajar lokal:', e);
  }
}

export async function postSaveMengajar(
  webAppUrl: string,
  record: PresensiMengajarRecord
): Promise<{ success: boolean; syncedToSheet: boolean; data?: PresensiMengajarRecord; message: string }> {
  const current = getLocalMengajarLogs();
  const matchIdx = current.findIndex(
    (r) =>
      r.id === record.id ||
      (r.tanggal === record.tanggal &&
        r.sesi === record.sesi &&
        r.kelas.trim().toUpperCase() === record.kelas.trim().toUpperCase())
  );
  const next = [...current];
  if (matchIdx >= 0) next[matchIdx] = record;
  else next.unshift(record);
  saveLocalMengajarLogs(next);

  if (!webAppUrl) {
    return {
      success: true,
      syncedToSheet: false,
      data: record,
      message: 'Presensi mengajar tersimpan di browser (URL Apps Script belum diatur).'
    };
  }
  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'saveMengajar', data: record })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json && json.status === 'success') {
      return {
        success: true,
        syncedToSheet: true,
        data: json.data || record,
        message: json.message || 'Tersimpan di sheet Log_Presensi_Mengajar.'
      };
    }
    return {
      success: true,
      syncedToSheet: false,
      data: record,
      message: json?.message || 'Tersimpan lokal (perbarui Code.gs & Deploy Versi Baru untuk sinkronisasi).'
    };
  } catch (err: any) {
    return {
      success: true,
      syncedToSheet: false,
      data: record,
      message: `Tersimpan lokal (${err.message || 'Error jaringan'}).`
    };
  }
}

export async function deleteMengajarRemote(
  webAppUrl: string,
  id: string
): Promise<{ success: boolean; message: string }> {
  saveLocalMengajarLogs(getLocalMengajarLogs().filter((r) => r.id !== id));
  if (!webAppUrl) return { success: true, message: 'Dihapus secara lokal.' };
  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'deleteMengajar', id })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json && json.status === 'success') {
      return { success: true, message: json.message || 'Data mengajar dihapus dari Google Sheets.' };
    }
    return { success: true, message: json?.message || 'Dihapus dari browser.' };
  } catch {
    return { success: true, message: 'Dihapus dari browser.' };
  }
}

export async function sendWaPersonalRemote(
  webAppUrl: string,
  params: {
    forceSend?: boolean;
    tanggal?: string;
    sesi?: SesiMengajar;
    appPublicUrl?: string;
  }
): Promise<{
  success: boolean;
  sentCount: number;
  skippedCount?: number;
  failCount?: number;
  excludedCount?: number;
  message: string;
}> {
  if (!webAppUrl) {
    return {
      success: false,
      sentCount: 0,
      message: 'URL Google Apps Script Web App belum diatur.'
    };
  }
  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'sendWaPersonal',
        forceSend: params.forceSend === true,
        tanggal: params.tanggal || '',
        sesi: params.sesi || '',
        appPublicUrl: params.appPublicUrl || ''
      })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json) {
      const msg = String(json.message || '');
      if (msg.toLowerCase().includes('aksi tidak dikenali')) {
        return {
          success: false,
          sentCount: 0,
          message: 'Code.gs di Apps Script belum diperbarui. Salin kode terbaru dari Pengaturan Sheets lalu Deploy > New version.'
        };
      }
      return {
        success: json.status === 'success',
        sentCount: Number(json.sentCount) || 0,
        skippedCount: Number(json.skippedCount) || 0,
        failCount: Number(json.failCount) || 0,
        excludedCount: Number(json.excludedCount) || 0,
        message: msg || 'Pengingat WA pribadi diproses.'
      };
    }
    return {
      success: false,
      sentCount: 0,
      message: `Gagal menghubungi Apps Script (HTTP ${res.status}).`
    };
  } catch (err: any) {
    return {
      success: false,
      sentCount: 0,
      message: `Gagal kirim WA pribadi: ${err.message || 'Error jaringan'}.`
    };
  }
}

export async function registerDeviceRemote(
  webAppUrl: string,
  params: {
    nama: string;
    no?: number;
    deviceId: string;
    deviceInfo: string;
  }
): Promise<{
  success: boolean;
  code?: string;
  data?: {
    nama: string;
    no?: number | string;
    deviceId: string;
    deviceInfo: string;
    deviceRegisteredAt: string;
  };
  message: string;
}> {
  const cleanId = (params.deviceId || '').trim();
  const cleanNama = (params.nama || '').trim();
  const cleanInfo = (params.deviceInfo || 'Perangkat').trim();
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);

  if (!cleanId || !cleanNama) {
    return { success: false, message: 'Nama guru/staf dan ID perangkat wajib tersedia.' };
  }

  // Helper to update local cached master list safely
  const applyLocalBinding = (regAt: string) => {
    const cached = getLocalMasterData();
    if (!cached || cached.length === 0) return;
    const next = cached.map((m) =>
      m.nama.trim().toLowerCase() === cleanNama.toLowerCase()
        ? { ...m, deviceId: cleanId, deviceInfo: cleanInfo, deviceRegisteredAt: regAt }
        : m
    );
    saveLocalMasterData(next);
  };

  if (!webAppUrl) {
    applyLocalBinding(nowStr);
    return {
      success: true,
      data: {
        nama: cleanNama,
        no: params.no,
        deviceId: cleanId,
        deviceInfo: cleanInfo,
        deviceRegisteredAt: nowStr
      },
      message: `HP (${cleanInfo}) terdaftar secara lokal untuk ${cleanNama}.`
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'registerDevice',
        nama: cleanNama,
        no: params.no,
        deviceId: cleanId,
        deviceInfo: cleanInfo
      })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json) {
      const msg = String(json.message || '');
      if (msg.toLowerCase().includes('aksi tidak dikenali')) {
        return {
          success: false,
          code: 'SERVER_OUTDATED',
          message: 'Code.gs di Apps Script belum diperbarui. Salin kode terbaru dari menu Pengaturan Sheets lalu Deploy > Versi Baru.'
        };
      }
      if (json.status === 'success') {
        const regAt = json.data?.deviceRegisteredAt || nowStr;
        applyLocalBinding(regAt);
        return {
          success: true,
          data: {
            nama: json.data?.nama || cleanNama,
            no: json.data?.no ?? params.no,
            deviceId: json.data?.deviceId || cleanId,
            deviceInfo: json.data?.deviceInfo || cleanInfo,
            deviceRegisteredAt: regAt
          },
          message: msg || `HP berhasil didaftarkan untuk ${cleanNama}.`
        };
      }
      return {
        success: false,
        code: json.code,
        message: msg || 'Gagal mendaftarkan perangkat.'
      };
    }
    return {
      success: false,
      message: `Gagal menghubungi server Apps Script (HTTP ${res.status}).`
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Gagal mendaftarkan HP: ${err.message || 'Error jaringan'}.`
    };
  }
}

export async function resetDeviceBindingRemote(
  webAppUrl: string,
  params: {
    nama: string;
    no?: number;
    pin: string;
  }
): Promise<{ success: boolean; message: string }> {
  const cleanNama = (params.nama || '').trim();
  const clearLocalBinding = () => {
    const cached = getLocalMasterData();
    if (!cached || cached.length === 0) return;
    const next = cached.map((m) =>
      m.nama.trim().toLowerCase() === cleanNama.toLowerCase()
        ? { ...m, deviceId: '', deviceInfo: '', deviceRegisteredAt: '' }
        : m
    );
    saveLocalMasterData(next);
  };

  if (!webAppUrl) {
    clearLocalBinding();
    return {
      success: true,
      message: `Perangkat untuk ${cleanNama} berhasil direset secara lokal.`
    };
  }

  try {
    const res = await fetch(webAppUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'resetDeviceBinding',
        nama: cleanNama,
        no: params.no,
        pin: (params.pin || '').trim()
      })
    });
    const raw = await res.text();
    let json: any = null;
    try { json = JSON.parse(raw); } catch {}
    if (res.ok && json) {
      const msg = String(json.message || '');
      if (msg.toLowerCase().includes('aksi tidak dikenali')) {
        return {
          success: false,
          message: 'Code.gs di Apps Script belum diperbarui. Salin kode terbaru dari menu Pengaturan Sheets lalu Deploy > Versi Baru.'
        };
      }
      if (json.status === 'success') {
        clearLocalBinding();
        return {
          success: true,
          message: msg || `Perangkat untuk ${cleanNama} berhasil direset.`
        };
      }
      return {
        success: false,
        message: msg || 'Gagal mereset perangkat.'
      };
    }
    return {
      success: false,
      message: `Gagal menghubungi server Apps Script (HTTP ${res.status}).`
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Gagal mereset perangkat: ${err.message || 'Error jaringan'}.`
    };
  }
}
