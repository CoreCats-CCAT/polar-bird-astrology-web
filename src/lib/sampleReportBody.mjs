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
    return { start: utc[1].slice(0, 10), end: utc[2].slice(0, 10), utc: true };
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
