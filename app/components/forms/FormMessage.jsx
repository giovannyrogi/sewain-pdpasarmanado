"use client";

import { alpha, Box, darken, lighten } from "@mui/material";
import ErrorOutline from "@mui/icons-material/ErrorOutline";

// Presentation only: each form owns its validation and message content.
export default function FormMessage({ id, severity = "info", children, sx }) {
  const isError = severity === "error";

  return (
    <Box aria-live="polite" aria-atomic="true" sx={sx}>
      {children && (
        <Box
          id={id}
          sx={(theme) => {
            const isDark = theme.palette.mode === "dark";
            const accent = isError ? theme.palette.error.main : theme.palette.primary.main;
            return {
              p: 1.25, borderRadius: 1, minWidth: 0,
              display: "flex", alignItems: "flex-start", gap: 0.75,
              bgcolor: alpha(accent, 0.12),
              color: isDark ? (isError ? lighten(accent, 0.35) : accent) : darken(accent, 0.3),
              fontFamily: theme.typography.fontFamily,
              fontSize: "0.8125rem", fontWeight: 700, lineHeight: 1.6,
              textAlign: "justify", textAlignLast: "left", overflowWrap: "anywhere",
            };
          }}
        >
          {isError && <ErrorOutline sx={{ fontSize: 18, flexShrink: 0, mt: "2px" }} aria-hidden="true" />}
          <Box component="span" sx={{ minWidth: 0, flex: 1 }}>{children}</Box>
        </Box>
      )}
    </Box>
  );
}
