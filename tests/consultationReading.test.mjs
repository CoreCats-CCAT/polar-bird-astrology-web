import assert from "node:assert/strict";
import { test } from "node:test";
import { getConsultationReading } from "../functions/_shared/consultation-reading.js";

const origin = "https://consultation.example";

function report(lang, subject, reportType, period) {
  const slug = subject + "-" + reportType;
  return {
    slug, subject, reportType, title: subject + " " + reportType, url: "/" + lang + "/sample-reports/" + slug,
    period, intro: "Published introduction for " + subject,
    sections: [
      { id: "heading-概要", level: 2, heading: "Overview", body: "" },
      { id: "heading-interpretation", level: 3, heading: "Interpretation", body: "Published reading for " + slug },
    ],
  };
}

function release(lang = "en") {
  return {
    lang,
    reports: [
      report(lang, "core", "new-moon", {
        start: "2030-03-01T12:00:00.123456789Z", end: "2030-04-01T00:00:00Z",
      }),
      report(lang, "steve-jobs", "natal"),
      report(lang, "leonardo-da-vinci", "solar-return", { start: "1500-04-15", end: "1501-04-15" }),
    ],
  };
}

function assets(read, lang = "en") {
  return {
    ASSETS: { fetch: async request => {
      assert.ok(request instanceof Request);
      assert.equal(request.url, origin + "/" + lang + "/consultation-readings.json");
      assert.equal(request.method, "GET");
      assert.equal(request.redirect, "manual");
      assert.equal(request.headers.get("Authorization"), null);
      assert.equal(request.headers.get("Cookie"), null);
      return read();
    } },
  };
}

function get(env, pagePath = "/en", locale = "en", sectionId) {
  return getConsultationReading(env, { locale, pagePath, origin, sectionId });
}

function selection(reportId, view, sectionIds = []) {
  return { reportId, view, sectionIds };
}

async function read(reading, requests, coreBackground = false) {
  return JSON.parse(await reading.read("read_published_reports", JSON.stringify({ requests, coreBackground })));
}

test("starts with the catalog and only the current page's verified headings in each language", async t => {
  t.mock.method(Date, "now", () => Date.parse("2035-01-01T00:00:00Z"));
  for (const locale of ["ja", "en", "de"]) {
    const pack = release(locale);
    pack.reports[1].unpublished = "private report metadata";
    pack.reports[1].sections[1].unpublished = "private section metadata";
    const env = assets(() => Response.json(pack), locale);
    for (const [path, selected] of [
      ["/" + locale + "/", null],
      ["/" + locale + "/order/payto", null],
      [pack.reports[0].url, pack.reports[0].url],
      [pack.reports[1].url + "/", pack.reports[1].url],
    ]) {
      const reading = await get(env, path, locale, "heading-interpretation");
      const context = JSON.parse(reading.context);
      const requestContext = JSON.parse(reading.requestContext);
      const current = pack.reports.find(report => report.url === selected);
      assert.deepEqual(requestContext, {
        locale, asOf: "2035-01-01T00:00:00.000Z", page: path.replace(/\/$/, ""), currentPageReport: selected,
        currentSection: current ? { id: "heading-interpretation", level: 3, heading: "Interpretation" } : null,
      });
      assert.deepEqual(context.reports.map(item => item.subject), ["core", "steve-jobs", "leonardo-da-vinci"]);
      assert.deepEqual(context.reports.map(item => item.period), pack.reports.map(item => item.period));
      assert.deepEqual(context.reports.map(item => item.id), pack.reports.map(item => item.slug));
      assert.deepEqual(context.currentOutline, current?.sections.map(({ id, level, heading }) => ({ id, level, heading })));
      assert.doesNotMatch(reading.context, /"intro"|"body"|"sections"|coreBackground/);
      assert.equal(reading.tools.length, 1);
      assert.equal(reading.tools[0].strict, true);
      assert.equal(reading.tools[0].name, "read_published_reports");
      assert.match(reading.instructions, /Cinnamon/);
      assert.match(reading.instructions, /exact report title and section heading/);
      assert.match(reading.instructions, /keeping their charts and evidence separate/);
      assert.match(reading.instructions, /outside what the published material can support/);
      assert.doesNotMatch(reading.context, /private (report|section) metadata/);
    }
    const unknownHeading = await get(env, pack.reports[0].url, locale, "heading-not-in-this-report");
    assert.equal(JSON.parse(unknownHeading.requestContext).currentSection, null);
  }
});

test("reads selected chapters, sibling passages and other reports in one call without refetching", async () => {
  const pack = release();
  const jobs = pack.reports[1];
  jobs.sections.push(
    { id: "heading-more", level: 3, heading: "More", body: "Second passage." },
    { id: "heading-next", level: 2, heading: "Next chapter", body: "Next chapter text." },
    { id: "heading-last", level: 3, heading: "Last", body: "Last passage." },
  );
  jobs.sections[0].body = "Chapter introduction.";
  let fetches = 0;
  const reading = await get(assets(() => { fetches++; return Response.json(pack); }));
  const [outline, passages, full] = (await read(reading, [
    selection(pack.reports[0].slug, "outline"),
    selection(jobs.slug, "sections", ["heading-more", "heading-概要", "heading-last"]),
    selection(pack.reports[2].slug, "full"),
  ])).reports;
  assert.deepEqual(outline.sections, pack.reports[0].sections.map(({ id, level, heading }) => ({ id, level, heading })));
  assert.deepEqual(passages.sections, jobs.sections);
  assert.equal(full.intro, pack.reports[2].intro);
  assert.deepEqual(full.sections, pack.reports[2].sections);
  const leaf = (await read(reading, [selection(jobs.slug, "sections", ["heading-interpretation"])])).reports[0];
  assert.deepEqual(leaf.sections, jobs.sections.slice(0, 2));
  assert.equal(leaf.intro, undefined);
  assert.equal(fetches, 1);
});

test("rejects invalid tool calls without following paths, reading KV, or echoing arguments", async () => {
  const pack = release();
  const env = assets(() => Response.json(pack));
  let kvReads = 0;
  env.CONSULTATION_READINGS = { get: () => { kvReads++; return null; } };
  const reading = await get(env);
  assert.equal(JSON.parse(await reading.read("other", "{}")).error, "unknown_tool");
  for (const args of ["{", null, JSON.stringify({ requests: null, coreBackground: true })]) {
    assert.equal(JSON.parse(await reading.read("read_published_reports", args)).error, "invalid_selection");
  }
  for (const requests of [
    [selection("/de/sample-reports/core-new-moon", "full")],
    [selection("https://other.example/", "full")],
    [selection(pack.reports[0].slug, "unknown")],
    [selection(pack.reports[0].slug, "sections")],
    [selection(pack.reports[0].slug, "sections", ["private value"])],
    [selection(pack.reports[0].slug, "full", ["private value"])],
    [selection(pack.reports[0].slug, "outline"), selection(pack.reports[0].slug, "full")],
  ]) {
    const error = await read(reading, requests, true);
    assert.equal(error.error, "invalid_selection");
    assert.doesNotMatch(JSON.stringify(error), /private value|https:\/\//);
  }
  assert.equal(kvReads, 0);
});

test("uses the next published edition, including rewrites at the same report URL", async t => {
  const clock = t.mock.method(Date, "now", () => Date.parse("2030-03-25T00:00:00Z"));
  let pack = release();
  const env = assets(() => Response.json(pack));
  const corePath = pack.reports[0].url;
  const jobsPath = pack.reports[1].url;
  pack.reports[0].sections[1].body = "Previous lunar edition";
  pack.reports[1].sections[1].body = "Previous version of the natal reading";
  const original = await get(env, corePath);
  const requests = [selection(pack.reports[0].slug, "full"), selection(pack.reports[1].slug, "full")];
  assert.match(JSON.stringify(await read(original, requests)), /Previous lunar edition/);

  pack = release();
  pack.reports[0].period = { start: "2030-04-01T00:00:00Z", end: "2030-05-01T00:00:00Z" };
  pack.reports[0].sections[1].body = "Replacement lunar edition";
  pack.reports[1].sections[1].body = "Edited reading at an unchanged URL";
  clock.mock.mockImplementation(() => Date.parse("2030-04-01T00:00:00Z"));
  for (const path of ["/en", corePath, jobsPath]) {
    const result = await get(env, path);
    const selected = JSON.stringify(await read(result, requests));
    assert.match(selected, /Replacement lunar edition/);
    assert.match(selected, /Edited reading at an unchanged URL/);
    assert.doesNotMatch(selected, /Previous (lunar|version)/);
    assert.equal(JSON.parse(result.context).reports[0].period.start, "2030-04-01T00:00:00Z");
  }
  assert.match(JSON.stringify(await read(original, requests)), /Previous lunar edition/);
});

test("uses only validated Core supplemental facts and reading notes from optional KV", async t => {
  t.mock.method(Date, "now", () => Date.parse("2030-03-02T00:00:00Z"));
  const pack = release();
  const env = assets(() => Response.json(pack));
  const supplement = {
    version: 1, locale: "en", subject: "xcb",
    readingApproach: "Reviewed Core reading approach.",
    officialSources: [
      { title: "Confirmed source", url: "https://coreblockchain.net/", asOf: "2030-03-01", statement: "Published fact." },
      { title: "Unrelated", url: "https://coredao.org/", asOf: "2030-03-01", statement: "Ignore this." },
      { title: "Future", url: "https://coreblockchain.net/", asOf: "2040-03-01", statement: "Ignore this too." },
    ],
    cycles: [{ reading: "Old cycle text in KV" }],
    pages: { "/en": { reading: "Old page text in KV" } },
  };
  let kvReads = 0;
  env.CONSULTATION_READINGS = { get: async (key, type) => {
    kvReads++;
    assert.equal(key, "xcb:v1:en");
    assert.equal(type, "text");
    return JSON.stringify(supplement);
  } };
  const result = await get(env);
  assert.equal(kvReads, 0);
  await read(result, [selection(pack.reports[1].slug, "full")]);
  assert.equal(kvReads, 0);
  const context = await read(result, [], true);
  assert.deepEqual(context.coreBackground, {
    readingApproach: supplement.readingApproach, officialSources: [supplement.officialSources[0]],
  });
  assert.doesNotMatch(JSON.stringify(context), /Old (cycle|page) text|Ignore this/);
  assert.doesNotMatch(result.instructions, /Reviewed Core reading approach/);
  await read(result, [], true);
  assert.equal(kvReads, 1);

  const warn = t.mock.method(console, "warn", () => {});
  env.CONSULTATION_READINGS = { get: async () => { throw new TypeError("private transport detail"); } };
  assert.equal((await read(await get(env), [], true)).coreBackground, null);
  assert.match(JSON.stringify(warn.mock.calls.map(call => call.arguments)), /reading_supplement.*TypeError/);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls.map(call => call.arguments)), /private transport detail/);
});

test("rejects unlisted pages, incorrect language and malformed published reports", async t => {
  const warn = t.mock.method(console, "warn", () => {});
  const env = assets(() => Response.json(release()));
  for (const path of ["/en/unknown", "/en/sample-reports/removed", "/ja", "/en/../en", "https://example.org/en"]) {
    assert.equal(await get(env, path), null);
  }
  assert.equal(await get({}), null);
  for (const modify of [
    pack => { pack.lang = "de"; },
    pack => { pack.reports = []; },
    pack => { pack.reports.push(pack.reports[0]); },
    pack => { pack.reports[0].url = "https://example.org/en/sample-reports/core-new-moon"; },
    pack => { pack.reports[0].period.end = "2030-04-31T00:00:00Z"; },
    pack => { pack.reports[0].period.end = "2030-04-01"; },
    pack => { pack.reports[0].period.end = "2030-03-01T12:00:00.123456788Z"; },
    pack => { pack.reports[0].sections[1].id = pack.reports[0].sections[0].id; },
    pack => { pack.reports[0].sections[1].body = null; },
  ]) {
    const pack = release();
    modify(pack);
    assert.equal(await get(assets(() => Response.json(pack))), null);
  }
  assert.equal(await get(assets(() => new Response(null, { status: 404 }))), null);
  assert.equal(await get(assets(() => Response.redirect("https://example.org/", 302))), null);
  assert.equal(await get(assets(() => { throw new TypeError("private transport detail"); })), null);
  assert.equal(await get(assets(() => new Response("private malformed asset"))), null);
  const logs = JSON.stringify(warn.mock.calls.map(call => call.arguments));
  assert.match(logs, /asset_binding/);
  assert.match(logs, /asset_schema/);
  assert.match(logs, /asset_status/);
  assert.match(logs, /TypeError[^}]*"operation":"fetch"/);
  assert.doesNotMatch(logs, /private malformed asset|private transport detail/);
});

test("reads beyond the old excerpt size and rejects an oversized asset without truncating", async t => {
  const pack = release();
  pack.reports[2].sections[1].body = "Published passage. ".repeat(4096) + "End of released section";
  const valid = await get(assets(() => Response.json(pack)));
  assert.doesNotMatch(valid.context, /Published passage/);
  const selected = await read(valid, [selection(pack.reports[2].slug, "sections", ["heading-interpretation"])]);
  assert.match(selected.reports[0].sections[1].body, /End of released section$/);

  const warn = t.mock.method(console, "warn", () => {});
  pack.reports[2].sections[1].body = "x".repeat(1024 * 1024);
  assert.equal(await get(assets(() => Response.json(pack))), null);
  assert.match(JSON.stringify(warn.mock.calls.map(call => call.arguments)), /asset_size/);
});
