/**
 * Чистые функции бизнес-логики (без DOM): метрики периодов, воронки, расчёт штата и нагрузки.
 */
import {
  ASSUMPTIONS,
  CURRENT_PERIOD_ID,
  FLOW,
  FUNNELS,
  LAUNCH,
  LOAD_SCENARIOS,
  PERIODS,
} from './data.js';

/** Защита от ошибок плавающей точки при округлении вверх (8.000000000000002 -> 8). */
const EPSILON = 1e-9;
const ceilSafe = (value) => Math.ceil(value - EPSILON);

export const LOAD_STATUS = Object.freeze({
  DEFICIT: 'deficit',
  BALANCE: 'balance',
  RESERVE: 'reserve',
});

function findById(collection, id, kind) {
  const item = collection.find((entry) => entry.id === id);
  if (!item) throw new RangeError(`Неизвестный ${kind}: ${String(id)}`);
  return item;
}

/* ───────────── Периоды ───────────── */

/**
 * Метрики периода и динамика к предыдущему месяцу.
 * @param {string} periodId
 */
export function getPeriodMetrics(periodId) {
  const index = PERIODS.findIndex((period) => period.id === periodId);
  if (index === -1) throw new RangeError(`Неизвестный период: ${String(periodId)}`);

  const period = PERIODS[index];
  const previous = index > 0 ? PERIODS[index - 1] : null;
  const first = PERIODS[0];

  return {
    ...period,
    warmPerHot: period.warmPerDay / period.hotPerDay,
    hotShareOfWarm: period.hotPerDay / period.warmPerDay,
    previousLabelDative: previous?.labelDative ?? null,
    warmGrowth: previous ? period.warmPerDay / previous.warmPerDay - 1 : null,
    hotGrowth: previous ? period.hotPerDay / previous.hotPerDay - 1 : null,
    warmVsFirst: period.warmPerDay / first.warmPerDay,
  };
}

/** Рост потока тёплых контактов от первого к последнему периоду, раз. */
export function getTotalGrowth() {
  const first = PERIODS[0];
  const last = PERIODS[PERIODS.length - 1];
  return last.warmPerDay / first.warmPerDay;
}

/* ───────────── Воронка ───────────── */

/**
 * Строки воронки: «из 100» и оценка в день для выбранного периода.
 * Оценка = объём периода × доля этапа (конверсии считаем неизменными по месяцам).
 */
export function getFunnelView(funnelId, periodId) {
  const funnel = FUNNELS[funnelId];
  if (!funnel) throw new RangeError(`Неизвестная воронка: ${String(funnelId)}`);
  const period = getPeriodMetrics(periodId);
  const volumePerDay = funnelId === 'warm' ? period.warmPerDay : period.hotPerDay;

  const entry = { label: funnel.entryLabel, per100: 100, perDay: volumePerDay, stepConversion: null };
  const stages = funnel.stages.map((stage, index, all) => {
    const previousPer100 = index === 0 ? 100 : all[index - 1].per100;
    return {
      label: stage.label,
      per100: stage.per100,
      perDay: (volumePerDay * stage.per100) / 100,
      stepConversion: stage.per100 / previousPer100,
    };
  });

  const paid = stages[stages.length - 1];
  return { id: funnel.id, label: funnel.label, rows: [entry, ...stages], paidPer100: paid.per100, paidPerDay: paid.perDay };
}

/** Во сколько раз горячая заявка чаще доходит до полной оплаты, чем тёплый контакт. */
export function getHotVsWarmPaidRatio() {
  const paid = (funnel) => funnel.stages[funnel.stages.length - 1].per100;
  return paid(FUNNELS.hot) / paid(FUNNELS.warm);
}

/* ───────────── Штат ───────────── */

/** Нужное число менеджеров в смену (округление вверх). */
export function requiredManagersPerShift(demandHours, usefulHoursPerShift) {
  assertPositive(demandHours, 'demandHours');
  assertPositive(usefulHoursPerShift, 'usefulHoursPerShift');
  return ceilSafe(demandHours / usefulHoursPerShift);
}

/**
 * Штат в людях: смен в неделю (менеджеры в смену × дни работы отдела) / смен на сотрудника.
 * @returns {{raw: number, headcount: number}}
 */
export function headcountFor({ managersPerShift, daysPerWeek, shiftsPerEmployeePerWeek, reserveRate = 0 }) {
  assertPositive(managersPerShift, 'managersPerShift');
  assertPositive(daysPerWeek, 'daysPerWeek');
  assertPositive(shiftsPerEmployeePerWeek, 'shiftsPerEmployeePerWeek');
  if (reserveRate < 0) throw new RangeError('reserveRate не может быть отрицательным');

  const raw = ((managersPerShift * daysPerWeek) / shiftsPerEmployeePerWeek) * (1 + reserveRate);
  return { raw, headcount: ceilSafe(raw) };
}

/** Полный расчёт штата для текущего потока. */
export function getStaffingPlan() {
  const { dailyWorkHours, usefulHoursPerShift, shiftsPerWeekStandard, shiftsPerWeekExtended, absenceReserveRate } =
    ASSUMPTIONS;
  const daysPerWeek = FLOW.workDaysPerWeek;

  const requiredRaw = dailyWorkHours / usefulHoursPerShift;
  const requiredPerShift = requiredManagersPerShift(dailyWorkHours, usefulHoursPerShift);

  const planFor = (shiftsPerEmployeePerWeek) => ({
    base: headcountFor({ managersPerShift: requiredPerShift, daysPerWeek, shiftsPerEmployeePerWeek }),
    withReserve: headcountFor({
      managersPerShift: requiredPerShift,
      daysPerWeek,
      shiftsPerEmployeePerWeek,
      reserveRate: absenceReserveRate,
    }),
  });

  const standard = planFor(shiftsPerWeekStandard);
  const extended = planFor(shiftsPerWeekExtended);

  return {
    requiredRaw,
    requiredPerShift,
    baseRaw: standard.base.raw,
    baseHeadcount: standard.base.headcount,
    reserveRaw: standard.withReserve.raw,
    reserveHeadcount: standard.withReserve.headcount,
    reserveRate: absenceReserveRate,
    extendedBaseHeadcount: extended.base.headcount,
    extendedReserveHeadcount: extended.withReserve.headcount,
  };
}

/* ───────────── Сценарии нагрузки ───────────── */

function resolveScenarioContacts(contactsFrom) {
  switch (contactsFrom) {
    case 'currentPeriod':
      return getPeriodMetrics(CURRENT_PERIOD_ID).warmPerDay;
    case 'launchAvg':
      return LAUNCH.avgContacts;
    case 'launchPeak':
      return LAUNCH.peakContacts;
    default:
      throw new RangeError(`Неизвестный источник контактов: ${contactsFrom}`);
  }
}

/**
 * Сценарий нагрузки: объём работы масштабируется пропорционально числу контактов
 * относительно текущего потока (для которого в ТЗ заданы 48 часов).
 */
export function getScenario(scenarioId) {
  const scenario = findById(LOAD_SCENARIOS, scenarioId, 'сценарий');
  const baseContacts = getPeriodMetrics(CURRENT_PERIOD_ID).warmPerDay;
  const contactsPerDay = resolveScenarioContacts(scenario.contactsFrom);
  const demandHours = (ASSUMPTIONS.dailyWorkHours * contactsPerDay) / baseContacts;

  return {
    id: scenario.id,
    label: scenario.label,
    contactsPerDay,
    demandHours,
    requiredPerShift: requiredManagersPerShift(demandHours, ASSUMPTIONS.usefulHoursPerShift),
  };
}

/**
 * Загрузка команды: часы работы / доступные полезные часы.
 * @param {{managers: number, scenarioId: string}} params
 */
export function assessLoad({ managers, scenarioId }) {
  if (!Number.isInteger(managers) || managers < 1) {
    throw new RangeError('Число менеджеров в смене должно быть целым числом ≥ 1');
  }
  const scenario = getScenario(scenarioId);
  const { usefulHoursPerShift, balanceFloor } = ASSUMPTIONS;

  const capacityHours = managers * usefulHoursPerShift;
  const load = scenario.demandHours / capacityHours;
  const status = classifyLoad(load, balanceFloor);

  return {
    scenario,
    managers,
    capacityHours,
    load,
    status,
    hoursPerManager: scenario.demandHours / managers,
    contactsPerManager: scenario.contactsPerDay / managers,
    gapHours: Math.max(0, scenario.demandHours - capacityHours),
    freeHours: Math.max(0, capacityHours - scenario.demandHours),
  };
}

export function classifyLoad(load, balanceFloor = ASSUMPTIONS.balanceFloor) {
  if (load > 1) return LOAD_STATUS.DEFICIT;
  if (load >= balanceFloor) return LOAD_STATUS.BALANCE;
  return LOAD_STATUS.RESERVE;
}

/* ───────────── Вечернее окно ───────────── */

/** Во сколько раз вечернее окно плотнее остального времени суток. */
export function getEveningDensityRatio() {
  const { eveningShare, eveningHours, hoursInDay } = FLOW;
  return eveningShare / eveningHours / ((1 - eveningShare) / (hoursInDay - eveningHours));
}

/** Работа в вечернем окне и сколько менеджеров нужно онлайн одновременно (при полной занятости). */
export function getEveningWindowLoad(demandHours = ASSUMPTIONS.dailyWorkHours) {
  const workHours = demandHours * FLOW.eveningShare;
  return { workHours, simultaneousManagers: workHours / FLOW.eveningHours };
}

/* ───────────── Подрядчик ───────────── */

/** Суммарная зафиксированная активность подрядчика, ч/день. */
export function getContractorActivityHours(contractor) {
  return contractor.avgManagersOnShift * contractor.recordedActivityHoursPerManager;
}

function assertPositive(value, name) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} должно быть положительным числом`);
}
