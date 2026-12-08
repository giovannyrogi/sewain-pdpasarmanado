import { decimalValue, roundDecimal } from "./decimalCalculation";
import { calculatePphAmount } from "./calculatePphAmount";

const readNumber = (value, fallback = 0) => {
  if (value === null || value === undefined || value === "") return fallback;

  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : fallback;
};

export const roundCurrency = (value = 0) => {
  const numberValue = readNumber(value);
  const rounded = roundDecimal(numberValue);
  return Object.is(rounded, -0) ? 0 : rounded;
};

export const hasReconciliationOtherAmount = (value = 0) =>
  roundCurrency(value) !== 0;

/**
 * Preserve stored cents. Historical discrepancies remain visible as "Lainnya";
 * never change payment data or the reports' administration/JTU allocation.
 */
export const buildReconciledPaymentBreakdown = ({
  paymentType,
  paymentAmount,
  amount,
  contractAmount,
  ppnAmount,
  jtuAmount = 0,
  paymentDifference,
} = {}) => {
  const normalizedPaymentType = String(paymentType || "").toLowerCase();
  const isInstallment = normalizedPaymentType === "cicilan";
  const roundedPaymentAmount = roundCurrency(
    paymentAmount !== undefined ? paymentAmount : amount,
  );
  const roundedContract = roundCurrency(contractAmount);
  const roundedJtu = roundCurrency(jtuAmount);
  const roundedPpn = roundCurrency(ppnAmount);
  const baseTotal = roundDecimal(decimalValue(roundedContract).plus(roundedJtu).plus(roundedPpn));
  // Opt-in for the new payment flow. Reports and legacy rows retain their behavior.
  const hasRecordedDifference = paymentDifference !== null && paymentDifference !== undefined;
  const differenceAmount = hasRecordedDifference ? roundCurrency(paymentDifference) : 0;
  const appliedAmount = roundDecimal(decimalValue(roundedPaymentAmount).minus(differenceAmount));
  const otherAmount = isInstallment || hasRecordedDifference
    ? roundDecimal(decimalValue(appliedAmount).minus(baseTotal))
    : 0;
  const totalPlusPpn = hasRecordedDifference ? roundedPaymentAmount : isInstallment
    ? roundDecimal(decimalValue(baseTotal).plus(otherAmount))
    : baseTotal;
  const totalPph = calculatePphAmount(roundedContract);

  return {
    paymentAmount: isInstallment || hasRecordedDifference ? roundedPaymentAmount : totalPlusPpn,
    differenceAmount,
    appliedAmount,
    contractAmount: roundedContract,
    jtuAmount: roundedJtu,
    ppnAmount: roundedPpn,
    otherAmount,
    totalPlusPpn,
    totalPph,
    totalNet: roundDecimal(decimalValue(roundedContract).plus(roundedJtu).plus(otherAmount).minus(totalPph)),
  };
};

/**
 * Rincian satu transaksi untuk laporan pendapatan, bukan untuk kwitansi.
 * JTU cicilan dipindahkan dari kontrak pada transaksi pelunasan saja; pada
 * metode Lunas, bagian kontrak transaksi memang sudah tidak termasuk JTU.
 * PPN memakai snapshot pembayaran, bukan dihitung ulang dari kontrak murni.
 */
export function buildIncomeReportPayment(row) {
  const isInstallment = row.payment_type === "cicilan";
  if (!isInstallment && row.payment_type !== "lunas") {
    throw new Error(`Metode pembayaran laporan tidak valid: ${row.payment_id}`);
  }
  const money = (value) => {
    if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) {
      throw new Error(`Komponen pembayaran laporan tidak valid: ${row.payment_id}`);
    }
    return roundDecimal(value);
  };
  const paymentAmount = money(row.payment_amount);
  const storedContract = money(row.contract_amount);
  const ppnAmount = money(row.ppn_amount);
  const jtuAmount = row.recognize_jtu ? money(row.admin_fee) : 0;
  const contractAmount = roundDecimal(decimalValue(storedContract).minus(isInstallment ? jtuAmount : 0));
  const contractWithoutPpn = roundDecimal(decimalValue(contractAmount).plus(jtuAmount));
  const baseTotal = decimalValue(contractWithoutPpn).plus(ppnAmount);

  // NULL adalah data lama, berbeda dari selisih nol yang sudah diverifikasi.
  // Selisih lama tetap terlihat (termasuk negatif); jangan menambahkan residual
  // lagi pada selisih tersimpan, karena akan menghitung kelebihan dua kali.
  const hasRecordedDifference = row.payment_difference !== null && row.payment_difference !== undefined;
  const otherAmount = hasRecordedDifference
    ? money(row.payment_difference)
    : roundDecimal(decimalValue(paymentAmount).minus(baseTotal));
  const totalPlusPpn = roundDecimal(baseTotal.plus(otherAmount));
  if (hasRecordedDifference && (otherAmount < 0 || otherAmount >= paymentAmount || totalPlusPpn !== paymentAmount)) {
    throw new Error(`Selisih tersimpan tidak cocok dengan rincian pembayaran: ${row.payment_id}`);
  }

  // PPH dibulatkan per transaksi, lalu dijumlahkan di rekap lokasi.
  // Lainnya masuk penerimaan bersih, tetapi tidak dikenakan PPN/PPH lagi.
  const totalPph = calculatePphAmount(contractAmount);
  const totalNet = roundDecimal(decimalValue(totalPlusPpn).minus(ppnAmount).minus(totalPph));
  return { paymentAmount, contractAmount, jtuAmount, contractWithoutPpn, ppnAmount,
    otherAmount, totalPlusPpn, totalPph, totalNet };
}

/** Jumlahkan hasil per transaksi dengan Decimal agar detail dan rekap sama hingga sen. */
export function sumIncomeReportPayments(payments) {
  const fields = {
    total_contract: "contractAmount", total_JTU: "jtuAmount",
    total_without_ppn: "contractWithoutPpn", total_ppn: "ppnAmount",
    total_other: "otherAmount", total_with_ppn: "totalPlusPpn",
    total_pph: "totalPph", total_net: "totalNet",
  };
  return Object.fromEntries(Object.entries(fields).map(([total, field]) => [
    total, roundDecimal(payments.reduce((sum, payment) => sum.plus(payment[field]), decimalValue(0))),
  ]));
}
