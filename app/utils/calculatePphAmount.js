import { calculateContractAndPPN } from "./calculateContractAndPPN";
import { decimalValue, roundDecimal } from "./decimalCalculation";
const PPH_RATE = 0.1;


/**
 * Menghitung PPH dari komponen kontrak pembayaran sesuai metode perusahaan.
 */
export const calculatePphAmount = (contractAmount = 0) => {
  const amount = Number(contractAmount || 0);
  return amount > 0 ? roundDecimal(decimalValue(amount).times(PPH_RATE)) : 0;
};

/**
 * Menentukan dasar PPH dari data pembayaran.
 * - Lunas: memakai total sewa ruangan tanpa PPN/admin.
 * - Cicilan: memakai nilai kontrak cicilan, atau fallback amount / 1.11.
 */
export const calculatePaymentPphAmount = ({
  paymentType,
  paymentAmount = 0,
  contractAmount = 0,
  totalPaymentRoom = 0,
} = {}) => {
  const normalizedPaymentType = String(paymentType || "").toLowerCase();

  if (normalizedPaymentType === "lunas") {
    return calculatePphAmount(Number(totalPaymentRoom || contractAmount || 0));
  }

  const baseContractAmount =
    Number(contractAmount || 0) || calculateContractAndPPN("cicilan", paymentAmount).contractAmount;
  return calculatePphAmount(baseContractAmount);
};
