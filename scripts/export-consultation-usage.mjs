import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, linkSync, lstatSync, openSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

class ExportError extends Error {}
const require = createRequire(import.meta.url);

export function reportMonth(month, now = new Date()) {
  const first = new Date(now);
  first.setUTCDate(1);
  first.setUTCHours(0, 0, 0, 0);
  if (month === undefined) {
    const previous = new Date(first);
    previous.setUTCMonth(previous.getUTCMonth() - 1);
    month = previous.toISOString().slice(0, 7);
  }
  if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ExportError('Use a UTC month in YYYY-MM format.');
  const end = new Date(month + '-01T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1);
  const currentMonth = first.toISOString().slice(0, 7);
  if (month > currentMonth) throw new ExportError('The selected UTC month has not started.');
  return { month, resetAt: end.getTime() / 1000, current: month === currentMonth };
}

function outputDirectory(input) {
  if (!input || !isAbsolute(input)) throw new ExportError('Provide an absolute --output-dir for an existing private directory.');
  const directory = realpathSync(input);
  if (!statSync(directory).isDirectory()) throw new ExportError('The private output directory does not exist.');
  for (let here = directory; ; here = dirname(here)) {
    if (existsSync(join(here, '.git'))) throw new ExportError('Choose a private output directory outside Git.');
    if (here === dirname(here)) return directory;
  }
}

function wranglerEntry(explicit) {
  if (explicit) {
    if (!/\.[cm]?js$/i.test(explicit) || !statSync(explicit).isFile()) throw new ExportError('Provide the installed Wrangler JavaScript entry point.');
    return resolve(explicit);
  }
  try {
    const npmBinDirs = (process.env.PATH ?? '').split(delimiter).filter(path => basename(path) === '.bin');
    const manifest = require.resolve('wrangler/package.json', { paths: [process.cwd(), dirname(import.meta.filename), ...npmBinDirs] });
    return join(dirname(manifest), 'bin', 'wrangler.js');
  } catch {
    throw new ExportError('Locate the installed Wrangler bin/wrangler.js and pass it with --wrangler.');
  }
}

function query(entry, options, sql) {
  const args = [entry, 'd1', 'execute', options.database, options.local ? '--local' : '--remote', '--json', '--command', sql];
  if (options.config) args.push('--config', options.config);
  const env = { ...process.env, WRANGLER_WRITE_LOGS: 'false', WRANGLER_LOG_SANITIZE: 'true', WRANGLER_LOG: 'log',
    WRANGLER_SEND_METRICS: 'false', CI: '1' };
  delete env.WRANGLER_OUTPUT_FILE_PATH;
  delete env.WRANGLER_OUTPUT_FILE_DIRECTORY;
  const result = spawnSync(process.execPath, args, {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env, maxBuffer: 64 * 1024 * 1024, timeout: 90000,
  });
  if (result.error) throw new ExportError(`Wrangler could not complete the read (${result.error.code}).`);
  if (result.status !== 0) {
    const diagnostic = result.stderr + result.stdout;
    const reason = /authenticat|unauthori[sz]ed|permission|not authorized|CLOUDFLARE_API_TOKEN|\b10000\b/i.test(diagnostic) ? 'authentication or access' :
      /no such table|no such column/i.test(diagnostic) ? 'database schema' : 'database read';
    throw new ExportError(`Wrangler failed (${reason}, exit ${result.status}).`);
  }
  let response;
  try { response = JSON.parse(result.stdout); } catch { throw new ExportError('Wrangler returned invalid JSON.'); }
  if (!Array.isArray(response) || response.length !== 1 || response[0]?.success !== true || !Array.isArray(response[0].results)) {
    throw new ExportError('Wrangler did not confirm a complete D1 result.');
  }
  return response[0].results;
}

function readUsage(entry, options, resetAt) {
  const columns = query(entry, options, "SELECT name FROM pragma_table_info('consultation_account_months') WHERE name = 'core_id'");
  const id = columns.some(column => column.name === 'core_id') ? 'core_id' : 'NULL';
  return query(entry, options, `SELECT ${id} AS core_id, CAST(sum(reserved_microusd) AS TEXT) AS micros, COUNT(*) OVER () AS row_count
    FROM consultation_account_months WHERE reset_at = ${resetAt}
    GROUP BY ${id}, CASE WHEN ${id} IS NULL THEN account_key END ORDER BY core_id, min(account_key)`);
}

export function usageCsv(month, resetAt, rows, now = new Date()) {
  if (!rows.length && now.getTime() > (resetAt + 48 * 3600) * 1000) {
    throw new ExportError('No rows remain after the 48-hour retention window. This month cannot be confirmed as empty.');
  }
  const lines = ['month_utc,core_id,usage_usd'];
  for (const { core_id, micros, row_count } of rows) {
    if (row_count !== rows.length || (core_id !== null && !/^[0-9a-f]{44}$/i.test(core_id)) ||
        typeof micros !== 'string' || !/^\d{1,16}$/.test(micros)) throw new ExportError('Incomplete or invalid D1 usage rows.');
    const amount = BigInt(micros);
    lines.push(`${month},${core_id ?? ''},${amount / 1000000n}.${String(amount % 1000000n).padStart(6, '0')}`);
  }
  return lines.join('\r\n') + '\r\n';
}

function publish(destination, csv) {
  const temp = destination + '.' + randomUUID() + '.tmp';
  const fd = openSync(temp, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, csv);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    // A local hard link publishes the complete file without replacing a competing export.
    try { linkSync(temp, destination); } catch (error) {
      if (error.code === 'EEXIST' && lstatSync(destination).isFile()) return false;
      throw error;
    }
    return true;
  } finally { unlinkSync(temp); }
}

function main() {
  let options;
  try {
    ({ values: options } = parseArgs({ options: {
      database: { type: 'string' }, 'output-dir': { type: 'string' }, month: { type: 'string' },
      config: { type: 'string' }, wrangler: { type: 'string' }, local: { type: 'boolean' },
    } }));
  } catch { throw new ExportError('Invalid arguments. Use --database NAME --output-dir PRIVATE_DIRECTORY [--month YYYY-MM] [--config FILE] [--wrangler FILE] [--local].'); }
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(options.database ?? '')) throw new ExportError('Provide a D1 database name or binding with --database.');
  const now = new Date();
  const { month, resetAt, current } = reportMonth(options.month, now);
  const asOf = current ? '-asof-' + now.toISOString().replace(/[-:.]/g, '') : '';
  const destination = join(outputDirectory(options['output-dir']), `consultation-usage-${month}${asOf}.csv`);
  const existing = lstatSync(destination, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new ExportError('The destination already exists and is not a regular file.');
  const saved = !existing && publish(destination, usageCsv(month, resetAt, readUsage(wranglerEntry(options.wrangler), options, resetAt)));
  console.log(`${month} UTC: ${saved ? 'CSV saved' : 'CSV already exists'}.`);
}

if (import.meta.main) {
  try { main(); } catch (error) {
    // Input, paths, Wrangler output and database values may be private.
    console.error(error instanceof ExportError ? error.message : `Export failed (${error.code ?? 'local I/O'}).`);
    process.exitCode = 1;
  }
}
