"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import FormMessage from "@/app/components/forms/FormMessage";
import { isTicketSeries, normalizeTicketSeries } from "@/app/utils/ticketIssue";

export default function TicketSeriesMessage({ value }) {
  const series = normalizeTicketSeries(value);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!isTicketSeries(series)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await axios.get("/api/ticket-issues", {
          params: { series }, signal: controller.signal,
        });
        if (!controller.signal.aborted) setResult({ series, data: data.data });
      } catch {
        if (!controller.signal.aborted) setResult({ series, error: true });
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [series]);

  if (!isTicketSeries(series)) return null;
  if (result?.series !== series) return <FormMessage>Memeriksa nomor seri {series}...</FormMessage>;
  if (result.error) return <FormMessage severity="error">Nomor seri {series} belum bisa diperiksa. Rentang tetap diperiksa saat pratinjau.</FormMessage>;

  const { highest_number: highest, next_number: next } = result.data;
  return (
    <FormMessage>
      {highest === null
        ? `Seri ${series} belum pernah dipakai. Nomor Awal bisa diisi ${next}.`
        : next === null
          ? `Seri ${series}: nomor tertinggi yang sudah dipakai adalah ${highest}. Tidak ada nomor lanjutan; gunakan seri lain.`
          : `Seri ${series}: nomor tertinggi yang sudah dipakai adalah ${highest}. Disarankan mengisi Nomor Awal dengan ${next}.`}
    </FormMessage>
  );
}
