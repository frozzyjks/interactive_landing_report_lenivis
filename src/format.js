/** Форматирование чисел для русской локали. */

const intFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const decFormat = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** 1234.4 -> «1 234» */
export const formatInt = (value) => intFormat.format(value);

/** 9.78 -> «9,8» */
export const formatDecimal = (value) => decFormat.format(value);

/** 0.639 -> «64%» */
export const formatPercent = (ratio) => `${intFormat.format(ratio * 100)}%`;

/** 0.386 -> «+39%», -0.1 -> «−10%», 0 -> «0%» */
export function formatSignedPercent(ratio) {
  const rounded = Math.round(ratio * 100);
  if (rounded === 0) return '0%';
  const sign = rounded > 0 ? '+' : '−';
  return `${sign}${intFormat.format(Math.abs(rounded))}%`;
}

/** 520 -> «8 ч 40 мин», 60 -> «1 ч», 15 -> «15 мин» */
export function formatDuration(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = Math.round(totalMinutes % 60);
  const parts = [];
  if (hours > 0) parts.push(`${hours} ч`);
  if (minutes > 0 || hours === 0) parts.push(`${minutes} мин`);
  return parts.join(' ');
}
