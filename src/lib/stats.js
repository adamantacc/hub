// Calculations shared by the Overview and the client monitoring page.
// Nothing calculated here is stored — only the raw rows are.

export const round = (n, dp = 0) => Math.round(n * 10 ** dp) / 10 ** dp;

/** Fee that applied in a month ('YYYY-MM'), from fee rows sorted by from_date. */
export function feeForMonth(fees, month) {
  let fee = null;
  for (const f of fees) if (f.from_date.slice(0, 7) <= month) fee = f;
  return fee;
}

/** 'YYYY-MM' for n months before the given month (negative n = after). */
export function monthsBack(month, n) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 7);
}

/** Months from `from` to `to` inclusive. */
export function monthRange(from, to) {
  const out = [];
  for (let m = from; m <= to; m = monthsBack(m, -1)) out.push(m);
  return out;
}

/** Whole months between a YYYY-MM-DD date and a YYYY-MM month. */
export function monthsSince(date, month) {
  const [y1, m1] = date.split('-').map(Number);
  const [y2, m2] = month.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

export function ageText(months) {
  if (months < 12) return `${months} mo`;
  const y = Math.floor(months / 12), m = months % 12;
  return m ? `${y} y ${m} mo` : `${y} y`;
}

/**
 * The months a period covers. Only complete months count, so comparisons are fair.
 * period: 'last12' or a year 'YYYY'. today: current 'YYYY-MM'.
 */
export function periodMonths(period, today) {
  const lastComplete = monthsBack(today, 1);
  if (period === 'last12') return monthRange(monthsBack(lastComplete, 11), lastComplete);
  const end = `${period}-12` < lastComplete ? `${period}-12` : lastComplete;
  if (end < `${period}-01`) return [`${period}-01`]; // January of the current year: show it even though it isn't over
  return monthRange(`${period}-01`, end);
}

/** Turn back on once the price list is agreed. */
export const PRICE_CHECKS = false;

const pctChange = (now, before) => (before ? round((now / before - 1) * 100, 0) : null);

/** Total charged in a month: fee + software. */
export const chargeFor = (fee) => (fee ? (fee.monthly || 0) + (fee.software || 0) : null);

/**
 * Figures, labels and health for one client over a run of complete months,
 * compared with the same months a year earlier.
 * d: { fees (sorted), hours{month:h}, tx{month:n}, turnover{month:£}, unsortedHours, lastTimeMonth, flags (own flag text),
 *      review_until (YYYY-MM-DD), review_note, currencies ('GBP,EUR'), contract_status, openSteps [{ month, step }] }
 */
export function assess(d, months, today, rate) {
  const prev = months.map((m) => monthsBack(m, 12));
  const sum = (obj, ms) => ms.reduce((a, m) => a + (obj[m] || 0), 0);
  const has = (obj, ms) => ms.some((m) => obj[m] != null);
  const fees = d.fees || [];
  const current = feeForMonth(fees, today);                       // what applies now
  const planned = fees.filter((f) => f.from_date.slice(0, 7) > today).pop() || null; // a future change
  const charged = months.reduce((a, m) => a + (chargeFor(feeForMonth(fees, m)) || 0), 0);

  const t = {
    transactions: has(d.tx, months) ? sum(d.tx, months) : null,
    turnover: has(d.turnover, months) ? round(sum(d.turnover, months), 0) : null,
    hours: round(sum(d.hours, months), 1),
    fee: current?.monthly ?? null,
    software: current?.software ?? null,
    charge: chargeFor(current),
    fee_since: current?.from_date ?? null,
    fee_age_months: current ? monthsSince(current.from_date, today) : null,
    charged: round(charged, 0),
    planned: planned ? { from_date: planned.from_date, monthly: planned.monthly, software: planned.software, charge: chargeFor(planned) } : null,
  };
  const p = {
    transactions: has(d.tx, prev) ? sum(d.tx, prev) : null,
    turnover: has(d.turnover, prev) ? round(sum(d.turnover, prev), 0) : null,
    hours: round(sum(d.hours, prev), 1),
  };
  // Compare like with like: only months that have a figure in both years.
  const paired = (obj) => {
    const ms = months.filter((m, i) => obj[m] != null && obj[prev[i]] != null);
    return ms.length ? pctChange(sum(obj, ms), sum(obj, ms.map((m) => monthsBack(m, 12)))) : null;
  };
  const change = { transactions: paired(d.tx), turnover: paired(d.turnover), hours: p.hours ? pctChange(t.hours, p.hours) : null };

  // ---- Fee status (Overview), data, and action points (client page) ----
  const actions = [];   // { level: red | amber | blue | grey | note, text, link?, close? }
  // close: how the × works — 'keep' (keep the current fee, asks when to check again) or { fee_id, step } (mark a step done).
  const act = (level, text, link, close) => actions.push({ level, text, link, close });
  const feeOld = current && t.fee_age_months >= 12;
  const feeSameAllYear = current && current.from_date.slice(0, 7) <= prev[0];
  const growth = change.transactions >= 15 ? `work +${change.transactions}%` : change.turnover >= 25 ? `turnover +${change.turnover}%` : null;
  const grown = feeSameAllYear && !!growth;
  const costs = round(t.hours * rate, 0);
  // Checks against the price list are off until the new prices are agreed: no "time costs £X" or software price points.
  const tooCheap = PRICE_CHECKS && !!current && t.hours > 0 && costs > charged; // no fee yet: 'Add the current fee' covers it
  const curNow = (d.currencies || '').split(',').filter(Boolean).length;
  const curThen = current?.currencies ? current.currencies.split(',').filter(Boolean).length : null;
  const moreCur = curThen != null && curNow > curThen;

  let fee = 'green';
  const up = (lvl) => { if (lvl === 'red' || fee === 'green') fee = lvl; };
  if (!current) { act('amber', 'Add the current fee in the month table'); up('amber'); }
  if (feeOld && grown) { act('red', `Raise fee: unchanged ${ageText(t.fee_age_months)}, ${growth}`, 'months', 'keep'); up('red'); }
  else if (feeOld) { act('amber', `Check fee: unchanged ${ageText(t.fee_age_months)}`, 'months', 'keep'); up('amber'); }
  else if (grown) { act('amber', `Check fee: ${growth} since the fee was set`, 'months', 'keep'); up('amber'); }
  if (tooCheap) { act('red', `Raise fee: time costs ${money0(costs)}, we charge ${money0(charged)}`, 'months', 'keep'); up('red'); }
  if (moreCur) { act('amber', `Check fee: set for ${curThen} ${curThen === 1 ? 'currency' : 'currencies'}, now ${curNow}`, 'months', 'keep'); up('amber'); }
  // Software: the client pays less than the price list says.
  if (PRICE_CHECKS && d.softwarePrice != null && current?.software > 0 && current.software < d.softwarePrice)
    act('amber', `Software is ${money0(d.softwarePrice)} in the price list, client pays ${money0(current.software)}: update fee and invoicing`, 'months'), up('amber');
  // Contract (recorded in Client details).
  if (d.contract_status === 'not_signed') { act('amber', 'Contract not signed', 'details'); up('amber'); }
  else if (d.contract_status === 'needs_update') { act('amber', 'Contract needs updating', 'details'); up('amber'); }
  else if (!d.contract_status) act('grey', 'Contract status not recorded', 'details');
  // A drop in work: a note to look at (the should-be fee on the client card shows whether the fee should follow).
  if (change.transactions != null && change.transactions <= -15) act('note', `Work ${change.transactions}% on a year earlier`);

  // Data rule: every month's transactions, hours and turnover are due within 3 months of the month ending.
  const dueBy = monthsBack(today, 4); // months up to here are overdue if anything is missing
  const overdue = [];
  for (const m of months) {
    if (m > dueBy) continue;
    const missing = [];
    if (d.tx[m] == null) missing.push('transactions');
    if (!(d.hours[m] > 0)) missing.push('hours');
    if (d.turnover[m] == null) missing.push('turnover');
    if (missing.length) overdue.push({ month: m, missing });
  }
  const data = overdue.length ? 'add' : 'ok';
  const monthList = (ms) => (ms.length <= 4 ? ms.map(monthShortLabel).join(', ') : `${ms.slice(0, 3).map(monthShortLabel).join(', ')} and ${ms.length - 3} more`);
  if (overdue.length) act('grey', `Add data for ${monthList(overdue.map((o) => o.month))}`, 'months');
  if (d.unsortedHours >= 1) act('grey', `${round(d.unsortedHours, 1)} h of time isn’t sorted into a service`, 'sort');

  // Steps after a fee change (typed in the month table).
  for (const s of d.openSteps || []) {
    act('blue', s.step === 'inform'
      ? `Inform the client about the new fee from ${monthLabel(s.month)}`
      : `Update invoicing for the new fee from ${monthLabel(s.month)}`, null, { fee_id: s.fee_id, step: s.step });
  }

  const ORDER = { red: 0, amber: 1, blue: 2, grey: 3, note: 4 };
  actions.sort((x, y) => ORDER[x.level] - ORDER[y.level]);
  const reasons = actions.filter((x) => x.level === 'red' || x.level === 'amber').map((x) => x.text);
  // Once a new fee is agreed, or someone chose to keep the current fee, the fee points are dealt with.
  const kept = d.review_until && d.review_until >= `${today}-01`;
  if (planned || kept) for (let i = actions.length - 1; i >= 0; i--) if (/^(Raise|Check) fee/.test(actions[i].text)) actions.splice(i, 1);
  let health;
  if (planned) health = { level: 'actioned', label: `New fee from ${monthLabel(planned.from_date.slice(0, 7))}`, reasons: [`${money0(chargeFor(planned))}/month agreed`] };
  else if (kept) health = { level: 'reviewed', label: `Fee kept, check ${monthLabel(d.review_until.slice(0, 7))}`, reasons: d.review_note ? [d.review_note] : [] };
  else if (fee === 'red') health = { level: 'red', label: 'Raise fee', reasons };
  else if (!current && fee !== 'red') health = { level: 'amber', label: 'Add fee', reasons };
  else if (fee === 'amber') health = { level: 'amber', label: 'Check fee', reasons };
  else health = { level: 'green', label: 'Fee OK', reasons: [] };

  return { totals: t, previous: p, change, actions, data, overdue, health };
}

const monthShortLabel = (ym) => { const [y, m] = ym.split('-'); return `${MONTHS[Number(m) - 1]}${y === new Date().toISOString().slice(0, 4) ? '' : ` ${y}`}`; };
const money0 = (n) => `£${Math.round(n).toLocaleString('en-GB')}`;
