import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import XLSX from "xlsx-js-style";
import PizZip from "pizzip";
import { jsPDF } from "jspdf";
import axios from "axios";
import postcss from "postcss";
import { loadAppModule } from "./helpers/load-app-module.mjs";

const room = { price_type: "harga_per_meter", room_length: 2.5, room_width: 3.85, price_per_m2: 1250000 };
const cents = value => Math.round(value * 100);

test("rent and installment calculations retain cents across durations and tenors", async () => {
  const { calculateAllPayments, calculateMinimumDownPayment, isContractCalculationConsistent } = await loadAppModule("app/utils/calculateAllPayments.js");
  const { calculateContractAndPPN } = await loadAppModule("app/utils/calculateContractAndPPN.js");
  for (const years of [1, 2, 3, 10]) {
    const base = calculateAllPayments({ room, leaseDurationYears: years, paymentType: "lunas", adminFee: 50000 });
    assert.equal(base.annualRoomRent, 12031250);
    assert.equal(base.totalSewa, 12031250 * years);
    assert.equal(cents(base.totalPayment), cents(base.totalSewa) + cents(base.totalPPN) + 5000000);
    const full = calculateContractAndPPN("lunas", base.totalPayment, base.totalSewa, base.totalPPN);
    assert.equal(cents(full.total) + 5000000, cents(base.totalPayment));
    for (const tenor of [1, 2, 3]) {
      const dp = calculateMinimumDownPayment(base.totalPayment);
      const result = calculateAllPayments({ room, leaseDurationYears: years, paymentType: "cicilan", downPayment: dp, chooseTenor: tenor, adminFee: 50000 });
      assert.equal(result.installments.reduce((total, n) => total + cents(n), cents(dp)), cents(result.totalPayment));
      for (const amount of [dp, ...result.installments]) {
        const split = calculateContractAndPPN("cicilan", amount);
        assert.equal(cents(split.contractAmount) + cents(split.ppnAmount), cents(amount));
      }
      const snapshot = { payment_type: "cicilan", annual_room_rent: result.annualRoomRent, lease_duration_years: years, total_payment_room: result.totalSewa, total_ppn: result.totalPPN, admin_fee: 50000, total_payment: result.totalPayment, down_payment: dp, remaining_payment: result.remaining, current_tenor: tenor, estimated_installment_1: result.installments[0], estimated_installment_2: result.installments[1] ?? 0, estimated_installment_3: result.installments[2] ?? 0 };
      assert.equal(isContractCalculationConsistent(snapshot), true);
      assert.equal(isContractCalculationConsistent({ ...snapshot, total_payment_room: 1000000 }), false);
    }
  }
});

test("payment validation requires an excess reason and rejects short final payment and pending history", async () => {
  const { prepareRoomPayment } = await loadAppModule("app/utils/roomPaymentSettlement.js");
  const app = { payment_type: "cicilan", approval_status: "approved", annual_room_rent: 25000000, lease_duration_years: 1, total_payment_room: 25000000, total_ppn: 2750000, admin_fee: 50000, total_payment: 27800000, down_payment: 11120000, remaining_payment: 16680000, current_tenor: 2, estimated_installment_1: 8340000, estimated_installment_2: 8340000, estimated_installment_3: 0 };
  let payments = [];
  const client = { query: async sql => ({ rows: sql.includes("FROM tenant_application") ? [app] : payments }) };
  assert.equal((await prepareRoomPayment(client, 1, 11120000, 1)).remaining, 16680000);
  assert.equal((await prepareRoomPayment(client, 1, 27800000, 1)).remaining, 0);
  await assert.rejects(prepareRoomPayment(client, 1, 27800001, 1), /catatan/);
  await assert.rejects(prepareRoomPayment(client, 1, 100, 1), /uang muka/);
  payments = [{ amount: 11120000, payment_number: 1, approval_status: "proses" }];
  await assert.rejects(prepareRoomPayment(client, 1, 8340000, 2), /verifikasi/);
  payments = [{ amount: 11120000, payment_number: 1, approval_status: "approved" }, { amount: 8340000, payment_number: 2, approval_status: "approved" }];
  await assert.rejects(prepareRoomPayment(client, 1, 8340000 - 1, 3), /terakhir/);
  assert.equal((await prepareRoomPayment(client, 1, 8340000, 3)).remaining, 0);
});

test("Excel reports retain numeric values, styles, merges and multiple sheets", async () => {
  const outputs = [];
  const mock = { ...XLSX, writeFile: (wb) => outputs.push(XLSX.write(wb, { type: "buffer", bookType: "xlsx" })) };
  const { exportReportToExcel } = await loadAppModule("app/utils/reportExportUtils.js", { mocks: { "xlsx-js-style": mock } });
  const columns = [{ key: "name", header: "Nama" }, { key: "total", header: "Total", type: "currency" }];
  const rows = [{ name: "Uji & Penyewa", total: 13404687.5 }, { name: "=1+1", total: 0 }];
  exportReportToExcel({ title: "Laporan Uji", fileName: "test.xlsx", sheetName: "Data", rows, columns });
  exportReportToExcel({ title: "Laporan Uji", fileName: "test.xlsx", columns, sections: [{ title: "Satu", rows }, { title: "Dua", rows }] });
  for (const buffer of outputs) {
    const zip = new PizZip(buffer);
    const xml = zip.file("xl/worksheets/sheet1.xml").asText();
    assert.match(xml, /13404687.5/);
    assert.match(xml, /mergeCell/);
    assert.doesNotMatch(xml, /<f[ >]/);
    assert.match(zip.file("xl/styles.xml").asText(), /1F2937/);
  }
  assert.ok(new PizZip(outputs[1]).file("xl/worksheets/sheet2.xml"));
});

test("tenant Excel export retains document number and merged title", async () => {
  let output;
  const mock = { ...XLSX, writeFile: wb => { output = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }); } };
  const { exportTenantApplicationsToExcel } = await loadAppModule("app/(protected)/tenant-application/tenantApplicationExport.js", { mocks: { "xlsx-js-style": mock } });
  exportTenantApplicationsToExcel([{ document_number: "TEST/2026", location_name: "Lokasi Uji", total_payment: 13404687.5, payment_type: "cicilan", down_payment: 5361875 }]);
  const xml = new PizZip(output).file("xl/worksheets/sheet1.xml").asText();
  assert.match(xml, /TEST\/2026/);
  assert.match(xml, /A1:J1/);
});

test("PDF export generates a readable PDF container using updated dependencies", async () => {
  const outputs = [];
  function CapturePdf(options) {
    const doc = new jsPDF(options);
    doc.save = () => { outputs.push(Buffer.from(doc.output("arraybuffer"))); return doc; };
    return doc;
  }
  const { exportReportToPDF } = await loadAppModule("app/utils/reportExportUtils.js", { mocks: { jspdf: CapturePdf } });
  await exportReportToPDF({ title: "Laporan Uji", fileName: "test.pdf", rows: [{ name: "Penyewa Uji", amount: 13404687.5 }], columns: [{ key: "name", header: "Nama" }, { key: "amount", header: "Total", type: "currency" }] });
  assert.equal(outputs[0].subarray(0, 5).toString(), "%PDF-");
  assert.match(outputs[0].toString("latin1"), /Laporan Uji/);
  assert.match(outputs[0].toString("latin1"), /%%EOF/);
});

test("DOCX contract renders the actual template without external calls", async () => {
  let output;
  const template = await readFile(new URL("../public/documents/contract-template.docx", import.meta.url));
  const { generateContractDocument } = await loadAppModule("app/(protected)/contracts/contractDocumentGenerator.js", {
    mocks: { "file-saver": { saveAs: blob => { output = blob; } } },
    globals: { fetch: async url => { assert.equal(url, "/documents/contract-template.docx"); return { blob: async () => new Blob([template]) }; } },
  });
  await generateContractDocument({ tenant_identities: { full_name: "Penyewa Uji" }, contracts: { contract_number: "TEST/2026", contract_date: "2026-01-01" }, tenant_application: { total_payment_room: 12031250, total_ppn: 1323437.5, admin_fee: 50000, lease_duration_years: 1 }, rooms: { room_number: "34" }, locations: { location_name: "Pasar Uji" } });
  const xml = new PizZip(await output.arrayBuffer()).file("word/document.xml").asText();
  assert.match(xml, /PENYEWA UJI/);
  assert.match(xml, /12.031.250/);
});

test("Axios serializes internal API requests without a network connection", async () => {
  const response = await axios.post("/api/test", { amount: 13404687.5 }, { adapter: async config => {
    assert.equal(config.url, "/api/test");
    assert.equal(JSON.parse(config.data).amount, 13404687.5);
    return { data: { ok: true }, status: 200, statusText: "OK", headers: {}, config };
  } });
  assert.equal(response.data.ok, true);
});

test("PostCSS patch preserves ordinary stylesheet processing", async () => {
  const css = ".card { color: red; } @media print { .card { width: 86mm; } }";
  const result = await postcss([]).process(css, { from: undefined });
  assert.equal(result.css, css);
});
