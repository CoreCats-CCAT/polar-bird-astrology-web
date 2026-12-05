const periodLabel = String.raw`(?:対象期間|(?:Report\s+)?Period|(?:Berichts)?Zeitraum)`;
const isoInstant = String.raw`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z`;
const isoRange = new RegExp(`^(${isoInstant})\\s*[-–—~〜]\\s*(${isoInstant})$`);
const datedPeriodLine = new RegExp(`^${periodLabel}(?:\\s*[（(]\\s*UTC\\s*[）)])?\\s*[:：]\\s*(.+)$`, "i");
const japaneseDate = String.raw`(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日(?:\s*\d{1,2}:\d{2})?`;
const oldJapaneseRange = new RegExp(`^${japaneseDate}\\s*[-–—~〜]\\s*${japaneseDate}$`);
const structuredUtcPeriodLine = new RegExp(
  `^${periodLabel}\\s*[（(]\\s*UTC[、,]\\s*(?:開始|Start|Beginn)\\s*[:：]\\s*(${isoInstant})[、,]\\s*(?:終了|End|Ende)\\s*[:：]\\s*(${isoInstant})\\s*[）)]$`,
  "i"
);

function parsePeriodLine(line) {
  const range = line.match(datedPeriodLine)?.[1];
  const utc = range ? range.match(isoRange) : line.match(structuredUtcPeriodLine);
  if (utc) {
    return { start: utc[1].slice(0, 10), end: utc[2].slice(0, 10), utc: true, startUtc: utc[1], endUtc: utc[2] };
  }

  const legacy = range?.match(oldJapaneseRange);
  if (legacy) {
    const [, startYear, startMonth, startDay, endYear, endMonth, endDay] = legacy;
    return {
      start: `${startYear}-${startMonth.padStart(2, "0")}-${startDay.padStart(2, "0")}`,
      end: `${endYear}-${endMonth.padStart(2, "0")}-${endDay.padStart(2, "0")}`,
      utc: false
    };
  }
}

function publishedDate(value, locale) {
  const numeric = value.match(/^(\d{4})[.-](\d{2})[.-](\d{2})$/);
  if (numeric) return numeric.slice(1).join("-");

  const japanese = value.match(/^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日$/);
  if (japanese) return `${japanese[1]}-${japanese[2].padStart(2, "0")}-${japanese[3].padStart(2, "0")}`;

  const named = value.match(/^(\d{1,2})\.?\s+(\p{L}+)\s+(\d{4})$/u);
  if (!named) return;
  const formatter = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" });
  for (let month = 1; month <= 12; month++) {
    if (formatter.format(Date.UTC(2000, month - 1, 1)) === named[2]) {
      return `${named[3]}-${String(month).padStart(2, "0")}-${named[1].padStart(2, "0")}`;
    }
  }
}

// Keep source precision: a calendar date does not identify an instant in UTC.
export function publishedReportPeriod(leadingPeriod, frontmatterPeriod, locale) {
  if (leadingPeriod) {
    return { start: leadingPeriod.startUtc ?? leadingPeriod.start, end: leadingPeriod.endUtc ?? leadingPeriod.end };
  }
  const range = frontmatterPeriod?.replace(/\s*\(UTC\)\s*$/i, "").trim().split(/\s+[-–—~〜]\s+/);
  if (range?.length !== 2) return;
  const start = publishedDate(range[0], locale);
  const end = publishedDate(range[1], locale);
  if (start && end) return { start, end };
}

/** @param {string} markdown Body Markdown after frontmatter has been read. */
export function splitLeadingReportPeriod(markdown) {
  const firstLine = /^(?<before>(?:[^\S\r\n]*\r?\n)*(?: {0,3}#[ \t]+[^\r\n]+\r?\n(?:[^\S\r\n]*\r?\n)*)?)(?<line>[^\r\n]*)(?:\r?\n|$)/.exec(markdown);
  if (firstLine?.groups) {
    const period = parsePeriodLine(firstLine.groups.line.trim());
    if (period) {
      return {
        body: firstLine.groups.before + markdown.slice(firstLine[0].length),
        period
      };
    }
  }
  return { body: markdown, period: undefined };
}
