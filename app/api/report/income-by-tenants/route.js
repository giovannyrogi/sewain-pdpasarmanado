import pool from "@/lib/dbConfig";
import moment from "moment";
import { requireAuthenticatedUser } from "@/app/utils/auth";
import { formatNumber } from "@/app/utils/formatNumber";
import { loadRoomIncomeReport } from "@/app/utils/roomIncomeReport";

// Pertahankan label tahap lama, termasuk pelunasan lebih awal pada DP/cicilan.
function paymentLabel(row) {
  if (row.payment_type === "lunas") return "LUNAS";
  const number = Number(row.payment_number);
  const label = number === 1 ? "Uang Muka" : number >= 2 && number <= 4 ? `Cicilan ${number - 1}` : "Pelunasan";
  return `${label}${row.remaining_balance != null && Number(row.remaining_balance) === 0 ? " (LUNAS)" : ""}`;
}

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
    // Kontrak respons lama tetap: frontend dan ekspor hanya menerima hasil
    // rumus terpusat, tanpa perubahan urutan, nama, atau jumlah kolom laporan.
    const data = payments.map((row) => ({
      payment_id: row.payment_id,
      payment_date: row.payment_date ? moment(row.payment_date).format("DD-MM-YYYY") : null,
      tenant_application_id: row.tenant_application_id,
      tenant_name: row.tenant_name, room_number: row.room_number,
      masa_berlaku: `${moment(row.start_date).format("DD-MM-YYYY")} s/d ${moment(row.end_date).format("DD-MM-YYYY")}`,
      ukuran_m2: `${formatNumber(row.room_length)} x ${formatNumber(row.room_width)} m²`,
      harga_m2: Number(row.total_payment_room || 0),
      kontrak: row.breakdown.contractAmount, jtu: row.breakdown.jtuAmount,
      total_kontrak_tanpa_ppn: row.breakdown.contractWithoutPpn,
      total_ppn: row.breakdown.ppnAmount, other_amount: row.breakdown.differenceAmount,
      total_plus_ppn: row.breakdown.totalPlusPpn, total_pph: row.breakdown.totalPph,
      total_after_pph_and_no_ppn: row.breakdown.totalNet,
      payment_contract_amount: Number(row.contract_amount || 0),
      payment_ppn_amount: Number(row.ppn_amount || 0),
      payment_number: row.payment_number, remaining_balance: Number(row.remaining_balance || 0),
      payment_type: row.payment_type, keterangan: paymentLabel(row),
    }));
    return Response.json({ success: true, data, totals, period: { start_date: startDate, end_date: endDate } });
  } catch (error) {
    console.error("Error in income-by-tenant:", error);
    return Response.json({ success: false, message: "Laporan belum dapat dihitung. Periksa rincian pembayaran atau hubungi admin." }, { status: 500 });
  }
}
