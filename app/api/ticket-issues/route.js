import pool from "@/lib/dbConfig";
import { requireRole } from "@/app/utils/auth";
import { TICKET_ROLES } from "@/app/utils/ticketAccess";
import { ROLES } from "@/app/components/menu/ConstantRoles";
import { isTicketSeries, MAX_TICKET_CORRECTION_REASON, MAX_TICKET_NUMBER, MAX_TICKETS_PER_ISSUE, normalizeTicketSeries, sameTicketContent, TICKET_ISSUE_MAX_BODY_BYTES, TICKET_NO_CHANGES_MESSAGE, validateTicketIssue } from "@/app/utils/ticketIssue";
import { cleanupTicketLogos, deleteStoredTicketLogos, loadTicketIssueLogos, prepareTicketLogos, ticketLogoDataUrls, ticketLogoFolder, ticketLogoPaths, writeTicketLogos } from "./logoFiles";

const summaryFields = `id, template_key, template_version, series, first_number,
  last_number, digits, issuer_name, issued_at, content->>'description' AS description`;
const detailFields = `${summaryFields}, content`;
const errorResponse = (message, status, errors) =>
  Response.json({ success: false, message, errors }, { status });
const schemaUnavailable = () =>
  errorResponse("Penyimpanan karcis belum siap. Hubungi administrator untuk memeriksa migrasi Karcis.", 503);
const isSchemaUnavailable = (error) => ["42P01", "42703"].includes(error.code);
const validId = (id) => /^[1-9]\d{0,15}$/.test(String(id ?? ""));
const canEditIssue = (user, issuerId) =>
  Number(user.role_id) === ROLES.SUPERADMIN || (issuerId != null && String(issuerId) === String(user.id));
const withEditPermission = (user, { issued_by, ...row }) => ({
  ...row, can_edit: canEditIssue(user, issued_by), can_delete: Number(user.role_id) === ROLES.SUPERADMIN,
});

export async function DELETE(request) {
  try {
    const { response } = await requireRole([ROLES.SUPERADMIN]);
    if (response) return response;
    const id = new URL(request.url).searchParams.get("id");
    if (!validId(id)) return errorResponse("ID penerbitan tidak valid.", 400);

    const client = await pool.connect();
    let contents;
    try {
      await client.query("BEGIN");
      const { rows: [issue] } = await client.query(
        "SELECT content FROM ticket_issues WHERE id = $1 FOR UPDATE", [id],
      );
      if (!issue) {
        await client.query("ROLLBACK");
        return errorResponse("Penerbitan tidak ditemukan.", 404);
      }
      const { rows: revisions } = await client.query(
        "DELETE FROM ticket_issue_revisions WHERE ticket_issue_id = $1 RETURNING previous_content, corrected_content", [id],
      );
      await client.query("DELETE FROM ticket_issues WHERE id = $1", [id]);
      contents = [issue.content, ...revisions.flatMap((row) => [row.previous_content, row.corrected_content])];
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch((rollbackError) => console.error("Rollback hapus karcis gagal:", rollbackError));
      throw error;
    } finally {
      client.release();
    }

    // Keep files intact if the transaction fails; only clean up after commit.
    try {
      await deleteStoredTicketLogos(id, contents);
    } catch (error) {
      console.error("Pembersihan logo penerbitan gagal:", id, error);
      return Response.json({ success: true, warning: "Penerbitan dihapus, tetapi sebagian file logo belum bisa dibersihkan." });
    }
    return Response.json({ success: true });
  } catch (error) {
    console.error("Gagal menghapus penerbitan karcis:", error);
    if (isSchemaUnavailable(error)) return schemaUnavailable();
    return errorResponse("Penerbitan karcis gagal dihapus.", 500);
  }
}

async function readTicketPayload(request) {
  if (Number(request.headers.get("content-length")) > TICKET_ISSUE_MAX_BODY_BYTES) {
    return { response: errorResponse("Ukuran isian terlalu besar.", 413) };
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw) > TICKET_ISSUE_MAX_BODY_BYTES) {
    return { response: errorResponse("Ukuran isian terlalu besar.", 413) };
  }
  try {
    return { data: JSON.parse(raw) };
  } catch {
    return { response: errorResponse("Isian penerbitan tidak valid.", 400) };
  }
}

async function findRangeConflict({ series, first_number: first, last_number: last }) {
  // Clip collisions to the requested range so the message names only conflicting numbers.
  const { rows } = await pool.query(
    `SELECT greatest(first_number, $2) AS first_used, least(last_number, $3) AS last_used
     FROM ticket_issues WHERE series = $1
       AND int4range(first_number, last_number, '[]') && int4range($2, $3, '[]')
     ORDER BY first_number`,
    [series, first ?? last, last ?? first],
  );
  if (!rows.length) return null;

  const ranges = rows.slice(0, 3).map(({ first_used, last_used }) =>
    first_used === last_used ? String(first_used) : `${first_used}–${last_used}`);
  const extra = rows.length - ranges.length;
  const message = `Nomor ${ranges.join(", ")} pada seri ${series} sudah dipakai.${extra ? ` Ada ${extra} rentang bentrok lainnya.` : ""}`;
  const firstUsed = first !== null && rows[0].first_used === first;
  const lastUsed = last !== null && rows.at(-1).last_used === last;
  // If only the middle overlaps, attach the message to the range's last field.
  const errors = firstUsed ? { first_number: message } : { last_number: message };
  if (firstUsed && lastUsed) {
    errors.last_number = `Nomor akhir ${last} juga sudah dipakai pada seri ${series}.`;
  }
  return { message, errors };
}

const rangeConflictResponse = ({ message, errors }) => errorResponse(message, 409, errors);

export async function GET(request) {
  try {
    const { user, response } = await requireRole(TICKET_ROLES);
    if (response) return response;
    const params = new URL(request.url).searchParams;
    const id = params.get("id");
    if (id !== null) {
      if (!validId(id)) return errorResponse("ID penerbitan tidak valid.", 400);
      const { rows } = await pool.query(`SELECT ${detailFields}, issued_by, revision FROM ticket_issues WHERE id = $1`, [id]);
      if (!rows.length) return errorResponse("Penerbitan tidak ditemukan.", 404);
      return Response.json({ success: true, data: await loadTicketIssueLogos(withEditPermission(user, rows[0])) });
    }
    if (params.has("series")) {
      const series = normalizeTicketSeries(params.get("series"));
      if (!isTicketSeries(series)) return errorResponse("Kode seri tidak valid.", 400);
      if (params.has("first_number") || params.has("last_number")) {
        const readNumber = (key) => {
          const raw = params.get(key);
          return raw === null ? null : /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : NaN;
        };
        const first = readNumber("first_number");
        const last = readNumber("last_number");
        if (Number.isNaN(first) || Number.isNaN(last) ||
            (first !== null && last !== null && (last < first || last - first >= MAX_TICKETS_PER_ISSUE))) {
          return errorResponse("Rentang nomor tidak valid.", 400);
        }
        const conflict = await findRangeConflict({ series, first_number: first, last_number: last });
        return Response.json({ success: true, data: { errors: conflict?.errors || {} } },
          { headers: { "Cache-Control": "no-store" } });
      }
      const { rows } = await pool.query(
        "SELECT max(last_number) AS highest_number FROM ticket_issues WHERE series = $1",
        [series],
      );
      const highest = rows[0].highest_number;
      return Response.json({ success: true, data: {
        series, highest_number: highest,
        next_number: highest === MAX_TICKET_NUMBER ? null : (highest ?? 0) + 1,
      } });
    }
    const page = Number(params.get("page") ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 1000000) return errorResponse("Halaman tidak valid.", 400);
    const search = (params.get("search") ?? "").trim().slice(0, 100);
    const filter = `WHERE $1 = '' OR strpos(lower(concat_ws(' ', series,
      content->>'description', issuer_name, lpad(first_number::text, digits, '0'),
      lpad(last_number::text, digits, '0'))), lower($1)) > 0`;
    const [items, total] = await Promise.all([
      pool.query(`SELECT ${summaryFields}, content->>'amount' AS amount, issued_by FROM ticket_issues ${filter}
        ORDER BY id DESC LIMIT 10 OFFSET $2`, [search, (page - 1) * 10]),
      pool.query(`SELECT count(*) AS total FROM ticket_issues ${filter}`, [search]),
    ]);
    return Response.json({ success: true, data: items.rows.map((row) => withEditPermission(user, row)), total: Number(total.rows[0].total) });
  } catch (error) {
    console.error("Gagal memuat penerbitan karcis:", error);
    if (isSchemaUnavailable(error)) return schemaUnavailable();
    return errorResponse("Riwayat penerbitan karcis gagal dimuat.", 500);
  }
}

export async function POST(request) {
  try {
    const { user, response } = await requireRole(TICKET_ROLES);
    if (response) return response;
    const { data, response: invalidPayload } = await readTicketPayload(request);
    if (invalidPayload) return invalidPayload;
    const { issue, errors } = validateTicketIssue(data);
    const previewOnly = new URL(request.url).searchParams.get("preview") === "1";
    const requestId = data?.request_id;
    if (!previewOnly && (typeof requestId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId))) {
      return errorResponse("Identitas permintaan tidak valid.", 400);
    }
    if (Object.keys(errors).length) return errorResponse("Periksa kembali isian karcis.", 422, errors);

    const { logos, errors: logoErrors } = await prepareTicketLogos(issue.content);
    if (Object.keys(logoErrors).length) return errorResponse("Periksa kembali logo karcis.", 422, logoErrors);
    if (previewOnly) {
      const conflict = await findRangeConflict(issue);
      return conflict ? rangeConflictResponse(conflict) : Response.json({ success: true });
    }
    const imageContent = { ...issue.content, ...ticketLogoDataUrls(logos) };
    const identifiers = [requestId, issue.template_key, issue.template_version, issue.series,
      issue.first_number, issue.last_number, issue.digits];
    const client = await pool.connect();
    const created = { directory: null, files: [] };
    let committing = false;
    try {
      await client.query("BEGIN");
      const { rows: [sequence] } = await client.query(
        "SELECT nextval(pg_get_serial_sequence('ticket_issues', 'id')) AS id",
      );
      const folder = ticketLogoFolder(issue, sequence.id);
      const storedContent = { ...issue.content, ...ticketLogoPaths(folder, logos) };
      const { rows } = await client.query(
        `INSERT INTO ticket_issues (request_id, template_key, template_version, series,
          first_number, last_number, digits, content, issued_by, issuer_name, id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (request_id) DO NOTHING RETURNING ${detailFields}`,
        [...identifiers, JSON.stringify(storedContent), user.id, user.full_name || user.username, sequence.id],
      );
      if (rows.length) {
        await writeTicketLogos(folder, logos, created);
        committing = true;
        await client.query("COMMIT");
        return Response.json({ success: true, data: { ...rows[0], content: imageContent } }, { status: 201 });
      }
      await client.query("ROLLBACK");
    } catch (error) {
      await client.query("ROLLBACK").catch((rollbackError) => console.error("Rollback karcis gagal:", rollbackError));
      // Keep the files if the database connection dropped while confirming COMMIT.
      if (!committing) {
        await cleanupTicketLogos(created).catch((cleanupError) => console.error("Pembersihan logo karcis gagal:", cleanupError));
      }
      if (error.code !== "23P01") throw error;
    } finally {
      client.release();
    }
    const retry = await pool.query(
      `SELECT ${detailFields}, (content - 'leftLogo' - 'rightLogo') = ($8::jsonb - 'leftLogo' - 'rightLogo') AS same_content
       FROM ticket_issues
       WHERE request_id = $1 AND template_key = $2 AND template_version = $3 AND series = $4
         AND first_number = $5 AND last_number = $6 AND digits = $7
         AND issued_by = $9`, [...identifiers, JSON.stringify(imageContent), user.id],
    );
    if (retry.rows[0]?.same_content) {
      const { same_content, ...storedIssue } = retry.rows[0];
      const hydrated = await loadTicketIssueLogos(storedIssue);
      if (hydrated.content.leftLogo === imageContent.leftLogo && hydrated.content.rightLogo === imageContent.rightLogo) {
        return Response.json({ success: true, data: hydrated });
      }
    }
    // After rollback, read the winning issuance if another request used the range first.
    const conflict = await findRangeConflict(issue);
    return conflict ? rangeConflictResponse(conflict)
      : errorResponse("Permintaan ini sudah tercatat dengan data berbeda. Periksa Daftar Karcis sebelum mencoba lagi.", 409);
  } catch (error) {
    console.error("Gagal menyimpan penerbitan karcis:", error);
    if (error.code === "42P01") return schemaUnavailable();
    return errorResponse("Penerbitan karcis gagal disimpan.", 500);
  }
}

export async function PATCH(request) {
  try {
    const { user, response } = await requireRole(TICKET_ROLES);
    if (response) return response;
    const id = new URL(request.url).searchParams.get("id");
    if (!validId(id)) return errorResponse("ID penerbitan tidak valid.", 400);
    const { data, response: invalidPayload } = await readTicketPayload(request);
    if (invalidPayload) return invalidPayload;

    const reason = typeof data?.reason === "string" ? data.reason.trim() : "";
    if (!reason || reason.length > MAX_TICKET_CORRECTION_REASON) {
      return errorResponse("Isi alasan koreksi yang valid.", 422);
    }
    if (!Number.isInteger(data.revision) || data.revision < 0 ||
        !data.content || typeof data.content !== "object" || Array.isArray(data.content)) {
      return errorResponse("Data koreksi tidak valid. Buka ulang form Edit Isi Karcis.", 422);
    }

    const client = await pool.connect();
    const created = { directory: null, files: [] };
    let committing = false;
    try {
      await client.query("BEGIN");
      const { rows: [current] } = await client.query(
        `SELECT ${detailFields}, issued_by, revision FROM ticket_issues WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const reject = async (message, status, errors) => {
        await client.query("ROLLBACK");
        return errorResponse(message, status, errors);
      };
      if (!current) return await reject("Penerbitan tidak ditemukan.", 404);
      if (!canEditIssue(user, current.issued_by)) return await reject("Anda tidak dapat mengedit penerbitan ini.", 403);
      if (current.revision !== data.revision) {
        return await reject("Karcis sudah dikoreksi oleh pengguna lain. Buka ulang sebelum mengedit.", 409);
      }

      // Penomoran dan template selalu berasal dari baris terkunci, bukan dari payload.
      const { issue, errors } = validateTicketIssue({ ...current, content: data.content });
      if (Object.keys(errors).length) return await reject("Periksa kembali isian karcis.", 422, errors);
      // Compare logo data, not the revision-specific paths stored in the database.
      const { issue: { content: originalContent } } = validateTicketIssue(await loadTicketIssueLogos(current));
      if (sameTicketContent(originalContent, issue.content)) return await reject(TICKET_NO_CHANGES_MESSAGE, 422);
      const { logos, errors: logoErrors } = await prepareTicketLogos(issue.content);
      if (Object.keys(logoErrors).length) return await reject("Periksa kembali logo karcis.", 422, logoErrors);
      // Older tickets can reference the built-in logos instead of storing their bytes.
      if ([originalContent.leftLogo, originalContent.rightLogo].some((logo) => logo?.startsWith("/"))) {
        const { logos: originalLogos } = await prepareTicketLogos(originalContent);
        if (sameTicketContent(
          { ...originalContent, ...ticketLogoDataUrls(originalLogos) },
          { ...issue.content, ...ticketLogoDataUrls(logos) },
        )) return await reject(TICKET_NO_CHANGES_MESSAGE, 422);
      }

      // Setiap revisi punya folder sendiri agar logo versi lama tetap tersedia untuk audit.
      const { rows: [sequence] } = await client.query(
        "SELECT nextval(pg_get_serial_sequence('ticket_issue_revisions', 'id')) AS id",
      );
      const folder = ticketLogoFolder(issue, id, sequence.id);
      const content = { ...issue.content, ...ticketLogoPaths(folder, logos) };
      const revision = current.revision + 1;
      await client.query(
        `INSERT INTO ticket_issue_revisions
          (id, ticket_issue_id, revision, previous_content, corrected_content, reason, corrected_by, corrector_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [sequence.id, id, revision, JSON.stringify(current.content), JSON.stringify(content), reason, user.id, user.full_name || user.username],
      );
      await client.query("UPDATE ticket_issues SET content = $2, revision = $3 WHERE id = $1",
        [id, JSON.stringify(content), revision]);
      await writeTicketLogos(folder, logos, created);
      committing = true;
      await client.query("COMMIT");
      return Response.json({ success: true, data: { id, revision } });
    } catch (error) {
      await client.query("ROLLBACK").catch((error) => console.error("Rollback koreksi karcis gagal:", error));
      if (!committing) {
        await cleanupTicketLogos(created).catch((error) => console.error("Pembersihan logo koreksi gagal:", error));
      }
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("Gagal mengoreksi penerbitan karcis:", error);
    if (isSchemaUnavailable(error)) return schemaUnavailable();
    return errorResponse("Koreksi karcis gagal disimpan.", 500);
  }
}
