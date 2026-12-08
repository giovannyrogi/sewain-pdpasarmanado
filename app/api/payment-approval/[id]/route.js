import pool from "@/lib/dbConfig";
import { prepareRoomPayment, paymentValidationError } from "@/app/utils/roomPaymentSettlement";
import { getAuthenticatedUser, unauthorizedResponse } from "@/app/utils/auth";
import {
  getPaymentNotificationContext,
  notifyPaymentDecision,
} from "@/app/utils/notifications";

export async function PUT(request, { params }) {
  const client = await pool.connect();

  try {
    const { id } = await params;
    const body = await request.json();
    const {
      payment_id,
      status,
      tenant_application_id,
    } = body;
    const authUser = await getAuthenticatedUser();
    if (!authUser) {
      return unauthorizedResponse();
    }
    const approver_id = authUser.id;
    const role_id = authUser.role_id;
    if ([id, payment_id, tenant_application_id].some((v) => !Number.isInteger(Number(v)) || Number(v) <= 0)) {
      return Response.json({ success: false, message: "ID approval atau pembayaran tidak valid." }, { status: 400 });
    }

    if (!["approved"].includes(status)) {
      return Response.json(
        { success: false, message: "Status tidak valid" },
        { status: 400 },
      );
    }

    await client.query("BEGIN");

    const approvalRes = await client.query(
      `SELECT * FROM payment_approval WHERE id=$1`,
      [id],
    );
    if (approvalRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return Response.json(
        { success: false, message: "Data Payment Approval tidak ditemukan" },
        { status: 404 },
      );
    }

    const approvalData = approvalRes.rows[0];
    if (Number(approvalData.payment_id) !== Number(payment_id)) {
      await client.query("ROLLBACK");
      return Response.json(
        { success: false, message: "Data approval tidak sesuai dengan pembayaran" },
        { status: 400 },
      );
    }

    if (approvalData.role_id !== role_id) {
      await client.query("ROLLBACK");
      return Response.json(
        { success: false, message: "Anda tidak memiliki akses untuk approval ini" },
        { status: 403 },
      );
    }

    const paymentRes = await client.query(
      `SELECT * FROM payments WHERE id=$1`,
      [payment_id],
    );
    if (paymentRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return Response.json(
        { success: false, message: "Data Payment tidak ditemukan" },
        { status: 404 },
      );
    }

    const payment = paymentRes.rows[0];
    if (Number(payment.tenant_application_id) !== Number(tenant_application_id)) throw paymentValidationError("Pembayaran tidak sesuai dengan permohonan.");
    const settlement = await prepareRoomPayment(client, payment.tenant_application_id, payment.amount, payment.payment_number, payment.id, payment.difference_reason);
    const lockedPayment = await client.query("SELECT approval_status, amount, payment_difference, difference_reason, contract_amount, ppn_amount FROM payments WHERE id = $1 FOR UPDATE", [payment.id]);
    const lockedApproval = await client.query("SELECT status FROM payment_approval WHERE id = $1 FOR UPDATE", [id]);
    if (!lockedPayment.rowCount || lockedPayment.rows[0].approval_status !== "proses" || lockedApproval.rows[0]?.status !== "pending" || Number(lockedPayment.rows[0].amount) !== Number(payment.amount)) throw paymentValidationError("Pembayaran berubah atau sudah diproses. Muat ulang data sebelum menyetujui.");
    const current = lockedPayment.rows[0];
    if (current.difference_reason !== payment.difference_reason ||
        current.payment_difference !== payment.payment_difference ||
        Number(current.payment_difference ?? 0) !== settlement.difference ||
        Number(current.contract_amount) !== settlement.contractAmount || Number(current.ppn_amount) !== settlement.ppnAmount) {
      throw paymentValidationError("Rincian pembayaran berubah. Periksa kembali sebelum menyetujui.");
    }

    const updateApproval = await client.query(
      `
      UPDATE payment_approval
      SET status=$1, approver_id=$2, approved_at=$3
      WHERE id=$4 AND payment_id=$5
      RETURNING *
      `,
      [status, approver_id, new Date(), id, payment_id],
    );

    if (updateApproval.rowCount === 0) {
      await client.query("ROLLBACK");
      return Response.json(
        { success: false, message: "Approval pembayaran gagal diperbarui" },
        { status: 400 },
      );
    }

    await client.query(
      `
      UPDATE payments
      SET approval_status=$1, remaining_balance=$3
      WHERE id=$2
      `,
      [status, payment_id, settlement.remaining],
    );

    await client.query(
      `
      UPDATE payment_receipts
      SET status = 'approved',
          approved_at = NOW(),
          approved_by = $1,
          updated_at = NOW()
      WHERE payment_id = $2
      `,
      [approver_id, payment_id],
    );

    await client.query(
      "UPDATE tenant_application SET is_fully_paid = $2 WHERE id = $1",
      [payment.tenant_application_id, settlement.remaining <= 0],
    );

    const paymentContext = await getPaymentNotificationContext(client, payment_id);

    // Keputusan keuangan dikirim hanya ke pihak pembayaran terkait:
    // uploader/admin kontrak, pembuat permohonan, dan approver keuangan.
    if (paymentContext) {
      await notifyPaymentDecision(
        client,
        paymentContext,
        approver_id,
        status,
        null,
      );
    }

    await client.query("COMMIT");

    return Response.json({
      success: true,
      message: "Bukti pembayaran berhasil disetujui.",
      data: updateApproval.rows[0],
    });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.paymentValidation) return Response.json({ success: false, message: err.message }, { status: 409 });
    console.error("Error update Payment Approval", err);
    return Response.json(
      {
        success: false,
        message: "Terjadi kesalahan saat memproses approval pembayaran.",
      },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}
