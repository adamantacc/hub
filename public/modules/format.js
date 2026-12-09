// Number and date formatting shared by pages.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const money = (n, dp = 0) =>
  n == null ? '—' : (n < 0 ? '−£' : '£') + Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const signedMoney = (n) => (n == null ? '—' : (n > 0 ? '+' : '') + money(n));
export const num = (n, dp = 0) => (n == null ? '—' : Number(n).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp }));
export const hours = (n) => (n == null ? '—' : `${num(n, 1)} h`);
export const pct = (n) => (n == null ? '' : `${n > 0 ? '+' : ''}${n}%`);
export const monthName = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
export const monthShort = (ym) => MONTHS[Number(ym.slice(5, 7)) - 1];
export const ukDate = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
export const age = (months) => {
  if (months == null) return '—';
  if (months < 1) return 'this month';
  if (months < 12) return `${months} mo`;
  const y = Math.floor(months / 12), m = months % 12;
  return m ? `${y} y ${m} mo` : `${y} y`;
};
export const ENTITY = { AA: 'Adamant Accountants', ABA: 'Adamant Business Accounting' };

/** A client's name written the standard way: "TRUE BAZI LTD" → "True Bazi Ltd", "Oak floors LIMITED" → "Oak Floors Limited".
 *  Only for showing; the stored name stays as imported so files still match. Words with digits ("3S", "GG-189-593") keep their case. */
export function clientName(name) {
  const s = String(name || '').trim();
  if (!s) return s;
  const SMALL = ['of', 'and', 'the', 'for', 'at', 'in', 'on', 'to', 'by', 'or'];
  return s.split(/(\s+)/).map((w, i) => {
    if (i > 0 && SMALL.includes(w.toLowerCase())) return w.toLowerCase();
    if (/^\s+$/.test(w) || /\d/.test(w)) return w;
    const bare = w.replace(/[^A-Za-z]/g, '').toUpperCase();
    if (bare === 'LTD') return w.replace(/ltd/i, 'Ltd');
    if (['LLP', 'PLC', 'CIC', 'UK'].includes(bare)) return w.toUpperCase();
    // Two capital letters are usually initials ("TM", "JD"); small words stay small words.
    if (bare.length === 2 && w === w.toUpperCase() && !['OF', 'AT', 'IN', 'ON', 'TO', 'BY', 'OR'].includes(bare)) return w;
    // Leave words that are already mixed case (e.g. "McDonald", "Asiamarketpro"); fix ALL CAPS and all lower case.
    if (w !== w.toUpperCase() && w !== w.toLowerCase()) return w;
    return w.toLowerCase().replace(/(^|[-'’(&/])([a-zà-ž])/g, (m, p, ch) => p + ch.toUpperCase());
  }).join('');
}
