"use client";

import { useId } from "react";
import { Box, Button, TextField } from "@mui/material";
import { Icon } from "@iconify/react";
import FormMessage from "./FormMessage";
import formatRupiah from "@/app/components/formatrupiah/page";
import { calculateMinimumDownPayment } from "@/app/utils/calculateAllPayments";

export default function DownPaymentField({ value, onChange, inputRef, issue, onUseLunas, totalPayment }) {
  const id = useId();
  const messageId = `${id}-message`;
  const warning = issue?.severity === "warning";
  const hint = Number(totalPayment) > 0
    ? `DP minimal ${formatRupiah(calculateMinimumDownPayment(totalPayment))} (40% dari total tagihan).`
    : "";

  return (
    <Box sx={{ minWidth: 0 }}>
      <TextField
        id={id}
        inputRef={inputRef}
        label="Uang Muka (DP)"
        variant="filled"
        fullWidth
        required
        value={formatRupiah(value)}
        onChange={(event) => onChange(event.target.value.replace(/[^0-9]/g, ""))}
        error={Boolean(issue)}
        color="primary"
        slotProps={{ htmlInput: { inputMode: "numeric", "aria-describedby": issue || hint ? messageId : undefined, "aria-invalid": Boolean(issue) } }}
      />
      <FormMessage id={messageId} severity={issue ? "error" : "info"} sx={{ mt: issue || hint ? 1.25 : 0 }}>
        {issue?.message || hint}
      </FormMessage>
      {warning && (
        <Button
          type="button"
          variant="outlined"
          color="primary"
          startIcon={<Icon icon="solar:check-circle-linear" width={18} />}
          onClick={onUseLunas}
          sx={{ mt: 1.25, minHeight: 40, width: { xs: "100%", sm: "auto" }, whiteSpace: "normal", textTransform: "none", fontWeight: 600 }}
        >
          Ubah ke Lunas
        </Button>
      )}
    </Box>
  );
}
