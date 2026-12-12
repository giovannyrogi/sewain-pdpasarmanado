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

/** Rincian dokumen memakai nominal dan selisih tersimpan, bukan selisih turunan. */
export const buildReconciledPaymentBreakdown = ({
  paymentAmount,
  contractAmount,
  ppnAmount,
  jtuAmount,
  paymentDifference,
} = {}) => {
  const paid = roundCurrency(paymentAmount);
  const differenceAmount = roundCurrency(paymentDifference);
  return {
    paymentAmount: paid,
    differenceAmount,
    appliedAmount: roundDecimal(decimalValue(paid).minus(differenceAmount)),
    contractAmount: roundCurrency(contractAmount),
    jtuAmount: roundCurrency(jtuAmount),
    ppnAmount: roundCurrency(ppnAmount),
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

  // NULL dibaca nol, tetapi rincian yang tidak cocok harus diaudit, bukan
  // dikonversi menjadi kelebihan bayar atau disembunyikan dari rekonsiliasi.
  const differenceAmount = money(row.payment_difference ?? 0);
  const totalPlusPpn = roundDecimal(baseTotal.plus(differenceAmount));
  if (differenceAmount < 0 || differenceAmount >= paymentAmount || totalPlusPpn !== paymentAmount) {
    throw new Error(`Selisih tersimpan tidak cocok dengan rincian pembayaran: ${row.payment_id}`);
  }

  // PPH dibulatkan per transaksi, lalu dijumlahkan di rekap lokasi.
  // Lainnya masuk penerimaan bersih, tetapi tidak dikenakan PPN/PPH lagi.
  const totalPph = calculatePphAmount(contractAmount);
  const totalNet = roundDecimal(decimalValue(totalPlusPpn).minus(ppnAmount).minus(totalPph));
  return { paymentAmount, contractAmount, jtuAmount, contractWithoutPpn, ppnAmount,
    differenceAmount, totalPlusPpn, totalPph, totalNet };
}

/** Jumlahkan hasil per transaksi dengan Decimal agar detail dan rekap sama hingga sen. */
export function sumIncomeReportPayments(payments) {
  const fields = {
    total_contract: "contractAmount", total_JTU: "jtuAmount",
    total_without_ppn: "contractWithoutPpn", total_ppn: "ppnAmount",
    total_other: "differenceAmount", total_with_ppn: "totalPlusPpn",
    total_pph: "totalPph", total_net: "totalNet",
  };
  return Object.fromEntries(Object.entries(fields).map(([total, field]) => [
    total, roundDecimal(payments.reduce((sum, payment) => sum.plus(payment[field]), decimalValue(0))),
  ]));
}
