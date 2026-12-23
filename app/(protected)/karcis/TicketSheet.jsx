"use client";

import { useRef } from "react";
import { useReactToPrint } from "react-to-print";
import { flushSync } from "react-dom";
import { formatRupiahInput } from "@/app/utils/rupiahInput";
import { formatTicketNumber, getTicketFooterLines, getTicketTemplate } from "@/app/utils/ticketIssue";
import styles from "./ticket.module.css";

export const TICKET_PAPERS = {
  A4: { width: 210, height: 297, ticketHeight: 66 },
  F4: { width: 210, height: 330, ticketHeight: 74 },
};
const margin = 6;
const ticketGap = 6;
const sheetStyle = (paper = TICKET_PAPERS.A4) => ({
  "--ticket-width": `${paper.width - 2 * margin}mm`,
  "--ticket-height": `${paper.ticketHeight}mm`,
  "--ticket-gap": `${ticketGap}mm`,
});

export function getTicketsPerSheet(paper) {
  return Math.floor((paper.height - 2 * margin + ticketGap) / (paper.ticketHeight + ticketGap));
}

function ClassicTicketSide({ issue, number, label }) {
  const { content, series, digits } = issue;
  return (
    <section className={styles.side} aria-label={label}>
      <div className={styles.heading}>
        {content.leftLogo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.leftLogo} src={content.leftLogo} alt="" />
        )}
        <div className={styles.headers} data-ticket-fit="headers">
          {content.headers.map((line, index) => <div key={index}>{line}</div>)}
        </div>
        {content.rightLogo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.rightLogo} src={content.rightLogo} alt="" />
        )}
      </div>
      <div className={styles.number}>Seri {series} No. <strong>{formatTicketNumber(number, digits)}</strong></div>
      <div className={styles.rules} data-ticket-fit="rules">
        {content.rules.map((line, index) => <div key={index}>{line}</div>)}
      </div>
      <div className={styles.ticketTitle} data-ticket-fit="title">{content.title}</div>
      <div className={styles.description} data-ticket-fit="description">{content.description}</div>
      <div className={styles.amount} data-ticket-fit="unit">
        {formatRupiahInput(content.amount)}{content.unit && ` / ${content.unit}`}
      </div>
      <div className={styles.footer} data-ticket-fit="footer">
        {getTicketFooterLines(content.footer).filter(Boolean).map((line, index) => <div key={index}>{line}</div>)}
      </div>
    </section>
  );
}

// Keep a renderer for each published template version so historical issues stay printable.
const renderers = { "market-classic:1": ClassicTicketSide };

export function TicketPair({ issue, number }) {
  const Side = renderers[`${issue.template_key}:${issue.template_version}`];
  if (!Side) return null;
  return (
    <article className={styles.pair}>
      <Side issue={issue} number={number} label="Arsip perusahaan" />
      <Side issue={issue} number={number} label="Untuk pelanggan" />
    </article>
  );
}

export function TicketPreview({ issue }) {
  return <div className={styles.preview} style={sheetStyle()}><div className={styles.previewInner}>
    <TicketPair issue={issue} number={issue.first_number} />
  </div></div>;
}

function SheetTickets({ issue, start, count, paper }) {
  return <div className={styles.sheet} style={sheetStyle(paper)}>
    {Array.from({ length: count }, (_, index) => {
      const number = start + index;
      return <TicketPair key={number} issue={issue} number={number} />;
    })}
  </div>;
}

export function TicketPaperPreview({ issue, paper, page, expanded = false }) {
  const capacity = getTicketsPerSheet(paper);
  const start = issue.first_number + (page - 1) * capacity;
  return <div className={styles.paperPreview}
    style={{ "--paper-width": `${paper.width}mm`, "--paper-height": `${paper.height}mm`, "--paper-ratio": `${paper.width} / ${paper.height}`, "--paper-margin": `${margin}mm`, "--preview-max-width": expanded ? "760px" : "520px" }}>
    <div className={styles.paperCanvas}>
      <SheetTickets issue={issue} start={start} count={Math.min(capacity, issue.last_number - start + 1)} paper={paper} />
    </div>
  </div>;
}

export function TicketPrintSource({ issue, contentRef, paper = TICKET_PAPERS.A4 }) {
  const count = issue ? issue.last_number - issue.first_number + 1 : 0;
  // Paginate reprints too; browser page breaks cannot infer where cut lines belong.
  const capacity = getTicketsPerSheet(paper);
  return <div hidden><div ref={contentRef}>
    <style>{`@media print { @page { size: ${paper.width}mm ${paper.height}mm; margin: ${margin}mm; } }`}</style>
    {issue && Array.from({ length: Math.ceil(count / capacity) }, (_, index) => (
      <div className={styles.printPage} key={index}>
        <SheetTickets issue={issue} start={issue.first_number + index * capacity} count={Math.min(capacity, count - index * capacity)} paper={paper} />
      </div>
    ))}
  </div></div>;
}

export function useTicketPrint(setIssue, onError, onFinish) {
  const contentRef = useRef(null);
  const print = useReactToPrint({
    contentRef,
    documentTitle: "Karcis SewaIN",
    pageStyle: `@page { margin: ${margin}mm; } body { margin: 0; }`,
    onAfterPrint: onFinish,
    onPrintError: () => {
      onError("Dialog cetak gagal dibuka.");
      onFinish?.();
    },
  });
  return {
    contentRef,
    printIssue(issue) {
      if (!getTicketTemplate(issue.template_key, issue.template_version)) {
        onError("Versi template penerbitan ini tidak tersedia.");
        onFinish?.();
        return;
      }
      flushSync(() => setIssue(issue));
      print();
    },
  };
}
