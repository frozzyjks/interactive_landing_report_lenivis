import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

import { PERIODS, FUNNELS, SLIDER } from '../src/data.js';
import { getFunnelViewModel, getPeriodBindings, getRecoBindings, getSummaryBindings, getTeamViewModel } from '../src/view-model.js';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const htmlKeys = new Set([...html.matchAll(/data-bind="([^"]+)"/g)].map((match) => match[1]));

/** Все ключи, которые поставляет view-model для любого состояния страницы. */
function collectProvidedKeys() {
  const keys = new Set(Object.keys(getSummaryBindings()));
  for (const period of PERIODS) {
    Object.keys(getPeriodBindings(period.id)).forEach((key) => keys.add(key));
    for (const funnelId of Object.keys(FUNNELS)) {
      Object.keys(getFunnelViewModel(funnelId, period.id).bindings).forEach((key) => keys.add(key));
    }
  }
  Object.keys(getTeamViewModel(SLIDER.min, 'normal').bindings).forEach((key) => keys.add(key));
  Object.keys(getRecoBindings(7, 'normal')).forEach((key) => keys.add(key));
  return keys;
}

describe('связка HTML и view-model', () => {
  const provided = collectProvidedKeys();

  it('для каждого data-bind в разметке есть значение', () => {
    const missing = [...htmlKeys].filter((key) => !provided.has(key));
    assert.deepEqual(missing, []);
  });

  it('нет лишних ключей, которые никуда не подставляются', () => {
    const unused = [...provided].filter((key) => !htmlKeys.has(key));
    assert.deepEqual(unused, []);
  });

  it('все значения — непустые строки без NaN/undefined', () => {
    const everything = {
      ...getSummaryBindings(),
      ...getPeriodBindings('june'),
      ...getFunnelViewModel('hot', 'july').bindings,
      ...getTeamViewModel(SLIDER.max, 'peak').bindings,
      ...getRecoBindings(SLIDER.min, 'launch'),
    };
    for (const [key, value] of Object.entries(everything)) {
      assert.equal(typeof value, 'string', key);
      assert.ok(value.length > 0, `${key} пустой`);
      assert.ok(!/NaN|undefined|Infinity/.test(value), `${key}: ${value}`);
    }
  });
});

describe('согласованность чисел на странице', () => {
  it('рекомендация (7 / 10 / 12) совпадает с расчётом', () => {
    const summary = getSummaryBindings();
    assert.equal(summary.requiredPerShift, '7');
    assert.equal(summary.baseHeadcount, '10');
    assert.equal(summary.reserveHeadcount, '12');
  });

  it('слайдер на любом значении и сценарии даёт корректные значения', () => {
    for (const scenarioId of ['normal', 'launch', 'peak']) {
      for (let managers = SLIDER.min; managers <= SLIDER.max; managers += 1) {
        const { bindings, status } = getTeamViewModel(managers, scenarioId);
        assert.ok(['deficit', 'balance', 'reserve'].includes(status));
        assert.match(bindings.teamLoadPct, /^\d+%$/);
      }
    }
  });

  it('KPI меняются при переключении периода', () => {
    const june = getPeriodBindings('june');
    const august = getPeriodBindings('august');
    assert.notEqual(june.kpiWarm, august.kpiWarm);
    assert.equal(august.kpiRatio, '9,8');
  });
});

describe('разметка', () => {
  it('содержит ограниченное число смысловых блоков (≤ 7)', () => {
    const sections = html.match(/<section\b/g) ?? [];
    assert.ok(sections.length >= 3 && sections.length <= 7, `секций: ${sections.length}`);
  });

  it('содержит viewport для мобильных устройств и диалог рекомендации', () => {
    assert.match(html, /name="viewport"/);
    assert.match(html, /<dialog[^>]+id="reco"/);
    assert.match(html, /data-open-reco/);
  });
});
