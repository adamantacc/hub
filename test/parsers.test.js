// Tests for the file readers, with made-up data (never real client files).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBrightManager, readTransactionList, classify, matchClient } from '../public/modules/parsers.js';

const rules = [
  { pattern: 'confirmation statement', service: 'Confirmation Statement' },
  { pattern: 'vat', service: 'VAT' },
  { pattern: 'accounts, ct600', service: 'Accounts' },
  { pattern: 'cis, subcontract, verification', service: 'CIS' },
  { pattern: 'bookkeeping, bank', service: 'Bookkeeping' },
];

test('sorts descriptions with the first matching rule', () => {
  assert.equal(classify('CIS Period End 05/08/2023', rules), 'CIS');
  assert.equal(classify('VAT Bookkeeping Period End 30/06/2024', rules), 'VAT');
  assert.equal(classify('Untitled Recording', rules), null);
  assert.equal(classify('Cultivation', rules), null); // "vat" only at the start of a word
});

test('reads a Bright Manager export without keeping the full description', () => {
  const csv = [
    '"Time ID",Client,Staff,Date,"Hourly Rate",Minutes,"Short Description","Full Description","Time Type"',
    '1,"Demo Ltd","A Person",10/08/2023,75.00,30.00,"CIS Period End 05/08/2023",,Work',
    '2,"Demo Ltd","A Person",11/08/2023,75.00,12.00,"Untitled Recording","3 subcontractors verification, NI AB123456C",Work',
    '3,"Demo Ltd","A Person",12/08/2023,75.00,5.00,"Untitled Recording","line one',
    'line two",Work',
  ].join('\n');
  const r = readBrightManager(csv, rules);
  assert.deepEqual(r.clients, ['Demo Ltd']);
  assert.equal(r.entries.length, 3);
  assert.equal(r.entries[1].service, 'CIS');
  assert.equal(r.entries[1].guessed, true);
  assert.equal(r.entries[2].service, 'Unsorted');
  assert.ok(!JSON.stringify(r).includes('AB123456C'));
  assert.equal(r.period_to, '2023-08-12');
});

test('counts QuickBooks transactions like Natalia does (all rows between header and TOTAL)', () => {
  const rows = [
    ['Demo Ltd'], ['Transaction List by Date'], ['January 2026'], [],
    ['Date', 'Transaction type', 'No.', 'Posting (Y/N)', 'Name', 'Memo', 'Account name', 'Split', 'Amount'],
    ['05/01/2026', 'Journal Entry', '', 'Yes', '', 'Filed CIS', '', '', null],
    ['09/01/2026', 'Expense', '', 'Yes', 'Smith, Jo', 'Jo Smith Wage', 'Bank', '', -800],
    ['10/01/2026', 'Expense', '', 'Yes', 'Build Co Ltd', 'Build Co Subcontractor', 'Bank', '', -1500],
    ['23/01/2026', 'Expense', '', 'Yes', 'Smith, Jo', 'Jo Smith Wage', 'Bank', '', -800],
    ['TOTAL', null, null, null, null, null, null, null, '=SUM()'],
    [], [' Monday, 07 December 2026 12:27 PM GMTZ'],
  ];
  const r = readTransactionList(rows);
  assert.equal(r.month, '2026-01');
  assert.equal(r.transactions, 4);
  assert.equal(r.people_paid, 2);
});

test('splits a long QuickBooks export into months, with empty months as 0', () => {
  const rows = [
    ['Demo Ltd'], ['Transaction List by Date'], ['January 2016 - March 2016'], [],
    ['Date', 'Transaction type', 'No.', 'Posting (Y/N)', 'Name', 'Memo', 'Account name', 'Split', 'Amount'],
    ['05/01/2016', 'Expense', '', 'Yes', 'Smith, Jo', 'Jo Smith Wage', 'Bank', '', -800],
    ['20/01/2016', 'Invoice', '', 'Yes', 'Customer', '', 'AR', '', 900],
    ['02/03/2016', 'Expense', '', 'Yes', 'Build Co', 'Build Co Subcontractor', 'Bank', '', -500],
    ['TOTAL'],
  ];
  const r = readTransactionList(rows);
  assert.deepEqual(r.months, [
    { month: '2016-01', transactions: 2, people_paid: 1 },
    { month: '2016-02', transactions: 0, people_paid: 0 },
    { month: '2016-03', transactions: 1, people_paid: 1 },
  ]);
  assert.equal(r.month, null);
});

test('matches company names loosely', () => {
  const clients = [{ id: 'C1', name: 'Demo Interiors Limited' }];
  assert.equal(matchClient('DEMO INTERIORS LTD', clients)?.id, 'C1');
  assert.equal(matchClient('Other Ltd', clients), null);
});

test('Profit and Loss by month: Total Income per month, outer zero months left out', async () => {
  const { readProfitAndLoss } = await import('../public/modules/parsers.js');
  const rows = [
    ['SAMPLE TRADING LTD'], ['Profit and Loss'], ['January, 2025-May, 2025'], [],
    ['', 'Jan 2025', 'Feb 2025', 'Mar 2025', 'Apr 2025', 'May 2025', 'Total'],
    ['Income'], ['Sales', null, 100, null, 50, null, 150],
    ['Total Income', 0, 100, 0, 50.5, 0, 150.5],
  ];
  const r = readProfitAndLoss(rows);
  assert.deepEqual(r.clients, ['SAMPLE TRADING LTD']);
  assert.deepEqual(r.months, [{ month: '2025-02', turnover: 100 }, { month: '2025-03', turnover: 0 }, { month: '2025-04', turnover: 50.5 }]);
});

test('Profit and Loss for one month with no income: turnover 0', async () => {
  const { readProfitAndLoss } = await import('../public/modules/parsers.js');
  const r = readProfitAndLoss([['Profit and Loss'], ['EXAMPLE HOLDINGS LTD'], ['May 1-31, 2025'], [], ['Distribution account', 'Total'], ['Income'], ['Cost of Sales'], ['Gross Profit', 0]]);
  assert.deepEqual(r.months, [{ month: '2025-05', turnover: 0 }]);
});

test('QuickBooks audit log: years worked out going down the list, time in sessions, staff only', async () => {
  const { readAuditLog, auditTime } = await import('../public/modules/parsers.js');
  const csv = [
    'Date Changed,User,Event',
    '"5 Jan, 10:10 am Central European Standard Time","Ann Staff","Edited Expense"',
    '"5 Jan, 10:00 am Central European Standard Time","Ann Staff","Signed In. "',
    '"5 Jan, 9:00 am Central European Standard Time","Client Person","Signed In. "',
    '"20 Dec, 6:00 pm Central European Standard Time","Ann Staff","Added Bill"',
    '"20 Dec, 5:30 pm Central European Standard Time","Ann Staff","Added Bill"',
    '"1 Dec, 4:05 am Central European Standard Time","System Administration","Added Bill"',
  ].join('\n');
  const log = readAuditLog(csv, new Date(2026, 0, 10));
  assert.equal(log.from, '2025-12');
  assert.equal(log.to, '2026-01');
  assert.deepEqual(log.users.sort(), ['Ann Staff', 'Client Person', 'System Administration']);
  // Jan: one session 10:00–10:10 = 10 + 2. Dec: 17:30 and 18:00 are 30 minutes apart, so two sessions of 0 + 2.
  assert.deepEqual(auditTime(log.actions, ['Ann Staff']), [
    { month: '2025-12', staff: 'Ann Staff', service: 'Bookkeeping', minutes: 4, sessions: 2 },
    { month: '2026-01', staff: 'Ann Staff', service: 'Bookkeeping', minutes: 12, sessions: 1 },
  ]);
});

test('Bright Manager timelogs: no Time ID, Service column used, h:mm time', () => {
  const csv = [
    '"Client Name","Internal Reference","Staff Name","Time Type","Task Name","Short Description","Full Description",Note,Service,"Charged to Client","Hourly Rate","Time Logged","Start Date","Start Time","End Time"',
    '"ACME LTD",001,"Ann ",Work,"Bookkeeping Monthly","Bookkeeping Monthly Period End 31/10/2024",,,"Bookkeeping Monthly",Yes,100.00,1:39hrs,17/02/2025,20:12,21:51',
    '"ACME LTD",001,"Bob (deactivated)",Work,N/A,"Documents renamed",,,,No,0.00,0:41hrs,13/04/2026,13:31,14:12',
    '"ACME LTD",001,"Ann ",Work,Auto-Enrolment,Auto-Enrolment,,,Auto-Enrolment,Yes,75.00,0:17hrs,23/07/2024,13:44,14:01',
  ].join('\n');
  const rules = [
    { pattern: 'paye, payroll, pension', service: 'Payroll' },
    { pattern: 'bookkeeping, bank', service: 'Bookkeeping' },
    { pattern: 'renam, download, document', service: 'Bookkeeping' },
  ];
  const r = readBrightManager(csv, rules);
  assert.equal(r.format, 'timelogs');
  assert.deepEqual(r.clients, ['ACME LTD']);
  assert.deepEqual(r.entries.map((e) => [e.staff, e.date, e.minutes, e.service]), [
    ['Ann', '2025-02-17', 99, 'Bookkeeping'], ['Bob', '2026-04-13', 41, 'Bookkeeping'], ['Ann', '2024-07-23', 17, 'Payroll']]);
  assert.equal(r.entries[1].rate, null); // not charged: no rate
  assert.ok(r.entries.every((e) => e.time_id.startsWith('bm-')));
  assert.equal(readBrightManager(csv, rules).entries[0].time_id, r.entries[0].time_id); // same file, same IDs
});

test('QuickBooks actions sorted into services', async () => {
  const { auditService } = await import('../public/modules/parsers.js');
  assert.equal(auditService('Signed In. '), null);
  assert.equal(auditService('Recorded Expense No. Wise Charges'), 'Bookkeeping');
  assert.equal(auditService('Added Journal Entry No. Oksana 2026-11 '), 'Payroll');
  assert.equal(auditService('Added Attachment 2024-04-13 Meta Statement'), 'Bookkeeping');
  assert.equal(auditService('Filed VAT return'), 'VAT');
});
