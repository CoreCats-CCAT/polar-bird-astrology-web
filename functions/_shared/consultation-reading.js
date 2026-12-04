const locales = new Set(["ja", "en", "de"]);
const maxReadingBytes = 32 * 1024;
const encoder = new TextEncoder();

const instructions = [
  "Answer in the reader's locale as an independent astrologer speaking to someone following Core Blockchain (XCB).",
  "For a timing question, lead with the supported window and explain which chart contacts or phase give it meaning. Describe what a community member could observe if something is shared.",
  "Use currentCycle for present timing. When currentCycle is null, explain the gap for questions about the present. Describe the dates of upcomingCycle as future in the reader's language. selectedReport refers only to the article being read and its stated period. Do not apply an XCB chart to another subject.",
  "Keep dates in UTC unless converting them explicitly. Match the precision of the evidence. Outside the supplied coverage, say which period can be read.",
  "Differentiate an astrological interpretation from an actual announcement. For claims about real-world project activity, use the relevant dated officialSources statements and cite their URLs. Absence of a statement does not establish that nothing happened.",
  "Do not infer a product schedule, promise a market outcome, give trading advice, or substitute the unrelated Core DAO project."
].join(" ");

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

// Fixed-width UTC timestamps sort chronologically at the precision of the evidence.
function utcInstant(value) {
  const match = typeof value === "string" &&
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/.exec(value);
  if (!match) return null;
  const seconds = Date.parse(match[1] + "Z");
  if (!Number.isFinite(seconds) || new Date(seconds).toISOString().slice(0, 19) !== match[1]) return null;
  return match[1] + "." + (match[2] ?? "").padEnd(9, "0") + "Z";
}

function selectCycle(cycles, now) {
  if (!Array.isArray(cycles)) return null;
  const periods = [];
  for (const cycle of cycles) {
    const start = utcInstant(cycle?.startsAt);
    const end = utcInstant(cycle?.endsAt);
    if (!start || !end || start >= end || !hasText(cycle.reading)) return null;
    periods.push({ start, end, cycle });
  }
  periods.sort((a, b) => a.start.localeCompare(b.start));
  if (periods.some(({ start }, i) => i > 0 && start < periods[i - 1].end)) return null;
  const next = periods.find(({ end }) => now < end);
  if (!next) return null;
  const { startsAt, endsAt, reading } = next.cycle;
  const cycle = { startsAt, endsAt, reading };
  return next.start <= now ? { currentCycle: cycle } : { currentCycle: null, upcomingCycle: cycle };
}

function isXcbSource(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const { protocol, hostname, pathname, username, password, port } = parsed;
  if (protocol !== "https:" || username || password || port) return false;
  return hostname === "coreblockchain.net" || hostname.endsWith(".coreblockchain.net") ||
    hostname === "xcb.blockindex.net" ||
    (hostname === "github.com" && /^\/(core-coin|bchainhub)(?:\/|$)/.test(pathname));
}

function sourceStatements(sources, now) {
  if (!Array.isArray(sources) || sources.length === 0) return null;
  const official = [];
  for (const source of sources) {
    if (!hasText(source?.title) || !hasText(source.statement) || !hasText(source.url) ||
        !isXcbSource(source.url) || typeof source.asOf !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(source.asOf)) return null;
    const asOf = utcInstant(source.asOf + "T00:00:00Z");
    if (!asOf || asOf > now) return null;
    official.push({ title: source.title, url: source.url, asOf: source.asOf, statement: source.statement });
  }
  return official;
}

export async function getConsultationReading(env, { locale, pagePath }) {
  if (!locales.has(locale) || typeof pagePath !== "string" ||
      !/^\/(?:ja|en|de)(?:\/[a-z0-9-]+)*\/?$/.test(pagePath)) return null;
  const page = pagePath.replace(/\/$/, "");
  if (page.split("/")[1] !== locale || !env.CONSULTATION_READINGS) return null;

  let raw;
  try {
    raw = await env.CONSULTATION_READINGS.get(`xcb:v1:${locale}`, "text");
  } catch {
    throw new Error("Consultation reading storage unavailable");
  }
  let pack;
  try {
    pack = JSON.parse(raw);
  } catch {
    return null;
  }
  if (pack?.version !== 1 || pack.subject !== "xcb" || pack.locale !== locale ||
      !pack.pages || !Object.hasOwn(pack.pages, page)) return null;

  const report = pack.pages[page];
  if (report !== null && !(hasText(report?.title) && hasText(report.period) && hasText(report.reading))) return null;
  const { readingApproach } = pack;
  if (readingApproach !== undefined &&
      (!hasText(readingApproach) || encoder.encode(readingApproach).byteLength > 4096)) return null;
  const asOf = new Date(Date.now()).toISOString();
  const now = utcInstant(asOf);
  const cycle = selectCycle(pack.cycles, now);
  const sources = sourceStatements(pack.officialSources, now);
  if (!cycle || !sources) return null;

  const context = JSON.stringify({
    subject: "Core Blockchain (XCB)",
    locale,
    asOf,
    page,
    readingApproach,
    selectedReport: report && { title: report.title, period: report.period, reading: report.reading },
    ...cycle,
    officialSources: sources
  });
  if (encoder.encode(instructions + context).byteLength > maxReadingBytes) return null;
  return { instructions, context };
}
