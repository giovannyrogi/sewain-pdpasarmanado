import { getMinimumInstallment, isContractCalculationConsistent, roundPaymentMoney } from "./calculateAllPayments";
import { decimalValue, roundDecimal } from "./decimalCalculation";
import formatRupiah from "../components/formatrupiah/page";
import { calculateContractAndPPN } from "./calculateContractAndPPN";

export function paymentValidationError(message) {
  const error = new Error(message);
  error.paymentValidation = true;
  return error;
}

// Call within a transaction. All payment mutations lock the application first.
export async function prepareRoomPayment(client, applicationId, amount, paymentNumber, excludeId = null, differenceReason = null) {
  if (!Number.isInteger(Number(applicationId)) || Number(applicationId) <= 0 ||
      !Number.isFinite(Number(amount)) || Number(amount) <= 0 ||
      Number(amount) !== roundPaymentMoney(amount) || !Number.isSafeInteger(Math.round(Number(amount) * 100))) {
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
    throw paymentValidationError("Pembayaran belum bisa diproses karena tagihan kontrak tidak sesuai. Silakan hubungi admin.");
  }
  const payments = await client.query(
    `SELECT id, amount, payment_difference, payment_number, approval_status FROM payments
     WHERE tenant_application_id = $1 AND ($2::integer IS NULL OR id <> $2)
     AND approval_status <> 'rejected'`, [applicationId, excludeId],
  );
  if (payments.rows.some((p) => p.approval_status !== "approved")) {
    throw paymentValidationError("Selesaikan verifikasi pembayaran sebelumnya terlebih dahulu.");
  }
  if (payments.rows.some((p) => !Number.isFinite(Number(p.amount)) || Number(p.amount) <= 0 ||
      !Number.isFinite(Number(p.payment_difference ?? 0)) || Number(p.payment_difference ?? 0) < 0 ||
      Number(p.payment_difference ?? 0) >= Number(p.amount))) {
    throw paymentValidationError("Nominal pembayaran sebelumnya tidak valid. Periksa riwayat pembayaran.");
  }
  const paid = roundDecimal(payments.rows.reduce((sum, p) => sum.plus(p.amount).minus(p.payment_difference ?? 0), decimalValue(0)));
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
  if (balance <= 0) throw paymentValidationError("Tagihan sudah lunas. Pembayaran baru tidak dapat ditambahkan.");
  const appliedAmount = Math.min(Number(amount), balance);
  const difference = roundDecimal(decimalValue(amount).minus(appliedAmount));
  const reason = typeof differenceReason === "string" ? differenceReason.trim() : "";
  if (difference > 0 && (!reason || reason.length > 1000)) {
    throw paymentValidationError("Isi catatan kelebihan pembayaran, maksimal 1.000 karakter.");
  }
  const remaining = roundDecimal(decimalValue(balance).minus(appliedAmount));
  if (next === maximum && remaining !== 0) {
    throw paymentValidationError("Pembayaran terakhir harus melunasi sisa tagihan.");
  }
  const split = calculateContractAndPPN(app.payment_type, appliedAmount, app.total_payment_room, app.total_ppn);
  return { app, remaining, appliedAmount, difference, differenceReason: difference > 0 ? reason : null, ...split };
}
