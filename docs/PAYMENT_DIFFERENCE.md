# Kelebihan pembayaran ruangan

## Batas tahap ini

Form pembayaran, pratinjau, API simpan/ubah, approval keuangan, detail dan dokumen pembayaran.
Laporan pendapatan per penyewa dan per lokasi memakai sumber transaksi dan rumus laporan yang sama.
Format tabel, Excel, dan PDF tidak diubah. Validasi operasional di development sebelum deploy ke VPS.
Izin lahan dan data pembayaran lama tidak diubah.

## Database

Jalankan seluruh `docs/queries/migrate_payment_difference.sql` pada development terlebih dahulu.
File yang sama disediakan untuk VPS setelah seluruh tahap siap. Backup database sebelum migrasi.
Migrasi menambahkan dua kolom dan satu CHECK constraint, tanpa UPDATE data lama.
Migrasi dapat dijalankan ulang; jika transaksi gagal, jalankan ROLLBACK sebelum mencoba lagi.

- `amount`: nominal transfer asli.
- `payment_difference`: kelebihan pembayaran. Data lama NULL, pembayaran baru tanpa selisih 0.
- `difference_reason`: wajib saat ada kelebihan, maksimal 1.000 karakter.
- Pembayaran tagihan = nominal transfer - kelebihan pembayaran.
- Sisa tagihan tidak boleh negatif. Cicilan terakhir yang kurang tetap ditolak.
- Angka negatif tidak diterima pada tahap ini. Kekurangan pembayaran tidak dihapuskan sebagai selisih.

Penghitungan ulang server memakai transaksi dan kunci permohonan yang sama untuk simpan,
ubah dan approval. Nilai dari browser bukan sumber kebenaran. Persetujuan memeriksa
kembali kelebihan, catatan dan rincian sewa/PPN. Hanya transaksi approved mengurangi tagihan.

## Tampilan dan dokumen

Simpan membuka pratinjau; kelebihan mewajibkan catatan dan konfirmasi.
Finance melihat kelebihan dan catatan pada detail sebelum menyetujui.
Kwitansi penerimaan menampilkan kelebihan terpisah dan jumlah uang yang diterima.
Catatan lengkap tetap di modal rincian dan riwayat transaksi. Bukti pembayaran cetak menampilkan kolom Lainnya hanya bila ada kelebihan.
Kwitansi PPH tetap memakai bagian sewa, tidak termasuk kelebihan.

## Laporan pendapatan

- `loadRoomIncomeReport` mengambil pembayaran approved yang juga sudah disetujui keuangan, berdasarkan tanggal pembayaran.
- `buildIncomeReportPayment` di `paymentRoundingReconciliation.js` menentukan rincian satu transaksi.
- JTU hanya diakui sekali per permohonan. Pada cicilan, admin dipindahkan dari bagian kontrak saat pelunasan; pada Lunas, kontrak sudah tidak termasuk admin.
- Kontrak dan PPN menggunakan snapshot transaksi pembayaran. Mengubah master kontrak tidak menghitung ulang pembayaran historis dalam laporan.
- Transaksi baru memakai `payment_difference`, termasuk nilai nol. Selisih tersimpan yang tidak cocok dengan komponennya ditolak, bukan ditutupi sebagai selisih tambahan.
- Transaksi lama NULL memakai nominal diterima dikurangi kontrak murni, JTU, dan PPN. Residual dapat positif/negatif; tidak otomatis berarti pembulatan dan perlu diperiksa bila besar.
- Total + PPN = kontrak murni + JTU + PPN + Lainnya.
- PPH laporan = 10% kontrak murni laporan, dibulatkan per transaksi sesuai aturan laporan existing.
- Total Bersih = Total + PPN - PPN - PPH. Kelebihan tidak dikenakan PPN/PPH lagi.
- `sumIncomeReportPayments` menjumlahkan rincian dengan Decimal. Rekap lokasi tidak menghitung ulang pajak atas nilai agregat.
- Pembayaran approved pada kontrak yang belum lunas tetap masuk laporan; sisa tagihan tidak dipindahkan ke Lainnya.
- Laporan ini bukan `accounting-summary` (berbasis tanggal pembukuan/pro-rata), yang tidak diubah dalam tahap ini.

Uji database lokal read-only dapat dijalankan di PowerShell:

```powershell
$env:SEWAIN_REPORT_DB_TEST='1'
node --experimental-vm-modules --test tests/room-income-report-database.test.mjs
Remove-Item Env:SEWAIN_REPORT_DB_TEST
```

Uji ini memeriksa API asli dengan query ke development dalam satu snapshot READ ONLY.
Tidak mengubah data atau file bukti bayar. Database nonlokal ditolak oleh pengujian.

## Dashboard

- Endpoint aktif `/api/dashboard/overview` memakai `loadDashboardIncome` dan sumber
  laporan yang sama. Kartu dan grafik mengikuti periode terpilih, bukan dua periode berbeda.
- Total Penerimaan = Total + PPN laporan; Penerimaan Bersih = Total Bersih laporan.
  Nilai bersih belum dikurangi biaya operasional, sehingga bukan laba bersih.
- PPN dan PPH ditampilkan terpisah sebagai rincian. JTU dan Lainnya tidak ditambahkan dua kali.
- Kontrak belum mulai bukan kontrak aktif. Renewal hanya menggantikan induk setelah
  disetujui dan tanggal mulainya tercapai.
- Penghitung dan daftar tagihan memakai SQL bersama: tenor aktual, saldo pembayaran
  approved + approval keuangan, serta tidak menghapus utang lama karena ada renewal.
  Sisa setelah cicilan terakhir ditampilkan sebagai Sisa Pelunasan memakai tanggal
  cicilan terakhir. Bukti ditolak tetap ditindaklanjuti; bukti dalam proses validasi dikecualikan.
- Nominal tabel laporan tetap utuh satu baris, termasuk TOTAL; ekspor dan urutan kolom tetap.
- Uji `tests/dashboard.test.mjs` memakai flag database lokal read-only yang sama.
  Mencocokkan satu tahun + 12 bulan, bucket kosong/tahun kabisat, dan fixture SQL
  untuk renewal, saldo akhir, selisih lebih, bukti ditolak serta approval keuangan.

## Contoh pemeriksaan

Tagihan Ronald Rp23.776.250, DP Rp4.750.000, cicilan pertama Rp9.500.000.
Sisa Rp9.526.250; transfer terakhir Rp9.527.000 menghasilkan kelebihan Rp750 dan sisa Rp0.
Nominal bukti transfer tetap Rp9.527.000; kelebihan tidak menjadi dasar sewa/PPN.

Jalankan `npm run test:regression`, `npm run lint`, dan `npm run build`.
Uji manual: nominal pas/lebih/kurang, alasan kosong, klik ganda, edit sebelum approval,
approve sebagai finance, preview gambar/PDF, cetak kwitansi dan bukti pembayaran.
Periksa dark/light dan mobile/tablet/desktop. Jangan gunakan bukti transfer nyata untuk data uji.
