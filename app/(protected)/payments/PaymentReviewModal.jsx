"use client";

import { Box, Button, darken, Divider, Stack, TextField, Typography } from "@mui/material";
import { Icon } from "@iconify/react";
import AppModal from "@/app/components/modals/AppModal";
import FormMessage from "@/app/components/forms/FormMessage";
import formatRupiah from "@/app/components/formatrupiah/page";
import { roundPaymentMoney } from "@/app/utils/calculateAllPayments";

export default function PaymentReviewModal({ open, busy, amount, balance, reason, onReasonChange,
  tenant, room, stage, date, onClose, onConfirm, onPreview }) {
  const difference = Math.max(0, roundPaymentMoney(Number(amount) - Number(balance)));
  const rows = [["Penyewa", tenant], ["Ruangan", room], ["Tahap pembayaran", stage],
    ["Tanggal pembayaran", date], ["Tagihan tersisa", formatRupiah(balance)],
    ["Nominal dibayar", formatRupiah(amount)],
    ...(difference > 0 ? [["Kelebihan pembayaran", `+${formatRupiah(difference)}`]] : []),
    ["Sisa tagihan", formatRupiah(Math.max(0, roundPaymentMoney(Number(balance) - Number(amount))))]];
  return (
    <AppModal open={open} title="Periksa Pembayaran" width={620}
      titleDescription="Pastikan nominal dan bukti pembayaran sudah sesuai."
      icon="solar:wallet-check-bold-duotone" showCloseButton={!busy} onClose={busy ? undefined : onClose}>
      <Box component="form" onSubmit={onConfirm}>
        <Stack spacing={2}>
          <Box component="dl" sx={{ m: 0 }}>
            {rows.map(([label, value]) => (
              <Box key={label} sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" },
                gap: 0.5, py: 1, borderBottom: 1, borderColor: "divider", minWidth: 0 }}>
                <Typography component="dt" sx={{ fontSize: 13, color: (theme) => theme.ui?.mutedText || theme.palette.text.secondary }}>{label}</Typography>
                <Typography component="dd" sx={{ m: 0, fontSize: 14, fontWeight: 700, overflowWrap: "anywhere",
                  textAlign: { xs: "left", sm: "right" }, color: (theme) => label === "Kelebihan pembayaran" ? (theme.palette.mode === "dark" ? theme.palette.warning.light : darken(theme.palette.warning.main, 0.55)) : theme.palette.text.primary }}>
                  {value || "-"}
                </Typography>
              </Box>
            ))}
          </Box>
          <Button variant="outlined" startIcon={<Icon icon="solar:eye-bold-duotone" />} onClick={onPreview} disabled={busy}>
            Lihat Bukti Transfer
          </Button>
          {difference > 0 && <>
            <FormMessage severity="warning">Pembayaran lebih {formatRupiah(difference)}. Kelebihannya dicatat terpisah dari tagihan.</FormMessage>
            <TextField label="Catatan kelebihan pembayaran" value={reason} required multiline minRows={3}
              disabled={busy} fullWidth onChange={(event) => onReasonChange(event.target.value)}
              slotProps={{ htmlInput: { maxLength: 1000 } }}
              sx={{ "& .MuiFormHelperText-root, & .MuiInputLabel-root": { color: (theme) => theme.ui?.mutedText || theme.palette.text.secondary } }}
              helperText='Jelaskan kelebihannya. Jika belum diketahui, tulis "Belum dikonfirmasi".' />
          </>}
          <Typography sx={{ color: (theme) => theme.ui?.mutedText || theme.palette.text.secondary, fontSize: 13 }}>Pembayaran berlaku setelah disetujui keuangan.</Typography>
          <Divider />
          <Stack direction={{ xs: "column-reverse", sm: "row" }} spacing={1.5} justifyContent="flex-end">
            <Button variant="outlined" disabled={busy} onClick={onClose} startIcon={<Icon icon="solar:arrow-left-linear" />}>Kembali ke Form</Button>
            <Button type="submit" variant="contained" disabled={busy || (difference > 0 && !reason.trim())}
              startIcon={<Icon icon="solar:check-circle-linear" />}>{busy ? "Mengirim..." : "Konfirmasi & Kirim"}</Button>
          </Stack>
        </Stack>
      </Box>
    </AppModal>
  );
}
