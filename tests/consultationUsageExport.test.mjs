import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { reportMonth, usageCsv } from '../scripts/export-consultation-usage.mjs';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../scripts/export-consultation-usage.mjs', import.meta.url));
const fixtureId = 'ab'.repeat(22);

function fixture(t, legacy = false) {
  const root = mkdtempSync(join(tmpdir(), 'usage-export-'));
  const directory = join(root, 'private reports');
  mkdirSync(directory);
  const wrangler = join(root, 'test wrangler.mjs');
  const databasePath = join(root, 'fixture.sqlite');
  const db = new DatabaseSync(databasePath);
  db.exec(`CREATE TABLE consultation_account_months (reset_at INTEGER, account_key TEXT, reserved_microusd INTEGER
    ${legacy ? '' : ', core_id TEXT'}, PRIMARY KEY(reset_at, account_key))`);
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const { month, resetAt } = reportMonth();
  const output = join(directory, `consultation-usage-${month}.csv`);
  writeFileSync(wrangler, `import assert from 'node:assert/strict'; import { DatabaseSync } from 'node:sqlite';
    const a = process.argv.slice(2);
    assert.deepEqual(a.slice(0, 6), ['d1','execute','TEST_DB','--local','--json','--command']);
    assert.equal(process.env.WRANGLER_WRITE_LOGS, 'false');
    assert.equal(process.env.WRANGLER_OUTPUT_FILE_PATH, undefined);
    assert.match(a[6], /^SELECT /);
    if (process.env.TEST_FAILURE) { console.error(process.env.TEST_FAILURE); process.exit(1); }
    const db = new DatabaseSync(process.env.TEST_USAGE_DB, {readOnly:true});
    console.log(JSON.stringify([{success:true,results:db.prepare(a[6]).all()}])); db.close();`);
  function run(extra = [], env = {}) {
    return exec(process.execPath, [cli, '--database', 'TEST_DB', '--output-dir', directory,
      '--wrangler', wrangler, '--local', ...extra], {
      windowsHide: true, env: { ...process.env, TEST_USAGE_DB: databasePath, WRANGLER_OUTPUT_FILE_PATH: 'unused', ...env },
    });
  }
  return { db, run, directory, output, month, resetAt };
}

test('UTC boundaries, strict month selection, and zero rows after retention', () => {
  const now = new Date('2028-01-01T00:00:00Z');
  assert.deepEqual(reportMonth(undefined, now), { month: '2027-12', resetAt: now.getTime() / 1000, current: false });
  assert.equal(reportMonth('2028-01', now).current, true);
  for (const month of ['2028-02', '2027-2', '2027-00', '2027-13', ' 2027-12', '2027-12\n', '0000-01']) {
    assert.throws(() => reportMonth(month, now));
  }
  const end = Date.parse('2028-03-01T00:00:00Z') / 1000;
  assert.equal(reportMonth('2028-02', new Date(end * 1000)).resetAt, end);
  assert.equal(usageCsv('2028-02', end, [], new Date((end + 48 * 3600) * 1000)), 'month_utc,core_id,usage_usd\r\n');
  assert.throws(() => usageCsv('2028-02', end, [], new Date((end + 48 * 3600 + 1) * 1000)), /retention/);
  assert.throws(() => usageCsv('2028-02', end, [{core_id:null, micros:'0', row_count:2}]), /Incomplete/);
});

test('the Windows-compatible CLI publishes once, preserves exact amounts and includes zero-use accounts', async t => {
  const f = fixture(t);
  const insert = f.db.prepare('INSERT INTO consultation_account_months VALUES(?,?,?,?)');
  insert.run(f.resetAt, 'a', 0, fixtureId);
  insert.run(f.resetAt, 'b', 1, null);
  insert.run(f.resetAt, 'c', 9012345, null);
  const secondId = 'cd'.repeat(22);
  insert.run(f.resetAt, 'preview', 123456, secondId);
  insert.run(f.resetAt, 'production', 900001, secondId);
  insert.run(f.resetAt - 86400, 'other', 2345, null);
  const attempts = await Promise.all([f.run(), f.run()]);
  assert.equal(attempts.filter(item => item.stdout.includes('CSV saved')).length, 1);
  for (const item of attempts) assert.doesNotMatch(item.stdout + item.stderr, new RegExp(fixtureId));
  assert.deepEqual(readdirSync(f.directory), [`consultation-usage-${f.month}.csv`]);
  const csv = readFileSync(f.output, 'utf8');
  assert.equal(csv, `month_utc,core_id,usage_usd\r\n${f.month},,0.000001\r\n${f.month},,9.012345\r\n${f.month},${fixtureId},0.000000\r\n${f.month},${secondId},1.023457\r\n`);
  f.db.exec('DELETE FROM consultation_account_months');
  await f.run([], { TEST_FAILURE: 'must not query an archived month' });
  assert.equal(readFileSync(f.output, 'utf8'), csv);
});

test('a prior schema exports each known account with a blank Core ID', async t => {
  const f = fixture(t, true);
  f.db.prepare('INSERT INTO consultation_account_months VALUES(?,?,?)').run(f.resetAt, 'a', 9007199254740991);
  await f.run(['--month', f.month]);
  assert.equal(readFileSync(f.output, 'utf8'), `month_utc,core_id,usage_usd\r\n${f.month},,9007199254.740991\r\n`);
});

test('an explicit current month gets a timestamped snapshot alongside the previous archive', async t => {
  const f = fixture(t);
  writeFileSync(f.output, 'existing archive');
  const month = new Date().toISOString().slice(0, 7);
  await f.run(['--month', month]);
  const snapshot = readdirSync(f.directory).find(name => name.includes('-asof-'));
  assert.match(snapshot, new RegExp('^consultation-usage-' + month + '-asof-\\d{8}T\\d{9}Z\\.csv$'));
  assert.equal(readFileSync(join(f.directory, snapshot), 'utf8'), 'month_utc,core_id,usage_usd\r\n');
  assert.equal(readFileSync(f.output, 'utf8'), 'existing archive');
});

test('upstream errors are redacted and expired empty months create no CSV', async t => {
  const f = fixture(t);
  await assert.rejects(f.run([], { TEST_FAILURE: fixtureId + ' set the CLOUDFLARE_API_TOKEN environment variable' }), error => {
    assert.match(error.stderr, /authentication or access/);
    assert.doesNotMatch(error.stdout + error.stderr, new RegExp(fixtureId));
    return true;
  });
  await assert.rejects(f.run(['--month', '2000-01']), error => /retention/.test(error.stderr));
  assert.deepEqual(readdirSync(f.directory), []);
});
