import { mkdir, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import {
  formatTicketNumber,
  TICKET_LOGO_FORMAT_ERROR,
  TICKET_LOGO_MAX_BYTES,
  TICKET_LOGO_MAX_PIXELS,
} from "@/app/utils/ticketIssue";

const root = path.join(process.cwd(), "uploads", "karcis", "logo");
const storedPrefix = "/uploads/karcis/logo/";
const storedLogoPattern = /^\/uploads\/karcis\/logo\/(seri-[A-Z]{1,12}_[0-9]{1,9}-[0-9]{1,9}_issue-[1-9][0-9]*(?:_correction-[1-9][0-9]*)?)\/(logo-(?:kiri|kanan)\.(?:jpg|png))$/;
const fields = { leftLogo: "logo-kiri", rightLogo: "logo-kanan" };
const dataUrl = (buffer, extension) =>
  `data:image/${extension === "jpg" ? "jpeg" : "png"};base64,${buffer.toString("base64")}`;

export async function prepareTicketLogos(content) {
  const logos = {};
  const errors = {};
  for (const [field, name] of Object.entries(fields)) {
    const source = content[field];
    if (source === null) continue;
    if (source.startsWith("/")) {
      // The request validator permits only the built-in paths for this template.
      const buffer = await readFile(path.join(process.cwd(), "public", path.basename(source)));
      logos[field] = { name: `${name}.png`, buffer };
      continue;
    }
    const [header, encoded] = source.split(",");
    const buffer = Buffer.from(encoded, "base64");
    const format = header.includes("image/png") ? "png" : "jpeg";
    if (!buffer.length || buffer.length > TICKET_LOGO_MAX_BYTES || buffer.toString("base64") !== encoded) {
      errors[field] = TICKET_LOGO_FORMAT_ERROR;
      continue;
    }
    try {
      const image = sharp(buffer, { limitInputPixels: TICKET_LOGO_MAX_PIXELS, failOn: "warning" });
      const metadata = await image.metadata();
      if (metadata.format !== format || (metadata.pages ?? 1) !== 1) {
        errors[field] = TICKET_LOGO_FORMAT_ERROR;
        continue;
      }
      await image.resize({ width: 64, height: 64, fit: "inside" }).toBuffer();
      logos[field] = { name: `${name}.${format === "jpeg" ? "jpg" : "png"}`, buffer };
    } catch {
      errors[field] = "Logo rusak, tidak dapat dibuka, atau melebihi 4 megapiksel.";
    }
  }
  return { logos, errors };
}

export function ticketLogoDataUrls(logos) {
  return Object.fromEntries(Object.entries(logos).map(([field, { buffer, name }]) =>
    [field, dataUrl(buffer, path.extname(name).slice(1))]));
}

export function ticketLogoFolder(issue, id, correctionId) {
  const first = formatTicketNumber(issue.first_number, issue.digits);
  const last = formatTicketNumber(issue.last_number, issue.digits);
  return `seri-${issue.series}_${first}-${last}_issue-${id}${correctionId ? `_correction-${correctionId}` : ""}`;
}

export function ticketLogoPaths(folder, logos) {
  return Object.fromEntries(Object.entries(logos).map(([field, { name }]) =>
    [field, `${storedPrefix}${folder}/${name}`]));
}

export async function writeTicketLogos(folder, logos, created) {
  if (!Object.keys(logos).length) return;
  await mkdir(root, { recursive: true });
  const directory = path.join(root, folder);
  await mkdir(directory);
  created.directory = directory;
  for (const { name, buffer } of Object.values(logos)) {
    const file = path.join(directory, name);
    created.files.push(file);
    await writeFile(file, buffer, { flag: "wx" });
  }
}

export async function cleanupTicketLogos({ directory, files }) {
  if (!directory) return;
  for (const file of files) {
    await unlink(file).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  await rmdir(directory);
}

export async function deleteStoredTicketLogos(issueId, contents) {
  const folders = new Map();
  for (const content of contents) {
    for (const field of Object.keys(fields)) {
      const match = storedLogoPattern.exec(content?.[field]);
      if (!match) continue; // Built-in logos and older inline logos have no owned file.
      const [, folder, filename] = match;
      const ownerId = folder.split("_issue-")[1].split("_correction-")[0];
      if (ownerId !== String(issueId)) continue;
      if (!folders.has(folder)) folders.set(folder, new Set());
      folders.get(folder).add(filename);
    }
  }

  const ignoreMissing = (error) => {
    if (error.code !== "ENOENT") throw error;
  };
  const results = await Promise.allSettled([...folders].map(async ([folder, files]) => {
    const directory = path.join(root, folder);
    const removals = await Promise.allSettled([...files].map((filename) =>
      unlink(path.join(directory, filename)).catch(ignoreMissing)));
    const failure = removals.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    await rmdir(directory).catch(ignoreMissing);
  }));
  const failures = results.filter((result) => result.status === "rejected");
  if (failures.length) throw new AggregateError(failures.map((result) => result.reason));
}

export async function loadTicketIssueLogos(issue) {
  const content = { ...issue.content };
  for (const field of Object.keys(fields)) {
    const value = content[field];
    if (!value?.startsWith(storedPrefix)) continue;
    const match = storedLogoPattern.exec(value);
    if (!match) throw new Error("Invalid stored ticket logo path");
    const [, folder, filename] = match;
    const buffer = await readFile(path.join(root, folder, filename));
    content[field] = dataUrl(buffer, path.extname(filename).slice(1));
  }
  return { ...issue, content };
}
