// "Should be" fee: what our work for the client costs at our hourly rate — the monthly fee we should charge.
// Worked out from the client's own time and figures; it does not depend on the fee they pay now.
// The rules are written out for staff in the doc "How the should be fee works"
// (https://claude.ai/artifact/CVHaJuHyrgNKpDsGrVKbMH); keep the two in step.
//
//   1. Hours a year: the last 24 finished months ÷ 2, so accounts done late still count and one odd year evens out.
//      Bookkeeping logged in both QuickBooks and Bright Manager counts once (the larger), as everywhere in the hub.
//   2. Forecast: bookkeeping hours × (transactions in the last 12 months ÷ the 24-month yearly average), kept
//      between ×0.8 and ×1.3. Other work (accounts, payroll, emails) stays as it was.
//   3. Cost: hours × the client's hourly rate ÷ 12.
//   4. Turnover: from the price list's threshold a year, add the price list's uplift (e.g. +30%).
//   5. Excluding VAT, rounded to £5, never below the minimum fee. Fewer than 12 months of time: no figure.
// Software is added as it is.

export const RULES = { months: 24, minMonths: 12, forecastLow: 0.8, forecastHigh: 1.3, round: 5 };

const back = (month, n) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 7);
};
const span = (end, n) => Array.from({ length: n }, (_, i) => back(end, n - 1 - i));
const r5 = (v) => Math.round(v / RULES.round) * RULES.round;
const round1 = (v) => Math.round(v * 10) / 10;

/**
 * d: the client's monthly data (hours, qbCounted, loggedHours, bmBook, hoursTyped, tx, turnover), keyed by 'YYYY-MM'.
 * fees: [{ from_date, monthly, software }]; rate: £ an hour; prices: { minimum, threshold, uplift }; lastDone: last finished month.
 */
export function shouldBe({ d, fees, rate, prices, lastDone }) {
  const minimum = prices.minimum ?? 120, threshold = prices.threshold ?? null, uplift = prices.uplift ?? 0;
  const firstTime = Object.keys(d.hours).filter((m) => d.hours[m] > 0).sort()[0] || null;

  const feeAt = (m) => fees.filter((f) => f.from_date.slice(0, 7) <= m).sort((a, b) => a.from_date.localeCompare(b.from_date)).pop() || null;
  // Bookkeeping hours in a month: QuickBooks when it was counted, else Bright Manager's Bookkeeping (none when typed by hand).
  const book = (m) => (d.hoursTyped?.[m] != null ? 0 : (d.qbCounted?.[m] || 0) > 0 ? d.qbCounted[m] : Math.min(d.loggedHours?.[m] || 0, d.bmBook?.[m] || 0));

  /** The should-be fee as it stood at the end of month `end`. */
  function at(end) {
    if (!firstTime || firstTime > back(end, RULES.minMonths - 1)) return { reason: 'little_data' };
    const ms = span(end, RULES.months).filter((m) => m >= firstTime); // only months since time was first recorded
    const years = ms.length / 12;
    const hours = ms.reduce((a, m) => a + (d.hours[m] || 0), 0) / years;
    const bookYear = ms.reduce((a, m) => a + book(m), 0) / years;

    // Forecast from the transaction trend: the last 12 months against the yearly average.
    const last12 = span(end, 12);
    const txMonths = ms.filter((m) => d.tx[m] != null);
    let factor = 1, tx12 = null, txAvg = null;
    if (txMonths.length >= 18) {
      tx12 = last12.reduce((a, m) => a + (d.tx[m] || 0), 0);
      txAvg = txMonths.reduce((a, m) => a + d.tx[m], 0) / (txMonths.length / 12);
      if (txAvg > 0) factor = Math.min(RULES.forecastHigh, Math.max(RULES.forecastLow, tx12 / txAvg));
    }
    const yearHours = hours - bookYear + bookYear * factor;
    const cost = (yearHours * rate) / 12;

    // Turnover over the last 12 months (scaled up when some months are missing; at least 6 needed).
    const tMonths = last12.filter((m) => d.turnover[m] != null);
    const turnover = tMonths.length >= 6 ? (tMonths.reduce((a, m) => a + d.turnover[m], 0) * 12) / tMonths.length : null;
    const big = threshold != null && turnover != null && turnover >= threshold;
    const withUplift = big ? cost * (1 + uplift / 100) : cost;

    const monthly = Math.max(minimum, r5(withUplift));
    const fee = feeAt(end);
    return {
      monthly, charge: monthly + (fee?.software || 0), software: fee?.software || 0, fee: fee?.monthly ?? null,
      from: ms[0], to: end, hours_year: round1(hours), book_year: round1(bookYear), factor: Math.round(factor * 100) / 100,
      tx12, tx_avg: txAvg == null ? null : Math.round(txAvg), year_hours: round1(yearHours), rate, cost: Math.round(cost),
      turnover: turnover == null ? null : Math.round(turnover), threshold, uplift: big ? uplift : 0, floored: withUplift < minimum,
    };
  }

  return {
    now: at(lastDone),
    // A finished year (its months): the should-be fee at that year's end.
    perYear: (months) => {
      const end = months[months.length - 1];
      if (end > lastDone) return null;
      const s = at(end);
      return s.charge ?? null;
    },
    rules: RULES,
  };
}
