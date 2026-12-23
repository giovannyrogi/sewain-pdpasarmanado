import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAppModule } from "./helpers/load-app-module.mjs";

const content = { headers: ["Perumda"], title: "Karcis", description: "Iuran", amount: 1000 };
const issue = {
  id: "42", revision: 2, issued_by: 7, template_key: "market-classic",
  template_version: 1, series: "K", first_number: 1, last_number: 5, digits: 6,
  content: { ...content, description: "Salah isi", leftLogo: "/old.png" },
};
const options = (pool, user, logos = {}) => ({
  globals: { Request, Response, URL },
  mocks: {
    "@/lib/dbConfig": pool,
    "@/app/utils/auth": { requireRole: async (roles) => roles.includes(Number(user.role_id))
      ? { user } : { response: new Response(null, { status: 403 }) } },
    "./logoFiles": {
      prepareTicketLogos: async () => ({ logos: {}, errors: {} }),
      cleanupTicketLogos: async () => {},
      deleteStoredTicketLogos: async () => {},
      loadTicketIssueLogos: async (row) => row,
      ticketLogoDataUrls: () => ({}),
      ticketLogoFolder: (_, id, revisionId) => `issue-${id}-correction-${revisionId}`,
      ticketLogoPaths: (folder) => ({ leftLogo: `/${folder}/logo.png` }),
      writeTicketLogos: async () => {},
      ...logos,
    },
  },
});

test("informasi seri memakai nomor tertinggi; seri baru, penuh, dan invalid ditangani", async () => {
  let highest = 5;
  let calls = 0;
  const { GET } = await loadAppModule("app/api/ticket-issues/route.js", options({
    async query(sql, values) {
      calls++;
      assert.match(sql, /max\(last_number\).*WHERE series = \$1/);
      assert.equal(values[0], "K");
      return { rows: [{ highest_number: highest }] };
    },
  }, { id: 7, role_id: 2 }));
  const get = (v) => GET(new Request(`http://localhost/api/ticket-issues?series=${v}`));
  assert.deepEqual((await (await get("%20k%20")).json()).data, { series: "K", highest_number: 5, next_number: 6 });
  highest = null;
  assert.equal((await (await get("K")).json()).data.next_number, 1);
  highest = 999999999;
  assert.equal((await (await get("K")).json()).data.next_number, null);
  assert.equal((await get("K9")).status, 400);
  assert.equal(calls, 3);
});

test("detail cetak ulang membaca isi terbaru dan hanya mengizinkan edit penerbit atau Superadmin", async () => {
  let user = { id: 8, role_id: 2 };
  const route = await loadAppModule("app/api/ticket-issues/route.js", {
    ...options({ async query() { return { rows: [{ ...issue, content }] }; } }, user),
    globals: { Request, Response, URL },
  });
  const get = async () => (await (await route.GET(new Request("http://localhost/api/ticket-issues?id=42"))).json()).data;
  assert.equal((await get()).can_edit, false);
  assert.equal((await get()).can_delete, false);
  user.id = 7;
  assert.equal((await get()).can_edit, true);
  user.id = 8;
  user.role_id = 1;
  const admin = await get();
  assert.equal(admin.can_edit, true);
  assert.equal(admin.can_delete, true);
  assert.equal(admin.content.description, "Iuran");
  assert.equal("issued_by" in admin, false);
});

test("hapus penerbitan khusus Superadmin dan hanya membersihkan logo setelah commit", async () => {
  for (const scenario of ["forbidden", "missing", "success", "disk"]) {
    const statements = [];
    const previous = { leftLogo: "/old.png" };
    const { DELETE } = await loadAppModule("app/api/ticket-issues/route.js", options({
      async connect() {
        return {
          async query(sql, params) {
            statements.push(sql);
            if (params) assert.equal(params[0], "42");
            if (sql.includes("FOR UPDATE")) return { rows: scenario === "missing" ? [] : [issue] };
            if (sql.includes("RETURNING")) return { rows: [{ previous_content: previous, corrected_content: issue.content }] };
            return { rows: [] };
          },
          release() {},
        };
      },
    }, { id: 7, role_id: scenario === "forbidden" ? 2 : 1 }, {
      async deleteStoredTicketLogos(id, contents) {
        assert.equal(statements.at(-1), "COMMIT");
        assert.equal(id, "42");
        assert.equal(contents.length, 3);
        assert.equal(contents[1], previous);
        if (scenario === "disk") throw new Error("uji gagal hapus file");
      },
    }));
    const response = await DELETE(new Request("http://localhost/api/ticket-issues?id=42", { method: "DELETE" }));
    assert.equal(response.status, { forbidden: 403, missing: 404, success: 200, disk: 200 }[scenario]);
    if (scenario === "forbidden") assert.equal(statements.length, 0);
    if (scenario === "missing") assert.equal(statements.at(-1), "ROLLBACK");
    if (scenario === "success" || scenario === "disk") {
      assert.match(statements[2], /^DELETE FROM ticket_issue_revisions WHERE ticket_issue_id = /);
      assert.match(statements[3], /^DELETE FROM ticket_issues WHERE id = /);
      assert.equal(Boolean((await response.json()).warning), scenario === "disk");
    }
  }
});

test("pembersihan logo menghapus hanya file milik penerbitan, termasuk versi lama", async () => {
  const removed = [];
  const { deleteStoredTicketLogos } = await loadAppModule("app/api/ticket-issues/logoFiles.js", {
    globals: { process },
    mocks: { "node:fs/promises": {
      mkdir() {}, readFile() {}, writeFile() {},
      async unlink(file) { removed.push(file.replaceAll("\\", "/")); },
      async rmdir() {},
    } },
  });
  const prefix = "/uploads/karcis/logo/seri-K_000001-000005_issue-";
  const original = `${prefix}42/logo-kiri.png`;
  const revised = `${prefix}42_correction-7/logo-kanan.jpg`;
  await deleteStoredTicketLogos("42", [
    { leftLogo: original, rightLogo: revised },
    { leftLogo: original, rightLogo: `${prefix}420/logo-kanan.jpg` },
    { leftLogo: "/logo-pemerintah-kota-manado.png" },
  ]);
  assert.equal(removed.length, 2);
  assert.ok(removed.some((file) => file.endsWith(original)));
  assert.ok(removed.some((file) => file.endsWith(revised)));
});

test("logo opsional dibedakan dari logo bawaan dan tidak membuat file kosong", async () => {
  const { validateTicketIssue } = await loadAppModule("app/utils/ticketIssue.js");
  const reads = [];
  const { prepareTicketLogos, writeTicketLogos, loadTicketIssueLogos } = await loadAppModule(
    "app/api/ticket-issues/logoFiles.js", {
      globals: { process },
      mocks: { "node:fs/promises": {
        async readFile(file) { reads.push(file); return Buffer.from("logo"); },
        mkdir() { assert.fail("Tanpa logo tidak perlu membuat folder"); },
        writeFile() { assert.fail("Tidak boleh membuat file logo"); },
        unlink() {}, rmdir() {},
      } },
    },
  );
  for (const sides of [{ leftLogo: null }, { rightLogo: null }, { leftLogo: null, rightLogo: null }]) {
    reads.length = 0;
    const validated = validateTicketIssue({ ...issue, content: { ...content, ...sides } });
    assert.equal(Object.keys(validated.errors).length, 0);
    const { logos, errors } = await prepareTicketLogos(validated.issue.content);
    assert.equal(Object.keys(errors).length, 0);
    assert.equal(reads.length, 2 - Object.keys(sides).length);
    for (const field of Object.keys(sides)) {
      assert.equal(field in logos, false);
      assert.equal((await loadTicketIssueLogos(validated.issue)).content[field], null);
    }
    if (!reads.length) await writeTicketLogos("unused", logos, {});
  }
});

test("daftar penerbitan mengambil harga per karcis dari isi yang tersimpan", async () => {
  const { GET } = await loadAppModule("app/api/ticket-issues/route.js", options({
    async query(sql) {
      if (sql.includes("count(*)")) return { rows: [{ total: "2" }] };
      assert.match(sql, /content->>'amount' AS amount/);
      return { rows: [{ id: "42", amount: "50000" }, { id: "43", amount: "0" }] };
    },
  }, { id: 7, role_id: 2 }));
  const response = await GET(new Request("http://localhost/api/ticket-issues?page=1"));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data.map(({ amount }) => amount), ["50000", "0"]);
});

test("koreksi mengunci nomor dan menyimpan jejak; akses, konflik, dan kegagalan file tidak mengubah data", async () => {
  for (const scenario of ["owner", "admin", "forbidden", "stale", "missingReason", "disk"]) {
    const queries = [];
    let cleaned = false;
    let released = false;
    const client = {
      async query(sql, params = []) {
        queries.push([sql, params]);
        if (sql.includes("FOR UPDATE")) return { rows: [issue] };
        if (sql.includes("nextval")) return { rows: [{ id: "12" }] };
        return { rows: [] };
      },
      release() { released = true; },
    };
    const user = { id: ["owner", "stale", "disk"].includes(scenario) ? 7 : 8,
      role_id: scenario === "admin" ? 1 : 2, full_name: "Petugas" };
    const { PATCH } = await loadAppModule("app/api/ticket-issues/route.js", options(
      { async connect() { return client; } }, user, {
        async cleanupTicketLogos() { cleaned = true; },
        async writeTicketLogos() { if (scenario === "disk") throw new Error("uji gagal tulis"); },
      },
    ));
    const response = await PATCH(new Request("http://localhost/api/ticket-issues?id=42", {
      method: "PATCH",
      body: JSON.stringify({
        series: "C", first_number: 999, revision: scenario === "stale" ? 1 : 2,
        reason: scenario === "missingReason" ? " " : " Perbaiki nama iuran ", content,
      }),
    }));
    const update = queries.find(([sql]) => sql.startsWith("UPDATE"));
    if (scenario === "owner" || scenario === "admin") {
      assert.equal(response.status, 200);
      assert.equal(update[0], "UPDATE ticket_issues SET content = $2, revision = $3 WHERE id = $1");
      assert.equal(update[1][2], 3);
      const audit = queries.find(([sql]) => sql.includes("INSERT INTO ticket_issue_revisions"))[1];
      assert.equal(JSON.parse(audit[3]).description, "Salah isi");
      assert.equal(JSON.parse(audit[4]).description, "Iuran");
      assert.equal(JSON.parse(audit[4]).leftLogo, "/issue-42-correction-12/logo.png");
      assert.equal(audit[5], "Perbaiki nama iuran");
      assert.equal(audit[6], user.id);
      assert.equal(queries.at(-1)[0], "COMMIT");
    } else {
      assert.equal(response.status, { forbidden: 403, stale: 409, missingReason: 422, disk: 500 }[scenario]);
      assert.equal(queries.some(([sql]) => sql === "COMMIT"), false);
      if (scenario === "disk") {
        assert.equal(queries.at(-1)[0], "ROLLBACK");
        assert.equal(cleaned, true);
      } else assert.equal(update, undefined);
    }
    assert.equal(released, scenario !== "missingReason");
  }
});

test("koreksi tanpa perubahan ditolak, tetapi penggantian logo saja bisa disimpan", async () => {
  const storedLogo = "data:image/png;base64,YQ==";
  const otherLogo = "data:image/png;base64,Yg==";
  for (const [leftLogo, expectedStatus] of [[storedLogo, 422], [otherLogo, 200], [null, 200]]) {
    const queries = [];
    let writes = 0;
    const { PATCH } = await loadAppModule("app/api/ticket-issues/route.js", options({
      async connect() {
        return {
          async query(sql) {
            queries.push(sql);
            if (sql.includes("FOR UPDATE")) return { rows: [issue] };
            if (sql.includes("nextval")) return { rows: [{ id: "12" }] };
            return { rows: [] };
          },
          release() {},
        };
      },
    }, { id: 7, role_id: 2 }, {
      loadTicketIssueLogos: async (row) => ({
        ...row, content: { ...row.content, leftLogo: storedLogo },
      }),
      writeTicketLogos: async () => { writes++; },
    }));
    const response = await PATCH(new Request("http://localhost/api/ticket-issues?id=42", {
      method: "PATCH",
      body: JSON.stringify({
        revision: 2, reason: "Koreksi logo",
        content: { ...issue.content, leftLogo, amount: "01000", description: " Salah isi ", rules: [" "] },
      }),
    }));
    assert.equal(response.status, expectedStatus);
    if (expectedStatus === 422) {
      assert.equal((await response.json()).message, "Belum ada perubahan pada karcis.");
      assert.equal(queries.length, 3);
      assert.equal(queries.at(-1), "ROLLBACK");
      assert.equal(writes, 0);
    } else {
      assert.equal(queries.at(-1), "COMMIT");
      assert.equal(writes, 1);
    }
  }
});
