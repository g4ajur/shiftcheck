#!/usr/bin/env node
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkShifts, summarize, type GroupBy, type ShiftRecord } from './check.js';
import { csvToObjects, toCsv } from './csv.js';
import type { PenaltyTier, Rules } from './rules.js';

const HELP = `shiftcheck - late-login and no-show report for fleet shifts

Usage:
  shiftcheck <shifts.csv> [options]

The CSV needs the columns rider_id, shift_start and login_at (empty = no login).
A zone column is optional. Column names can be changed with --rider, --start,
--login and --zone.

Options:
  --grace <min>          minutes after shift start still on time (default 0)
  --penalty <amount>     flat penalty per late login (default 0)
  --tiers <list>         tiered penalty instead, e.g. "1:25,30:50,60:100"
                         (from minutes late : amount)
  --no-show-after <min>  logins this late or later count as no-shows
  --no-show-penalty <n>  penalty for a no-show
  --monthly-cap <n>      cap on penalties per rider per month
  --by <group>           rider, zone, date, month or weekday (default rider)
  --top <n>              show only the first n groups
  --out <file.csv>       write every checked shift to a CSV file
  --json                 print JSON instead of a table
  -h, --help             show this help
`;

function num(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`--${name} must be a number`);
  return n;
}

function parseTiers(value: string): PenaltyTier[] {
  return value.split(',').map((part) => {
    const [from, amount] = part.split(':').map(Number);
    if (!Number.isFinite(from) || !Number.isFinite(amount)) throw new Error(`bad tier "${part}", expected minutes:amount`);
    return { fromMinutes: from, amount };
  });
}

function pad(s: string | number, width: number, right = false): string {
  const t = String(s);
  return right ? t.padStart(width) : t.padEnd(width);
}

export function main(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      grace: { type: 'string' }, penalty: { type: 'string' }, tiers: { type: 'string' },
      'no-show-after': { type: 'string' }, 'no-show-penalty': { type: 'string' }, 'monthly-cap': { type: 'string' },
      by: { type: 'string', default: 'rider' }, top: { type: 'string' }, out: { type: 'string' }, json: { type: 'boolean' },
      rider: { type: 'string', default: 'rider_id' }, start: { type: 'string', default: 'shift_start' },
      login: { type: 'string', default: 'login_at' }, zone: { type: 'string', default: 'zone' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals.length !== 1) {
    process.stdout.write(HELP);
    return values.help ? 0 : 1;
  }
  const by = values.by as GroupBy;
  if (!['rider', 'zone', 'date', 'month', 'weekday'].includes(by)) throw new Error('--by must be rider, zone, date, month or weekday');

  const rows = csvToObjects(readFileSync(positionals[0], 'utf8'));
  const records: ShiftRecord[] = rows.map((r) => ({
    riderId: r[values.rider!.toLowerCase()] ?? '',
    shiftStart: r[values.start!.toLowerCase()] ?? '',
    loginAt: r[values.login!.toLowerCase()] || null,
    zone: r[values.zone!.toLowerCase()] || undefined,
  }));

  const rules: Partial<Rules> = {
    graceMinutes: num(values.grace, 'grace') ?? 0,
    latePenalty: values.tiers ? parseTiers(values.tiers) : num(values.penalty, 'penalty') ?? 0,
    noShowAfterMinutes: num(values['no-show-after'], 'no-show-after'),
    noShowPenalty: num(values['no-show-penalty'], 'no-show-penalty'),
    monthlyCap: num(values['monthly-cap'], 'monthly-cap'),
  };

  const checked = checkShifts(records, rules);
  let summary = summarize(checked, by);
  const top = num(values.top, 'top');
  if (top !== undefined) summary = summary.slice(0, top);

  if (values.out) {
    writeFileSync(values.out, toCsv(checked as unknown as Record<string, unknown>[],
      ['riderId', 'zone', 'date', 'shiftStart', 'loginAt', 'minutesLate', 'status', 'penalty', 'capped']));
  }

  if (values.json) {
    process.stdout.write(JSON.stringify({ rules, summary }, null, 2) + '\n');
    return 0;
  }

  const valid = checked.filter((c) => c.status !== 'invalid');
  const invalid = checked.length - valid.length;
  const late = valid.filter((c) => c.status === 'late').length;
  const noShows = valid.filter((c) => c.status === 'no-show').length;
  const total = valid.reduce((s, c) => s + c.penalty, 0);
  const out: string[] = [];
  out.push(`${valid.length} shifts checked${invalid ? `, ${invalid} rows skipped (unreadable times)` : ''}`);
  out.push(`${late} late, ${noShows} no-shows, total penalty ${total}`);
  out.push('');
  out.push(`${pad(by, 14)}${pad('shifts', 8, true)}${pad('late', 6, true)}${pad('no-show', 9, true)}${pad('late %', 8, true)}${pad('median', 8, true)}${pad('penalty', 10, true)}`);
  for (const s of summary) {
    out.push(
      `${pad(s.key, 14)}${pad(s.shifts, 8, true)}${pad(s.late, 6, true)}${pad(s.noShows, 9, true)}` +
      `${pad((s.lateRate * 100).toFixed(0) + '%', 8, true)}${pad(s.medianMinutesLate ?? '-', 8, true)}${pad(s.penalty, 10, true)}`,
    );
  }
  if (values.out) out.push('', `Wrote ${checked.length} rows to ${values.out}`);
  process.stdout.write(out.join('\n') + '\n');
  return 0;
}

function isMainModule(): boolean {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

const isMain = isMainModule();
if (isMain) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`shiftcheck: ${(err as Error).message}\n`);
    process.exitCode = 1;
  }
}
