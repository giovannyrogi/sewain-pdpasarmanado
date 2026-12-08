import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import dotenv from "dotenv";
import { loadAppModule } from "./helpers/load-app-module.mjs";

// Opt-in: database development lokal saja, satu snapshot read-only, tanpa INSERT/UPDATE.
test("rekonsiliasi laporan dengan transaksi asli database development", {skip:process.env.SEWAIN_REPORT_DB_TEST!=="1"}, async () => {
  const e=dotenv.parse(await readFile(new URL("../.env.development",import.meta.url)));
  assert.ok(["localhost","127.0.0.1","::1"].includes(e.PGHOST),"Hanya database development lokal");
  const client=new pg.Client({host:e.PGHOST,port:e.PGPORT,user:e.PGUSER,password:e.PGPASSWORD,database:e.PGDATABASE,connectionTimeoutMillis:8000});
  const cents=value=>Math.round(Number(value)*100);
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout = '30s'");
    const mocks={"@/lib/dbConfig":client,"@/app/utils/auth":{requireAuthenticatedUser:async()=>({})}};
    const tenant=await loadAppModule("app/api/report/income-by-tenants/route.js",{mocks,globals:{URL,Response}});
    const location=await loadAppModule("app/api/report/income-by-locations/route.js",{mocks,globals:{URL,Response}});
    const source=await client.query(`SELECT p.id,p.tenant_application_id,p.amount,p.ppn_amount,p.contract_amount,
      p.remaining_balance,p.payment_difference,p.payment_date::text,ta.location_id,ta.payment_type,
      ta.admin_fee,ta.is_fully_paid,ta.total_payment FROM payments p JOIN tenant_application ta ON ta.id=p.tenant_application_id
      WHERE p.approval_status='approved' AND EXISTS(SELECT 1 FROM payment_approval pa
        WHERE pa.payment_id=p.id AND pa.role_id=8 AND pa.status='approved') ORDER BY p.id`);
    const months=[...new Set(source.rows.map(row=>row.payment_date.slice(0,7)))];
    // Seluruh periode, setiap bulan yang memiliki transaksi, dan periode kosong.
    const ranges=[["1900-01-01","9999-12-31"],["1800-01-01","1800-01-31"],...months.map(m=>[`${m}-01`,new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5,7)),0)).toISOString().slice(0,10)])];
    let fullReport;
    for(const [start,end] of ranges) {
      const request={url:`http://localhost/api/report?start_date=${start}&end_date=${end}`};
      const tr=await tenant.GET(request),lr=await location.GET(request);
      assert.equal(tr.status,200);assert.equal(lr.status,200);
      const t=await tr.json(),l=await lr.json();
      const expected=source.rows.filter(row=>row.payment_date>=start && row.payment_date<=end);
      assert.equal(t.data.length,expected.length);
      assert.deepEqual(t.totals,l.totals);
      assert.equal(cents(t.totals.total_with_ppn),expected.reduce((n,r)=>n+cents(r.amount),0));
      assert.equal(cents(t.totals.total_ppn),expected.reduce((n,r)=>n+cents(r.ppn_amount),0));
      for(const row of t.data) {
        const actual=expected.find(p=>p.id===row.payment_id);
        assert.ok(actual);
        assert.equal(cents(row.total_plus_ppn),cents(actual.amount));
        assert.equal(cents(row.kontrak),cents(actual.contract_amount)-(actual.payment_type==="cicilan"?cents(row.jtu):0));
        assert.ok(row.jtu===0 || cents(row.jtu)===cents(actual.admin_fee));
        if(row.jtu!==0) assert.ok(actual.payment_type==="lunas" || Number(actual.remaining_balance)===0);
        if(actual.payment_difference!==null) assert.equal(cents(row.other_amount),cents(actual.payment_difference));
        assert.equal(cents(row.total_after_pph_and_no_ppn),cents(actual.amount)-cents(actual.ppn_amount)-cents(row.total_pph));
      }
      const pairs=[["kontrak","income_contracts"],["jtu","JTU"],["total_kontrak_tanpa_ppn","income_contract_without_ppn"],["total_ppn","total_ppn"],["other_amount","other_amount"],["total_plus_ppn","income_contract_with_ppn"],["total_pph","total_pph"],["total_after_pph_and_no_ppn","total_without_ppn_pph"]];
      for(const loc of l.data) {
        const ids=new Set(expected.filter(r=>r.location_id===loc.location_id).map(r=>r.id));
        for(const [detail,summary] of pairs) assert.equal(cents(loc[summary]),t.data.filter(r=>ids.has(r.payment_id)).reduce((n,r)=>n+cents(r[detail]),0));
      }
      if(start==="1900-01-01") fullReport={t,l};
    }
    // JTU maksimal sekali per permohonan pada keseluruhan rentang.
    for(const id of new Set(source.rows.map(r=>r.tenant_application_id))) {
      const rows=source.rows.filter(r=>r.tenant_application_id===id);
      const recognizes=rows.some(r=>r.payment_type==="lunas" || Number(r.remaining_balance)===0);
      const total=fullReport.t.data.filter(r=>r.tenant_application_id===id).reduce((n,r)=>n+cents(r.jtu),0);
      assert.equal(total,recognizes?cents(rows[0].admin_fee):0);
    }
    // Audit tambahan tidak mengubah kontrak lama: laporan harus tetap menunjukkan
    // uang sebenarnya, sekalipun status lunas pada data historis perlu ditinjau.
    const fullyPaidIds=[...new Set(source.rows.filter(r=>r.is_fully_paid).map(r=>r.tenant_application_id))];
    const balanceFindings=fullyPaidIds.flatMap(id=>{
      const rows=source.rows.filter(r=>r.tenant_application_id===id);
      const paid=rows.reduce((n,r)=>n+cents(r.amount)-cents(r.payment_difference??0),0);
      const remaining=cents(rows[0].total_payment)-paid;
      return remaining===0?[]:[{applicationId:id,remaining:remaining/100}];
    });
    console.log(JSON.stringify({approvedPayments:source.rows.length,fullyPaidApplications:fullyPaidIds.length,
      fullyPaidBalanceFindings:balanceFindings,locations:fullReport.l.data.length,periodsChecked:ranges.length,totals:fullReport.t.totals}));
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});

test("query PostgreSQL mengakui JTU lintas periode sekali dan mengecualikan pembayaran belum sah", {skip:process.env.SEWAIN_REPORT_DB_TEST!=="1"}, async () => {
  const e=dotenv.parse(await readFile(new URL("../.env.development",import.meta.url)));
  assert.ok(["localhost","127.0.0.1","::1"].includes(e.PGHOST));
  const client=new pg.Client({host:e.PGHOST,port:e.PGPORT,user:e.PGUSER,password:e.PGPASSWORD,database:e.PGDATABASE,connectionTimeoutMillis:8000});
  await client.connect();
  try {
    await client.query("BEGIN READ ONLY");
    // CTE fixture menggantikan sumber tabel hanya dalam SELECT ini. Tidak ada
    // tabel/file uji yang dibuat dan tidak ada transaksi asli yang diubah.
    const fixture=`WITH
      payments(id,tenant_application_id,payment_date,payment_number,amount,contract_amount,ppn_amount,remaining_balance,payment_difference,approval_status) AS (VALUES
        (1,1,DATE '2025-12-01',1,1110000::numeric,1000000::numeric,110000::numeric,1110000::numeric,NULL::numeric,'approved'),
        (2,1,DATE '2026-01-01',2,1110500,1000000,110000,0,500,'approved'),
        (3,1,DATE '2026-02-01',3,1000,900,100,0,NULL,'approved'),
        (4,2,DATE '2026-02-01',1,1160750,1000000,110000,0,750,'approved'),
        (5,3,DATE '2026-02-01',1,1160000,1000000,110000,0,0,'proses'),
        (6,4,DATE '2026-02-01',1,1160000,1000000,110000,0,0,'approved'),
        (7,5,DATE '2026-02-01',1,1160000,1000000,110000,0,0,'rejected'),
        (8,6,DATE '2026-02-01',1,1160000,1000000,110000,0,0,'approved'),
        (9,7,DATE '2026-03-01',1,1110000,1000000,110000,0,0,'approved')),
      payment_approval(payment_id,role_id,status) AS (VALUES
        (1,8,'approved'),(2,8,'approved'),(2,8,'approved'),(3,8,'approved'),(4,8,'approved'),
        (5,8,'pending'),(7,8,'approved'),(8,2,'approved'),(9,8,'approved')),
      tenant_application(id,payment_type,admin_fee,total_payment_room,start_date,end_date,tenant_identity_id,room_id,location_id) AS (VALUES
        (1,'cicilan',50000::numeric,2000000::numeric,DATE '2026-01-01',DATE '2026-12-31',1,1,1),
        (2,'lunas',50000,1000000,DATE '2026-01-01',DATE '2026-12-31',1,1,2),
        (3,'lunas',50000,1000000,DATE '2026-01-01',DATE '2026-12-31',1,1,2),
        (4,'lunas',50000,1000000,DATE '2026-01-01',DATE '2026-12-31',1,1,2),
        (5,'lunas',50000,1000000,DATE '2026-01-01',DATE '2026-12-31',1,1,2),
        (6,'lunas',50000,1000000,DATE '2026-01-01',DATE '2026-12-31',1,1,2),
        (7,'cicilan',50000,1000000,DATE '2026-01-01',DATE '2026-12-31',1,1,2)),
      tenant_identities(id,full_name) AS (VALUES(1,'Penyewa Uji')),
      rooms(id,room_number,room_length,room_width) AS (VALUES(1,'1',3,3)),
      locations(id,location_name) AS (VALUES(1,'Lokasi A'),(2,'Lokasi B')),`;
    const {loadRoomIncomeReport}=await loadAppModule("app/utils/roomIncomeReport.js");
    const source={query:(sql,values)=>client.query(fixture+sql.replace(/^\s*WITH\s+/i,""),values)};
    const all=await loadRoomIncomeReport(source,"2025-01-01","2026-12-31");
    assert.deepEqual(Array.from(all.payments,p=>p.payment_id),[1,2,3,4,9]);
    assert.equal(all.totals.total_JTU,150000);
    assert.equal(all.totals.total_other,1250);
    assert.equal(all.totals.total_with_ppn,4492250);
    const feb=await loadRoomIncomeReport(source,"2026-02-01","2026-02-28");
    assert.equal(feb.totals.total_JTU,50000);
    assert.equal(feb.payments.find(p=>p.payment_id===3).breakdown.jtuAmount,0);
    const march=await loadRoomIncomeReport(source,"2026-03-01","2026-03-31");
    assert.equal(march.payments[0].payment_number,1);
    assert.equal(march.totals.total_JTU,50000);
    assert.equal(march.payments[0].breakdown.contractAmount,950000);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
