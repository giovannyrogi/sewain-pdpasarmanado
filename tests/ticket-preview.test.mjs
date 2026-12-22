import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAppModule } from "./helpers/load-app-module.mjs";

test("pratinjau memeriksa logo dan rentang secara baca saja", async () => {
  const queries = [];
  let occupied = true;
  let logoInvalid = false;
  const { POST } = await loadAppModule("app/api/ticket-issues/route.js", {
    globals: { Request, Response, URL },
    mocks: {
      "@/lib/dbConfig": {
        async query(sql, params) {
          queries.push(params);
          assert.match(sql, /SELECT 1 FROM ticket_issues/);
          assert.match(sql, /int4range\(\$2, \$3, '\[\]'\)/);
          return { rows: occupied ? [{ exists: 1 }] : [] };
        },
      },
      "@/app/utils/auth": { requireRole: async () => ({ user: { id: 1 }, response: null }) },
      "@/app/utils/ticketAccess": { TICKET_ROLES: [1] },
      "./logoFiles": {
        prepareTicketLogos: async () => ({ errors: logoInvalid ? { leftLogo: "Logo rusak." } : {} }),
        cleanupTicketLogos() {},
        loadTicketIssueLogos() {},
        ticketLogoDataUrls() {},
        ticketLogoFolder() {},
        ticketLogoPaths() {},
        writeTicketLogos() { assert.fail("Preview must never write files"); },
      },
    },
  });
  const form = { template_key: "market-classic", template_version: 1, series: " k ",
    first_number: 1, last_number: 1, digits: 6,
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
  assert.equal((await duplicate.json()).message, "Rentang nomor Seri K sudah digunakan.");
  occupied = false;
  assert.equal((await preview()).status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(queries)), [["K", 1, 1], ["K", 1, 1]]);
});
