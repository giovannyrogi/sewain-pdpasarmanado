-- Jalankan sebagai satu skrip. Bawaan ROLLBACK untuk pratinjau.
-- Hanya isi 0 untuk transaksi lama yang sudah disetujui keuangan dan cocok persis.
-- Selisih positif tidak dibuat otomatis: wajib diperiksa terhadap bukti transfer.
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

WITH approved AS (
  SELECT p.id, p.tenant_application_id, p.payment_date, p.payment_number, p.remaining_balance
  FROM payments p
  WHERE p.approval_status = 'approved' AND EXISTS (
    SELECT 1 FROM payment_approval pa
    WHERE pa.payment_id=p.id AND pa.role_id=8 AND pa.status='approved'
  )
), jtu AS (
  SELECT DISTINCT ON (p.tenant_application_id) p.tenant_application_id,p.id
  FROM approved p JOIN tenant_application ta ON ta.id=p.tenant_application_id
  WHERE ta.payment_type='lunas' OR p.remaining_balance=0
  ORDER BY p.tenant_application_id,p.payment_date,p.payment_number,p.id
), audited AS (
  SELECT p.id,p.tenant_application_id,ta.payment_type,p.amount,p.contract_amount,p.ppn_amount,
    base.components, round(p.amount-base.components,2) AS residual,
    CASE WHEN p.payment_difference IS NOT NULL THEN 'already_recorded'
      WHEN a.id IS NULL THEN 'not_finance_approved'
      WHEN p.payment_date IS NULL OR ti.id IS NULL OR r.id IS NULL OR loc.id IS NULL
        OR ta.payment_type IS NULL OR ta.payment_type NOT IN ('lunas','cicilan')
        OR p.amount IS NULL OR p.amount <= 0
        OR p.amount IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)
        OR base.components IS NULL
        OR base.components IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)
      THEN 'incomplete'
      WHEN round(p.amount,2)=base.components THEN 'exact'
      ELSE 'review_residual' END AS classification
  FROM payments p
  LEFT JOIN tenant_application ta ON ta.id=p.tenant_application_id
  LEFT JOIN approved a ON a.id=p.id
  LEFT JOIN jtu j ON j.tenant_application_id=p.tenant_application_id
  LEFT JOIN tenant_identities ti ON ti.id=ta.tenant_identity_id
  LEFT JOIN rooms r ON r.id=ta.room_id
  LEFT JOIN locations loc ON loc.id=ta.location_id
  CROSS JOIN LATERAL (SELECT round(p.contract_amount,2)+round(p.ppn_amount,2)+
    CASE WHEN ta.payment_type='lunas' AND j.id=p.id THEN round(ta.admin_fee,2) ELSE 0 END AS components) base
), updated AS (
  UPDATE payments p
  SET payment_difference = 0
  FROM audited a
  WHERE p.id = a.id AND p.payment_difference IS NULL
    AND p.difference_reason IS NULL AND a.classification = 'exact'
  RETURNING p.id
)
SELECT classification, count(*) AS jumlah,
       (SELECT count(*) FROM updated) AS kandidat_diisi_nol,
       array_agg(id ORDER BY id) FILTER (
         WHERE classification NOT IN ('exact', 'already_recorded')
       ) AS id_perlu_diperiksa
FROM audited
GROUP BY classification
ORDER BY classification;

ROLLBACK; -- Ganti menjadi COMMIT hanya setelah hasil pratinjau diverifikasi.
