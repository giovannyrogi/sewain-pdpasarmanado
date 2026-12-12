import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAppModule } from "./helpers/load-app-module.mjs";

const contract = {
  payment_type: "cicilan", approval_status: "approved", annual_room_rent: 21375000,
  lease_duration_years: 1, total_payment_room: 21375000, total_ppn: 2351250,
  admin_fee: 50000, total_payment: 23776250, down_payment: 4750000,
  remaining_payment: 19026250, current_tenor: 2,
  estimated_installment_1: 9513125, estimated_installment_2: 9513125,
};
const history = [
  { id: 1, amount: 4750000, payment_number: 1, approval_status: "approved" },
  { id: 2, amount: 9500000, payment_number: 2, approval_status: "approved" },
];
const clientFor = (app = contract, payments = history) => ({
  query: async sql => ({ rows: sql.includes("FROM tenant_application") ? [app] : payments }),
});

test("Ronald: actual transfer stays intact, excess 750 is not rent or PPN", async () => {
  const { prepareRoomPayment } = await loadAppModule("app/utils/roomPaymentSettlement.js");
  const value = await prepareRoomPayment(clientFor(), 1, 9527000, 3, null, " Sesuai bukti transfer ");
  assert.equal(value.appliedAmount, 9526250);
  assert.equal(value.difference, 750);
  assert.equal(value.remaining, 0);
  assert.equal(value.differenceReason, "Sesuai bukti transfer");
  assert.equal(Math.round((value.contractAmount + value.ppnAmount) * 100), 952625000);
});

test("excess needs a bounded reason; shortages and invalid cents still reject", async () => {
  const { prepareRoomPayment: prepare } = await loadAppModule("app/utils/roomPaymentSettlement.js");
  for (const reason of [null, " ", "x".repeat(1001), 12]) {
    await assert.rejects(prepare(clientFor(), 1, 9527000, 3, null, reason), /catatan/);
  }
  for (const amount of [9526249.99, 0, -1, NaN, Infinity, 9526250.001, Number.MAX_SAFE_INTEGER]) {
    await assert.rejects(prepare(clientFor(), 1, amount, 3, null, "Uji"));
  }
  const exact = await prepare(clientFor(), 1, 9526250, 3, null, "tidak diperlukan");
  assert.equal(exact.difference, 0);
  assert.equal(exact.differenceReason, null);
  assert.equal(exact.remaining, 0);
});

test("Lunas keeps original contract and PPN; excess is separate from admin", async () => {
  const { prepareRoomPayment } = await loadAppModule("app/utils/roomPaymentSettlement.js");
  const value = await prepareRoomPayment(clientFor({ ...contract, payment_type: "lunas", down_payment: 0, remaining_payment: 0, estimated_installment_1: null, estimated_installment_2: null }, []), 1, 23777000, 1, null, "Pembulatan transfer");
  assert.equal(value.contractAmount, 21375000);
  assert.equal(value.ppnAmount, 2351250);
  assert.equal(value.difference, 750);
  assert.equal(value.contractAmount + value.ppnAmount + 50000 + value.difference, 23777000);
});

test("approval recomputation excludes excess from paid principal and blocks settled contracts", async () => {
  const { prepareRoomPayment: prepare } = await loadAppModule("app/utils/roomPaymentSettlement.js");
  const adjusted = history.map(p => ({ ...p, amount: p.amount + 100, payment_difference: 100 }));
  const value = await prepare(clientFor(contract, adjusted), 1, 9526250, 3);
  assert.equal(value.remaining, 0);
  assert.equal(value.difference, 0);
  await assert.rejects(prepare(clientFor(contract, [{ amount: 23777000, payment_difference: 750, payment_number: 1, approval_status: "approved" }]), 1, 1000, 2, null, "Uji"), /lunas/);
  await assert.rejects(prepare(clientFor(contract, [{ ...history[0], payment_difference: -1 }]), 1, 9526250, 2), /tidak valid/);
  await assert.rejects(prepare(clientFor(contract, [{ ...history[0], approval_status: "proses" }]), 1, 9526250, 2), /verifikasi/);
});

test("document breakdown uses stored excess only and preserves the transfer nominal", async () => {
  const { buildReconciledPaymentBreakdown: build } = await loadAppModule("app/utils/paymentRoundingReconciliation.js");
  const input = { paymentType: "lunas", paymentAmount: 23777000, contractAmount: 21375000, ppnAmount: 2351250, jtuAmount: 50000 };
  assert.equal(build(input).paymentAmount, 23777000);
  assert.equal(build({ ...input, paymentDifference: null }).differenceAmount, 0);
  const actual = build({ ...input, paymentDifference: 750 });
  assert.equal(actual.paymentAmount, 23777000);
  assert.equal(actual.differenceAmount, 750);
  assert.equal(actual.appliedAmount, 23776250);
  const installment = { paymentType: "cicilan", paymentAmount: 1111, contractAmount: 1000, ppnAmount: 110 };
  assert.equal(build(installment).differenceAmount, 0);
  assert.equal(build({ ...installment, paymentDifference: 1 }).differenceAmount, 1);
});

test("approval route recomputes settlement and rejects tampered excess or a non-finance actor", async () => {
  const { prepareRoomPayment } = await loadAppModule("app/utils/roomPaymentSettlement.js");
  const split = await prepareRoomPayment(clientFor(), 1, 9527000, 3, null, "Bukti transfer");
  for (const scenario of ["valid", "wrong-difference", "wrong-components", "wrong-role", "already-approved"]) {
    const writes = [];
    const payment = { id: 10, tenant_application_id: 1, amount: 9527000, payment_number: 3,
      approval_status: scenario === "already-approved" ? "approved" : "proses",
      payment_difference: scenario === "wrong-difference" ? 749 : 750, difference_reason: "Bukti transfer",
      contract_amount: scenario === "wrong-components" ? split.contractAmount + 750 : split.contractAmount,
      ppn_amount: split.ppnAmount };
    const client = { release() {}, async query(sql, values) {
      if (sql.includes("FROM tenant_application")) return {rows:[contract], rowCount:1};
      if (sql.includes("FROM payments") && sql.includes("tenant_application_id = $1")) return {rows:history};
      if (sql.includes("FROM payment_approval")) return {rows:[{id:20, payment_id:10, role_id:8, status:"pending"}],rowCount:1};
      if (sql.includes("FROM payments")) return {rows:[payment],rowCount:1};
      writes.push({sql,values}); return {rows:[{id:20}],rowCount:1};
    }};
    const { PUT } = await loadAppModule("app/api/payment-approval/[id]/route.js", {
      globals: {Response}, mocks: {
        "@/lib/dbConfig": {connect:async()=>client},
        "@/app/utils/auth": {getAuthenticatedUser:async()=>({id:3,role_id:scenario==="wrong-role"?2:8}), unauthorizedResponse:()=>Response.json({}, {status:401})},
        "@/app/utils/notifications": {getPaymentNotificationContext:async()=>null,notifyPaymentDecision:async()=>{}},
      },
    });
    const response = await PUT({json:async()=>({payment_id:10,tenant_application_id:1,status:"approved"})}, {params:Promise.resolve({id:20})});
    assert.equal(response.status, scenario === "valid" ? 200 : scenario === "wrong-role" ? 403 : 409, scenario);
    if (scenario === "valid") {
      assert.ok(writes.some(x=>x.sql.includes("UPDATE payments") && x.values[2]===0));
      assert.ok(writes.some(x=>x.sql.includes("is_fully_paid") && x.values[1]===true));
      assert.ok(writes.some(x=>x.sql==="COMMIT"));
    } else {
      assert.ok(writes.some(x=>x.sql==="ROLLBACK"));
      assert.ok(!writes.some(x=>x.sql.includes("UPDATE")));
    }
  }
});
