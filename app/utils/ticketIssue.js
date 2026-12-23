export const MAX_TICKETS_PER_ISSUE = 1000;
export const MAX_TICKET_NUMBER = 999999999;
export const MAX_TICKET_CORRECTION_REASON = 500;
export const isTicketSeries = (series) => /^[A-Z]{1,12}$/.test(series);
export const normalizeTicketSeries = (series) =>
  typeof series === "string" ? series.trim().toUpperCase() : "";
export const TICKET_LOGO_MAX_MB = 3;
export const TICKET_LOGO_MAX_BYTES = TICKET_LOGO_MAX_MB * 1024 * 1024;
const TICKET_LOGO_MAX_ENCODED_LENGTH = 4 * Math.ceil(TICKET_LOGO_MAX_BYTES / 3) + "data:image/jpeg;base64,".length;
// JSON carries two Base64 logos plus the remaining ticket fields.
export const TICKET_ISSUE_MAX_BODY_BYTES = 2 * TICKET_LOGO_MAX_ENCODED_LENGTH + 64 * 1024;
export const TICKET_LOGO_MAX_PIXELS = 4_000_000;
export const TICKET_LOGO_FORMAT_ERROR = `Gunakan logo JPG atau PNG maksimal ${TICKET_LOGO_MAX_MB} MB.`;

export const TICKET_TEMPLATES = [
  {
    key: "market-classic",
    version: 1,
    name: "Karcis Iuran – Klasik",
    defaults: {
      headers: ["PEMERINTAH KOTA MANADO", "PERUMDA PASAR MANADO"],
      rules: [
        "Perda No. 02 Thn. 2024 Tentang",
        "Perusahaan Umum Daerah Kota Manado",
        "Peraturan Direksi No. 03 Thn. 2026",
        "Tarif Iuran Pengelolaan Pasar",
      ],
      title: "KARCIS",
      description: "Iuran Harian Pasar (Hari Besar Keagamaan)",
      amount: 50000,
      unit: "Hari",
      footer: ["Dapat ditunjukkan kepada yang berwajib apabila perlu"],
      leftLogo: "/logo-pemerintah-kota-manado.png",
      rightLogo: "/logo-pm-red-transparent.png",
    },
  },
];

export function getTicketTemplate(key, version) {
  return TICKET_TEMPLATES.find((template) => template.key === key && template.version === version);
}

export const formatTicketNumber = (number, digits) => String(number).padStart(digits, "0");
export const normalizeTicketNumberInput = (value) => value.replace(/[^0-9]/g, "").replace(/^0+/, "");

const readText = (value) => typeof value === "string" ? value.trim() : "";
export const getTicketFooterLines = (footer) =>
  Array.isArray(footer) ? footer.map(readText) : typeof footer === "string" ? [readText(footer)] : [];
const integer = (value) => /^\d+$/.test(String(value ?? "")) ? Number(value) : NaN;
const logoPattern = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

export const TICKET_NO_CHANGES_MESSAGE = "Belum ada perubahan pada karcis.";

// Compare the normalized output of validateTicketIssue, including both logos.
export function sameTicketContent(first, second) {
  return Object.entries(first).every(([field, value]) =>
    Array.isArray(value)
      ? value.length === second[field].length && value.every((line, index) => line === second[field][index])
      : Object.is(value, second[field]));
}

export function validateTicketIssue(input) {
  const data = input && typeof input === "object" ? input : {};
  const errors = {};
  const template = getTicketTemplate(data.template_key, data.template_version);
  if (!template) errors.template = "Pilih template yang tersedia.";

  const series = normalizeTicketSeries(data.series);
  const first_number = integer(data.first_number);
  const last_number = integer(data.last_number);
  const digits = integer(data.digits);
  if (!isTicketSeries(series)) errors.series = "Gunakan 1–12 huruf, misalnya K atau AB.";
  if (data.first_number === "" || data.first_number == null) errors.first_number = "Isi nomor awal.";
  else if (!(first_number >= 1 && first_number <= MAX_TICKET_NUMBER)) errors.first_number = "Gunakan angka 1–999999999.";
  if (data.last_number === "" || data.last_number == null) errors.last_number = "Isi nomor akhir.";
  else if (!(last_number >= 1 && last_number <= MAX_TICKET_NUMBER)) {
    errors.last_number = "Gunakan angka 1–999999999.";
  } else if (!errors.first_number && last_number < first_number) {
    errors.last_number = "Nomor akhir tidak boleh lebih kecil dari nomor awal.";
  } else if (!errors.first_number && last_number - first_number >= MAX_TICKETS_PER_ISSUE) {
    errors.last_number = `Maksimal ${MAX_TICKETS_PER_ISSUE} karcis per penerbitan.`;
  }
  if (!(digits >= 1 && digits <= 9)) {
    errors.digits = "Isi jumlah digit dari 1 sampai 9.";
  } else if (!errors.last_number && String(last_number).length > digits) {
    errors.digits = `Nomor akhir membutuhkan minimal ${String(last_number).length} digit.`;
  }

  const content = {};
  const source = data.content ?? {};
  for (const [field, maxRows, maxLength] of [["headers", 3, 72], ["rules", 6, 130], ["footer", 2, 120]]) {
    const values = field === "footer"
      ? getTicketFooterLines(source.footer)
      : Array.isArray(source[field]) ? source[field].map(readText) : [];
    content[field] = values.filter(Boolean);
    if (values.length > maxRows || (field === "headers" && !values[0])) {
      errors[field] = `Isi ${field === "headers" ? "header pertama, maksimal" : "maksimal"} ${maxRows} baris.`;
    }
    values.forEach((value, index) => {
      if (value.length > maxLength) errors[`${field}.${index}`] = `Maksimal ${maxLength} karakter.`;
    });
  }
  for (const [field, maxLength, required] of [["title", 45, true], ["description", 120, true], ["unit", 28, false]]) {
    content[field] = readText(source[field]);
    if (required && !content[field]) errors[field] = "Isian ini wajib diisi.";
    else if (content[field].length > maxLength) errors[field] = `Maksimal ${maxLength} karakter.`;
  }
  content.amount = integer(source.amount);
  if (!(content.amount >= 0 && content.amount <= 9999999999)) errors.amount = "Masukkan nominal rupiah yang valid.";
  for (const field of ["leftLogo", "rightLogo"]) {
    // A missing value keeps the template default; null explicitly hides this side.
    content[field] = source[field] === null ? null : source[field] || template?.defaults[field];
    const logo = content[field];
    if (logo === null) continue;
    if (logo !== template?.defaults[field] && (typeof logo !== "string" || logo.length > TICKET_LOGO_MAX_ENCODED_LENGTH || !logoPattern.test(logo))) {
      errors[field] = TICKET_LOGO_FORMAT_ERROR;
    }
  }

  return { errors, issue: { template_key: template?.key, template_version: template?.version, series, first_number, last_number, digits, content } };
}
