"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import axios from "axios";
import { Box, Button, ButtonBase, Chip, FormHelperText, IconButton, MenuItem, Pagination, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import { Icon } from "@iconify/react";
import AppModal from "@/app/components/modals/AppModal";
import Notification from "@/app/components/Notification";
import FormMessage from "@/app/components/forms/FormMessage";
import TicketIssueList from "../TicketIssueList";
import TicketSeriesMessage from "../TicketSeriesMessage";
import { useTicketFormValidation } from "../useTicketFormValidation";
import { formatRupiahInput, parseRupiahInput } from "@/app/utils/rupiahInput";
import { formatTicketNumber, getTicketFooterLines, getTicketTemplate, MAX_TICKET_CORRECTION_REASON, normalizeTicketNumberInput, sameTicketContent, TICKET_LOGO_FORMAT_ERROR, TICKET_LOGO_MAX_BYTES, TICKET_LOGO_MAX_MB, TICKET_LOGO_MAX_PIXELS, TICKET_NO_CHANGES_MESSAGE, TICKET_TEMPLATES, validateTicketIssue } from "@/app/utils/ticketIssue";
import { getTicketsPerSheet, TICKET_PAPERS, TicketPair, TicketPaperPreview, TicketPreview, TicketPrintSource, useTicketPrint } from "../TicketSheet";
import styles from "../ticket.module.css";

const startingValues = { series: "K", first_number: "", last_number: "", digits: 6 };
const sample = { series: "K", first_number: 1, last_number: 1, digits: 6 };
const formGap = { xs: 2.5, sm: 3 };
const grid = { display: "grid", gap: formGap, gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" } };
const formHelperText = { sx: { mx: 0 } };
const modalClose = { closeOnBackdrop: false, closeOnEscape: false };
const footerSx = { pt: 2, borderTop: 1, borderColor: "divider" };
const actionSx = { borderRadius: 2, fontWeight: 700, textTransform: "none", minHeight: 44 };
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
  const [expanded, setExpanded] = useState(false);
  const paper = TICKET_PAPERS[paperCode];
  const count = issue.last_number - issue.first_number + 1;
  const perSheet = getTicketsPerSheet(paper);
  const pageCount = Math.ceil(count / perSheet);
  const summary = [
    ["Kode seri", issue.series],
    ["Rentang nomor", `${formatTicketNumber(issue.first_number, issue.digits)}–${formatTicketNumber(issue.last_number, issue.digits)}`],
    ["Jumlah", `${count} karcis`],
  ];

  return <Stack spacing={formGap}>
    <Box component="dl" sx={{ ...grid, gridTemplateColumns: { xs: "1fr", sm: "1fr 2fr 1fr" }, gap: { xs: 1.5, sm: 2 }, m: 0 }}>
      {summary.map(([label, value]) => (
        <Paper key={label} component="div" variant="outlined" sx={{ px: 1.5, py: 1, borderRadius: 2, bgcolor: "action.hover" }}>
          <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
          <Typography component="dd" variant="body2" fontWeight={700} sx={{ m: 0, fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}>{value}</Typography>
        </Paper>
      ))}
    </Box>
    <Paper variant="outlined" sx={{ p: { xs: 1.75, sm: 2.5 }, borderRadius: 2, bgcolor: "action.hover" }}>
      <Stack spacing={formGap}>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2} justifyContent="space-between" alignItems={{ sm: "center" }}>
          <Stack alignItems="flex-start" spacing={0.5}>
            <Typography fontWeight={700}>Pratinjau Lembar</Typography>
            <Chip size="small" variant="outlined" label={`${pageCount} lembar · Maks. ${perSheet} karcis per lembar`} />
          </Stack>
          <TextField select size="small" label="Ukuran kertas" value={paperCode} disabled={disabled}
            sx={{ width: { xs: "100%", sm: 200 }, "& .MuiInputBase-root": { minHeight: 44 } }} onChange={(event) => {
              onPaperChange(event.target.value);
              setPage(1);
            }}>
            {Object.entries(TICKET_PAPERS).map(([code, { width, height }]) =>
              <MenuItem key={code} value={code}>{code} ({width} × {height} mm)</MenuItem>)}
          </TextField>
        </Stack>
        <Box sx={{ position: "relative", width: "100%", maxWidth: 520, alignSelf: "center" }}>
          <TicketPaperPreview issue={issue} paper={paper} page={page} />
          <Tooltip title="Perbesar pratinjau lembar">
            <ButtonBase aria-label="Perbesar pratinjau lembar" disabled={disabled} onClick={() => setExpanded(true)}
              sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", alignItems: "flex-start", justifyContent: "flex-end",
                p: 1, cursor: "zoom-in", "&.Mui-focusVisible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 } }}>
              <Box component="span" sx={{ display: "grid", placeItems: "center", width: 44, height: 44,
                borderRadius: 1, bgcolor: "background.paper", color: "text.primary", boxShadow: 2 }}>
                <Icon icon="solar:maximize-square-minimalistic-linear" width={22} />
              </Box>
            </ButtonBase>
          </Tooltip>
        </Box>
        <Stack alignItems="center" spacing={1.25}>
          <Typography variant="caption" color="text.secondary" aria-live="polite">Lembar {page} dari {pageCount}</Typography>
          {pageCount > 1 && <Pagination count={pageCount} page={page} onChange={(_, next) => setPage(next)}
            siblingCount={0} boundaryCount={1} disabled={disabled} aria-label="Navigasi lembar pratinjau"
            sx={{ "& .MuiPagination-ul": { justifyContent: "center", rowGap: 0.75 },
              "& .MuiPaginationItem-root": { minWidth: 40, height: 44, mx: 0.25 } }} />}
        </Stack>
      </Stack>
    </Paper>
    <Typography variant="caption" color="text.secondary">
      Di dialog cetak, gunakan ukuran {paperCode} yang sama dan skala 100%. Jika F4 tidak tersedia, pilih ukuran khusus 210 × 330 mm.
    </Typography>
    <AppModal open={expanded} onClose={() => setExpanded(false)} title={`Pratinjau Lembar ${page} dari ${pageCount}`}
      titleDescription={`Ukuran kertas ${paperCode}`} width={860} icon="solar:maximize-square-minimalistic-linear">
      {/* Use the same HTML sheet so text remains sharp when enlarged. */}
      <Box role="region" tabIndex={0} aria-label="Lembar karcis diperbesar" sx={{ overflowX: "auto", pb: 1.25 }}>
        <Box sx={{ minWidth: 620 }}>
          <TicketPaperPreview issue={issue} paper={paper} page={page} expanded />
        </Box>
      </Box>
    </AppModal>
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

function TextRows({ label, rows, max, onChange, keepFirst = false, errorAt, onTouch }) {
  return <Stack spacing={2}>
    <Typography variant="body2" color="text.secondary">{rows.length} dari {max} baris</Typography>
    {rows.map((row, index) => {
      const error = errorAt(index);
      return (
        <Stack direction="row" spacing={1.25} key={index} alignItems="flex-start">
          <TextField fullWidth label={`${label} ${index + 1}`} value={row} error={Boolean(error)}
            slotProps={{ formHelperText }}
            helperText={error} data-ticket-invalid={error ? "" : undefined} onBlur={() => onTouch(index)}
            onChange={(e) => onChange(rows.map((value, i) => i === index ? e.target.value : value))} />
          <Button type="button" aria-label={`Hapus ${label} ${index + 1}`} disabled={index === 0 && keepFirst}
            sx={{ minWidth: 44, minHeight: 48, flexShrink: 0 }} onClick={() => onChange(rows.filter((_, i) => i !== index))}>
            <Icon icon="solar:trash-bin-trash-linear" width={20} />
          </Button>
        </Stack>
      );
    })}
    <Button type="button" fullWidth variant="outlined" startIcon={<Icon icon="solar:add-circle-bold-duotone" />}
      disabled={rows.length >= max} sx={{ ...actionSx, minHeight: 44 }}
      onClick={() => onChange([...rows, ""])}>Tambah baris {label.toLowerCase()}</Button>
  </Stack>;
}

function LogoField({ side, value, defaultLogo, onChange, onError, onPending, error }) {
  const errorId = useId();
  const label = `${value ? "Ganti" : "Unggah"} logo ${side}`;
  const logoActionLabel = value ? `Hapus logo ${side}` : `Kembalikan logo bawaan ${side}`;
  const hasLogoAction = Boolean(value || defaultLogo);
  const thumbnailSx = { width: { xs: 52, sm: 72, md: 88 }, aspectRatio: "1", flexShrink: 0, borderRadius: 1 };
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
  function toggleDefaultLogo() {
    // Ignore pending uploads after removing or restoring the logo.
    uploadVersion.current += 1;
    onPending(false);
    onChange(value ? null : defaultLogo);
  }
  return <Stack spacing={0.75} useFlexGap sx={{ position: "relative", minWidth: 0 }} data-ticket-invalid={error ? "" : undefined}>
    <Button component="label" variant="outlined" color={error ? "error" : "primary"}
      sx={{ justifyContent: "flex-start", textAlign: "left", textTransform: "none", borderRadius: 2, gap: { xs: 1, sm: 1.5 }, p: 1.25, pr: hasLogoAction ? 6.5 : 1.25, minHeight: { xs: 86, sm: 94, md: 110 } }}>
      {value ? (
        <Box component="img" src={value} alt="" sx={{ ...thumbnailSx, objectFit: "contain", bgcolor: "white", p: 0.5 }} />
      ) : (
        <Box aria-hidden="true" sx={{ ...thumbnailSx, display: "grid", placeItems: "center", bgcolor: "action.hover", color: "text.secondary" }}>
          <Icon icon="solar:gallery-linear" width={23} />
        </Box>
      )}
      <Box component="span" sx={{ minWidth: 0 }}>
        <Typography component="span" display="block" fontWeight={700}>{label}</Typography>
        {!value && <Typography component="span" display="block" variant="caption" color="text.secondary">Tanpa logo</Typography>}
        <Typography component="span" display="block" variant="caption" color="text.secondary">
          JPG atau PNG, maksimal {TICKET_LOGO_MAX_MB} MB
        </Typography>
        <Typography component="span" display="block" variant="caption" color="text.secondary">
          Disarankan 512 × 512 piksel
        </Typography>
      </Box>
      <Box component="input" type="file" accept=".jpg,.jpeg,.png,image/png,image/jpeg" aria-label={label} onChange={upload}
        aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
        sx={{ position: "absolute", width: 1, height: 1, opacity: 0 }} />
    </Button>
    {hasLogoAction && (
      <Tooltip title={logoActionLabel}>
        <IconButton type="button" aria-label={logoActionLabel} color={value ? "error" : "primary"} onClick={toggleDefaultLogo}
          sx={{ position: "absolute", top: 4, right: 4, width: 44, height: 44 }}>
          <Icon icon={value ? "solar:trash-bin-trash-linear" : "solar:restart-linear"} width={20} />
        </IconButton>
      </Tooltip>
    )}
    {error && <FormHelperText id={errorId} error>{error}</FormHelperText>}
  </Stack>;
}

export default function CreateTicketPage() {
  const [selection, setSelection] = useState(null);
  const [form, setForm] = useState(null);
  const [correction, setCorrection] = useState(null);
  const [reason, setReason] = useState("");
  const [picker, setPicker] = useState(false);
  const [editor, setEditor] = useState(false);
  const [preview, setPreview] = useState(null);
  const [paperCode, setPaperCode] = useState("A4");
  const [printData, setPrintData] = useState(null);
  const [notice, setNotice] = useState(null);
  const showError = useCallback((message) => setNotice({ message, severity: "error" }), []);
  const logoPending = useRef({});
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const measurement = useRef(null);
  const request = useRef(null);
  const saving = useRef(false);
  const editorOpen = editor && !picker && !preview;
  const formTemplate = form && getTicketTemplate(form.template_key, form.template_version);
  const validation = useTicketFormValidation(form, editorOpen && !checking && !busy, editorOpen && !correction);
  const unchangedCorrection = correction && preview && sameTicketContent(correction.originalContent, preview.content);
  const { contentRef, printIssue } = useTicketPrint(setPrintData, showError, () => setPrintData(null));

  async function loadIssueForm(id, edit = false) {
    setBusy(true);
    setNotice(null);
    try {
      const { data: { data: item } } = await axios.get("/api/ticket-issues", { params: { id } });
      if (edit && !item.can_edit) {
        showError("Anda tidak dapat mengedit penerbitan ini.");
        return;
      }
      if (!getTicketTemplate(item.template_key, item.template_version)) throw new Error();
      request.current = null;
      validation.reset();
      logoPending.current = {};
      setCorrection(edit ? {
        id: item.id, revision: item.revision, originalContent: validateTicketIssue(item).issue.content,
      } : null);
      setReason("");
      setForm({
        ...startingValues,
        template_key: item.template_key, template_version: item.template_version,
        series: item.series, digits: item.digits, content: item.content,
        ...(edit ? { first_number: item.first_number, last_number: item.last_number } : {}),
      });
      setEditor(true);
    } catch (error) {
      showError(error.response?.status === 404 ? "Penerbitan tidak ditemukan." : "Data karcis gagal dimuat.");
    } finally {
      setBusy(false);
    }
  }

  const update = (field, value, inContent = false) => {
    request.current = null;
    validation.clear(field);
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
    validation.reset();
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
    if (Object.values({ ...validation.external, ...validation.errors }).some(Boolean)) {
      validation.showErrors();
      if (validation.errors.template) showError(validation.errors.template);
      return;
    }
    setChecking(true);
    try {
      await document.fonts.ready;
      for (const element of measurement.current.querySelectorAll("[data-ticket-fit]")) {
        if (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1) {
          validation.showErrors({ [element.dataset.ticketFit]: "Isian melebihi ruang cetak. Persingkat teks." });
          return;
        }
      }
      // Koreksi memakai nomor yang sudah tercatat, jadi bukan penerbitan baru.
      if (!correction) await axios.post("/api/ticket-issues?preview=1", validation.issue);
      setPreview(validation.issue);
    } catch (error) {
      const { status, data } = error.response || {};
      if (Object.keys(data?.errors || {}).length) validation.showErrors(data.errors);
      else showError([409, 422].includes(status) && data?.message ? data.message : "Pratinjau karcis gagal disiapkan.");
    } finally {
      setChecking(false);
    }
  };

  async function saveAndPrint() {
    if (saving.current || !preview || (correction && (unchangedCorrection || !reason.trim()))) return;
    saving.current = true;
    setBusy(true);
    setNotice(null);
    try {
      if (correction) {
        await axios.patch("/api/ticket-issues", {
          revision: correction.revision, content: preview.content,
          reason: reason.trim(),
        }, { params: { id: correction.id } });
        setPreview(null);
        setEditor(false);
        setForm(null);
        setCorrection(null);
        setNotice({ severity: "success", message: "Isi karcis diperbarui. Nomor karcis tetap sama." });
        setRefreshVersion((version) => version + 1);
        return;
      }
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
      if (Object.keys(data?.errors || {}).length) validation.showErrors(data.errors);
      else showError([403, 404, 409, 422, 503].includes(status) && data?.message
        ? data.message : "Karcis gagal disimpan.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const field = (name, label, inContent = false, numeric = false) => {
    const locked = Boolean(correction && !inContent);
    const error = !locked && validation.fieldError(name);
    const isAmount = name === "amount";
    const currentValue = (inContent ? form.content : form)[name];
    return <TextField key={name} fullWidth label={label} value={isAmount ? formatRupiahInput(currentValue) : currentValue}
      disabled={locked} error={Boolean(error)} helperText={error || undefined}
      data-ticket-invalid={error ? "" : undefined} onBlur={() => validation.touch(name)}
      slotProps={{ formHelperText, htmlInput: numeric ? { inputMode: "numeric" } : undefined }}
      onChange={({ target: { value } }) => {
        const next = isAmount ? parseRupiahInput(value) : numeric ? normalizeTicketNumberInput(value) : value;
        // Ticket prices are whole rupiah; only the displayed value is formatted.
        if (isAmount && (next === null || next.includes("."))) return;
        if (name === "last_number" && next) validation.touch(name);
        update(name, next, inContent);
      }} />;
  };
  const textRows = (name, label, rows, max, keepFirst = false) => (
    <TextRows label={label} rows={rows} max={max} keepFirst={keepFirst}
      errorAt={(index) => validation.fieldError(`${name}.${index}`) || (index === 0 && validation.fieldError(name))}
      onTouch={(index) => {
        validation.touch(`${name}.${index}`);
        if (index === 0) validation.touch(name);
      }}
      onChange={(values) => update(name, values, true)} />
  );
  const section = (title, children) => <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3 }}>
    <Stack spacing={formGap}><Typography variant="h6" fontWeight={700}>{title}</Typography>{children}</Stack>
  </Paper>;
  const sampleOf = (template) => ({ ...sample, template_key: template.key, template_version: template.version, content: template.defaults });
  return (
    <TicketIssueList refreshVersion={refreshVersion} createDisabled={busy} onError={showError} onNotice={setNotice}
      onCopy={(id) => loadIssueForm(id)} onEdit={(id) => loadIssueForm(id, true)} onCreate={() => {
      setForm(null);
      setCorrection(null);
      setSelection(null);
      validation.reset();
      logoPending.current = {};
      setNotice(null);
      setPicker(true);
    }}>
      <Notification open={Boolean(notice)} message={notice?.message} severity={notice?.severity}
        onClose={(_, reason) => { if (reason !== "clickaway") setNotice(null); }} />
      <AppModal {...modalClose} open={editorOpen} onClose={() => !checking && setEditor(false)}
        title={correction ? "Edit Isi Karcis" : "Isi Karcis"}
        titleDescription={correction ? "Perbaiki isi penerbitan tanpa mengubah nomor karcis." : "Lengkapi isi karcis dan tentukan rentang nomor yang akan diterbitkan."} width={920}>
      {form && <Stack component="form" ref={validation.formRef} noValidate onSubmit={openPreview} spacing={formGap}>
        <Box component="fieldset" disabled={checking} sx={{ display: "flex", flexDirection: "column", gap: formGap, border: 0, m: 0, p: 0, minWidth: 0 }}>
        <Stack direction={{ xs: "column", sm: "row" }} gap={1} alignItems={{ sm: "center" }} justifyContent="space-between">
          <Typography fontWeight={700}>{formTemplate?.name}</Typography>
          {!correction && <Button variant="outlined" onClick={() => {
            setSelection(null);
            setPicker(true);
          }}>Ganti Template</Button>}
        </Stack>
        {section("Header dan logo", <>
          <Box sx={grid}>{["leftLogo", "rightLogo"].map((name, index) => <LogoField key={name}
            side={index === 0 ? "kiri" : "kanan"} value={form.content[name]} defaultLogo={formTemplate?.defaults[name]}
            onChange={(v) => update(name, v, true)}
            onPending={(pending) => { logoPending.current[name] = pending; }}
            error={validation.fieldError(name)}
            onError={(message) => validation.setFieldError(name, message)} />)}</Box>
          {textRows("headers", "Header", form.content.headers, 3, true)}
        </>)}
        {section("Penomoran", <>
          <Box sx={grid}>{field("series", "Kode seri")}{field("digits", "Jumlah digit", false, true)}
            {field("first_number", "Nomor awal", false, true)}{field("last_number", "Nomor akhir", false, true)}</Box>
          {correction ? <FormMessage>Anda hanya bisa mengubah isi karcis. Kode seri, nomor awal dan akhir, serta jumlah digit tidak bisa diubah.</FormMessage>
            : <TicketSeriesMessage value={form.series} />}
        </>)}
        {section("Informasi Tambahan", textRows("rules", "Informasi tambahan", form.content.rules, 6))}
        {section("Detail Karcis", <Box sx={grid}>{field("title", "Judul", true)}{field("description", "Nama iuran", true)}
          {field("amount", "Nominal", true, true)}{field("unit", "Satuan", true)}</Box>)}
        {section("Footer", textRows("footer", "Footer", getTicketFooterLines(form.content.footer), 2))}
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
        titleDescription={correction ? "Periksa hasil koreksi sebelum menyimpan." : "Periksa tampilan dan rentang nomor sebelum menyimpan serta mencetak."} width={850}>
        {preview && <Stack spacing={formGap}>
          <PrintPreview issue={preview} paperCode={paperCode} onPaperChange={setPaperCode} disabled={busy} />
          {unchangedCorrection && <FormMessage>{TICKET_NO_CHANGES_MESSAGE}</FormMessage>}
          {correction && !unchangedCorrection && (
            <TextField label="Alasan koreksi" required multiline minRows={2} value={reason} disabled={busy}
              slotProps={{ htmlInput: { maxLength: MAX_TICKET_CORRECTION_REASON } }}
              onChange={(event) => setReason(event.target.value)} />
          )}
          <Stack direction={{ xs: "column-reverse", sm: "row" }} spacing={1.5} justifyContent="flex-end" sx={footerSx}>
            <Button variant="contained" sx={cancelSx} disabled={busy} onClick={() => setPreview(null)}>Kembali Edit</Button>
            <Button variant="contained" sx={actionSx} disabled={busy || Boolean(correction && (unchangedCorrection || !reason.trim()))}
              onClick={saveAndPrint}>{busy ? "Menyimpan…" : correction ? "Simpan Koreksi" : "Simpan & Cetak"}</Button>
          </Stack>
        </Stack>}
      </AppModal>
      <TicketPrintSource contentRef={contentRef} issue={printData} paper={TICKET_PAPERS[paperCode]} />
    </TicketIssueList>
  );
}
