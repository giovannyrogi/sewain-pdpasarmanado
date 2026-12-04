import { getMinimumInstallment, isContractCalculationConsistent, roundPaymentMoney } from "./calculateAllPayments";
import { decimalValue, roundDecimal } from "./decimalCalculation";
import formatRupiah from "../components/formatrupiah/page";

export function paymentValidationError(message) {
  const error = new Error(message);
  error.paymentValidation = true;
  return error;
}

// Call within a transaction. All payment mutations lock the application first.
export async function prepareRoomPayment(client, applicationId, amount, paymentNumber, excludeId = null) {
  if (!Number.isInteger(Number(applicationId)) || Number(applicationId) <= 0 ||
      !Number.isFinite(Number(amount)) || Number(amount) <= 0 ||
      Number(amount) !== roundPaymentMoney(amount)) {
    throw paymentValidationError("ID permohonan atau nominal pembayaran tidak valid (maksimal 2 desimal).");
  }
  const result = await client.query(
    `SELECT id, payment_type, approval_status, total_payment, total_payment_room,
      total_ppn, admin_fee, annual_room_rent, lease_duration_years, current_tenor,
      down_payment, remaining_payment, estimated_installment_1, estimated_installment_2, estimated_installment_3
     FROM tenant_application WHERE id = $1 FOR UPDATE`, [applicationId],
  );
  const app = result.rows[0];
  if (!app || app.approval_status !== "approved") throw paymentValidationError("Permohonan belum disetujui atau tidak ditemukan.");
  if (!isContractCalculationConsistent(app)) {
    throw paymentValidationError("Komponen nilai kontrak tidak konsisten. Koreksi data kontrak terlebih dahulu sebelum pembayaran.");
  }
  const payments = await client.query(
    `SELECT id, amount, payment_number, approval_status FROM payments
     WHERE tenant_application_id = $1 AND ($2::integer IS NULL OR id <> $2)
     AND approval_status <> 'rejected'`, [applicationId, excludeId],
  );
  if (payments.rows.some((p) => p.approval_status !== "approved")) {
    throw paymentValidationError("Selesaikan verifikasi pembayaran sebelumnya terlebih dahulu.");
  }
  if (payments.rows.some((p) => !Number.isFinite(Number(p.amount)) || Number(p.amount) <= 0)) {
    throw paymentValidationError("Nominal pembayaran sebelumnya tidak valid. Periksa riwayat pembayaran.");
  }
  const paid = roundDecimal(payments.rows.reduce((sum, p) => sum.plus(p.amount), decimalValue(0)));
  const next = payments.rows.reduce((max, p) => Math.max(max, Number(p.payment_number)), 0) + 1;
  const maximum = app.payment_type === "lunas" ? 1 : Number(app.current_tenor) + 1;
  if (!Number.isInteger(maximum) || maximum < 1 || Number(paymentNumber) !== next || next > maximum) {
    throw paymentValidationError("Urutan pembayaran tidak sesuai tenor atau pembayaran sebelumnya.");
  }
  // Use the agreed contract DP, not today's minimum percentage: historical
  // contracts may legitimately have a DP below 40%.
  if (app.payment_type === "cicilan" && next === 1 &&
      Number(amount) < Number(app.down_payment)) {
    throw paymentValidationError("Pembayaran pertama tidak boleh kurang dari uang muka (DP) yang tercantum dalam kontrak.");
  }
  const balance = roundDecimal(decimalValue(app.total_payment).minus(paid));
  if (app.payment_type === "cicilan" && next > 1 && next < maximum &&
      Number(amount) < getMinimumInstallment(balance)) {
    throw paymentValidationError(`Pembayaran cicilan minimal ${formatRupiah(getMinimumInstallment(balance))} (20% dari sisa tagihan).`);
  }
  const remaining = roundDecimal(decimalValue(balance).minus(amount));
  if (remaining < 0 || paid >= Number(app.total_payment) || (next === maximum && remaining !== 0)) {
    throw paymentValidationError("Nominal melebihi sisa tagihan atau pembayaran terakhir belum melunasi tagihan.");
  }
  return { app, remaining };
}
