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
  const otherAmount = isInstallment
    ? roundDecimal(decimalValue(roundedPaymentAmount).minus(baseTotal))
    : 0;
  const totalPlusPpn = isInstallment
    ? roundDecimal(decimalValue(baseTotal).plus(otherAmount))
    : baseTotal;
  const totalPph = calculatePphAmount(roundedContract);

  return {
    paymentAmount: isInstallment ? roundedPaymentAmount : totalPlusPpn,
    contractAmount: roundedContract,
    jtuAmount: roundedJtu,
    ppnAmount: roundedPpn,
    otherAmount,
    totalPlusPpn,
    totalPph,
    totalNet: roundDecimal(decimalValue(roundedContract).plus(roundedJtu).plus(otherAmount).minus(totalPph)),
  };
};
