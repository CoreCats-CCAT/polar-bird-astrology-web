# Release Checklist

Use this before a public launch or meaningful public content update.

## Public Boundary

- [ ] No `.env` or secret-bearing file is committed.
- [ ] No raw chart data, private report, client profile, receipt, session log, or private consultation output is committed.
- [ ] Public copy does not imply Core authorization or Core-operated communication.
- [ ] Public copy does not present astrology as financial guidance, market prediction, or guaranteed result.
- [ ] Public copy does not make unverified payment, wallet, sign-in, or product availability claims.
- [ ] Internal planning notes are not committed.
- [ ] Initial public history does not contain removed internal files or local agent instructions.

## Site

- [ ] `/en`, `/ja`, and `/de` routes build.
- [ ] `/en/sample-reports`, `/ja/sample-reports`, and `/de/sample-reports` have Core Blockchain, Steve Jobs, and Leonardo da Vinci entries.
- [ ] `npm run check:release-samples` passes after the full three-subject sample set is synced.
- [ ] `/en/order`, `/ja/order`, and `/de/order` clearly mark report ordering as in preparation.
- [ ] `/en/approach`, `/ja/approach`, and `/de/approach` explain the reading style, boundaries, and public repository link.

## Core Report Updates

- [ ] For each language, use the Markdown, PDF and light/dark charts from the same approved edition. If the edition includes a web reading guide, replace its `<lang>.reader.json` alongside the matching Markdown and chart assets. Include the headings, links, figures, legends and table values intended for readers.
- [ ] For each revised spread, compare the finished pages with the corresponding reading. Check that a reader can follow how the conditions lead to an outcome or how the theme changes over time. Have a second reader describe what each page shows using only the finished spread.
- [ ] Open the spread at a wide and a narrow reading width, including with the consultation panel open. Check the reading order, the connections between items, and the destinations of the overview links in the web and PDF editions.
- [ ] Open the home feature and the report. Check the cover dates, follow an overview link to the matching passage, and open each chart and its tables. On a new-moon report the body starts with the reading; the precise UTC range belongs in the closing report details.
- [ ] For older Japanese editions distributed as Markdown, PDF and chart wheel PNGs, use `node scripts/import-core-report-set.mjs --source-dir <source-report-dir>` for the full Core set, or add `--reports new-moon` for a monthly new-moon-only update.
- [ ] Confirm the import summary points to the intended Markdown, PDF, and chart assets.
- [ ] Confirm old same-type Core PDF/chart assets were removed unless `--keep-old-assets` was intentionally used.

## Validation

- [ ] `npm run check`
- [ ] `npm run build`
