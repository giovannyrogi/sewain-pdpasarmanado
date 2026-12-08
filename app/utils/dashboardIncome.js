import dayjs from "dayjs";
import { loadRoomIncomeReport } from "./roomIncomeReport";
import { sumIncomeReportPayments } from "./paymentRoundingReconciliation";

/** Kartu dan grafik memakai transaksi, JTU, selisih, dan pembulatan laporan yang sama. */
export async function loadDashboardIncome(client, { period, year, month }) {
  const start = dayjs(`${year}-${String(period === "month" ? month : 1).padStart(2, "0")}-01`);
  const end = start.endOf(period === "month" ? "month" : "year");
  const report = await loadRoomIncomeReport(client, start.format("YYYY-MM-DD"), end.format("YYYY-MM-DD"));
  const buckets = Array.from({ length: period === "month" ? end.date() : 12 }, () => []);
  for (const payment of report.payments) {
    const date = dayjs(payment.payment_date);
    const index = period === "month" ? date.date() - 1 : date.month();
    buckets[index].push(payment.breakdown);
  }
  return {
    totals: report.totals,
    rows: buckets.map((payments, index) => {
      const date = start.add(index, period === "month" ? "day" : "month");
      const totals = sumIncomeReportPayments(payments);
      return {
        bucket_number: index + 1,
        bucket_date: date.format("YYYY-MM-DD"),
        label: date.format(period === "month" ? "DD" : "MMM"),
        total_receipts: totals.total_with_ppn,
        net_receipts: totals.total_net,
        total_ppn: totals.total_ppn,
        total_pph: totals.total_pph,
      };
    }),
  };
}
