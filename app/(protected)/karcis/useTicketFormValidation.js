import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { validateTicketIssue } from "@/app/utils/ticketIssue";

const numbering = ["series", "first_number", "last_number", "digits"];

export function useTicketFormValidation(form, canFocus, checkRange) {
  const formRef = useRef(null);
  const pendingFocus = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({});
  const [external, setExternal] = useState({});
  const [liveResult, setLiveResult] = useState(null);
  const { issue, errors } = validateTicketIssue(form);
  const series = issue.series;
  const first = errors.first_number ? null : issue.first_number;
  const last = errors.last_number ? null : issue.last_number;
  const rangeKey = checkRange && !errors.series && (first !== null || last !== null)
    ? `${series}:${first ?? ""}:${last ?? ""}` : null;

  useEffect(() => {
    if (!rangeKey) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await axios.get("/api/ticket-issues", {
          params: { series, first_number: first, last_number: last }, signal: controller.signal,
        });
        if (!controller.signal.aborted) setLiveResult({ key: rangeKey, errors: data.data.errors });
      } catch {
        // A failed hint must not replace the authoritative check on preview/save.
        if (!controller.signal.aborted) setLiveResult({ key: rangeKey, errors: {} });
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [rangeKey, series, first, last]);

  useEffect(() => {
    if (!canFocus || !pendingFocus.current) return;
    let frame;
    let attempts = 0;
    let focused;
    // The editor portal can mount after this effect. Its focus trap also needs
    // to settle when returning from preview after a rejected save.
    const moveFocus = () => {
      if (focused && document.activeElement === focused) {
        pendingFocus.current = false;
        return;
      }
      const invalid = formRef.current?.querySelector('[data-ticket-invalid] input:enabled, [data-ticket-invalid] textarea:enabled');
      if (invalid) {
        invalid.focus({ preventScroll: true });
        invalid.closest("[data-ticket-invalid]").scrollIntoView({ block: "center" });
        focused = invalid;
      }
      if (++attempts < 8) frame = requestAnimationFrame(moveFocus);
      else pendingFocus.current = false;
    };
    frame = requestAnimationFrame(moveFocus);
    return () => cancelAnimationFrame(frame);
  });

  function clear(field) {
    const fields = numbering.includes(field) ? numbering : [field];
    setExternal((old) => Object.fromEntries(Object.entries(old).filter(([key]) =>
      !fields.some((name) => key === name || key.startsWith(`${name}.`)),
    )));
  }

  function reset() {
    pendingFocus.current = false;
    setSubmitted(false);
    setTouched({});
    setExternal({});
    setLiveResult(null);
  }

  function fieldError(field) {
    return external[field] || ((submitted || touched[field]) ? errors[field] : "")
      || (rangeKey && liveResult?.key === rangeKey ? liveResult.errors[field] : "");
  }

  function showErrors(extra = {}) {
    pendingFocus.current = true;
    setSubmitted(true);
    setExternal((old) => ({ ...old, ...extra }));
  }

  return {
    formRef, issue, errors, external, clear, reset, fieldError, showErrors,
    touch: (field) => setTouched((old) => ({ ...old, [field]: true })),
    setFieldError: (field, message) => setExternal((old) => ({ ...old, [field]: message })),
  };
}
