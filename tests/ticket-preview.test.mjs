import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAppModule } from "./helpers/load-app-module.mjs";

test("pemeriksaan langsung membaca satu field atau rentang tanpa membuat penerbitan", async () => {
  const queries = [];
  const { GET } = await loadAppModule("app/api/ticket-issues/route.js", {
    globals: { Request, Response, URL, process },
    mocks: {
      "@/lib/dbConfig": { async query(sql, [series, first, last]) {
        assert.match(sql, /^SELECT greatest/);
        queries.push([series, first, last]);
        const lo = Math.max(first, 1);
        const hi = Math.min(last, 5);
        return { rows: lo <= hi ? [{ first_used: lo, last_used: hi }] : [] };
      } },
      "@/app/utils/auth": { requireRole: async () => ({ user: { id: 1 } }) },
    },
  });
  const get = (query) => GET(new Request("http://localhost/api/ticket-issues?series=k&" + query));
  const first = await get("first_number=5");
  assert.equal(first.headers.get("cache-control"), "no-store");
  assert.deepEqual((await first.json()).data.errors, { first_number: "Nomor 5 pada seri K sudah dipakai." });
  assert.deepEqual((await (await get("last_number=5")).json()).data.errors, { last_number: "Nomor 5 pada seri K sudah dipakai." });
  assert.deepEqual((await (await get("first_number=1&last_number=7")).json()).data.errors, { first_number: "Nomor 1–5 pada seri K sudah dipakai." });
  assert.deepEqual((await (await get("first_number=6&last_number=7")).json()).data.errors, {});
  for (const query of ["first_number=0", "last_number=1000000000", "first_number=7&last_number=1", "first_number=1&last_number=1001"]) {
    assert.equal((await get(query)).status, 400);
  }
  assert.deepEqual(queries, [["K", 5, 5], ["K", 5, 5], ["K", 1, 7], ["K", 6, 7]]);
});

test("pratinjau memeriksa logo dan rentang secara baca saja", async () => {
  const queries = [];
  let overlaps = [{ first_used: 1, last_used: 5 }];
  let logoInvalid = false;
  const { POST } = await loadAppModule("app/api/ticket-issues/route.js", {
    globals: { Request, Response, URL },
    mocks: {
      "@/lib/dbConfig": {
        async query(sql, params) {
          queries.push(params);
          assert.match(sql, /greatest\(first_number, \$2\).*least\(last_number, \$3\)/);
          assert.match(sql, /int4range\(\$2, \$3, '\[\]'\)/);
          return { rows: overlaps };
        },
      },
      "@/app/utils/auth": { requireRole: async () => ({ user: { id: 1 }, response: null }) },
      "@/app/utils/ticketAccess": { TICKET_ROLES: [1] },
      "./logoFiles": {
        prepareTicketLogos: async () => ({ errors: logoInvalid ? { leftLogo: "Logo rusak." } : {} }),
        cleanupTicketLogos() {},
        deleteStoredTicketLogos() {},
        loadTicketIssueLogos() {},
        ticketLogoDataUrls() {},
        ticketLogoFolder() {},
        ticketLogoPaths() {},
        writeTicketLogos() { assert.fail("Preview must never write files"); },
      },
    },
  });
  const form = { template_key: "market-classic", template_version: 1, series: " k ",
    first_number: 1, last_number: 7, digits: 6,
    content: { headers: ["Perumda"], title: "Karcis", description: "Iuran", amount: 1000 } };
  const preview = (data = form) => POST(new Request("http://localhost/api/ticket-issues?preview=1", {
    method: "POST", body: JSON.stringify(data),
  }));
  assert.equal((await preview({ ...form, last_number: 0 })).status, 422);
  logoInvalid = true;
  const invalidLogo = await preview();
  assert.equal(invalidLogo.status, 422);
  assert.equal((await invalidLogo.json()).errors.leftLogo, "Logo rusak.");
  assert.equal(queries.length, 0);
  logoInvalid = false;
  const duplicate = await preview();
  assert.equal(duplicate.status, 409);
  const conflict = await duplicate.json();
  assert.equal(conflict.message, "Nomor 1–5 pada seri K sudah dipakai.");
  assert.deepEqual(conflict.errors, { first_number: conflict.message });
  overlaps = [{ first_used: 5, last_used: 5 }];
  const endsInConflict = await (await preview({ ...form, first_number: 3, last_number: 5 })).json();
  assert.deepEqual(endsInConflict.errors, { last_number: "Nomor 5 pada seri K sudah dipakai." });
  const middleConflict = await (await preview({ ...form, first_number: 3 })).json();
  assert.deepEqual(middleConflict.errors, { last_number: "Nomor 5 pada seri K sudah dipakai." });
  overlaps = [{ first_used: 1, last_used: 5 }, { first_used: 7, last_used: 7 }];
  const both = await (await preview()).json();
  assert.deepEqual(both.errors, {
    first_number: "Nomor 1–5, 7 pada seri K sudah dipakai.",
    last_number: "Nomor akhir 7 juga sudah dipakai pada seri K.",
  });
  overlaps = [];
  assert.equal((await preview()).status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(queries)), [["K", 1, 7], ["K", 3, 5], ["K", 3, 7], ["K", 1, 7], ["K", 1, 7]]);
});

test("benturan saat simpan memakai nomor yang bentrok dan field yang tepat", async () => {
  let rolledBack = false;
  let released = false;
  const { POST } = await loadAppModule("app/api/ticket-issues/route.js", {
    globals: { Request, Response, URL },
    mocks: {
      "@/lib/dbConfig": {
        async connect() {
          return {
            async query(sql) {
              if (sql.includes("nextval")) return { rows: [{ id: 1 }] };
              if (sql.includes("INSERT INTO ticket_issues")) throw Object.assign(new Error(), { code: "23P01" });
              if (sql === "ROLLBACK") rolledBack = true;
            },
            release() { released = true; },
          };
        },
        async query(sql) {
          assert.ok(rolledBack && released);
          return { rows: sql.includes("greatest") ? [{ first_used: 1, last_used: 5 }] : [] };
        },
      },
      "@/app/utils/auth": { requireRole: async () => ({ user: { id: 1, full_name: "Petugas" } }) },
      "./logoFiles": {
        prepareTicketLogos: async () => ({ errors: {}, logos: {} }),
        cleanupTicketLogos: async () => {},
        deleteStoredTicketLogos() {},
        loadTicketIssueLogos() {},
        ticketLogoDataUrls: () => ({}),
        ticketLogoFolder: () => "fixture",
        ticketLogoPaths: () => ({}),
        writeTicketLogos() { assert.fail("Benturan tidak boleh menulis file"); },
      },
    },
  });
  const res = await POST(new Request("http://localhost/api/ticket-issues", {
    method: "POST",
    body: JSON.stringify({ template_key: "market-classic", template_version: 1, series: "K",
      first_number: 1, last_number: 7, digits: 6, request_id: "f44762b0-3646-45c7-8f2d-dcaa0488474a",
      content: { headers: ["Perumda"], title: "Karcis", description: "Iuran", amount: 1000 } }),
  }));
  assert.equal(res.status, 409);
  assert.deepEqual((await res.json()).errors, { first_number: "Nomor 1–5 pada seri K sudah dipakai." });
});

test("penomoran menghapus nol depan di form dan rentang inklusif divalidasi di server", async () => {
  const { normalizeTicketNumberInput, validateTicketIssue } = await loadAppModule("app/utils/ticketIssue.js");
  assert.equal(normalizeTicketNumberInput("000"), "");
  assert.equal(normalizeTicketNumberInput("000105"), "105");
  assert.equal(normalizeTicketNumberInput("10"), "10");
  const base = { template_key: "market-classic", template_version: 1, series: "K", digits: 6,
    first_number: 6, last_number: 6, content: { headers: ["Perumda"], title: "Karcis", description: "Iuran", amount: 0 } };
  assert.equal(Object.keys(validateTicketIssue(base).errors).length, 0);
  assert.equal(Object.keys(validateTicketIssue({ ...base, last_number: 1005 }).errors).length, 0);
  assert.match(validateTicketIssue({ ...base, last_number: 1006 }).errors.last_number, /1000 karcis/);
  assert.match(validateTicketIssue({ ...base, last_number: 5 }).errors.last_number, /lebih kecil/);
  assert.match(validateTicketIssue({ ...base, first_number: 0 }).errors.first_number, /Gunakan angka/);
  assert.match(validateTicketIssue({ ...base, first_number: "" }).errors.first_number, /Isi nomor awal/);
  assert.match(validateTicketIssue({ ...base, last_number: "" }).errors.last_number, /Isi nomor akhir/);
  assert.match(validateTicketIssue({ ...base, last_number: 1000000000 }).errors.last_number, /Gunakan angka/);
  assert.match(validateTicketIssue({ ...base, digits: 1, last_number: 10 }).errors.digits, /minimal 2 digit/);
});
