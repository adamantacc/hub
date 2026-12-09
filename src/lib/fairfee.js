// "Should be" fee: what the monthly fee would be if it had kept pace with the work since it was set.
// No price list is used — only the client's own history. The rules are written out for staff in
// the doc "How the should be fee works" (https://claude.ai/artifact/CVHaJuHyrgNKpDsGrVKbMH); keep the two in step.
//
//   work in a year  = transactions × this client's minutes per transaction (QuickBooks time ÷ transactions)
//                   + Bright Manager time (emails, calls, payroll, accounts; Bookkeeping left out where QB time exists)
//   should be       = fee × (work in the latest full financial year ÷ work in the year the fee was based on)
//
// Guards: full financial years only · enough figures in both years · changes under 10% are ignored ·
// a rise is capped at +50% at a time · a fall only when work dropped by 25% or more · never below the minimum fee ·
// rounded to £5. Software is passed on as it is and never scaled.

export const RULES = { ignoreBelow: 0.10, maxRise: 0.50, dropFrom: 0.25, round: 5, minTxMonths: 6, minPaceTx: 50, minPaceHours: 2 };

const r5 = (v) => Math.round(v / RULES.round) * RULES.round;

// d: { tx, qbHours, bmOther, hours } keyed by 'YYYY-MM'; fees: [{ from_date, monthly, software }]
// fy: { start(m) -> 'YYYY', months(start) -> ['YYYY-MM', …] }; lastDone: last finished month; minimum: minimum fee.
export function shouldBe({ d, fees, fy, lastDone, minimum = 120 }) {
  // 1. This client's pace in QuickBooks, over all its history, so a catch-up month evens out.
  const qbMonths = Object.keys(d.qbHours).filter((m) => d.qbHours[m] > 0 && m <= lastDone).sort();
  let pace = null;
  if (qbMonths.length) {
    let tx = 0, q = 0;
    for (const m of Object.keys(d.tx)) if (m >= qbMonths[0] && m <= lastDone) tx += d.tx[m] || 0;
    for (const m of qbMonths) q += d.qbHours[m];
    if (tx >= RULES.minPaceTx && q >= RULES.minPaceHours) pace = (q * 60) / tx; // minutes per transaction
  }

  // 2. Work in a financial year (null when the figures are too thin to judge).
  const work = (start) => {
    const ms = fy.months(start);
    if (ms[ms.length - 1] > lastDone) return null; // not finished
    const txMonths = ms.filter((m) => d.tx[m] != null).length;
    const bm = ms.reduce((a, m) => a + ((d.bmNon || d.bmOther)[m] || 0), 0); // other work; bookkeeping comes from transactions
    if (pace != null) {
      if (txMonths < RULES.minTxMonths) return null;
      const tx = ms.reduce((a, m) => a + (d.tx[m] || 0), 0);
      return { tx, book: (tx * pace) / 60, bm, total: (tx * pace) / 60 + bm };
    }
    // No QuickBooks time for this client: fall back to the time actually recorded.
    const hrs = ms.reduce((a, m) => a + (d.hours[m] || 0), 0);
    return hrs > 0 ? { tx: null, book: null, bm, total: hrs } : null;
  };

  // 3. For a fee, the year it was based on: the last full financial year before it started;
  //    if that year has no figures, the year the fee started in.
  const baseFor = (fee) => {
    const started = fy.start(fee.from_date.slice(0, 7));
    const before = String(Number(started) - 1);
    const w = work(before);
    if (w && w.total > 0) return { year: before, w };
    const w2 = work(started);
    return w2 && w2.total > 0 ? { year: started, w: w2 } : null;
  };

  // 4. The should-be fee for a fee and a later finished year.
  const judge = (fee, year) => {
    const base = baseFor(fee);
    if (!base) return { reason: 'no_base' };
    if (Number(year) <= Number(base.year)) return { reason: 'too_soon', base: base.year };
    const w = work(year);
    if (!w || !w.total) return { reason: 'no_year', base: base.year };
    const ratio = w.total / base.w.total;
    const monthly = fee.monthly || 0;
    let fair = monthly * ratio, capped = false, held = false;
    if (Math.abs(ratio - 1) < RULES.ignoreBelow) { fair = monthly; held = true; }
    else if (ratio < 1 && ratio > 1 - RULES.dropFrom) { fair = monthly; held = true; }
    if (fair > monthly * (1 + RULES.maxRise)) { fair = monthly * (1 + RULES.maxRise); capped = true; }
    const floored = fair < minimum;
    fair = Math.max(minimum, r5(fair));
    return {
      monthly: fair, charge: fair + (fee.software || 0), ratio: Math.round(ratio * 100) / 100,
      uncapped: capped ? Math.max(minimum, r5(monthly * ratio)) : null, held, floored,
      base: base.year, year, work_base: base.w, work_year: w,
    };
  };

  const feeAt = (m) => fees.filter((f) => f.from_date.slice(0, 7) <= m).sort((a, b) => a.from_date.localeCompare(b.from_date)).pop() || null;

  // The latest full financial year, and the fee now.
  let latest = fy.start(lastDone);
  if (fy.months(latest).slice(-1)[0] > lastDone) latest = String(Number(latest) - 1);
  const nowFee = feeAt(lastDone);
  const now = nowFee ? { ...judge(nowFee, latest), fee: nowFee.monthly || 0, software: nowFee.software || 0 } : { reason: 'no_fee' };

  // Per finished year: the fee in force at the year end, judged against that fee's base year.
  const perYear = (start) => {
    const ms = fy.months(start);
    if (ms[ms.length - 1] > lastDone) return null;
    const f = feeAt(ms[ms.length - 1]);
    if (!f) return null;
    const j = judge(f, start);
    return j.charge != null ? j.charge : null;
  };

  return { pace: pace == null ? null : Math.round(pace * 10) / 10, now, perYear, rules: RULES };
}
