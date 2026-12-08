import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import dotenv from "dotenv";
import { loadAppModule } from "./helpers/load-app-module.mjs";

test("dashboard: periode, bucket kosong, JTU, pajak dan selisih mengikuti laporan", async () => {
  const { buildIncomeReportPayment, sumIncomeReportPayments } = await loadAppModule("app/utils/paymentRoundingReconciliation.js");
  const payments = [
    { payment_date: "2024-02-01", payment_amount: 1160750, contract_amount: 1000000, ppn_amount: 110000, admin_fee: 50000, payment_type: "lunas", recognize_jtu: true, payment_difference: 750 },
    { payment_date: "2024-02-29", payment_amount: 1110000, contract_amount: 1000000, ppn_amount: 110000, admin_fee: 50000, payment_type: "cicilan", recognize_jtu: false, payment_difference: 0 },
  ].map(row => ({ ...row, breakdown: buildIncomeReportPayment(row) }));
  const totals = sumIncomeReportPayments(payments.map(row => row.breakdown));
  const ranges = [];
  const { loadDashboardIncome } = await loadAppModule("app/utils/dashboardIncome.js", { mocks: {
    "./roomIncomeReport": { loadRoomIncomeReport: async (_client, start, end) => {
      ranges.push([start, end]);
      return { payments, totals };
    } },
  } });
  const month = await loadDashboardIncome({}, { period: "month", year: 2024, month: 2 });
  assert.equal(month.rows.length, 29);
  assert.deepEqual(ranges[0], ["2024-02-01", "2024-02-29"]);
  assert.equal(month.rows[0].total_receipts, 1160750);
  assert.equal(month.rows[0].net_receipts, 950750);
  assert.equal(month.rows[1].net_receipts, 0);
  assert.equal(month.rows[28].total_receipts, 1110000);
  const year = await loadDashboardIncome({}, { period: "year", year: 2024, month: 12 });
  assert.deepEqual(ranges[1], ["2024-01-01", "2024-12-31"]);
  assert.equal(year.rows.length, 12);
  assert.equal(year.rows[1].total_receipts, totals.total_with_ppn);
  assert.equal(year.rows[1].net_receipts, totals.total_net);
  assert.equal(year.totals.total_other, 750);
});

test("dashboard: pengguna tanpa sesi tidak menjalankan query", async () => {
  const { GET } = await loadAppModule("app/api/dashboard/overview/route.js", { globals: { URL, Response }, mocks: {
    "@/lib/dbConfig": { query: () => assert.fail("Tidak boleh query") },
    "@/app/utils/auth": { requireAuthenticatedUser: async () => ({ response: new Response(null, { status: 401 }) }) },
  } });
  assert.equal((await GET({ url: "http://localhost/api/dashboard/overview" })).status, 401);
});

// Opt-in lokal, seluruh pemeriksaan SQL menggunakan transaksi READ ONLY.
test("dashboard: cocok dengan laporan DB dan skenario kontrak/tagihan SQL", { skip: process.env.SEWAIN_REPORT_DB_TEST !== "1" }, async () => {
  const e = dotenv.parse(await readFile(new URL("../.env.development", import.meta.url)));
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(e.PGHOST));
  const client = new pg.Client({ host: e.PGHOST, port: e.PGPORT, user: e.PGUSER, password: e.PGPASSWORD, database: e.PGDATABASE, connectionTimeoutMillis: 8000 });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout = '30s'");
    let summarySql;
    const source = { query: (sql, values) => {
      if (sql.includes("contract_status AS")) summarySql = sql;
      return client.query(sql, values);
    } };
    const { GET } = await loadAppModule("app/api/dashboard/overview/route.js", { globals: { URL, Response }, mocks: {
      "@/lib/dbConfig": source,
      "@/app/utils/auth": { requireAuthenticatedUser: async () => ({ user: { id: 0, role_id: 8 } }) },
    } });
    const { loadRoomIncomeReport } = await loadAppModule("app/utils/roomIncomeReport.js");
    const { dashboardDueCandidatesSql } = await loadAppModule("app/utils/dashboardQueries.js");
    const cents = value => Math.round(Number(value) * 100);
    let annual;
    for (const month of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      const period = month ? "month" : "year";
      const response = await GET({ url: `http://localhost/api/dashboard/overview?period=${period}&year=2026&month=${month || 1}` });
      assert.equal(response.status, 200);
      const { data } = await response.json();
      const start = `2026-${String(month || 1).padStart(2, "0")}-01`;
      const end = month ? new Date(Date.UTC(2026, month, 0)).toISOString().slice(0, 10) : "2026-12-31";
      const report = await loadRoomIncomeReport(client, start, end);
      assert.deepEqual(data.summary.income, JSON.parse(JSON.stringify(report.totals)));
      for (const [field, total] of [["total_receipts", "total_with_ppn"], ["net_receipts", "total_net"], ["total_ppn", "total_ppn"], ["total_pph", "total_pph"]]) {
        assert.equal(data.incomeChart.reduce((sum, row) => sum + cents(row[field]), 0), cents(report.totals[total]));
      }
      for (const [category, key] of [["overdue", "overdue"], ["dueSoon", "due_soon"]]) {
        const items = data.queues.duePayments.filter(row => row.due_status === category);
        if (items.length) assert.equal(items[0].category_total, data.summary.payments[key]);
        else assert.equal(data.summary.payments[key], 0);
      }
      if (!month) annual = data.summary;
    }
    // CTE menggantikan tabel hanya pada SELECT uji, tanpa mengubah data aplikasi.
    const fixture = `WITH tenant_application AS (
      SELECT id, 'Uji'::text AS document_number, 1 AS current_payment_step,
        1000::numeric AS total_payment, 'cicilan'::text AS payment_type, 1 AS current_tenor,
        CASE WHEN id IN (1,5) THEN CURRENT_DATE + 1 ELSE CURRENT_DATE - 365 END AS start_date,
        CURRENT_DATE + 10 AS end_date, CURRENT_DATE - 1 AS estimated_installment_1_date,
        NULL::date AS estimated_installment_2_date, NULL::date AS estimated_installment_3_date,
        CASE WHEN id = 3 THEN 'proses' ELSE 'approved' END AS approval_status,
        CASE id WHEN 3 THEN 2 WHEN 5 THEN 4 WHEN 7 THEN 6 END AS renewal_of,
        1 AS tenant_identity_id, 1 AS room_id, 1 AS location_id
      FROM generate_series(1,14) id
    ), payments(id,tenant_application_id,payment_number,amount,payment_difference,approval_status) AS (VALUES
      (1,8,1,400::numeric,0::numeric,'approved'),(2,8,2,500,0,'approved'),
      (3,9,1,1000,0,'rejected'),(4,10,1,1000,0,'proses'),
      (5,11,1,1050,50,'approved'),(6,12,1,1000,0,'approved'),(7,13,1,1000,0,'approved')
    ), payment_approval(payment_id,role_id,status) AS (VALUES
      (1,8,'approved'),(2,8,'approved'),(2,8,'approved'),(5,8,'approved'),(7,8,'approved')
    ), tenant_identities(id,full_name) AS (VALUES(1,'Uji')),
    rooms(id,room_number,status) AS (VALUES(1,'1','occupied')),
    locations(id,location_name) AS (VALUES(1,'Uji')),
    tenant_early_terminations(tenant_application_id,approval_status,is_terminated) AS (VALUES(14,'approved',true)),
    contracts(id) AS (VALUES(1)),`;
    const due = await client.query(fixture + ` candidates AS (${dashboardDueCandidatesSql}) SELECT * FROM candidates`);
    const byId = new Map(due.rows.map(row => [row.tenant_application_id, row]));
    assert.equal(byId.get(8).payment_step_label, "Sisa Pelunasan");
    assert.equal(Number(byId.get(8).remaining_payment), 100);
    assert.ok(byId.has(9), "Bukti ditolak tidak menyembunyikan tagihan");
    assert.ok(!byId.has(10), "Menunggu validasi tidak masuk antrean unggah");
    assert.ok(!byId.has(11), "Lunas dengan selisih lebih tidak ditagih lagi");
    assert.ok(byId.has(12), "Belum disetujui keuangan bukan penerimaan sah");
    assert.ok(byId.has(6), "Renewal tidak menghapus utang kontrak lama");
    assert.ok(!byId.has(14), "Terminasi tetap mengikuti pengecualian lama");
    const summary = await client.query(fixture + summarySql.replace(/^\s*WITH\s+/i, ""), [30, 30]);
    assert.equal(summary.rows[0].data.contracts.active, 9);
    assert.equal(summary.rows[0].data.expiringContracts, 9);
    assert.equal(summary.rows[0].data.payments.overdue, due.rows.length);
    const rejectedRenewal = await client.query(
      fixture.replace("WHEN id = 3 THEN 'proses'", "WHEN id = 3 THEN 'rejected'") + summarySql.replace(/^\s*WITH\s+/i, ""), [30, 30]);
    assert.equal(rejectedRenewal.rows[0].data.contracts.active, 9);
    // Tenor dua/tiga memakai tanggal terakhirnya sendiri saat masih ada saldo.
    for (const tenor of [2, 3]) {
      const longer = fixture.replace("1 AS current_tenor", `${tenor} AS current_tenor`)
        .replace("NULL::date AS estimated_installment_2_date", "CURRENT_DATE - 2 AS estimated_installment_2_date")
        .replace("NULL::date AS estimated_installment_3_date", "CURRENT_DATE - 3 AS estimated_installment_3_date")
        .replace("(2,8,2,500,0,'approved')", `(2,8,${tenor + 1},500,0,'approved')`);
      const result = await client.query(longer + ` candidates AS (${dashboardDueCandidatesSql}) SELECT payment_step_label, CURRENT_DATE - due_date AS overdue_days FROM candidates WHERE tenant_application_id=8`);
      assert.equal(result.rows[0].payment_step_label, "Sisa Pelunasan");
      assert.equal(result.rows[0].overdue_days, tenor);
    }
    console.log(JSON.stringify({ periodsChecked: 13, annualIncome: annual.income, paymentQueues: annual.payments }));
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
