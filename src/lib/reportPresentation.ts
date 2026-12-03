import { z } from "astro/zod";
import type { SampleReport, SampleReportTocItem } from "./sampleReports";

const text = z.string().min(1);
const link = z.strictObject({
  label: text,
  target_heading: text,
  target_occurrence: z.number().int().positive().optional()
});
const links = z.array(link).optional();
const phase = z.enum(["new_moon", "first_quarter", "full_moon", "last_quarter"]);
const group = z.strictObject({
  kind: z.enum(["cards", "steps", "branches", "rows", "callout", "note", "converge", "phases", "phase_end"]),
  title: text.optional(),
  intro: text.optional(),
  shows_clock_time: z.boolean().optional(),
  links,
  items: z.array(z.strictObject({
    title: text.optional(),
    body: text.optional(),
    label: text.optional(),
    phase: phase.optional(),
    links
  }))
});
const chartImage = text.regex(/^\/reports\/(?!.*\.\.)(?:[\w./-])+\.(?:svg|png|webp|jpe?g)$/i);
const chart = z.strictObject({
  key: z.enum(["comparison", "period", "natal"]),
  label: text,
  image: chartImage,
  imageDark: chartImage.optional(),
  dimensions: z.strictObject({ width: z.number().int().positive(), height: z.number().int().positive() }).optional(),
  alt: text,
  note: text.optional(),
  tables: z.array(z.strictObject({
    label: text,
    columns: z.array(text).min(1),
    rows: z.array(z.array(z.string())),
    note: text.optional()
  }).refine(table => table.rows.every(row => row.length === table.columns.length),
    "The number of cells must match the column headings.")).optional(),
  legend: z.array(z.strictObject({
    label: z.string(),
    items: z.array(z.strictObject({
      label: text,
      mark: text.optional(),
      style: z.enum(["harmonious", "tense", "conjunction", "adjustment"]).optional()
    }))
  })).optional()
});
const presentation = z.strictObject({
  cover: z.strictObject({ subject: text, title: text, subtitle: text.optional(), period: text.optional() }).optional(),
  zoneLabel: text.optional(),
  overview: z.strictObject({
    title: text,
    pages: z.array(z.strictObject({ eyebrow: text, title: text, intro: text, groups: z.array(group).min(1) })).min(1)
  }),
  charts: z.array(chart).refine(charts => new Set(charts.map(chart => chart.key)).size === charts.length,
    "Each chart needs a unique key.").optional(),
  method: z.strictObject({ title: text, rows: z.array(z.strictObject({ label: text, value: text })).min(1) }).optional()
});

export type ReaderChart = z.infer<typeof chart>;
export type ReaderPresentation = z.infer<typeof presentation>;
type OverviewLink = z.infer<typeof link>;

const sidecars = import.meta.glob("../../content/sample-reports/*/*.reader.json", {
  eager: true, import: "default"
});

const readers = new Map(Object.entries(sidecars).map(([file, data]) => {
  const result = presentation.safeParse(data);
  if (!result.success) throw new Error(`Invalid report reader data in ${file}: ${result.error.message}`);
  return [file, result.data] as const;
}));

export function getReaderPresentation(report: SampleReport) {
  return readers.get(`../../content/sample-reports/${report.slug}/${report.lang}.reader.json`);
}

export function readerLinkHref(link: OverviewLink, headings: SampleReportTocItem[]) {
  const matches = headings.filter(heading => heading.title === link.target_heading);
  const occurrence = link.target_occurrence ?? (matches.length === 1 ? 1 : 0);
  const target = matches[occurrence - 1];
  if (!target) throw new Error(`Unresolved report overview destination: ${link.target_heading}`);
  return `#${target.id}`;
}
