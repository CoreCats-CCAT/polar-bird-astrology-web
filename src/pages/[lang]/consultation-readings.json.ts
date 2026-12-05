import type { APIRoute } from "astro";
import { isLang, languages, localizedPath } from "../../lib/i18n";
import { getSampleReports } from "../../lib/sampleReports";

export function getStaticPaths() {
  return languages.map((lang) => ({ params: { lang } }));
}

export const GET: APIRoute = ({ params }) => {
  const lang = params.lang;
  if (!isLang(lang)) throw new Error(`Unsupported language: ${lang}`);

  const reports = getSampleReports(lang).map((report) => ({
    slug: report.slug,
    subject: report.subject,
    reportType: report.reportType,
    title: report.title,
    url: localizedPath(lang, `sample-reports/${report.slug}`),
    period: report.readingPeriod,
    ...report.reading
  }));
  return Response.json({ lang, reports });
};
