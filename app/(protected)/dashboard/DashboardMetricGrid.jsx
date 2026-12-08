"use client";

import React from "react";
import { Box, Skeleton, Stack, Typography, useTheme } from "@mui/material";
import { Icon } from "@iconify/react";
import { getDashboardCardSx } from "@/app/components/dashboard/dashboardStyles";
import formatRupiah from "@/app/components/formatrupiah/page";

// Angka keuangan sudah direkonsiliasi API; UI tidak menghitung pajak/JTU lagi.
const buildMetrics = (overview) => {
  const { access = {}, summary = {}, queues = {} } = overview || {};
  const metrics = [];
  if (access.canSeeFinanceOperations) {
    const income = summary.income || {};
    metrics.push(
      {
        label: "Total Pendapatan", value: income.total_with_ppn || 0,
        caption: "Termasuk JTU, PPN, dan selisih pembayaran",
        detail: `PPN: ${formatRupiah(income.total_ppn || 0)}`,
        icon: "solar:chart-square-bold-duotone", color: "primary", money: true,
      },
      {
        label: "Pendapatan Bersih", value: income.total_net || 0,
        caption: "Setelah dikurangi PPN dan PPH",
        detail: `PPH: ${formatRupiah(income.total_pph || 0)}`,
        icon: "solar:wallet-money-bold-duotone", color: "success", money: true,
      },
    );
  }
  if (access.canSeeTenantApprovalQueue) metrics.push({
    label: "Approval Permohonan", value: queues.tenantApproval?.total || 0,
    caption: "Menunggu keputusan role Anda",
    icon: "solar:clipboard-check-bold-duotone", color: "info",
  });
  if (access.canSeeContractBookMetric) metrics.push({
    label: "Buku Kontrak", value: summary.contractsCreated || 0,
    caption: "Total dokumen kontrak yang sudah dibuat",
    icon: "solar:document-text-bold-duotone", color: "primary",
  });
  return metrics;
};

export default function DashboardMetricGrid({ overview, loading }) {
  const theme = useTheme();
  const metrics = buildMetrics(overview);
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))", xl: `repeat(${Math.max(metrics.length, 2)}, minmax(0, 1fr))` }, gap: 1.5 }}>
      {(loading ? Array.from({ length: metrics.length || 2 }) : metrics).map((metric, index) => (
        <Box key={metric?.label || index} sx={getDashboardCardSx(theme, { p: 2, minWidth: 0, minHeight: 160 })}>
          {loading ? <Stack spacing={1}><Skeleton width="70%" /><Skeleton height={40} /><Skeleton width="85%" /></Stack> : (
            <Stack spacing={1.25}>
              <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                <Typography sx={{ fontWeight: 700, fontSize: 13 }}>{metric.label}</Typography>
                <Icon icon={metric.icon} width={24} color={theme.palette[metric.color].main} />
              </Stack>
              <Typography sx={{ fontWeight: 700, fontSize: metric.money ? 22 : 28, lineHeight: 1.4, fontVariantNumeric: "tabular-nums", overflowWrap: "anywhere" }}>
                {metric.money ? formatRupiah(metric.value) : metric.value}
              </Typography>
              <Typography sx={{ color: theme.ui.mutedText, fontSize: 12 }}>{metric.caption}</Typography>
              {metric.detail && <Typography sx={{ fontWeight: 600, fontSize: 12, overflowWrap: "anywhere" }}>{metric.detail}</Typography>}
            </Stack>
          )}
        </Box>
      ))}
    </Box>
  );
}
