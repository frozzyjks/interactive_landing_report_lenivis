import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ASSUMPTIONS, CONTRACTOR, FUNNELS, PERIODS } from '../src/data.js';
import {
  LOAD_STATUS,
  assessLoad,
  classifyLoad,
  getContractorActivityHours,
  getEveningDensityRatio,
  getEveningWindowLoad,
  getFunnelView,
  getHotVsWarmPaidRatio,
  getPeriodMetrics,
  getScenario,
  getStaffingPlan,
  getTotalGrowth,
  headcountFor,
  requiredManagersPerShift,
} from '../src/model.js';

const approx = (actual, expected, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≉ ${expected}`);

describe('данные задания', () => {
  it('содержат три периода с растущим потоком', () => {
    assert.deepEqual(PERIODS.map((p) => p.id), ['june', 'july', 'august']);
    assert.deepEqual(PERIODS.map((p) => p.warmPerDay), [92, 127, 176]);
    assert.deepEqual(PERIODS.map((p) => p.hotPerDay), [9, 14, 18]);
  });

  it('воронки не растут от этапа к этапу', () => {
    for (const funnel of Object.values(FUNNELS)) {
      const values = [100, ...funnel.stages.map((s) => s.per100)];
      values.slice(1).forEach((value, i) => assert.ok(value <= values[i], `${funnel.id}: этап ${i}`));
    }
  });
});

describe('периоды', () => {
  it('в августе одна горячая заявка приходится на 9,8 тёплого контакта (как в ТЗ)', () => {
    approx(getPeriodMetrics('august').warmPerHot, 9.8, 0.05);
  });

  it('считает динамику к предыдущему месяцу', () => {
    const july = getPeriodMetrics('july');
    approx(july.warmGrowth, 0.38, 0.005);
    approx(july.hotGrowth, 0.556, 0.005);
    assert.equal(july.previousLabelDative, 'июню');
  });

  it('у первого периода нет динамики', () => {
    const june = getPeriodMetrics('june');
    assert.equal(june.warmGrowth, null);
    assert.equal(june.previousLabelDative, null);
  });

  it('считает рост за весь период', () => {
    approx(getTotalGrowth(), 1.91, 0.01);
  });

  it('бросает ошибку для неизвестного периода', () => {
    assert.throws(() => getPeriodMetrics('september'), RangeError);
  });
});

describe('воронка', () => {
  it('пересчитывает этапы на объём выбранного периода', () => {
    const view = getFunnelView('warm', 'august');
    assert.deepEqual(view.rows.map((r) => r.per100), [100, 64, 18, 7]);
    approx(view.paidPerDay, 176 * 0.07);
    approx(view.rows[2].stepConversion, 18 / 64);
  });

  it('для горячих заявок берёт объём горячих', () => {
    const view = getFunnelView('hot', 'june');
    assert.equal(view.rows[0].perDay, 9);
    approx(view.paidPerDay, 9 * 0.43);
  });

  it('горячая заявка платит в 6,1 раза чаще тёплого контакта', () => {
    approx(getHotVsWarmPaidRatio(), 43 / 7);
  });

  it('бросает ошибку для неизвестной воронки', () => {
    assert.throws(() => getFunnelView('cold', 'june'), RangeError);
  });
});

describe('расчёт штата', () => {
  it('48 ч / 7 ч даёт 7 менеджеров в смену', () => {
    assert.equal(requiredManagersPerShift(48, 7), 7);
  });

  it('не округляет вверх точное деление из-за ошибок float', () => {
    assert.equal(requiredManagersPerShift(0.7 * 3 * 10, 0.7 * 3), 10);
    assert.equal(headcountFor({ managersPerShift: 7, daysPerWeek: 7, shiftsPerEmployeePerWeek: 7 }).headcount, 7);
  });

  it('итоговый план: 7 в смену, 10 базовый штат, 12 с резервом', () => {
    const plan = getStaffingPlan();
    assert.equal(plan.requiredPerShift, 7);
    approx(plan.requiredRaw, 6.857, 0.001);
    approx(plan.baseRaw, 9.8, 0.001);
    assert.equal(plan.baseHeadcount, 10);
    approx(plan.reserveRaw, 11.27, 0.01);
    assert.equal(plan.reserveHeadcount, 12);
  });

  it('вариант с 6 сменами в неделю: 9 и 10 человек', () => {
    const plan = getStaffingPlan();
    assert.equal(plan.extendedBaseHeadcount, 9);
    assert.equal(plan.extendedReserveHeadcount, 10);
  });

  it('штат с резервом не меньше базового', () => {
    const plan = getStaffingPlan();
    assert.ok(plan.reserveHeadcount >= plan.baseHeadcount);
    assert.ok(plan.baseHeadcount >= plan.requiredPerShift);
  });

  it('отвергает некорректные входные данные', () => {
    assert.throws(() => requiredManagersPerShift(0, 7), RangeError);
    assert.throws(() => requiredManagersPerShift(48, 0), RangeError);
    assert.throws(() => requiredManagersPerShift(Number.NaN, 7), RangeError);
    assert.throws(
      () => headcountFor({ managersPerShift: 7, daysPerWeek: 7, shiftsPerEmployeePerWeek: 5, reserveRate: -0.1 }),
      RangeError,
    );
  });
});

describe('сценарии нагрузки', () => {
  it('обычный день — 48 часов и 7 менеджеров', () => {
    const scenario = getScenario('normal');
    assert.equal(scenario.contactsPerDay, 176);
    approx(scenario.demandHours, 48);
    assert.equal(scenario.requiredPerShift, 7);
  });

  it('день запуска и пик масштабируются по числу контактов', () => {
    const launch = getScenario('launch');
    approx(launch.demandHours, (48 * 420) / 176);
    assert.equal(launch.requiredPerShift, 17);
    const peak = getScenario('peak');
    approx(peak.demandHours, (48 * 690) / 176);
    assert.equal(peak.requiredPerShift, 27);
  });

  it('бросает ошибку для неизвестного сценария', () => {
    assert.throws(() => getScenario('weekend'), RangeError);
  });
});

describe('загрузка и статус', () => {
  const statusFor = (managers, scenarioId = 'normal') => assessLoad({ managers, scenarioId }).status;

  it('7 в смену — баланс, 6 — дефицит, 9 — резерв (обычный день)', () => {
    assert.equal(statusFor(6), LOAD_STATUS.DEFICIT);
    assert.equal(statusFor(7), LOAD_STATUS.BALANCE);
    assert.equal(statusFor(8), LOAD_STATUS.BALANCE);
    assert.equal(statusFor(9), LOAD_STATUS.RESERVE);
  });

  it('считает нагрузку на менеджера', () => {
    const result = assessLoad({ managers: 7, scenarioId: 'normal' });
    approx(result.load, 48 / 49);
    approx(result.hoursPerManager, 48 / 7);
    approx(result.contactsPerManager, 176 / 7);
    approx(result.freeHours, 1);
    assert.equal(result.gapHours, 0);
  });

  it('при дефиците показывает нехватку часов', () => {
    const result = assessLoad({ managers: 6, scenarioId: 'normal' });
    approx(result.gapHours, 48 - 42);
    assert.equal(result.freeHours, 0);
  });

  it('в день запуска команда из 7 человек — дефицит, из 17 — баланс', () => {
    assert.equal(statusFor(7, 'launch'), LOAD_STATUS.DEFICIT);
    assert.equal(statusFor(17, 'launch'), LOAD_STATUS.BALANCE);
  });

  it('границы порогов: ровно 100% — баланс, ровно порог резерва — баланс', () => {
    assert.equal(classifyLoad(1), LOAD_STATUS.BALANCE);
    assert.equal(classifyLoad(ASSUMPTIONS.balanceFloor), LOAD_STATUS.BALANCE);
    assert.equal(classifyLoad(ASSUMPTIONS.balanceFloor - 0.001), LOAD_STATUS.RESERVE);
    assert.equal(classifyLoad(1.001), LOAD_STATUS.DEFICIT);
  });

  it('отвергает некорректное число менеджеров', () => {
    for (const managers of [0, -1, 2.5, Number.NaN, '7']) {
      assert.throws(() => assessLoad({ managers, scenarioId: 'normal' }), RangeError, String(managers));
    }
  });
});

describe('вечернее окно и подрядчик', () => {
  it('вечернее окно в 8,9 раза плотнее остального времени', () => {
    approx(getEveningDensityRatio(), 8.89, 0.01);
  });

  it('в окне 31 час работы и ≈7,7 менеджера онлайн', () => {
    const evening = getEveningWindowLoad();
    approx(evening.workHours, 30.72);
    approx(evening.simultaneousManagers, 7.68);
  });

  it('активность подрядчика ≈57 часов в день', () => {
    approx(getContractorActivityHours(CONTRACTOR), 57.04);
  });
});
