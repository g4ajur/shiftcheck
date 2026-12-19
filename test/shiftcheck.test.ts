import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkShifts, csvToObjects, latePenaltyFor, parseCsv, repeatOffenders, summarize, toCsv, toMinutes } from '../src/index.js';
import { main } from '../src/cli.js';

test('time parsing', () => {
  assert.equal(toMinutes('2026-12-11 19:30') - toMinutes('2026-12-11 19:00'), 30);
  assert.equal(toMinutes('2026-12-12T00:10') - toMinutes('2026-12-11 23:50'), 20, 'across midnight');
  assert.ok(Number.isNaN(toMinutes('tomorrow-ish')));
});

test('statuses with a grace period and flat penalty', () => {
  const out = checkShifts([
    { riderId: 'a', shiftStart: '2026-12-11 19:00', loginAt: '2026-12-11 18:55' },
    { riderId: 'a', shiftStart: '2026-12-12 19:00', loginAt: '2026-12-12 19:30' },
    { riderId: 'a', shiftStart: '2026-12-13 19:00', loginAt: '2026-12-13 19:31' },
    { riderId: 'a', shiftStart: '2026-12-14 19:00', loginAt: '' },
    { riderId: 'a', shiftStart: 'bad', loginAt: '2026-12-14 19:00' },
  ], { graceMinutes: 30, latePenalty: 50 });
  assert.deepEqual(out.map((c) => [c.status, c.minutesLate, c.penalty]), [
    ['on-time', -5, 0], ['on-time', 30, 0], ['late', 31, 50], ['no-show', null, 50], ['invalid', null, 0],
  ]);
});

test('tiers, no-show threshold and monthly cap', () => {
  const tiers = [{ fromMinutes: 1, amount: 25 }, { fromMinutes: 30, amount: 50 }, { fromMinutes: 60, amount: 100 }];
  assert.equal(latePenaltyFor(10, tiers), 25);
  assert.equal(latePenaltyFor(45, tiers), 50);
  assert.equal(latePenaltyFor(500, tiers), 100);
  const out = checkShifts([
    { riderId: 'b', shiftStart: '2026-12-01 10:00', loginAt: '2026-12-01 10:45' },
    { riderId: 'b', shiftStart: '2026-12-02 10:00', loginAt: '2026-12-02 15:00' },
    { riderId: 'b', shiftStart: '2026-12-03 10:00', loginAt: '2026-12-03 11:30' },
    { riderId: 'b', shiftStart: '2027-01-03 10:00', loginAt: '2027-01-03 11:30' },
  ], { latePenalty: tiers, noShowAfterMinutes: 240, noShowPenalty: 150, monthlyCap: 220 });
  assert.deepEqual(out.map((c) => [c.status, c.penalty, c.capped ?? false]), [
    ['late', 50, false], ['no-show', 150, false], ['late', 20, true], ['late', 100, false],
  ]);
});

test('summaries and repeat offenders', () => {
  const checked = checkShifts([
    { riderId: 'x', zone: 'Marina', shiftStart: '2026-12-01 10:00', loginAt: '2026-12-01 10:40' },
    { riderId: 'x', zone: 'Marina', shiftStart: '2026-12-02 10:00', loginAt: '2026-12-02 10:50' },
    { riderId: 'x', zone: 'Marina', shiftStart: '2026-12-03 10:00', loginAt: null },
    { riderId: 'y', zone: 'Deira', shiftStart: '2026-12-01 10:00', loginAt: '2026-12-01 09:58' },
    { riderId: 'y', zone: 'Deira', shiftStart: '2026-12-02 10:00', loginAt: '2026-12-02 10:31' },
  ], { graceMinutes: 30, latePenalty: 50 });
  const byRider = summarize(checked, 'rider');
  assert.deepEqual(byRider[0], { key: 'x', shifts: 3, onTime: 0, late: 2, noShows: 1, lateRate: 1, medianMinutesLate: 45, penalty: 150 });
  assert.equal(byRider[1].lateRate, 0.5);
  assert.deepEqual(summarize(checked, 'zone').map((s) => s.key), ['Marina', 'Deira']);
  assert.deepEqual(summarize(checked, 'date').map((s) => s.key), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.deepEqual(summarize(checked, 'weekday').map((s) => s.key).sort(), ['Thu', 'Tue', 'Wed']);
  assert.deepEqual(repeatOffenders(checked, 3).map((s) => s.key), ['x']);
});

test('csv round trip with quotes and BOM', () => {
  const text = '\uFEFFrider_id,zone,note\r\n1,"Al Barsha","said ""hi"", left"\r\n\r\n2,Deira,\n';
  assert.deepEqual(parseCsv(text), [['rider_id', 'zone', 'note'], ['1', 'Al Barsha', 'said "hi", left'], ['2', 'Deira', '']]);
  assert.deepEqual(csvToObjects(text)[0], { rider_id: '1', zone: 'Al Barsha', note: 'said "hi", left' });
  assert.equal(toCsv([{ a: 'x,y', b: null }], ['a', 'b']), 'a,b\n"x,y",\n');
});

test('cli reads a csv and writes a report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shiftcheck-'));
  const input = join(dir, 'in.csv');
  const output = join(dir, 'out.csv');
  writeFileSync(input, 'Rider_ID,Zone,Shift_Start,Login_At\nR1,Marina,2026-12-01 10:00,2026-12-01 10:45\nR2,Deira,2026-12-01 10:00,\n');
  const chunks: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((s: string) => { chunks.push(s); return true; }) as typeof process.stdout.write;
  try {
    assert.equal(main([input, '--grace', '30', '--penalty', '50', '--out', output]), 0);
  } finally {
    process.stdout.write = write;
  }
  const report = chunks.join('');
  assert.match(report, /2 shifts checked/);
  assert.match(report, /1 late, 1 no-shows, total penalty 100/);
  const rows = csvToObjects(readFileSync(output, 'utf8'));
  assert.deepEqual(rows.map((r) => r.status), ['late', 'no-show']);
});
