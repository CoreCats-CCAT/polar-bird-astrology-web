import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { splitLeadingReportPeriod } from "../src/lib/sampleReportBody.mjs";

const execFileAsync = promisify(execFile);
const repoRoot = process.cwd();

const start = "2099-01-01T01:02:03.456789123Z";
const end = "2099-01-30T04:05:06Z";
const isoRange = `${start} – ${end}`;
const chapter = `## Opening\n\nFirst paragraph.\n\nSecond paragraph.\n\n### Moon phase\n\nPeriod (UTC): ${isoRange}\n`;
for (const label of ["対象期間 (UTC):", "Period (UTC):", "Zeitraum (UTC):", "対象期間（UTC）：", "Report period (UTC):", "Berichtszeitraum (UTC):"]) {
  assert.equal(splitLeadingReportPeriod(`${label} ${isoRange}\n${chapter}`).body, chapter);
}
const titleWithBlankLine = "# Sample title\r\n\t\r\n";
const legacyRange = "2099年1月1日 01:02 - 2099年1月30日 04:05";
assert.deepEqual(splitLeadingReportPeriod(`${titleWithBlankLine}\t対象期間： ${legacyRange}  \r\n${chapter}`), {
  body: titleWithBlankLine + chapter,
  period: { start: "2099-01-01", end: "2099-01-30", utc: false }
});
assert.equal(splitLeadingReportPeriod(`対象期間（UTC、開始: ${start}、終了: ${end}）\n${chapter}`).body, chapter);
for (const opening of ["", "2099-01-01 marks the first phase.\n\n", "Period: 2099 is covered below.\n\n"]) {
  const markdown = opening + chapter;
  assert.equal(splitLeadingReportPeriod(markdown).body, markdown);
}

const tempRoot = await mkdtemp(join(tmpdir(), "core-report-import-"));
const sourceDir = join(tempRoot, "source");
const contentDir = join(tempRoot, "content", "sample-reports", "core-natal-sample-report");
const newMoonDir = join(tempRoot, "content", "sample-reports", "core-2026-new-moon-cycle-sample-report");
try {
  await mkdir(sourceDir, { recursive: true });
  await mkdir(contentDir, { recursive: true });
  await mkdir(newMoonDir, { recursive: true });

  await writeFile(
    join(contentDir, "ja.md"),
    [
      "---",
      "title: Core 出生ホロスコープ分析",
      "slug: core-natal-sample-report",
      "subject: core",
      "reportType: natal",
      "summary: old summary",
      "pdfUrl: /reports/core/old.pdf",
      "chartImage: /reports/core/charts/old.png",
      "chartImageDark: /reports/core/charts/old-dark.png",
      "---",
      "# Old",
      "",
      "## Old section",
      "",
      "Old body.",
      ""
    ].join("\n"),
    "utf8"
  );

  await writeFile(
    join(sourceDir, "reading_general_core_20990101-000000.md"),
    [
      "---",
      "private: stripped",
      "---",
      "# Core 出生ホロスコープ分析",
      "",
      "## Coreの星まわりから見える本質",
      "",
      "本文です。",
      ""
    ].join("\n"),
    "utf8"
  );
  await writeFile(join(sourceDir, "reading_general_core_20990101-000000.pdf"), "pdf", "utf8");
  await writeFile(join(sourceDir, "chart_wheel_natal_core_20990101-000000_report_plus_tight.png"), "light", "utf8");
  await writeFile(join(sourceDir, "chart_wheel_natal_core_20990101-000000_report_plus_tight_dark.png"), "dark", "utf8");
  const newMoonTarget = join(newMoonDir, "ja.md");
  const newMoonSource = join(sourceDir, "reading_new_moon_core_20990101-000000.md");
  await writeFile(newMoonTarget, [
    "---",
    "title: Core Blockchain 新月サイクルレポート 2098.12.03",
    "period: 2098.12.03 - 2098.12.31",
    "summary: 2098年12月3日から12月31日までの新月サイクルを読むレポートです。",
    "---",
    "Old body.\n"
  ].join("\n"), "utf8");
  await writeFile(newMoonSource, `対象期間： ${legacyRange}\n\n${chapter}`, "utf8");
  await writeFile(join(sourceDir, "reading_new_moon_core_20990101-000000.pdf"), "pdf", "utf8");
  await writeFile(join(sourceDir, "chart_wheel_new_moon_core_20990101-000000_report_plus_tight.png"), "light", "utf8");
  await writeFile(join(sourceDir, "chart_wheel_new_moon_core_20990101-000000_report_plus_tight_dark.png"), "dark", "utf8");

  const runImport = (reports) => execFileAsync(
    process.execPath,
    [
      join(repoRoot, "scripts", "import-core-report-set.mjs"),
      "--source-dir",
      sourceDir,
      "--reports",
      reports,
      "--asset-version",
      "auto"
    ],
    { cwd: tempRoot }
  );

  const { stdout } = await runImport("natal,new-moon");
  const summary = JSON.parse(stdout);
  const imported = summary.imported[0];
  if (imported.chartUrl !== "/reports/core/charts/core-natal-chart-20990101.png?v=20990101-000000") {
    throw new Error(`Unexpected light chart URL: ${imported.chartUrl}`);
  }
  if (imported.chartDarkUrl !== "/reports/core/charts/core-natal-chart-20990101-dark.png?v=20990101-000000") {
    throw new Error(`Unexpected dark chart URL: ${imported.chartDarkUrl}`);
  }

  const markdown = await readFile(join(contentDir, "ja.md"), "utf8");
  if (!markdown.includes("chartImage: /reports/core/charts/core-natal-chart-20990101.png?v=20990101-000000")) {
    throw new Error("Imported markdown did not include auto-versioned chartImage.");
  }
  if (!markdown.includes("chartImageDark: /reports/core/charts/core-natal-chart-20990101-dark.png?v=20990101-000000")) {
    throw new Error("Imported markdown did not include auto-versioned chartImageDark.");
  }
  if (!markdown.includes("pdfUrl: /reports/core/core-natal-report-20990101.pdf")) {
    throw new Error("Imported markdown did not include the sample-report PDF name.");
  }
  const newMoonMarkdown = await readFile(newMoonTarget, "utf8");
  assert.match(newMoonMarkdown, /^period: 2099\.01\.01 - 2099\.01\.30$/m);
  assert.match(newMoonMarkdown, /^summary: 2099年1月1日から1月30日までの新月サイクルを読むレポートです。$/m);
  assert.equal(newMoonMarkdown.split("---\n")[2], chapter);

  await writeFile(newMoonSource, `対象期間 (UTC): 2099-12-31T23:56:00.123456789Z – 2100-01-29T00:06:00Z\n\n${chapter}`, "utf8");
  await runImport("new-moon");
  const crossYear = await readFile(newMoonTarget, "utf8");
  assert.match(crossYear, /^title: Core Blockchain 新月サイクルレポート 2099\.12\.31$/m);
  assert.match(crossYear, /^period: 2099\.12\.31 - 2100\.01\.29 \(UTC\)$/m);
  assert.match(crossYear, /^summary: 2099年12月31日から2100年1月29日までの新月サイクルを読むレポートです。$/m);
  assert.equal(crossYear.split("---\n")[2], chapter);

  await writeFile(newMoonSource, `対象期間（UTC、開始: 2100-01-29T00:06:00Z、終了: 2100-02-27T23:59:00Z）\n\n${chapter}`, "utf8");
  await runImport("new-moon");
  const nextCycle = await readFile(newMoonTarget, "utf8");
  assert.match(nextCycle, /^title: Core Blockchain 新月サイクルレポート 2100\.01\.29$/m);
  assert.match(nextCycle, /^period: 2100\.01\.29 - 2100\.02\.27 \(UTC\)$/m);
  assert.match(nextCycle, /^summary: 2100年1月29日から2月27日までの新月サイクルを読むレポートです。$/m);
  assert.equal(nextCycle.split("---\n")[2], chapter);

  await writeFile(join(newMoonDir, "ja.reader.json"), "{}", "utf8");
  await writeFile(join(sourceDir, "reading_general_core_20990101-000000.pdf"), "pending update", "utf8");
  await assert.rejects(runImport("natal,new-moon"), (error) => {
    assert.match(error.stderr, /Reader data exists at .*ja\.reader\.json/);
    return true;
  });
  assert.equal(await readFile(join(tempRoot, "public", "reports", "core", "core-natal-report-20990101.pdf"), "utf8"), "pdf");
  assert.equal(await readFile(newMoonTarget, "utf8"), nextCycle);

  console.log("Core report import script test passed.");
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}
