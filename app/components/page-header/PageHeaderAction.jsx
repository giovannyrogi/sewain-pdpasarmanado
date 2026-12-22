"use client";

import { Button } from "@mui/material";
import { Icon } from "@iconify/react";

export default function PageHeaderAction({
  children,
  icon = "solar:add-circle-bold-duotone",
  disabled,
  onClick,
}) {
  return (
    <Button
      fullWidth
      variant="contained"
      startIcon={<Icon icon={icon} />}
      disabled={disabled}
      onClick={onClick}
      sx={(theme) => ({
        minHeight: 46,
        px: { xs: 2, sm: 2.5 },
        borderRadius: 2,
        fontFamily: "Poppins",
        fontWeight: 700,
        textTransform: "none",
        boxShadow: theme.palette.mode === "dark"
          ? "0 6px 14px rgba(255, 152, 0, 0.18)"
          : "0 6px 14px rgba(230, 9, 9, 0.16)",
      })}
    >
      {children}
    </Button>
  );
}
