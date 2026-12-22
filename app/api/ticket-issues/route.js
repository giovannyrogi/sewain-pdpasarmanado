import pool from "@/lib/dbConfig";
import { requireRole } from "@/app/utils/auth";
import { TICKET_ROLES } from "@/app/utils/ticketAccess";
import { TICKET_ISSUE_MAX_BODY_BYTES, validateTicketIssue } from "@/app/utils/ticketIssue";
import { cleanupTicketLogos, loadTicketIssueLogos, prepareTicketLogos, ticketLogoDataUrls, ticketLogoFolder, ticketLogoPaths, writeTicketLogos } from "./logoFiles";

const summaryFields = `id, template_key, template_version, series, first_number,
  last_number, digits, issuer_name, issued_at, content->>'description' AS description`;
const detailFields = `${summaryFields}, content`;
const errorResponse = (message, status, errors) =>
  Response.json({ success: false, message, errors }, { status });
const schemaUnavailable = () =>
  errorResponse("Penyimpanan karcis belum siap. Hubungi administrator untuk memeriksa migrasi Karcis.", 503);

export async function GET(request) {
  try {
    const { response } = await requireRole(TICKET_ROLES);
    if (response) return response;
    const params = new URL(request.url).searchParams;
    const id = params.get("id");
    if (id !== null) {
      if (!/^[1-9]\d{0,15}$/.test(id)) return errorResponse("ID penerbitan tidak valid.", 400);
      const { rows } = await pool.query(`SELECT ${detailFields} FROM ticket_issues WHERE id = $1`, [id]);
      if (!rows.length) return errorResponse("Penerbitan tidak ditemukan.", 404);
      return Response.json({ success: true, data: await loadTicketIssueLogos(rows[0]) });
    }
    const page = Number(params.get("page") ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 1000000) return errorResponse("Halaman tidak valid.", 400);
    const search = (params.get("search") ?? "").trim().slice(0, 100);
    const filter = `WHERE $1 = '' OR strpos(lower(concat_ws(' ', series,
      content->>'description', issuer_name, lpad(first_number::text, digits, '0'),
      lpad(last_number::text, digits, '0'))), lower($1)) > 0`;
    const [items, total] = await Promise.all([
      pool.query(`SELECT ${summaryFields} FROM ticket_issues ${filter}
        ORDER BY id DESC LIMIT 10 OFFSET $2`, [search, (page - 1) * 10]),
      pool.query(`SELECT count(*) AS total FROM ticket_issues ${filter}`, [search]),
    ]);
    return Response.json({ success: true, data: items.rows, total: Number(total.rows[0].total) });
  } catch (error) {
    console.error("Gagal memuat penerbitan karcis:", error);
    if (error.code === "42P01") return schemaUnavailable();
    return errorResponse("Riwayat penerbitan karcis gagal dimuat.", 500);
  }
}

export async function POST(request) {
  try {
    const { user, response } = await requireRole(TICKET_ROLES);
    if (response) return response;
    if (Number(request.headers.get("content-length")) > TICKET_ISSUE_MAX_BODY_BYTES) return errorResponse("Ukuran isian terlalu besar.", 413);
    const raw = await request.text();
    if (Buffer.byteLength(raw) > TICKET_ISSUE_MAX_BODY_BYTES) return errorResponse("Ukuran isian terlalu besar.", 413);
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return errorResponse("Isian penerbitan tidak valid.", 400);
    }
    const { issue, errors } = validateTicketIssue(data);
    const previewOnly = new URL(request.url).searchParams.get("preview") === "1";
    const requestId = data?.request_id;
    if (!previewOnly && (typeof requestId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(requestId))) {
      return errorResponse("Identitas permintaan tidak valid.", 400);
    }
    if (Object.keys(errors).length) return errorResponse("Periksa kembali isian karcis.", 422, errors);

    const { logos, errors: logoErrors } = await prepareTicketLogos(issue.content);
    if (Object.keys(logoErrors).length) return errorResponse("Periksa kembali logo karcis.", 422, logoErrors);
    const rangeConflict = `Rentang nomor Seri ${issue.series} sudah digunakan.`;
    if (previewOnly) {
      const { rows } = await pool.query(
        `SELECT 1 FROM ticket_issues
         WHERE series = $1
           AND int4range(first_number, last_number, '[]') && int4range($2, $3, '[]')
         LIMIT 1`,
        [issue.series, issue.first_number, issue.last_number],
      );
      if (rows.length) return errorResponse(rangeConflict, 409);
      return Response.json({ success: true });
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
    return errorResponse(rangeConflict, 409);
  } catch (error) {
    console.error("Gagal menyimpan penerbitan karcis:", error);
    if (error.code === "42P01") return schemaUnavailable();
    return errorResponse("Penerbitan karcis gagal disimpan.", 500);
  }
}
