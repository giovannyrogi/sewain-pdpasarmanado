import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAppModule } from "./helpers/load-app-module.mjs";

const sample = {
  payment_id: 1, tenant_application_id: 1, payment_type: "cicilan",
  payment_amount: "1110750.00", contract_amount: "1000000.00", ppn_amount: "110000.00",
  admin_fee: "50000.00", payment_difference: "750.00", remaining_balance: "0.00",
  recognize_jtu: true, payment_number: 3, payment_date: "2026-02-01",
  start_date: "2026-01-01", end_date: "2026-12-31", room_number: "1",
  room_length: 3, room_width: 3, total_payment_room: 10000000,
  tenant_name: "Penyewa Uji", location_id: 1, location_name: "Lokasi Uji",
};
const cents = (value) => Math.round(Number(value) * 100);
const normal = (value) => JSON.parse(JSON.stringify(value));

test("laporan memisahkan JTU sekali; lainnya masuk kedua total tanpa mengubah PPN/PPH", async () => {
  const { buildIncomeReportPayment: build } = await loadAppModule("app/utils/paymentRoundingReconciliation.js");
  const final = build(sample);
  assert.deepEqual(normal(final), {paymentAmount:1110750,contractAmount:950000,jtuAmount:50000,
    contractWithoutPpn:1000000,ppnAmount:110000,differenceAmount:750,totalPlusPpn:1110750,totalPph:95000,totalNet:905750});
  const dp = build({...sample,recognize_jtu:false,remaining_balance:3000000,payment_amount:1110000,payment_difference:0});
  assert.equal(dp.contractAmount,1000000);
  assert.equal(dp.jtuAmount,0);
  assert.equal(dp.totalPph,100000);
  // Lunas sudah menyimpan kontrak tanpa admin; jangan dikurangi kedua kalinya.
  const lunas = build({...sample,payment_type:"lunas",contract_amount:950000});
  assert.deepEqual(normal(lunas),normal(final));
});

test("laporan membaca NULL sebagai nol tanpa membuat selisih otomatis", async () => {
  const { buildIncomeReportPayment: build } = await loadAppModule("app/utils/paymentRoundingReconciliation.js");
  for (const payment_type of ["lunas","cicilan"]) {
    const input = {...sample,payment_type,contract_amount:payment_type==="lunas"?950000:1000000};
    assert.throws(()=>build({...input,payment_difference:null}),/tidak cocok/);
    assert.throws(()=>build({...input,payment_difference:null,payment_amount:1109999.99}),/tidak cocok/);
    assert.equal(build({...input,payment_difference:null,payment_amount:1110000}).differenceAmount,0);
    assert.equal(build({...input,payment_difference:0,payment_amount:1110000}).differenceAmount,0);
    assert.throws(()=>build({...input,payment_difference:0}),/tidak cocok/);
    assert.throws(()=>build({...input,payment_difference:751}),/tidak cocok/);
    assert.throws(()=>build({...input,payment_difference:-1}),/tidak cocok/);
    assert.throws(()=>build({...input,ppn_amount:null}),/tidak valid/);
  }
});

test("rekap Decimal sama dengan jumlah sen setiap transaksi dan PPH tidak dihitung ulang", async () => {
  const {buildIncomeReportPayment:build,sumIncomeReportPayments:sum} = await loadAppModule("app/utils/paymentRoundingReconciliation.js");
  const rows = Array.from({length:3000},(_,i)=>build({...sample,recognize_jtu:false,
    contract_amount:(i%100+1)/100,ppn_amount:0,payment_amount:(i%100+1)/100,payment_difference:0}));
  const total = sum(rows);
  assert.equal(cents(total.total_with_ppn),rows.reduce((n,r)=>n+cents(r.paymentAmount),0));
  assert.equal(cents(total.total_pph),rows.reduce((n,r)=>n+cents(r.totalPph),0));
  assert.equal(cents(total.total_net),cents(total.total_with_ppn)-cents(total.total_ppn)-cents(total.total_pph));
  assert.ok(Object.values(sum([])).every(value=>value===0));
});

test("kedua API mempertahankan kolom lama dan memakai jumlah rincian yang sama", async () => {
  const rows = [sample, {...sample,payment_id:2,tenant_application_id:2,location_id:2,location_name:"Lokasi Kedua",payment_type:"lunas",contract_amount:950000}];
  const mocks = {
    "@/lib/dbConfig": {query:async(sql,values)=>{
      assert.match(sql,/EXISTS/);assert.match(sql,/DISTINCT ON/);
      assert.deepEqual(Array.from(values),["2026-01-01","2026-12-31"]);
      return {rows};
    }},
    "@/app/utils/auth": {requireAuthenticatedUser:async()=>({})},
  };
  const outputs=[];
  for (const name of ["income-by-tenants","income-by-locations"]) {
    const {GET} = await loadAppModule(`app/api/report/${name}/route.js`,{mocks,globals:{URL,Response}});
    const response=await GET({url:"http://localhost/api/report?start_date=2026-01-01&end_date=2026-12-31"});
    assert.equal(response.status,200); outputs.push(await response.json());
  }
  assert.deepEqual(outputs[0].totals,outputs[1].totals);
  assert.deepEqual(Object.keys(outputs[0].data[0]),["payment_id","payment_date","tenant_application_id","tenant_name","room_number","masa_berlaku","ukuran_m2","harga_m2","kontrak","jtu","total_kontrak_tanpa_ppn","total_ppn","other_amount","total_plus_ppn","total_pph","total_after_pph_and_no_ppn","payment_contract_amount","payment_ppn_amount","payment_number","remaining_balance","payment_type","keterangan"]);
  assert.deepEqual(Object.keys(outputs[1].data[0]),["location_id","location_name","income_contracts","JTU","income_contract_without_ppn","total_ppn","other_amount","income_contract_with_ppn","total_pph","total_without_ppn_pph"]);
  assert.equal(outputs[0].totals.total_other,1500);
  assert.equal(outputs[0].totals.total_with_ppn,2221500);
});

test("API menolak tanggal tidak valid dan pengguna tanpa sesi sebelum query database", async () => {
  for (const name of ["income-by-tenants","income-by-locations"]) {
    let unauthorized=false;
    const {GET}=await loadAppModule(`app/api/report/${name}/route.js`,{globals:{URL,Response},mocks:{
      "@/lib/dbConfig":{query:async()=>assert.fail("Database tidak boleh dipanggil")},
      "@/app/utils/auth":{requireAuthenticatedUser:async()=>unauthorized?{response:Response.json({}, {status:401})}:{}},
    }});
    for(const params of ["", "?start_date=2026-02-30&end_date=2026-12-31", "?start_date=2026-12-31&end_date=2026-01-01"]) {
      assert.equal((await GET({url:`http://localhost/${params}`})).status,400);
    }
    unauthorized=true;
    assert.equal((await GET({url:"http://localhost/"})).status,401);
  }
});
