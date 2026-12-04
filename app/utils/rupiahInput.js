// Canonical state uses a dot decimal; the field displays Indonesian separators.
// Keep incomplete fractions ("10.", "10.0") so typing does not lose the comma.
export const parseRupiahInput = (value) => {
  const original = String(value ?? "").trim();
  const localized = /^Rp\.?\s*/i.test(original);
  const text = original.replace(/^Rp\.?\s*/i, "").trim();
  if (!text) return "";
  let normalized;
  // Grouping may temporarily be incomplete while typing/deleting in the field.
  if (localized && /^\d[\d.]*(?:,\d{0,2})?$/.test(text)) {
    normalized = text.replace(/\./g, "").replace(",", ".");
  } else if (/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{0,2})?$/.test(text)) {
    normalized = text.replace(/\./g, "").replace(",", ".");
  } else if (/^\d+\.\d{0,2}$/.test(text)) {
    normalized = text;
  } else {
    return null;
  }
  const number = Number(normalized);
  if (!Number.isFinite(number) || !Number.isSafeInteger(Math.round(number * 100))) return null;
  return normalized.replace(/^0+(?=\d)/, "");
};

export const formatRupiahInput = (value) => {
  if (value === "" || value == null) return "";
  const text = String(value);
  if (!/^\d+(?:\.\d{0,2})?$/.test(text)) return "";
  const [whole, fraction] = text.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `Rp. ${grouped}${fraction === undefined ? "" : `,${fraction}`}`;
};
