import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatDecimal, formatDuration, formatInt, formatPercent, formatSignedPercent } from '../src/format.js';

/** Intl использует неразрывные пробелы — приводим к обычным для сравнения. */
const plain = (text) => text.replace(/[\u00a0\u202f]/g, ' ');

describe('форматирование', () => {
  it('целые числа с разделителем тысяч', () => {
    assert.equal(plain(formatInt(1234)), '1 234');
    assert.equal(formatInt(6.6), '7');
  });

  it('десятичные с запятой', () => {
    assert.equal(formatDecimal(9.78), '9,8');
    assert.equal(formatDecimal(48), '48,0');
  });

  it('проценты', () => {
    assert.equal(formatPercent(0.64), '64%');
  });

  it('проценты со знаком', () => {
    assert.equal(formatSignedPercent(0.386), '+39%');
    assert.equal(formatSignedPercent(-0.1), '−10%');
    assert.equal(formatSignedPercent(0.001), '0%');
  });

  it('длительность', () => {
    assert.equal(formatDuration(520), '8 ч 40 мин');
    assert.equal(formatDuration(60), '1 ч');
    assert.equal(formatDuration(15), '15 мин');
    assert.equal(formatDuration(0), '0 мин');
  });
});
