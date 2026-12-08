import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feeForMonth, monthRange, monthsSince, periodMonths, assess } from '../src/lib/stats.js';

const fees = [{ from_date: '2022-01-01', monthly: 130 }, { from_date: '2023-08-01', monthly: 230 }];

test('fee for a month follows fee changes', () => {
  assert.equal(feeForMonth(fees, '2023-07').monthly, 130);
  assert.equal(feeForMonth(fees, '2023-08').monthly, 230);
  assert.equal(feeForMonth(fees, '2021-12'), null);
});

test('periods use complete months only', () => {
  assert.deepEqual(periodMonths('last12', '2026-12'), monthRange('2025-12', '2026-11'));
  assert.equal(periodMonths('2026', '2026-12').at(-1), '2026-11');
  assert.equal(periodMonths('2025', '2026-12').length, 12);
  assert.deepEqual(periodMonths('2027', '2027-01'), ['2027-01']);
});

test('months since a fee change', () => {
  assert.equal(monthsSince('2023-08-01', '2026-12'), 40);
});

test('flags an old fee, growing workload and missing data', () => {
  const months = monthRange('2026-01', '2026-03');
  const tx = { '2025-01': 10, '2025-02': 10, '2025-03': 10, '2026-01': 14, '2026-02': 14, '2026-03': 14 };
  const r = assess({ fees, hours: { '2026-01': 2 }, tx, turnover: { '2026-01': 1000 }, unsortedHours: 0, lastTimeMonth: '2026-01', flags: null }, months, '2026-04', 75);
  assert.equal(r.totals.transactions, 42);
  assert.equal(r.change.transactions, 40);
  const texts = r.actions.map((f) => f.text);
  assert.ok(texts.includes('Raise fee: unchanged 2 y 8 mo, work +40%'));
  assert.equal(r.data, 'ok'); // Feb and Mar 2026 are not overdue yet in April 2026
  assert.ok(!texts.some((t) => t.includes('time costs')));
  assert.equal(r.health.label, 'Raise fee');
});

test('a drop in work is only a note, and a planned fee change counts as actioned', () => {
  const months = monthRange('2026-01', '2026-03');
  const tx = { '2025-01': 20, '2025-02': 20, '2025-03': 20, '2026-01': 10, '2026-02': 10, '2026-03': 10 };
  const turnover = { '2026-01': 1, '2026-02': 1, '2026-03': 1 };
  const base = { hours: { '2026-01': 1 }, tx, turnover, unsortedHours: 0, lastTimeMonth: '2026-03', flags: null };
  const recent = [{ from_date: '2025-06-01', monthly: 200, software: 25 }];
  const r = assess({ ...base, fees: recent }, months, '2026-04', 75);
  assert.ok(r.actions.some((f) => f.level === 'note' && f.text.startsWith('Work -50%')));
  assert.equal(r.health.label, 'Fee OK');
  const r2 = assess({ ...base, fees: [...fees, { from_date: '2026-06-01', monthly: 300, software: 0 }] }, months, '2026-04', 75);
  assert.equal(r2.health.label, 'New fee from Jun 2026');
  assert.equal(r2.totals.fee, 230);
  assert.equal(r2.totals.planned.monthly, 300);
});

test('data is due within 3 months of the month ending', () => {
  const months = monthRange('2025-10', '2026-03');
  const tx = {}, hours = {}, turnover = {};
  for (const m of months) { tx[m] = 5; hours[m] = 1; turnover[m] = 100; }
  delete turnover['2025-11']; // overdue by April 2026
  delete turnover['2026-01']; // not yet overdue
  const r = assess({ fees, hours, tx, turnover, unsortedHours: 0, lastTimeMonth: '2026-03', contract_status: 'signed' }, months, '2026-04', 75);
  assert.equal(r.data, 'add');
  assert.deepEqual(r.overdue, [{ month: '2025-11', missing: ['turnover'] }]);
});

test('contract not signed puts the fee on Check, and open fee steps are listed', () => {
  const months = monthRange('2026-01', '2026-03');
  const all = { '2026-01': 1, '2026-02': 1, '2026-03': 1 };
  const base = { hours: all, tx: all, turnover: all, unsortedHours: 0, lastTimeMonth: '2026-03' };
  const recent = [{ from_date: '2026-01-01', monthly: 200, software: 0 }];
  const r = assess({ ...base, fees: recent, contract_status: 'not_signed' }, months, '2026-04', 75);
  assert.equal(r.health.label, 'Check fee');
  const r2 = assess({ ...base, fees: recent, contract_status: 'signed', openSteps: [{ month: '2026-05', step: 'inform' }] }, months, '2026-04', 75);
  assert.ok(r2.actions.some((a) => a.text === 'Inform the client about the new fee from May 2026'));
});

test('flags more currencies than when the fee was set', () => {
  const months = monthRange('2026-01', '2026-03');
  const all = { '2026-01': 1, '2026-02': 1, '2026-03': 1 };
  const r = assess({ fees: [{ from_date: '2026-01-01', monthly: 200, software: 0, currencies: 'GBP' }], hours: {}, tx: all, turnover: all,
    unsortedHours: 0, lastTimeMonth: '2026-03', flags: null, currencies: 'GBP,EUR,USD' }, months, '2026-04', 75);
  assert.ok(r.actions.some((f) => f.text === 'Check fee: set for 1 currency, now 3'));
  assert.equal(r.health.label, 'Check fee');
});
