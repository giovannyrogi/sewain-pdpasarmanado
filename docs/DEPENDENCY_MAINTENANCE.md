# Dependency maintenance

## Security update: 2026-12-05

- Keep Next.js and eslint-config-next on the same tested 15.5.29 patch. This is not a Next.js 16 migration.
- Declare sharp directly because the card-template optimization script also imports it.
- Remove unused application dependencies npm, install, and xlsx. The npm executable supplied with Node.js is still required for deployment and PM2's `npm start` command.
- Commit package.json and package-lock.json together. Deploy with `npm ci --include=dev`, not an audit fix on the VPS.
- sharp 0.35.6 requires Node.js >=20.9.0; the full regression suite also uses Node's zlib.crc32 API. Use a supported, patched Node.js 22 or 24 release and verify the VPS runtime before deployment.

## Scoped overrides

- Next.js 15.5.29 pins PostCSS 8.4.31. Override only its PostCSS dependency to 8.5.34 to address the reported source-map and serialization advisories without a framework major upgrade. Verify CSS compilation on every update.
- Override only brace-expansion 1.x to 1.1.22. Other major versions remain controlled by their parent packages. Verify ESLint after updating.
- Revisit these overrides when parent packages no longer require them. Do not use `--force` merely to reduce the audit count.

## Excel export limitation

The active Excel exporters still use xlsx-js-style 1.2.0, which embeds SheetJS 0.18.5. Removing the unused standalone xlsx package does not upgrade that embedded implementation. Existing application usage only creates workbooks; it does not parse uploaded spreadsheets. Retaining it avoids an untested report-format migration in this dependency update.

Do not reuse this library to import untrusted Excel files. A future replacement needs parity tests for both reportExportUtils.js and tenantApplicationExport.js, including merges, styles, totals, multiple sheets, and numeric precision. A zero npm audit count is not a guarantee that embedded dependencies or all application security risks are covered.

## Verification

Run in development before deployment:

```sh
npm ci --include=dev
npm audit
npm audit --omit=dev
npm run lint
npm run test:regression
npm run build
```

The VM Modules warning from test:regression is limited to the Node test harness. Application runtime does not use that flag.

Regression tests use synthetic data and mocked database queries. They exercise the actual calculation and document-generation modules without changing database records. They cover rent/PPN/installment reconciliation, invalid payment amounts, early settlement, Excel/PDF/DOCX generation, Axios serialization, CSS processing, card PNG density, ZIP integrity, and document-number/TTL formatting. Generated documents remain in memory.

Before restarting the VPS application, confirm `node --version`, `command -v npm`, and a successful production build. Interactive approvals, real uploads, authenticated workflows, and physical printing still require a staging acceptance check. This update does not change database schema or financial business rules.

### Recorded local results

- Full npm audit and production-only audit: zero reported vulnerabilities.
- ESLint and production build: passed. Regression suite: 14 passed, zero failed.
- Production HTTP checks: login returned 200, protected payments page redirected to login (307), and unauthenticated payments API returned 401.
- Next image optimization returned a valid 128-pixel-wide PNG using sharp 0.35.6.
- Runtime checks used dummy database connection settings and stopped the temporary server afterwards. They do not verify authenticated database workflows.
- Existing deployment configuration uses `output: standalone` with `next start`, which emits a Next.js warning. This update preserves the existing start command. Review deployment separately before switching to the standalone server entry point, including static/public asset copying and PM2 configuration.
