import { buildIncomeReportPayment, sumIncomeReportPayments } from "./paymentRoundingReconciliation";

/**
 * Sumber transaksi yang sama untuk rincian penyewa dan rekap lokasi.
 * Pemanggil wajib memeriksa autentikasi serta rentang tanggal sebelum memanggil.
 * EXISTS mencegah satu pembayaran terduplikasi karena riwayat approval.
 */
export async function loadRoomIncomeReport(client, startDate, endDate) {
  const { rows } = await client.query(`
    WITH approved AS (
      SELECT p.id AS payment_id, p.tenant_application_id, p.payment_date,
        p.payment_number, p.amount AS payment_amount, p.contract_amount,
        p.ppn_amount, p.remaining_balance, p.payment_difference
      FROM payments p
      WHERE p.approval_status = 'approved'
        AND p.payment_date <= $2::date
        AND EXISTS (
          SELECT 1 FROM payment_approval pa
          WHERE pa.payment_id = p.id AND pa.role_id = 8 AND pa.status = 'approved'
        )
    ), jtu_payment AS (
      -- Pilih satu transaksi pengakuan JTU per permohonan, sebelum filter awal
      -- periode. JTU yang sudah diakui bulan lalu tidak diakui lagi bulan ini.
      SELECT DISTINCT ON (p.tenant_application_id)
        p.tenant_application_id, p.payment_id
      FROM approved p
      JOIN tenant_application ta ON ta.id = p.tenant_application_id
      WHERE ta.payment_type = 'lunas' OR p.remaining_balance = 0
      ORDER BY p.tenant_application_id, p.payment_date, p.payment_number, p.payment_id
    )
    SELECT p.payment_id, p.tenant_application_id, p.payment_date, p.payment_number,
      p.payment_amount, p.contract_amount, p.ppn_amount, p.remaining_balance,
      p.payment_difference, ta.payment_type, ta.admin_fee, ta.total_payment_room,
      ta.start_date, ta.end_date, ti.full_name AS tenant_name,
      r.room_number, r.room_length, r.room_width,
      loc.id AS location_id, loc.location_name,
      COALESCE(j.payment_id = p.payment_id, FALSE) AS recognize_jtu
    FROM approved p
    JOIN tenant_application ta ON ta.id = p.tenant_application_id
    JOIN tenant_identities ti ON ti.id = ta.tenant_identity_id
    JOIN rooms r ON r.id = ta.room_id
    JOIN locations loc ON loc.id = ta.location_id
    LEFT JOIN jtu_payment j ON j.tenant_application_id = p.tenant_application_id
    WHERE p.payment_date BETWEEN $1::date AND $2::date
    ORDER BY ti.full_name, p.payment_date, p.payment_id
  `, [startDate, endDate]);

  // API hanya memetakan nama kolom. Semua rumus ada di helper rekonsiliasi.
  const payments = rows.map((row) => ({ ...row, breakdown: buildIncomeReportPayment(row) }));
  return { payments, totals: sumIncomeReportPayments(payments.map((row) => row.breakdown)) };
}
