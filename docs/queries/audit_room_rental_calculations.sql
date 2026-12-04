-- AUDIT READ-ONLY SEWA RUANGAN. Jalankan per bagian untuk hasil terpisah.
-- Tidak ada UPDATE/DELETE/INSERT atau perubahan schema.
-- Sesuai kode saat ini: 3 kolom cicilan, tenor 1-3 setelah DP, PPN kontrak 11%.
-- Nilai pembanding BUKAN instruksi koreksi otomatis. Jika sumber pembanding
-- juga salah, selesaikan nilai kontrak yang disepakati terlebih dahulu.
-- DP historis <40% dan cicilan historis <20% sengaja tidak ditandai salah.
-- remaining_payment = rencana sisa setelah DP, BUKAN saldo pembayaran aktual.
-- Query tidak mengaudit/mengubah modul izin lahan.

-- 1. KONSISTENSI INTERNAL KONTRAK DAN JADWAL
-- Satu baris = satu masalah, sehingga satu dokumen bisa muncul beberapa kali.
WITH payment_counts AS (
  SELECT tenant_application_id, COUNT(*) AS jumlah_pembayaran,
         COUNT(*) FILTER (WHERE approval_status = 'approved') AS pembayaran_disetujui
  FROM payments GROUP BY tenant_application_id
), contract_counts AS (
  SELECT tenant_application_id, COUNT(*) AS jumlah_kontrak
  FROM contracts GROUP BY tenant_application_id
)
SELECT a.id AS application_id, a.document_number, t.full_name,
       l.location_name, r.room_number, a.payment_type, a.approval_status,
       a.current_tenor, a.lease_duration_years,
       v.masalah, v.nilai_tersimpan, v.nilai_pembanding,
       ROUND(v.nilai_tersimpan - v.nilai_pembanding, 2) AS selisih,
       v.penjelasan,
       COALESCE(p.jumlah_pembayaran, 0) AS jumlah_pembayaran,
       COALESCE(p.pembayaran_disetujui, 0) AS pembayaran_disetujui,
       COALESCE(c.jumlah_kontrak, 0) AS jumlah_kontrak
FROM tenant_application a
LEFT JOIN tenant_identities t ON t.id = a.tenant_identity_id
LEFT JOIN locations l ON l.id = a.location_id
LEFT JOIN rooms r ON r.id = a.room_id
LEFT JOIN payment_counts p ON p.tenant_application_id = a.id
LEFT JOIN contract_counts c ON c.tenant_application_id = a.id
CROSS JOIN LATERAL (
  VALUES
  ('JENIS_PEMBAYARAN', NULL::numeric, NULL::numeric,
   'Jenis pembayaran kosong atau bukan lunas/cicilan.',
   a.payment_type IS NULL OR a.payment_type NOT IN ('lunas', 'cicilan')),
  ('DURASI', a.lease_duration_years::numeric, NULL::numeric,
   'Durasi harus bilangan tahun utuh dan lebih dari nol.',
   a.lease_duration_years IS NULL OR a.lease_duration_years < 1
     OR a.lease_duration_years <> TRUNC(a.lease_duration_years::numeric)),
  ('SEWA_TAHUNAN', a.annual_room_rent, NULL::numeric,
   'Nilai sewa tahunan kosong atau tidak positif.',
   a.annual_room_rent IS NULL OR a.annual_room_rent <= 0),
  ('SEWA_KONTRAK', a.total_payment_room,
   ROUND(a.annual_room_rent * a.lease_duration_years, 2),
   'Sewa kontrak harus sama dengan snapshot sewa tahunan dikali durasi. Verifikasi kedua sumber.',
   a.total_payment_room IS NULL OR a.total_payment_room <= 0 OR
     (a.annual_room_rent > 0 AND a.lease_duration_years > 0 AND
      a.total_payment_room <> ROUND(a.annual_room_rent * a.lease_duration_years, 2))),
  ('PPN_KONTRAK', a.total_ppn, ROUND(a.total_payment_room * 0.11, 2),
   'PPN kontrak dibandingkan dengan 11% sewa kontrak tersimpan, bukan PPN hasil pemecahan cicilan.',
   a.total_ppn IS NULL OR a.total_ppn < 0 OR
     (a.total_payment_room > 0 AND a.total_ppn <> ROUND(a.total_payment_room * 0.11, 2))),
  ('ADMINISTRASI', a.admin_fee, NULL::numeric,
   'Administrasi kosong atau negatif; nol tidak dianggap salah.',
   a.admin_fee IS NULL OR a.admin_fee < 0),
  ('TOTAL_TAGIHAN', a.total_payment,
   ROUND(a.total_payment_room + a.total_ppn + a.admin_fee, 2),
   'Total harus sama dengan sewa kontrak + PPN kontrak + administrasi yang tersimpan.',
   a.total_payment IS NULL OR a.total_payment <= 0 OR
     (a.total_payment_room IS NOT NULL AND a.total_ppn IS NOT NULL AND a.admin_fee IS NOT NULL
      AND a.total_payment <> ROUND(a.total_payment_room + a.total_ppn + a.admin_fee, 2))),
  ('TENOR', a.current_tenor::numeric, NULL::numeric,
   'Tenor cicilan harus bilangan utuh 1-3 sesuai kolom yang digunakan kode saat ini.',
   a.payment_type = 'cicilan' AND (a.current_tenor IS NULL OR a.current_tenor < 1
     OR a.current_tenor > 3 OR a.current_tenor <> TRUNC(a.current_tenor::numeric))),
  ('DP_TIDAK_VALID', a.down_payment, NULL::numeric,
   'DP kosong, negatif, atau mencapai/melebihi total pada kontrak cicilan. Tidak memeriksa minimum 40% historis.',
   a.payment_type = 'cicilan' AND (a.down_payment IS NULL OR a.down_payment < 0
     OR a.down_payment >= a.total_payment)),
  ('SISA_RENCANA', a.remaining_payment, ROUND(a.total_payment - a.down_payment, 2),
   'Rencana sisa harus sama dengan total tagihan dikurangi DP, bukan dikurangi pembayaran aktual.',
   a.payment_type = 'cicilan' AND (a.remaining_payment IS NULL OR a.remaining_payment <= 0
     OR a.remaining_payment IS DISTINCT FROM ROUND(a.total_payment - a.down_payment, 2))),
  ('JUMLAH_CICILAN', COALESCE(a.estimated_installment_1, 0)
     + COALESCE(a.estimated_installment_2, 0) + COALESCE(a.estimated_installment_3, 0),
   a.remaining_payment,
   'Jumlah seluruh estimasi cicilan harus sama dengan rencana sisa setelah DP.',
   a.payment_type = 'cicilan' AND a.remaining_payment IS NOT NULL AND
     COALESCE(a.estimated_installment_1, 0) + COALESCE(a.estimated_installment_2, 0)
       + COALESCE(a.estimated_installment_3, 0) <> a.remaining_payment),
  ('LUNAS_MASIH_ADA_RENCANA_CICILAN', NULL::numeric, 0::numeric,
   'Lunas sejak awal tidak boleh mempunyai DP, rencana sisa, atau estimasi cicilan.',
   a.payment_type = 'lunas' AND (COALESCE(a.down_payment, 0) <> 0
     OR COALESCE(a.remaining_payment, 0) <> 0 OR COALESCE(a.estimated_installment_1, 0) <> 0
     OR COALESCE(a.estimated_installment_2, 0) <> 0 OR COALESCE(a.estimated_installment_3, 0) <> 0))
  UNION ALL
  SELECT 'NOMINAL_CICILAN_' || i.nomor, i.nominal, NULL::numeric,
         'Cicilan dalam tenor wajib positif; di luar tenor harus nol/kosong.',
         a.payment_type = 'cicilan' AND a.current_tenor BETWEEN 1 AND 3 AND
           ((i.nomor <= a.current_tenor AND COALESCE(i.nominal, 0) <= 0)
            OR (i.nomor > a.current_tenor AND COALESCE(i.nominal, 0) <> 0))
  FROM (VALUES (1, a.estimated_installment_1), (2, a.estimated_installment_2),
               (3, a.estimated_installment_3)) i(nomor, nominal)
) v(masalah, nilai_tersimpan, nilai_pembanding, penjelasan, bermasalah)
WHERE v.bermasalah IS TRUE
ORDER BY a.id, v.masalah;

-- 2. PEMBANDING MASTER SEKARANG: PERINGATAN, BUKAN BUKTI KONTRAK SALAH
-- Tarif/dimensi saat kontrak dibuat mungkin berbeda. Jangan reprice data lama otomatis.
WITH master AS (
  SELECT r.id, r.room_number, r.price_type, r.room_length, r.room_width,
         r.price_per_m2,
         CASE
           WHEN r.price_type = 'harga_tetap' AND r.price_per_m2 > 0
             THEN ROUND(r.price_per_m2, 2)
           WHEN r.price_type = 'harga_per_meter' AND r.price_per_m2 > 0
                AND r.room_length > 0 AND r.room_width > 0
             THEN ROUND(ROUND(r.room_length * r.room_width, 6) * r.price_per_m2, 2)
         END AS sewa_tahunan_master
  FROM rooms r
)
SELECT a.id AS application_id, a.document_number, t.full_name,
       m.room_number, m.price_type, m.room_length, m.room_width, m.price_per_m2,
       a.annual_room_rent AS sewa_tahunan_kontrak, m.sewa_tahunan_master,
       a.annual_room_rent - m.sewa_tahunan_master AS selisih,
       CASE WHEN m.sewa_tahunan_master IS NULL THEN 'MASTER TIDAK LENGKAP/TIDAK VALID'
            ELSE 'VERIFIKASI TARIF/DIMENSI HISTORIS; JANGAN KOREKSI OTOMATIS' END AS catatan
FROM tenant_application a
LEFT JOIN tenant_identities t ON t.id = a.tenant_identity_id
LEFT JOIN master m ON m.id = a.room_id
WHERE m.sewa_tahunan_master IS NULL
   OR a.annual_room_rent IS DISTINCT FROM m.sewa_tahunan_master
ORDER BY a.id;

-- 3. KOMPONEN DAN SALDO PEMBAYARAN AKTUAL (REJECTED DIKECUALIKAN)
-- Saldo pembanding hanya mengurangi pembayaran approved yang mendahului stage ini.
-- Jika urutan ganda/lompat, bereskan urutan dahulu sebelum menyimpulkan saldo salah.
WITH ordered_payments AS (
  SELECT p.id, p.tenant_application_id, p.payment_number, p.approval_status,
         p.amount, p.contract_amount, p.ppn_amount, p.remaining_balance,
         COUNT(*) OVER (PARTITION BY p.tenant_application_id, p.payment_number) AS jumlah_stage,
         COUNT(*) FILTER (WHERE p.approval_status = 'approved') OVER (
           PARTITION BY p.tenant_application_id ORDER BY p.payment_number NULLS LAST, p.id
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS jumlah_approved_sebelum,
         COALESCE(SUM(p.amount) FILTER (WHERE p.approval_status = 'approved') OVER (
           PARTITION BY p.tenant_application_id ORDER BY p.payment_number NULLS LAST, p.id
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS dibayar_sebelum
  FROM payments p WHERE p.approval_status IS DISTINCT FROM 'rejected'
)
SELECT a.id AS application_id, a.document_number, t.full_name,
       p.id AS payment_id, p.payment_number, p.approval_status,
       p.amount AS nominal_pembayaran, v.masalah,
       v.nilai_tersimpan, v.nilai_pembanding,
       ROUND(v.nilai_tersimpan - v.nilai_pembanding, 2) AS selisih
FROM ordered_payments p
JOIN tenant_application a ON a.id = p.tenant_application_id
LEFT JOIN tenant_identities t ON t.id = a.tenant_identity_id
CROSS JOIN LATERAL (
  SELECT CASE WHEN a.payment_type = 'cicilan' THEN ROUND(p.amount / 1.11, 2)
              WHEN a.payment_type = 'lunas' THEN a.total_payment_room END AS kontrak,
         CASE WHEN a.payment_type = 'cicilan' THEN p.amount - ROUND(p.amount / 1.11, 2)
              WHEN a.payment_type = 'lunas' THEN a.total_ppn END AS ppn
) e
CROSS JOIN LATERAL (VALUES
  ('NOMINAL_TIDAK_VALID', p.amount, NULL::numeric, p.amount IS NULL OR p.amount <= 0),
  ('KOMPONEN_KONTRAK', p.contract_amount, e.kontrak,
   a.payment_type IN ('lunas', 'cicilan') AND p.contract_amount IS DISTINCT FROM e.kontrak),
  ('KOMPONEN_PPN', p.ppn_amount, e.ppn,
   a.payment_type IN ('lunas', 'cicilan') AND p.ppn_amount IS DISTINCT FROM e.ppn),
  ('JUMLAH_KOMPONEN', p.contract_amount + p.ppn_amount
     + CASE WHEN a.payment_type = 'lunas' THEN a.admin_fee ELSE 0 END, p.amount,
   a.payment_type IN ('lunas', 'cicilan') AND
     (p.contract_amount + p.ppn_amount + CASE WHEN a.payment_type = 'lunas' THEN a.admin_fee ELSE 0 END)
       IS DISTINCT FROM p.amount),
  ('SALDO_PEMBAYARAN', p.remaining_balance, ROUND(a.total_payment - p.dibayar_sebelum - p.amount, 2),
   p.remaining_balance IS DISTINCT FROM ROUND(a.total_payment - p.dibayar_sebelum - p.amount, 2)),
  ('MELEBIHI_TAGIHAN', p.amount, a.total_payment - p.dibayar_sebelum,
   p.amount > a.total_payment - p.dibayar_sebelum),
  ('STAGE_GANDA', p.jumlah_stage::numeric, 1::numeric, p.jumlah_stage > 1),
  ('URUTAN_STAGE', p.payment_number::numeric, (p.jumlah_approved_sebelum + 1)::numeric,
   p.payment_number IS NULL OR p.payment_number <> p.jumlah_approved_sebelum + 1),
  ('STAGE_MELEBIHI_TENOR', p.payment_number::numeric,
   CASE WHEN a.payment_type = 'lunas' THEN 1 ELSE a.current_tenor + 1 END::numeric,
   p.payment_number > CASE WHEN a.payment_type = 'lunas' THEN 1 ELSE a.current_tenor + 1 END),
  ('TAHAP_TERAKHIR_BELUM_LUNAS', p.remaining_balance, 0::numeric,
   p.payment_number = CASE WHEN a.payment_type = 'lunas' THEN 1 ELSE a.current_tenor + 1 END
     AND a.total_payment - p.dibayar_sebelum - p.amount <> 0)
) v(masalah, nilai_tersimpan, nilai_pembanding, bermasalah)
WHERE v.bermasalah IS TRUE
ORDER BY a.id, p.payment_number NULLS LAST, p.id, v.masalah;

-- 4. STATUS LUNAS DARI JUMLAH PEMBAYARAN APPROVED SAJA
WITH paid AS (
  SELECT tenant_application_id, SUM(amount) AS total_approved,
         COUNT(*) AS jumlah_approved
  FROM payments WHERE approval_status = 'approved'
  GROUP BY tenant_application_id
)
SELECT a.id AS application_id, a.document_number, t.full_name,
       a.total_payment, COALESCE(p.total_approved, 0) AS total_dibayar_approved,
       a.total_payment - COALESCE(p.total_approved, 0) AS sisa_aktual,
       a.is_fully_paid AS status_lunas_tersimpan,
       COALESCE(p.total_approved, 0) >= a.total_payment AS status_lunas_pembanding,
       COALESCE(p.jumlah_approved, 0) AS jumlah_approved,
       CASE WHEN COALESCE(p.total_approved, 0) > a.total_payment THEN 'TOTAL APPROVED MELEBIHI TAGIHAN'
            ELSE 'STATUS LUNAS TIDAK SESUAI PEMBAYARAN APPROVED' END AS masalah
FROM tenant_application a
LEFT JOIN tenant_identities t ON t.id = a.tenant_identity_id
LEFT JOIN paid p ON p.tenant_application_id = a.id
WHERE a.total_payment > 0 AND (
  a.is_fully_paid IS DISTINCT FROM (COALESCE(p.total_approved, 0) >= a.total_payment)
  OR COALESCE(p.total_approved, 0) > a.total_payment)
ORDER BY a.id;

-- 5. KWITANSI AKTIF VS PEMBAYARAN SUMBER
-- void/rejected adalah dokumen historis, tidak dipaksa mengikuti pembayaran baru.
-- Data pembayaran yang menjadi sumber tetap harus diperiksa lewat query 3.
SELECT a.id AS application_id, a.document_number, t.full_name,
       p.id AS payment_id, pr.id AS receipt_id, pr.receipt_number,
       pr.receipt_type, pr.status, v.masalah,
       v.nilai_tersimpan, v.nilai_pembanding,
       ROUND(v.nilai_tersimpan - v.nilai_pembanding, 2) AS selisih
FROM payment_receipts pr
JOIN payments p ON p.id = pr.payment_id
JOIN tenant_application a ON a.id = p.tenant_application_id
LEFT JOIN tenant_identities t ON t.id = a.tenant_identity_id
CROSS JOIN LATERAL (VALUES
  ('NOMINAL_KWITANSI', pr.amount, CASE WHEN pr.receipt_type = 'contract' THEN p.amount ELSE 0 END),
  ('KONTRAK_KWITANSI', pr.contract_amount, p.contract_amount),
  ('PPN_KWITANSI', pr.ppn_amount, CASE WHEN pr.receipt_type = 'contract' THEN p.ppn_amount ELSE 0 END),
  ('PPH_KWITANSI', pr.pph_amount,
   CASE WHEN pr.receipt_type = 'pph' THEN ROUND(
     CASE WHEN a.payment_type = 'lunas' THEN a.total_payment_room ELSE p.contract_amount END * 0.1, 2)
     ELSE 0 END)
) v(masalah, nilai_tersimpan, nilai_pembanding)
WHERE pr.status IN ('draft', 'printed', 'approved')
  AND pr.receipt_type IN ('contract', 'pph')
  AND p.approval_status IN ('proses', 'pending', 'approved')
  AND v.nilai_tersimpan IS DISTINCT FROM v.nilai_pembanding
ORDER BY a.id, p.id, pr.id, v.masalah;
