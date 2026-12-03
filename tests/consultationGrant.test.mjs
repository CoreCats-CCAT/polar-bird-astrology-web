import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { prepareGrantSql } from '../scripts/prepare-consultation-grant.mjs';

const grant = {
  startsAt: '2026-01-01T00:00:00Z', expiresAt: '2026-02-01T00:00:00Z',
  organizationId: 'org-fixture', projectId: 'proj_fixture', model: 'gpt-6-luna',
  verifiedFreeRemainingUsd: '200.10', earmarkedElsewhereUsd: '0.10000001',
};

function database(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const file of ['0002_consultation_budget.sql', '0003_consultation_voice.sql']) {
    db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }
  return db;
}

test('registered allocation uses exact available funds, service ceiling and environment share', t => {
  const db = database(t);
  for (const [fields, expected] of [
    [{}, 199_999_999],
    [{ verifiedFreeRemainingUsd: '250' }, 200_000_000],
    [{ allocationCapUsd: '4.0000009' }, 4_000_000],
    [{ verifiedFreeRemainingUsd: '0.0000024', earmarkedElsewhereUsd: '0.0000004' }, 2],
    [{ earmarkedElsewhereUsd: '300' }, 0],
  ]) {
    db.exec(prepareGrantSql({ ...grant, ...fields }));
    const row = db.prepare('SELECT * FROM consultation_grants').get();
    assert.equal(row.budget_microusd, expected);
    assert.equal(row.audio_rate_card, null);
    assert.equal(row.rate_card, 'standard-0.10-0.125-0.50');
    db.exec('DELETE FROM consultation_grants');
  }
});

test('duplicate or overlapping registrations cannot undo earlier reservations or a budget adjustment', t => {
  const db = database(t);
  const sql = prepareGrantSql({ ...grant, voice: true, model: 'gpt-6.2-sol' });
  db.exec(sql);
  db.exec(`INSERT INTO consultation_reservations
    SELECT starts_at, unixepoch(), 'actor', 'receipt', 4500 FROM consultation_grants`);
  db.exec('UPDATE consultation_grants SET budget_microusd = 0');
  for (const retry of [sql, prepareGrantSql(grant), prepareGrantSql({ ...grant, startsAt: '2026-01-02T00:00:00Z' })]) {
    assert.throws(() => db.exec(retry), /period overlaps/);
  }
  const row = db.prepare('SELECT * FROM consultation_grants').get();
  assert.equal(row.budget_microusd, 0);
  assert.equal(row.reserved_microusd, 4500);
  assert.equal(row.rate_card, 'standard-2.00-2.50-10.00');
  assert.equal(row.audio_rate_card, 'gpt-transcribe-0.0045-per-minute');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM consultation_reservations').get().n, 1);
});

test('rejects ambiguous amounts, missing earmarks, invalid scopes, periods and options', () => {
  for (const fields of [
    { verifiedFreeRemainingUsd: 200 }, { earmarkedElsewhereUsd: undefined },
    { earmarkedElsewhereUsd: '-20' }, { allocationCapUsd: '1e2' }, { voice: 'true' },
    { expiresAt: '2026-02-02T00:00:00Z' }, { startsAt: '2025-12-32T00:00:00Z' },
    { startsAt: grant.expiresAt }, { projectId: "proj_x'--" }, { model: 'unpriced' }, { allocationUsd: '5' },
  ]) assert.throws(() => prepareGrantSql({ ...grant, ...fields }));
});
