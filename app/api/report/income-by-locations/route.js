import pool from "@/lib/dbConfig";
import moment from "moment";
import { requireAuthenticatedUser } from "@/app/utils/auth";
import { loadRoomIncomeReport } from "@/app/utils/roomIncomeReport";
import { sumIncomeReportPayments } from "@/app/utils/paymentRoundingReconciliation";

export async function GET(request) {
  try {
    const { response } = await requireAuthenticatedUser();
    if (response) return response;
    const url = new URL(request.url);
    const startDate = url.searchParams.get("start_date");
    const endDate = url.searchParams.get("end_date");
    if (!startDate || !endDate) return Response.json({ success: false, message: "Parameter start_date dan end_date wajib dikirim." }, { status: 400 });
    if (![startDate, endDate].every((value) => moment(value, "YYYY-MM-DD", true).isValid())) {
      return Response.json({ success: false, message: "Format tanggal harus YYYY-MM-DD." }, { status: 400 });
    }
    if (moment(startDate).isAfter(endDate)) return Response.json({ success: false, message: "Tanggal mulai tidak boleh melewati tanggal selesai." }, { status: 400 });

    const { payments, totals } = await loadRoomIncomeReport(pool, startDate, endDate);
    const grouped = new Map();
    // Rekap menjumlahkan rincian yang sama dengan laporan penyewa; bukan
    // menghitung ulang PPH dari total lokasi, yang dapat mengubah pembulatan.
    for (const row of payments) {
      const group = grouped.get(row.location_id) || { location_id: row.location_id, location_name: row.location_name, payments: [] };
      group.payments.push(row.breakdown);
      grouped.set(row.location_id, group);
    }
    const data = Array.from(grouped.values()).map((group) => {
      const sum = sumIncomeReportPayments(group.payments);
      // Nama respons dipertahankan agar tabel, Excel dan PDF tidak berubah.
      return {
        location_id: group.location_id, location_name: group.location_name,
        income_contracts: sum.total_contract, JTU: sum.total_JTU,
        income_contract_without_ppn: sum.total_without_ppn, total_ppn: sum.total_ppn,
        other_amount: sum.total_other, income_contract_with_ppn: sum.total_with_ppn,
        total_pph: sum.total_pph, total_without_ppn_pph: sum.total_net,
      };
    }).sort((a, b) => String(a.location_name).localeCompare(String(b.location_name)));
    return Response.json({ success: true, data, totals, period: { start_date: startDate, end_date: endDate } });
  } catch (error) {
    console.error("Error in income-by-location:", error);
    return Response.json({ success: false, message: "Laporan belum dapat dihitung. Periksa rincian pembayaran atau hubungi admin." }, { status: 500 });
  }
}
