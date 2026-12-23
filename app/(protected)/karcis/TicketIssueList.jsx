"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import { Button, Stack } from "@mui/material";
import PageHeader from "@/app/components/page-header/PageHeader";
import DataTableShell from "@/app/components/data-table/DataTableShell";
import ReusableAntTable from "@/app/components/data-table/ReusableAntTable";
import TableActionButton from "@/app/components/data-table/TableActionButton";
import PageHeaderAction from "@/app/components/page-header/PageHeaderAction";
import CrudConfirmModal from "@/app/components/crud/CrudConfirmModal";
import { formatRupiahInput } from "@/app/utils/rupiahInput";
import { formatTicketNumber, getTicketTemplate } from "@/app/utils/ticketIssue";
import { TicketPrintSource, useTicketPrint } from "./TicketSheet";

const formatDate = new Intl.DateTimeFormat("id-ID", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Makassar",
});
const formatRange = (row) =>
  `Seri ${row.series} · ${formatTicketNumber(row.first_number, row.digits)}–${formatTicketNumber(row.last_number, row.digits)}`;

export default function TicketIssueList({ onCreate, onCopy, onEdit, onError, onNotice, createDisabled, refreshVersion = 0, children }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [printing, setPrinting] = useState(false);
  const [printData, setPrintData] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const { contentRef, printIssue } = useTicketPrint(setPrintData, onError, () => {
    setPrinting(false);
    setPrintData(null);
  });

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(false);
    const timeout = setTimeout(async () => {
      try {
        const { data } = await axios.get("/api/ticket-issues", {
          params: { page, search }, signal: controller.signal,
        });
        setRows(data.data);
        setTotal(data.total);
      } catch (error) {
        if (!controller.signal.aborted) {
          setRows([]);
          setTotal(0);
          setLoadError(true);
          onError(error.response?.status === 503 ? "Penyimpanan karcis belum siap." : "Daftar karcis gagal dimuat.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 200);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [page, search, refreshVersion, retry, onError]);

  useEffect(() => {
    if (refreshVersion) {
      setSearch("");
      setPage(1);
    }
  }, [refreshVersion]);

  async function reprint(id) {
    setPrinting(true);
    try {
      const { data } = await axios.get("/api/ticket-issues", { params: { id } });
      printIssue(data.data);
    } catch (error) {
      setPrinting(false);
      onError(error.response?.status === 404 ? "Penerbitan tidak ditemukan." : "Karcis gagal dimuat untuk cetak ulang.");
    }
  }

  async function deleteIssue() {
    if (!deleteTarget?.can_delete || deleting) return;
    setDeleting(true);
    try {
      const { data } = await axios.delete("/api/ticket-issues", { params: { id: deleteTarget.id } });
      setDeleteTarget(null);
      if (rows.length === 1 && page > 1) setPage(page - 1);
      else setRetry((value) => value + 1);
      onNotice({ severity: data.warning ? "warning" : "success", message: data.warning || "Penerbitan karcis berhasil dihapus." });
    } catch (error) {
      setDeleteTarget(null);
      if (error.response?.status === 404) {
        if (rows.length === 1 && page > 1) setPage(page - 1);
        else setRetry((value) => value + 1);
      }
      onError(error.response?.data?.message || "Penerbitan karcis gagal dihapus.");
    } finally {
      setDeleting(false);
    }
  }

  const columns = [
    { title: "Nama iuran", dataIndex: "description", key: "description", width: 220 },
    { title: "Template", key: "template", width: 190, render: (_, row) =>
      getTicketTemplate(row.template_key, row.template_version)?.name || row.template_key },
    { title: "Rentang nomor", key: "range", width: 205, render: (_, row) => formatRange(row) },
    { title: "Jumlah", key: "count", width: 80, render: (_, row) => row.last_number - row.first_number + 1 },
    { title: "Harga Karcis", dataIndex: "amount", key: "amount", width: 160, align: "right",
      render: (value) => <span style={{ whiteSpace: "nowrap" }}>{formatRupiahInput(value) || "-"}</span> },
    { title: "Penerbit", dataIndex: "issuer_name", key: "issuer", width: 160 },
    { title: "Waktu (WITA)", dataIndex: "issued_at", key: "issued_at", width: 165, render: (value) => formatDate.format(new Date(value)) },
    { title: "Aksi", key: "actions", width: 180, align: "center", render: (_, row) =>
      <Stack direction="row" spacing={0.75} justifyContent="center">
        {row.can_edit && (
          <TableActionButton title="Edit Isi Karcis" icon="solar:pen-bold-duotone" color="info"
            disabled={createDisabled || printing} onClick={() => onEdit(row.id)} />
        )}
        <TableActionButton title="Pakai Format Ini" icon="solar:copy-bold-duotone" color="success"
          disabled={createDisabled} onClick={() => onCopy(row.id)} />
        <TableActionButton title="Cetak Ulang" icon="solar:printer-bold-duotone" color="primary"
          disabled={printing} onClick={() => reprint(row.id)} />
        {row.can_delete && (
          <TableActionButton title="Hapus Penerbitan" icon="solar:trash-bin-trash-bold-duotone" color="error"
            disabled={createDisabled || printing || deleting} onClick={() => setDeleteTarget(row)} />
        )}
      </Stack> },
  ];

  return <Stack spacing={2} sx={{ width: "100%", minWidth: 0, p: { xs: 1.25, sm: 2 } }}>
    <PageHeader
      breadcrumbs={[
        { label: "Penerbitan Karcis", path: "#", icon: "solar:ticket-bold-duotone" },
        { label: "Daftar Karcis", path: "/karcis/buat", icon: "solar:document-add-bold-duotone" },
      ]}
      title="Daftar Karcis"
      description="Buat karcis, telusuri penerbitan, gunakan kembali format, atau cetak ulang."
      icon="solar:ticket-bold-duotone"
      actionSx={{ width: { xs: "100%", md: "auto" } }}
      action={<PageHeaderAction
        disabled={createDisabled}
        onClick={onCreate}
      >Buat Karcis</PageHeaderAction>}
    />
    <DataTableShell title="Daftar Penerbitan" description={loadError || loading ? undefined : `${total} penerbitan`} searchValue={search}
      headerAction={loadError && <Button onClick={() => setRetry((value) => value + 1)}>Muat ulang</Button>}
      searchPlaceholder="Cari seri, nomor, nama iuran, atau penerbit"
      onSearchChange={(value) => { setSearch(value); setPage(1); }}>
      <ReusableAntTable rowKey="id" columns={columns} dataSource={rows} loading={loading}
        locale={{ emptyText: loadError ? "—" : search.trim() ? "Tidak ada hasil pencarian." : "Belum ada penerbitan karcis." }}
        scroll={{ x: 1360 }} pagination={{ current: page, total, pageSize: 10, showSizeChanger: false }}
        onChange={(pagination) => setPage(pagination.current)} />
    </DataTableShell>
    <TicketPrintSource contentRef={contentRef} issue={printData} />
    <CrudConfirmModal open={Boolean(deleteTarget)} title="Hapus Penerbitan?"
      titleDescription={deleteTarget ? formatRange(deleteTarget) : undefined}
      description="Data penerbitan, riwayat koreksi, dan file logonya akan dihapus permanen. Nomor karcis ini bisa dipakai lagi."
      confirmLabel="Hapus" loading={deleting} loadingLabel="Menghapus penerbitan..."
      onClose={() => setDeleteTarget(null)} onConfirm={deleteIssue} />
    {children}
  </Stack>;
}
