import {
  calculateAnnualRoomRent,
  normalizeLeaseDurationYears,
} from "./calculateRoomRent";
import formatRupiah from "../components/formatrupiah/page";
import { decimalValue, roundDecimal } from "./decimalCalculation";
import { calculatePpn } from "./calculateContractAndPPN";

// Preserve the existing policy: default/minimum DP is rounded to whole rupiah.
export const calculateMinimumDownPayment = (total) =>
  roundDecimal(decimalValue(Number(total) || 0).times("0.4"), 0);

export const roundPaymentMoney = (value) => roundDecimal(Number(value));
const isValidMoney = (value) => Number.isFinite(Number(value)) &&
  Number(value) >= 0 && Number(value) === roundPaymentMoney(value) &&
  Number.isSafeInteger(Math.round(Number(value) * 100));
export const getMinimumInstallment = (balance) =>
  Math.min(Number(balance), decimalValue(balance).times("0.2").ceil().toNumber());
export const isPaymentMoneyEqual = (left, right) =>
  Number.isFinite(Number(left)) && Number.isFinite(Number(right)) &&
  Math.abs(roundPaymentMoney(left) - roundPaymentMoney(right)) < 0.005;

export const getDownPaymentIssue = (paymentType, downPayment, totalPayment) => {
  const dp = Number(downPayment);
  const total = Number(totalPayment);
  if (paymentType !== "cicilan" || !Number.isFinite(dp) || !Number.isFinite(total) || total <= 0) return null;
  if (dp > total) return {
    severity: "error",
    message: "DP tidak boleh melebihi total tagihan. Kurangi nominal DP. Jika ingin membayar seluruh tagihan, pilih Jenis Pembayaran 'Lunas'.",
  };
  if (dp === total) return {
    severity: "warning",
    message: "DP sama dengan total tagihan, sehingga tidak ada sisa untuk dicicil. Ubah Jenis Pembayaran menjadi 'Lunas'.",
  };
  const minimum = calculateMinimumDownPayment(total);
  if (dp < minimum) return {
    severity: "error",
    message: `DP minimal ${formatRupiah(minimum)} (40% dari total tagihan). Tambahkan nominal DP.`,
  };
  return null;
};

export const isContractCalculationConsistent = (app) => {
  if (!["lunas", "cicilan"].includes(app.payment_type) ||
      [app.total_payment, app.total_payment_room, app.total_ppn, app.admin_fee, app.annual_room_rent].some((v) => v == null || !isValidMoney(v)) ||
      Number(app.total_payment) <= 0 || Number(app.total_payment_room) <= 0 || Number(app.annual_room_rent) <= 0 ||
      !Number.isSafeInteger(Number(app.lease_duration_years)) || Number(app.lease_duration_years) < 1) return false;
  const amounts = [app.down_payment ?? 0, app.remaining_payment ?? 0,
    app.estimated_installment_1 ?? 0, app.estimated_installment_2 ?? 0, app.estimated_installment_3 ?? 0].map(Number);
  if (amounts.some((v) => !isValidMoney(v))) return false;
  if (app.payment_type === "cicilan") {
    const tenor = Number(app.current_tenor);
    if (!Number.isInteger(tenor) || tenor < 1 || tenor > 3 ||
        amounts[0] >= Number(app.total_payment) || amounts[1] <= 0 ||
        amounts.slice(2, 2 + tenor).some((v) => v <= 0) ||
        !isPaymentMoneyEqual(amounts[1], decimalValue(app.total_payment).minus(amounts[0])) ||
        !isPaymentMoneyEqual(amounts.slice(2).reduce((sum, v) => sum.plus(v), decimalValue(0)), amounts[1]) ||
        amounts.slice(2 + tenor).some((v) => v !== 0)) return false;
  } else if (amounts.some((v) => v !== 0)) return false;
  return isPaymentMoneyEqual(app.total_payment_room, decimalValue(app.annual_room_rent).times(app.lease_duration_years)) &&
    isPaymentMoneyEqual(app.total_ppn, calculatePpn(app.total_payment_room)) &&
    isPaymentMoneyEqual(app.total_payment, decimalValue(app.total_payment_room).plus(app.total_ppn).plus(app.admin_fee));
};

// Validate before calculating; incomplete form state may still use the preview helper.
export const validateApplicationCalculation = (form, room) => {
  if (!["harga_per_meter", "harga_tetap"].includes(room.price_type)) return "Jenis harga ruangan tidak valid. Periksa master ruangan.";
  const priceFields = room.price_type === "harga_per_meter"
    ? [room.price_per_m2, room.room_length, room.room_width] : [room.price_per_m2];
  if (priceFields.some((v) => v == null || !Number.isFinite(Number(v)) || Number(v) <= 0)) return "Harga atau ukuran ruangan tidak valid.";
  if (!["lunas", "cicilan"].includes(form.get("payment_type"))) return "Jenis pembayaran tidak valid.";
  const years = Number(form.get("lease_duration_years"));
  if (!Number.isSafeInteger(years) || years < 1) return "Durasi sewa tidak valid.";
  const tenor = Number(form.get("choose_tenor") || 1);
  if (!Number.isInteger(tenor) || tenor < 1 || tenor > 3) return "Tenor tidak sesuai jadwal cicilan yang tersedia.";
  const dpIssue = getDownPaymentIssue(form.get("payment_type"), form.get("down_payment"), form.get("total_payment"));
  if (dpIssue) return dpIssue.message;
  for (const field of ["annual_room_rent", "total_payment_room", "total_ppn", "admin_fee", "total_payment", "down_payment", "remaining_payment", "estimated_installment_1", "estimated_installment_2", "estimated_installment_3"]) {
    const value = Number(form.get(field) || 0);
    if (!isValidMoney(value)) return "Nominal pembayaran harus berupa angka 0 atau lebih, maksimal 2 desimal, dan dalam batas perhitungan sistem.";
  }
  if (["annual_room_rent", "total_payment_room", "total_payment"].some((key) => Number(form.get(key)) <= 0)) return "Nilai sewa dan total pembayaran harus lebih dari Rp0.";
  if (form.get("payment_type") === "cicilan") {
    if (!isPaymentMoneyEqual(form.get("remaining_payment"), Number(form.get("total_payment")) - Number(form.get("down_payment")))) return "Sisa pembayaran harus sama dengan total pembayaran dikurangi DP.";
    for (let i = 1; i <= 3; i++) {
      const value = Number(form.get(`estimated_installment_${i}`) || 0);
      if ((i <= tenor && value <= 0) || (i > tenor && value !== 0)) return "Jadwal cicilan tidak sesuai tenor yang dipilih.";
    }
  } else if (Number(form.get("down_payment") || 0) || Number(form.get("remaining_payment") || 0) || [1, 2, 3].some((i) => Number(form.get(`estimated_installment_${i}`) || 0))) {
    return "Pembayaran lunas tidak boleh memiliki DP atau jadwal cicilan.";
  }
  return null;
};

export const calculateAllPayments = ({
  room,
  leaseDurationYears = 1,
  paymentType,
  downPayment,
  chooseTenor,
  adminFee = 0,
}) => {
  const durationYears = normalizeLeaseDurationYears(leaseDurationYears);

  const annualRoomRent = roundPaymentMoney(calculateAnnualRoomRent(room));
  const totalSewa = roundDecimal(decimalValue(annualRoomRent).times(durationYears));
  const totalPPN = calculatePpn(totalSewa);
  const totalPayment = roundDecimal(decimalValue(totalSewa).plus(totalPPN).plus(adminFee));

  let remaining = 0;
  let installments = [];

  if (paymentType === "cicilan") {
    const dp = Number(downPayment || 0);
    remaining = roundDecimal(decimalValue(totalPayment).minus(dp));

    const tenor = Number(chooseTenor || 1);

    if (tenor > 0) {
      const per = Math.floor(remaining / tenor);
      const sisa = decimalValue(remaining).minus(decimalValue(per).times(tenor));

      installments = Array(tenor).fill(per);
      installments[tenor - 1] = roundDecimal(sisa.plus(installments[tenor - 1]));
    }
  }

  return {
    annualRoomRent,
    leaseDurationYears: durationYears,
    totalSewa,
    totalPPN,
    totalPayment,
    remaining,
    installments,
  };
};
