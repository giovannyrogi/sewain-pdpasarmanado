import pool from "@/lib/dbConfig";
import { getAuthenticatedUser, unauthorizedResponse } from "@/app/utils/auth";
import {
  getPaymentNotificationContext,
  notifyPaymentDecision,
} from "@/app/utils/notifications";

export async function PUT(request, { params }) {
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    const { id } = await params; // id payment_approval dari URL
    const body = await request.json();
    const { notes, status, payment_id } = body;
    const authUser = await getAuthenticatedUser();
    if (!authUser) {
      return unauthorizedResponse();
    }
    const approver_id = authUser.id;
    const role_id = authUser.role_id;
    if ([id, payment_id].some((v) => !Number.isInteger(Number(v)) || Number(v) <= 0)) {
      return Response.json({ success: false, message: "ID pembayaran tidak valid." }, { status: 400 });
    }

    if (!notes) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Alasan penolakan wajib diisi",
        }),
        { status: 400 }
      );
    }

    // Validasi input status
    if (!["rejected"].includes(status)) {
      return new Response(
        JSON.stringify({ success: false, message: "Status tidak valid" }),
        { status: 400 }
      );
    }

    // Ambil data payment_approval
    await client.query("BEGIN");
    transactionOpen = true;
    const approvalRes = await client.query(
      `SELECT * FROM payment_approval WHERE id=$1`,
      [id]
    );
    if (approvalRes.rows.length === 0) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Data Payment Approval tidak ditemukan",
        }),
        { status: 404 }
      );
    }
    const approvalData = approvalRes.rows[0];

    if (Number(approvalData.payment_id) !== Number(payment_id)) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Data approval tidak sesuai dengan pembayaran",
        }),
        { status: 400 }
      );
    }

    // Cek apakah role_id login sama dengan role_id di payment_approval
    if (approvalData.role_id !== role_id) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Anda tidak memiliki akses untuk approval ini",
        }),
        { status: 403 }
      );
    }

    // Cek data payment
    const paymentRes = await client.query(`SELECT * FROM payments WHERE id=$1`, [
      payment_id,
    ]);
    if (paymentRes.rows.length === 0) {
      return new Response(
        JSON.stringify({
          success: false,
          message: "Data Payment tidak ditemukan",
        }),
        { status: 404 }
      );
    }

    await client.query("SELECT id FROM tenant_application WHERE id = $1 FOR UPDATE", [paymentRes.rows[0].tenant_application_id]);
    const lockedPayment = await client.query("SELECT approval_status FROM payments WHERE id = $1 FOR UPDATE", [payment_id]);
    const lockedApproval = await client.query("SELECT status FROM payment_approval WHERE id = $1 FOR UPDATE", [id]);
    if (lockedPayment.rows[0]?.approval_status !== "proses" || lockedApproval.rows[0]?.status !== "pending") {
      return Response.json({ success: false, message: "Pembayaran sudah diproses. Muat ulang data." }, { status: 409 });
    }
    // Reject only pending payments, without changing previously approved balances.
    const updateApproval = await client.query(
      `UPDATE payment_approval 
       SET status=$1, notes=$2, approver_id=$3, approved_at=NOW(), updated_at=NOW()
       WHERE id=$4 RETURNING *`,
      [status, notes, approver_id, id]
    );

    // Update juga tabel payments → approval_status = 'rejected'
    await client.query(
      `UPDATE payments 
       SET approval_status='rejected', updated_at=NOW() 
       WHERE id=$1`,
      [payment_id]
    );

    await client.query(
      `UPDATE payment_receipts
       SET status = 'rejected',
           approved_at = NOW(),
           approved_by = $1,
           updated_at = NOW()
       WHERE payment_id = $2`,
      [approver_id, payment_id]
    );

    const paymentContext = await getPaymentNotificationContext(client, payment_id);

    // Notifikasi reject pembayaran dikirim ke pihak yang perlu menindaklanjuti,
    // terutama admin kontrak/uploader agar bukti bisa diperbaiki.
    if (paymentContext) {
      await notifyPaymentDecision(
        client,
        paymentContext,
        approver_id,
        status,
        notes,
      );
    }

    await client.query("COMMIT");
    transactionOpen = false;
    return new Response(
      JSON.stringify({
        success: true,
        message: "Bukti pembayaran berhasil ditolak!",
        data: updateApproval.rows[0],
      }),
      { status: 200 }
    );
  } catch (error) {
    console.error("Error update payment_approval:", error);
    return new Response(
      JSON.stringify({
        success: false,
        message: "Terjadi kesalahan server",
      }),
      { status: 500 }
    );
  } finally {
    try {
      if (transactionOpen) await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  }
}
