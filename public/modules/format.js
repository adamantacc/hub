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
