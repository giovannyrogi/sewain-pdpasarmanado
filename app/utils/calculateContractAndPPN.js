import { decimalValue, roundDecimal } from "./decimalCalculation";

const PPN_RATE = "0.11";
export const calculatePpn = (contractAmount) =>
  roundDecimal(decimalValue(contractAmount).times(PPN_RATE));

/**
 * Installments include administration in the nominal split by 1.11.
 * Lunas uses contract snapshots, excluding administration. `total` is the sum
 * of these two components, not the full Lunas invoice including administration.
 */
export function calculateContractAndPPN(paymentType, amount, totalPaymentRoom = 0, totalPpn) {
  const empty = { contractAmount: 0, ppnAmount: 0, total: 0 };
  if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) return empty;
  if (paymentType === "cicilan") {
    const nominal = roundDecimal(amount);
    const contractAmount = roundDecimal(decimalValue(nominal).div(decimalValue(1).plus(PPN_RATE)));
    const ppnAmount = roundDecimal(decimalValue(nominal).minus(contractAmount));
    return { contractAmount, ppnAmount, total: nominal };
  }
  if (paymentType === "lunas") {
    if (!Number.isFinite(Number(totalPaymentRoom)) || Number(totalPaymentRoom) < 0 ||
        (totalPpn != null && (!Number.isFinite(Number(totalPpn)) || Number(totalPpn) < 0))) return empty;
    const contractAmount = roundDecimal(totalPaymentRoom);
    // Preserve stored zero; calculate only when the snapshot is absent.
    const ppnAmount = totalPpn == null
      ? calculatePpn(contractAmount)
      : roundDecimal(totalPpn);
    return { contractAmount, ppnAmount, total: roundDecimal(decimalValue(contractAmount).plus(ppnAmount)) };
  }
  return empty;
}
