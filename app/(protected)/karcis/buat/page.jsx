"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { Box, Button, Chip, MenuItem, Pagination, Paper, Stack, TextField, Typography } from "@mui/material";
import { Icon } from "@iconify/react";
import AppModal from "@/app/components/modals/AppModal";
import Notification from "@/app/components/Notification";
import TicketIssueList from "../TicketIssueList";
import { formatTicketNumber, getTicketFooterLines, getTicketTemplate, TICKET_LOGO_FORMAT_ERROR, TICKET_LOGO_MAX_BYTES, TICKET_LOGO_MAX_MB, TICKET_LOGO_MAX_PIXELS, TICKET_TEMPLATES, validateTicketIssue } from "@/app/utils/ticketIssue";
import { getTicketsPerSheet, TICKET_PAPERS, TicketPair, TicketPaperPreview, TicketPreview, TicketPrintSource, useTicketPrint } from "../TicketSheet";
import styles from "../ticket.module.css";

const startingValues = { series: "K", first_number: "", last_number: "", digits: 6 };
const sample = { series: "K", first_number: 1, last_number: 1, digits: 6 };
const grid = { display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" } };
const fieldNames = { headers: "Header", rules: "Informasi tambahan", title: "Judul", description: "Nama iuran", unit: "Satuan", footer: "Footer",
  series: "Kode seri", first_number: "Nomor awal", last_number: "Nomor akhir", digits: "Jumlah digit",
  amount: "Nominal", leftLogo: "Logo kiri", rightLogo: "Logo kanan" };
function firstValidationMessage(errors) {
  const [entry] = Object.entries(errors || {});
  if (!entry) return "";
  const [key, message] = entry;
  const [field, row] = key.split(".");
  return fieldNames[field] ? `${fieldNames[field]}${row === undefined ? "" : ` ${Number(row) + 1}`} — ${message}` : message;
}
const modalClose = { closeOnBackdrop: false, closeOnEscape: false };
const footerSx = { pt: 2, borderTop: 1, borderColor: "divider" };
const actionSx = { borderRadius: 2, fontWeight: 700, textTransform: "none", minHeight: 42 };
const cancelSx = (theme) => ({
  ...actionSx,
  color: theme.palette.text.primary,
  bgcolor: theme.palette.action.hover,
  border: "1px solid",
  borderColor: "divider",
  boxShadow: "none",
  "&:hover": { bgcolor: theme.palette.action.selected, boxShadow: "none" },
});
const templateValue = (template) => `${template.key}:${template.version}`;

function PrintPreview({ issue, paperCode, onPaperChange, disabled }) {
  const [page, setPage] = useState(1);
  const paper = TICKET_PAPERS[paperCode];
  const count = issue.last_number - issue.first_number + 1;
  const perSheet = getTicketsPerSheet(paper);
  const pageCount = Math.ceil(count / perSheet);
  const summary = [
    ["Kode seri", issue.series],
    ["Rentang nomor", `${formatTicketNumber(issue.first_number, issue.digits)}–${formatTicketNumber(issue.last_number, issue.digits)}`],
    ["Jumlah", `${count} karcis`],
  ];

  return <Stack spacing={2}>
    <Box component="dl" sx={{ ...grid, gridTemplateColumns: { xs: "1fr", sm: "1fr 2fr 1fr" }, gap: 1, m: 0 }}>
      {summary.map(([label, value]) => (
        <Paper key={label} component="div" variant="outlined" sx={{ px: 1.5, py: 1, borderRadius: 2, bgcolor: "action.hover" }}>
          <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
          <Typography component="dd" variant="body2" fontWeight={700} sx={{ m: 0, fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}>{value}</Typography>
        </Paper>
      ))}
    </Box>
    <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 2, bgcolor: "action.hover" }}>
      <Stack spacing={2}>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: "center" }}>
          <Stack alignItems="flex-start" spacing={0.5}>
            <Typography fontWeight={700}>Pratinjau Lembar</Typography>
            <Chip size="small" variant="outlined" label={`${pageCount} lembar · Maks. ${perSheet} karcis per lembar`} />
          </Stack>
          <TextField select size="small" label="Ukuran kertas" value={paperCode} disabled={disabled}
            sx={{ width: { xs: "100%", sm: 200 } }} onChange={(event) => {
              onPaperChange(event.target.value);
              setPage(1);
            }}>
            {Object.entries(TICKET_PAPERS).map(([code, { width, height }]) =>
              <MenuItem key={code} value={code}>{code} ({width} × {height} mm)</MenuItem>)}
          </TextField>
        </Stack>
        <Box sx={{ display: "flex", justifyContent: "center", minWidth: 0 }}>
          <TicketPaperPreview issue={issue} paper={paper} page={page} />
        </Box>
        <Stack alignItems="center" spacing={0.75}>
          <Typography variant="caption" color="text.secondary" aria-live="polite">Lembar {page} dari {pageCount}</Typography>
          {pageCount > 1 && <Pagination count={pageCount} page={page} onChange={(_, next) => setPage(next)}
            size="small" siblingCount={0} boundaryCount={1} disabled={disabled} aria-label="Navigasi lembar pratinjau" />}
        </Stack>
      </Stack>
    </Paper>
    <Typography variant="caption" color="text.secondary">
      Di dialog cetak, gunakan ukuran {paperCode} yang sama dan skala 100%. Jika F4 tidak tersedia, pilih ukuran khusus 210 × 330 mm.
    </Typography>
  </Stack>;
}

function createRequestId() {
  // getRandomValues is also available when the app is opened on a local HTTP address.
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function TextRows({ label, rows, max, onChange, keepFirst = false }) {
  return <Stack spacing={1.5}>
    <Typography variant="body2" color="text.secondary">{rows.length} dari {max} baris</Typography>
    {rows.map((row, index) => (
      <Stack direction="row" spacing={1} key={index} alignItems="flex-start">
        <TextField fullWidth label={`${label} ${index + 1}`} value={row}
          onChange={(e) => onChange(rows.map((value, i) => i === index ? e.target.value : value))} />
        <Button type="button" aria-label={`Hapus ${label} ${index + 1}`} disabled={index === 0 && keepFirst}
          sx={{ minWidth: 44, minHeight: 48 }} onClick={() => onChange(rows.filter((_, i) => i !== index))}>
          <Icon icon="solar:trash-bin-trash-linear" width={20} />
        </Button>
      </Stack>
    ))}
    <Button type="button" fullWidth variant="outlined" startIcon={<Icon icon="solar:add-circle-bold-duotone" />}
      disabled={rows.length >= max} sx={{ ...actionSx, minHeight: 44 }}
      onClick={() => onChange([...rows, ""])}>Tambah baris {label.toLowerCase()}</Button>
  </Stack>;
}

function LogoField({ label, value, onChange, onError, onPending }) {
  const uploadVersion = useRef(0);
  const cancelPending = useRef(null);
  useEffect(() => {
    return () => {
      uploadVersion.current += 1;
      cancelPending.current?.();
    };
  }, []);
  function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const version = ++uploadVersion.current;
    onPending(false);
    const expectedType = /\.png$/i.test(file.name) ? "image/png" : /\.jpe?g$/i.test(file.name) ? "image/jpeg" : null;
    if (!expectedType || file.type !== expectedType || !file.size || file.size > TICKET_LOGO_MAX_BYTES) {
      onError(TICKET_LOGO_FORMAT_ERROR);
      return;
    }
    const reader = new FileReader();
    onPending(true);
    cancelPending.current = () => onPending(false);
    reader.onload = async () => {
      const image = new window.Image();
      image.src = reader.result;
      try {
        await image.decode();
        if (version !== uploadVersion.current) return;
        if (image.naturalWidth * image.naturalHeight > TICKET_LOGO_MAX_PIXELS) {
          onError("Resolusi logo maksimal 4 megapiksel.");
          return;
        }
        onChange(reader.result);
      } catch {
        if (version === uploadVersion.current) onError("Gambar logo tidak dapat dibuka.");
      } finally {
        if (version === uploadVersion.current) onPending(false);
      }
    };
    reader.onerror = () => {
      if (version !== uploadVersion.current) return;
      onPending(false);
      onError("Gagal membaca logo.");
    };
    reader.readAsDataURL(file);
  }
  return <Stack spacing={0.75}>
    <Button component="label" variant="outlined"
      sx={{ justifyContent: "flex-start", textAlign: "left", textTransform: "none", borderRadius: 2, gap: 1.5 }}>
      <Box component="img" src={value} alt="" sx={{ width: { xs: 64, sm: 80 }, height: { xs: 64, sm: 80 }, flexShrink: 0, objectFit: "contain", bgcolor: "white", borderRadius: 1, p: 0.5 }} />
      <Box component="span">
        <Typography component="span" display="block" fontWeight={700}>{label}</Typography>
        <Typography component="span" display="block" variant="caption" color="text.secondary">
          JPG atau PNG, maksimal {TICKET_LOGO_MAX_MB} MB
        </Typography>
      </Box>
      <Box component="input" type="file" accept=".jpg,.jpeg,.png,image/png,image/jpeg" aria-label={label} onChange={upload}
        sx={{ position: "absolute", width: 1, height: 1, opacity: 0 }} />
    </Button>
  </Stack>;
}

export default function CreateTicketPage() {
  const [selection, setSelection] = useState(null);
  const [form, setForm] = useState(null);
  const [picker, setPicker] = useState(false);
  const [editor, setEditor] = useState(false);
  const [preview, setPreview] = useState(null);
  const [paperCode, setPaperCode] = useState("A4");
  const [printData, setPrintData] = useState(null);
  const [notice, setNotice] = useState(null);
  const showError = useCallback((message) => setNotice({ message, severity: "error" }), []);
  const logoErrors = useRef({});
  const logoPending = useRef({});
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const measurement = useRef(null);
  const request = useRef(null);
  const saving = useRef(false);
  const { contentRef, printIssue } = useTicketPrint(setPrintData, showError, () => setPrintData(null));

  async function copyIssue(id) {
    setBusy(true);
    setNotice(null);
    try {
      const { data: { data: item } } = await axios.get("/api/ticket-issues", { params: { id } });
      if (!getTicketTemplate(item.template_key, item.template_version)) throw new Error();
      request.current = null;
      logoErrors.current = {};
      logoPending.current = {};
      setForm({ ...startingValues, template_key: item.template_key, template_version: item.template_version,
        series: item.series, digits: item.digits, content: item.content });
      setEditor(true);
    } catch (error) {
      showError(error.response?.status === 404 ? "Penerbitan tidak ditemukan." : "Format karcis gagal dimuat.");
    } finally {
      setBusy(false);
    }
  }

  const update = (field, value, inContent = false) => {
    request.current = null;
    setForm((old) => inContent ? { ...old, content: { ...old.content, [field]: value } } : { ...old, [field]: value });
  };
  const useTemplate = () => {
    if (!selection) return;
    if (form?.template_key === selection.key && form.template_version === selection.version) {
      setPicker(false);
      setEditor(true);
      return;
    }
    setForm({
      ...startingValues,
      template_key: selection.key,
      template_version: selection.version,
      content: { ...selection.defaults, headers: selection.defaults.headers.slice(0, 1) },
    });
    request.current = null;
    logoErrors.current = {};
    logoPending.current = {};
    setPicker(false);
    setEditor(true);
  };
  const openPreview = async (event) => {
    event.preventDefault();
    if (checking) return;
    setNotice(null);
    if (Object.values(logoPending.current).some(Boolean)) {
      showError("Tunggu logo selesai dimuat.");
      return;
    }
    const next = validateTicketIssue(form);
    const validation = firstValidationMessage({ ...logoErrors.current, ...next.errors });
    if (validation) { showError(validation); return; }
    setChecking(true);
    try {
      await document.fonts.ready;
      for (const element of measurement.current.querySelectorAll("[data-ticket-fit]")) {
        if (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1) {
          showError(`${fieldNames[element.dataset.ticketFit]} melebihi ruang cetak.`);
          return;
        }
      }
      await axios.post("/api/ticket-issues?preview=1", next.issue);
      setPreview(next.issue);
    } catch (error) {
      const { status, data } = error.response || {};
      showError(firstValidationMessage(data?.errors) || (status === 409 || status === 422 ? data.message : "Pratinjau karcis gagal disiapkan."));
    } finally {
      setChecking(false);
    }
  };

  async function saveAndPrint() {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setNotice(null);
    try {
      request.current ??= createRequestId();
      const { data } = await axios.post("/api/ticket-issues", { ...preview, request_id: request.current });
      setPreview(null);
      setEditor(false);
      setForm(null);
      setNotice({ severity: "success", message: `Karcis Seri ${data.data.series} tersimpan.` });
      setRefreshVersion((version) => version + 1);
      printIssue(data.data);
    } catch (error) {
      const { status, data } = error.response || {};
      if (status === 409 || status === 422) setPreview(null);
      showError(firstValidationMessage(data?.errors) || (status === 409 ? data.message : "Karcis gagal disimpan."));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const field = (name, label, inContent = false, numeric = false) => <TextField key={name} fullWidth
    label={label} value={(inContent ? form.content : form)[name]}
    slotProps={{ htmlInput: numeric ? { inputMode: "numeric" } : undefined }}
    onChange={(event) => update(name, numeric ? event.target.value.replace(/[^0-9]/g, "") : event.target.value, inContent)} />;
  const section = (title, children) => <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3 }}>
    <Stack spacing={2}><Typography variant="h6" fontWeight={700}>{title}</Typography>{children}</Stack>
  </Paper>;
  const sampleOf = (template) => ({ ...sample, template_key: template.key, template_version: template.version, content: template.defaults });
  return (
    <TicketIssueList refreshVersion={refreshVersion} createDisabled={busy} onError={showError} onCopy={copyIssue} onCreate={() => {
      setForm(null);
      setSelection(null);
      logoErrors.current = {};
      logoPending.current = {};
      setNotice(null);
      setPicker(true);
    }}>
      <Notification open={Boolean(notice)} message={notice?.message} severity={notice?.severity}
        onClose={(_, reason) => { if (reason !== "clickaway") setNotice(null); }} />
      <AppModal {...modalClose} open={editor && !picker && !preview} onClose={() => !checking && setEditor(false)}
        title="Isi Karcis" titleDescription="Lengkapi isi karcis dan tentukan rentang nomor yang akan diterbitkan." width={920}>
      {form && <Stack component="form" noValidate onSubmit={openPreview} spacing={2}>
        <Box component="fieldset" disabled={checking} sx={{ display: "flex", flexDirection: "column", gap: 2, border: 0, m: 0, p: 0, minWidth: 0 }}>
        <Stack direction={{ xs: "column", sm: "row" }} gap={1} alignItems={{ sm: "center" }} justifyContent="space-between">
          <Typography fontWeight={700}>{getTicketTemplate(form.template_key, form.template_version)?.name}</Typography>
          <Button variant="outlined" onClick={() => {
            setSelection(null);
            setPicker(true);
          }}>Ganti Template</Button>
        </Stack>
        {section("Header dan logo", <>
          <Box sx={grid}>{["leftLogo", "rightLogo"].map((name, index) => <LogoField key={name}
            label={index === 0 ? "Ganti logo kiri" : "Ganti logo kanan"} value={form.content[name]}
            onChange={(v) => { delete logoErrors.current[name]; update(name, v, true); }}
            onPending={(pending) => { logoPending.current[name] = pending; }}
            onError={(v) => { logoErrors.current[name] = v; }} />)}</Box>
          <TextRows label="Header" rows={form.content.headers} max={3} keepFirst
            onChange={(rows) => update("headers", rows, true)} />
        </>)}
        {section("Penomoran", <Box sx={grid}>{field("series", "Kode seri")}{field("digits", "Jumlah digit", false, true)}
          {field("first_number", "Nomor awal", false, true)}{field("last_number", "Nomor akhir", false, true)}</Box>)}
        {section("Informasi Tambahan", <TextRows label="Informasi tambahan" rows={form.content.rules} max={6}
          onChange={(rows) => update("rules", rows, true)} />)}
        {section("Detail Karcis", <Box sx={grid}>{field("title", "Judul", true)}{field("description", "Nama iuran", true)}
          {field("amount", "Nominal (Rp)", true, true)}{field("unit", "Satuan", true)}</Box>)}
        {section("Footer", <TextRows label="Footer" rows={getTicketFooterLines(form.content.footer)} max={2}
          onChange={(rows) => update("footer", rows, true)} />)}
        </Box>
        <Stack direction={{ xs: "column-reverse", sm: "row" }} spacing={1.5} justifyContent="flex-end" sx={footerSx}>
          <Button variant="contained" sx={cancelSx} disabled={checking} onClick={() => setEditor(false)}>Batal</Button>
          <Button type="submit" variant="contained" sx={actionSx} disabled={busy || checking}>{checking ? "Memeriksa…" : "Pratinjau"}</Button>
        </Stack>
        <div className={styles.measure} aria-hidden ref={measurement}>
          <TicketPair issue={form} number={form.last_number || 1} />
        </div>
      </Stack>}
      </AppModal>
      <AppModal {...modalClose} open={picker} onClose={() => setPicker(false)} title="Pilih Template Karcis"
        titleDescription="Lihat contoh desain dan pilih template untuk penerbitan baru." width={850}>
        <Stack spacing={2}>
          <TextField select fullWidth label="Template karcis"
            value={selection ? templateValue(selection) : ""}
            slotProps={{
              inputLabel: { shrink: true },
              select: {
                displayEmpty: true,
                renderValue: () => selection?.name || <Box component="span" sx={{ color: "text.secondary" }}>Pilih template</Box>,
              },
            }}
            onChange={(event) => setSelection(TICKET_TEMPLATES.find((template) => templateValue(template) === event.target.value) ?? null)}>
            {TICKET_TEMPLATES.map((template) => <MenuItem key={templateValue(template)} value={templateValue(template)}>{template.name}</MenuItem>)}
          </TextField>
          {selection && <Box sx={{ width: "100%", minWidth: 0, p: { xs: 1, sm: 2 }, bgcolor: "action.hover", border: 1, borderColor: "divider", borderRadius: 2 }}>
            <Stack spacing={1.5}>
              <Typography variant="subtitle2" fontWeight={700}>Pratinjau Template</Typography>
              <TicketPreview issue={sampleOf(selection)} />
            </Stack>
          </Box>}
          <Stack direction={{ xs: "column-reverse", sm: "row" }} spacing={1.5} justifyContent="flex-end" sx={footerSx}>
            <Button variant="contained" sx={cancelSx} onClick={() => setPicker(false)}>Batal</Button>
            <Button variant="contained" sx={actionSx} disabled={!selection} onClick={useTemplate}>Gunakan Template</Button>
          </Stack>
        </Stack>
      </AppModal>
      <AppModal {...modalClose} open={Boolean(preview)} onClose={() => !busy && setPreview(null)} title="Pratinjau Karcis"
        titleDescription="Periksa tampilan dan rentang nomor sebelum menyimpan serta mencetak." width={850}>
        {preview && <Stack spacing={2}>
          <PrintPreview issue={preview} paperCode={paperCode} onPaperChange={setPaperCode} disabled={busy} />
          <Stack direction={{ xs: "column-reverse", sm: "row" }} spacing={1.5} justifyContent="flex-end" sx={footerSx}>
            <Button variant="contained" sx={cancelSx} disabled={busy} onClick={() => setPreview(null)}>Kembali Edit</Button>
            <Button variant="contained" sx={actionSx} disabled={busy} onClick={saveAndPrint}>{busy ? "Menyimpan…" : "Simpan & Cetak"}</Button>
          </Stack>
        </Stack>}
      </AppModal>
      <TicketPrintSource contentRef={contentRef} issue={printData} paper={TICKET_PAPERS[paperCode]} />
    </TicketIssueList>
  );
}
