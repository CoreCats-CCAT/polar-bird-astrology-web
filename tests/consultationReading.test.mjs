import assert from "node:assert/strict";
import { test } from "node:test";
import { getConsultationReading } from "../functions/_shared/consultation-reading.js";

const boundary = "2030-03-01T12:00:00.123456789Z";
const before = { startsAt: "2030-02-01T00:00:00Z", endsAt: boundary, reading: "Earlier cycle." };
const after = { startsAt: boundary, endsAt: "2030-04-01T00:00:00Z", reading: "Later cycle." };

function example(locale = "en") {
  return {
    version: 1, locale, subject: "xcb",
    pages: {
      [`/${locale}`]: null,
      [`/${locale}/writer`]: null,
      [`/${locale}/sample-reports/historical-figure`]: null,
      [`/${locale}/sample-reports/older-report`]: {
        title: "An earlier report", period: "Last year", reading: "Historical evidence."
      }
    },
    cycles: [before, after],
    officialSources: [{
      title: "Core Blockchain", asOf: "2030-02-01", url: "https://coreblockchain.net/",
      statement: "Public protocol reference."
    }]
  };
}

function store(pack) {
  return { CONSULTATION_READINGS: { get: async (key, type) => {
    assert.equal(key, `xcb:v1:${pack.locale}`);
    assert.equal(type, "text");
    return JSON.stringify(pack);
  } } };
}

test("selects the active cycle on every approved page, independently of the selected report", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2030-03-02T00:00:00Z"));
  for (const locale of ["ja", "en", "de"]) {
    const pack = example(locale);
    pack.cycles[1] = { ...after, unpublishedNote: "should stay private" };
    for (const pagePath of Object.keys(pack.pages)) {
      const reading = await getConsultationReading(store(pack), { locale, pagePath: pagePath + "/" });
      const context = JSON.parse(reading.context);
      assert.equal(context.currentCycle.reading, after.reading);
      assert.equal(Object.hasOwn(context, "upcomingCycle"), false);
      assert.deepEqual(context.selectedReport, pack.pages[pagePath]);
      assert.deepEqual(context.officialSources, pack.officialSources);
      assert.equal(context.locale, locale);
      assert.equal(context.page, pagePath);
      assert.equal(Object.hasOwn(context, "readingApproach"), false);
      assert.doesNotMatch(reading.context, /Earlier cycle|should stay private/);
    }
  }
});

test("offers the earliest upcoming cycle on general and report pages in every locale", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2030-01-31T23:59:59.999Z"));
  for (const locale of ["ja", "en", "de"]) {
    const pack = example(locale);
    pack.officialSources[0].asOf = "2030-01-31";
    pack.cycles = [after, { ...before, unpublishedNote: "should stay private" }];
    for (const pagePath of Object.keys(pack.pages)) {
      const result = await getConsultationReading(store(pack), { locale, pagePath });
      const context = JSON.parse(result.context);
      assert.equal(context.currentCycle, null);
      assert.deepEqual(context.upcomingCycle, before);
      assert.deepEqual(context.selectedReport, pack.pages[pagePath]);
      assert.equal(context.locale, locale);
      assert.doesNotMatch(result.context, /Later cycle|should stay private/);
      assert.match(result.instructions, /dates of upcomingCycle as future in the reader's language/);
    }
  }
});

test("covers a gap with the next dated cycle and stops after the final cycle", async (t) => {
  const pack = example();
  pack.cycles = [{ ...before, endsAt: "2030-02-28T00:00:00Z" }, after];
  const query = { locale: "en", pagePath: "/en/sample-reports/older-report" };
  const clock = t.mock.method(Date, "now", () => Date.parse(pack.cycles[0].endsAt));
  const result = await getConsultationReading(store(pack), query);
  const context = JSON.parse(result.context);
  assert.equal(context.currentCycle, null);
  assert.deepEqual(context.upcomingCycle, after);
  assert.deepEqual(context.selectedReport, pack.pages[query.pagePath]);
  assert.doesNotMatch(result.context, /Earlier cycle/);
  clock.mock.mockImplementation(() => Date.parse(after.endsAt));
  assert.equal(await getConsultationReading(store(pack), query), null);
});

test("supplies the operator's localized reading approach as evidence context", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2030-03-02T00:00:00Z"));
  for (const locale of ["ja", "en", "de"]) {
    const pack = example(locale);
    pack.readingApproach = `Reviewed interpretation notes in ${locale}.`;
    const result = await getConsultationReading(store(pack), { locale, pagePath: `/${locale}` });
    assert.equal(JSON.parse(result.context).readingApproach, pack.readingApproach);
    assert.equal(result.instructions.includes(pack.readingApproach), false);
  }
});

test("switches at the exact cycle boundary without opening the next cycle early", async (t) => {
  const clock = t.mock.method(Date, "now");
  const env = store(example());
  const query = { locale: "en", pagePath: "/en" };
  for (const [at, expected] of [
    ["2030-01-31T23:59:59.999Z", null],
    [before.startsAt, before.reading],
    ["2030-03-01T12:00:00.123Z", before.reading],
    ["2030-03-01T12:00:00.124Z", after.reading],
    [after.endsAt, null]
  ]) {
    clock.mock.mockImplementation(() => Date.parse(at));
    const result = await getConsultationReading(env, query);
    assert.equal(result && JSON.parse(result.context).currentCycle.reading, expected);
  }
});

test("rejects unknown pages, wrong locales, missing or mismatched evidence and ambiguous timing", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2030-03-02T00:00:00Z"));
  const query = { locale: "en", pagePath: "/en" };
  const env = store(example());
  for (const pagePath of ["/en/unknown", "/ja", "/en/../en", "https://example.org/en"]) {
    assert.equal(await getConsultationReading(env, { ...query, pagePath }), null);
  }
  assert.equal(await getConsultationReading({}, query), null);
  for (const override of [
    { subject: "core-dao" }, { cycles: [after, after] }, { cycles: [null] },
    { cycles: [after, { ...after, startsAt: after.endsAt, endsAt: after.startsAt }] },
    { cycles: [before, { ...after, startsAt: "2030-03-01T12:00:00.123456788Z" }] },
    { cycles: [before, after, { ...after, startsAt: "2030-03-30T00:00:00Z" }] },
    { cycles: [{ ...after, startsAt: "2030-02-31T00:00:00Z" }] },
    { cycles: [{ ...after, reading: "界".repeat(12_000) }] },
    { pages: { "/en": { title: "No period" } } },
    { readingApproach: "  " }, { readingApproach: null }, { readingApproach: "界".repeat(1400) },
    { officialSources: [] },
    { officialSources: [{ ...example().officialSources[0], url: "https://coredao.org/" }] },
    { officialSources: [{ ...example().officialSources[0], asOf: "2030-03-03" }] }
  ]) {
    assert.equal(await getConsultationReading(store({ ...example(), ...override }), query), null);
  }
  for (const raw of [null, "{", JSON.stringify(example("de"))]) {
    assert.equal(await getConsultationReading({ CONSULTATION_READINGS: { get: async () => raw } }, query), null);
  }
  const failedStore = { get: async () => { throw new Error("sensitive upstream details"); } };
  await assert.rejects(getConsultationReading({ CONSULTATION_READINGS: failedStore }, query),
    { message: "Consultation reading storage unavailable" });
});
