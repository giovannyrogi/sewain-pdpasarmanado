// Perpanjangan belum disetujui/belum mulai tidak menggantikan kontrak yang berjalan.
// Alias ta adalah kontrak induk pada query dashboard.
export const effectiveRenewalSql = `
  SELECT 1 FROM tenant_application child
  WHERE child.renewal_of = ta.id
    AND child.approval_status = 'approved'
    AND child.start_date::date <= CURRENT_DATE
`;

/**
 * Dipakai bersama oleh penghitung dan daftar tagihan agar keduanya tidak berbeda.
 * Saldo berasal dari pembayaran sah, bukan rencana sisa setelah DP. Selisih lebih
 * bukan pelunasan pokok tambahan. Tagihan lama tetap terlihat walau ada renewal.
 */
export const dashboardDueCandidatesSql = `
  SELECT ta.id AS tenant_application_id, ta.document_number,
    ta.current_payment_step, ta.payment_type,
    GREATEST(ta.total_payment - paid.applied_amount, 0) AS remaining_payment,
    paid.next_payment_number,
    CASE
      WHEN paid.next_payment_number = 1 THEN 'Uang Muka'
      WHEN paid.next_payment_number > ta.current_tenor::int + 1 THEN 'Sisa Pelunasan'
      ELSE CONCAT('Cicilan ', paid.next_payment_number - 1)
    END AS payment_step_label,
    ti.full_name AS tenant_name, l.location_name, r.room_number,
    CASE
      -- Pertahankan acuan tanggal DP lama; tidak membuat tenggat baru.
      WHEN paid.next_payment_number = 1 THEN ta.estimated_installment_1_date
      WHEN LEAST(paid.next_payment_number - 1, ta.current_tenor::int) = 1 THEN ta.estimated_installment_1_date
      WHEN LEAST(paid.next_payment_number - 1, ta.current_tenor::int) = 2 THEN ta.estimated_installment_2_date
      WHEN LEAST(paid.next_payment_number - 1, ta.current_tenor::int) = 3 THEN ta.estimated_installment_3_date
    END AS due_date
  FROM tenant_application ta
  JOIN tenant_identities ti ON ti.id = ta.tenant_identity_id
  JOIN locations l ON l.id = ta.location_id
  JOIN rooms r ON r.id = ta.room_id
  LEFT JOIN LATERAL (
    SELECT COALESCE(MAX(p.payment_number), 0) + 1 AS next_payment_number,
      COALESCE(SUM(p.amount - COALESCE(p.payment_difference, 0)), 0) AS applied_amount
    FROM payments p
    WHERE p.tenant_application_id = ta.id AND p.approval_status = 'approved'
      AND EXISTS (SELECT 1 FROM payment_approval pa
        WHERE pa.payment_id = p.id AND pa.role_id = 8 AND pa.status = 'approved')
  ) paid ON TRUE
  WHERE ta.approval_status = 'approved' AND ta.payment_type = 'cicilan'
    AND ta.current_tenor::int BETWEEN 1 AND 3
    AND ta.total_payment > paid.applied_amount
    AND NOT EXISTS (SELECT 1 FROM tenant_early_terminations t
      WHERE t.tenant_application_id = ta.id AND t.approval_status = 'approved' AND t.is_terminated = true)
    -- Bukti ditolak masih perlu ditindaklanjuti; hanya proses validasi yang ditahan.
    AND NOT EXISTS (SELECT 1 FROM payments pending_payment
      WHERE pending_payment.tenant_application_id = ta.id AND pending_payment.approval_status = 'proses')
`;
