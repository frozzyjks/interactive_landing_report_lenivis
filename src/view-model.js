/**
 * Подготовка текстов для интерфейса. Каждая функция возвращает карту «ключ → строка»,
 * которая подставляется в элементы `[data-bind="ключ"]`. Так все числа на странице
 * берутся из модели, и они не могут разойтись друг с другом.
 */
import {
  ASSUMPTIONS,
  CONTRACTOR,
  CURRENT_PERIOD_ID,
  FLOW,
  FUNNELS,
  LAUNCH,
  LOAD_SCENARIOS,
  PERIODS,
  SPEED,
} from './data.js';
import { formatDecimal, formatDuration, formatInt, formatPercent, formatSignedPercent } from './format.js';
import {
  LOAD_STATUS,
  assessLoad,
  getContractorActivityHours,
  getEveningDensityRatio,
  getEveningWindowLoad,
  getFunnelView,
  getHotVsWarmPaidRatio,
  getPeriodMetrics,
  getScenario,
  getStaffingPlan,
  getTotalGrowth,
} from './model.js';

/** Число менеджеров в смене у подрядчика, округлённое для слайдера (9,2 → 9). */
export const CONTRACTOR_ON_SHIFT_ROUNDED = Math.round(CONTRACTOR.avgManagersOnShift);

export const STATUS_LABELS = Object.freeze({
  [LOAD_STATUS.DEFICIT]: 'Дефицит',
  [LOAD_STATUS.BALANCE]: 'Баланс',
  [LOAD_STATUS.RESERVE]: 'Резерв',
});

/** Тексты, не зависящие от выбора пользователя. */
export function getSummaryBindings() {
  const plan = getStaffingPlan();
  const evening = getEveningWindowLoad();
  const launch = getScenario('launch');
  const peak = getScenario('peak');
  const first = PERIODS[0];
  const current = getPeriodMetrics(CURRENT_PERIOD_ID);
  const { dailyWorkHours, usefulHoursPerShift, shiftsPerWeekStandard } = ASSUMPTIONS;
  const reservePct = formatInt(plan.reserveRate * 100);
  const warmFunnelPaid = FUNNELS.warm.stages.at(-1).per100;
  const hotFunnelPaid = FUNNELS.hot.stages.at(-1).per100;

  return {
    // Расчёт штата
    demandHours: formatInt(dailyWorkHours),
    usefulHours: formatInt(usefulHoursPerShift),
    shiftsStandard: formatInt(shiftsPerWeekStandard),
    daysPerWeek: formatInt(FLOW.workDaysPerWeek),
    requiredRaw: formatDecimal(plan.requiredRaw),
    requiredPerShift: formatInt(plan.requiredPerShift),
    baseRaw: formatDecimal(plan.baseRaw),
    baseHeadcount: formatInt(plan.baseHeadcount),
    reserveRaw: formatDecimal(plan.reserveRaw),
    reserveHeadcount: formatInt(plan.reserveHeadcount),
    reservePct,
    alt6Base: formatInt(plan.extendedBaseHeadcount),
    alt6Reserve: formatInt(plan.extendedReserveHeadcount),
    heroRequiredNote: `${formatInt(dailyWorkHours)} ч ÷ ${formatInt(usefulHoursPerShift)} ч ≈ ${formatDecimal(plan.requiredRaw)}`,
    heroBaseNote: `${plan.requiredPerShift} × ${FLOW.workDaysPerWeek} дней ÷ ${shiftsPerWeekStandard} смен ≈ ${formatDecimal(plan.baseRaw)}`,
    heroReserveNote: `+${reservePct}% на отпуска и болезни`,

    // Динамика и запуски
    growthX: formatDecimal(getTotalGrowth()),
    juneWarm: formatInt(first.warmPerDay),
    augWarm: formatInt(current.warmPerDay),
    launchAvg: formatInt(LAUNCH.avgContacts),
    launchPeak: formatInt(LAUNCH.peakContacts),
    launchHotPeak: formatInt(LAUNCH.peakHotPerDay),
    launchDays: formatInt(LAUNCH.peakDurationDays),
    launchRequired: formatInt(launch.requiredPerShift),
    peakRequired: formatInt(peak.requiredPerShift),

    // Вечерний поток
    eveningShare: formatInt(FLOW.eveningShare * 100),
    eveningRest: formatInt((1 - FLOW.eveningShare) * 100),
    eveningWindow: `${FLOW.eveningStart}–${FLOW.eveningEnd}`,
    eveningHours: formatInt(FLOW.eveningHours),
    eveningDensity: formatDecimal(getEveningDensityRatio()),
    eveningWorkHours: formatInt(evening.workHours),
    eveningSimultaneous: formatInt(Math.ceil(evening.simultaneousManagers)),

    // Скорость
    speedMedian: formatDuration(SPEED.medianFirstTouchMinutes),
    speed15: formatInt(SPEED.answeredIn15MinShare * 100),
    speed3h: formatInt(SPEED.answeredIn3WorkHoursShare * 100),
    speedAuto: formatInt(SPEED.autoOnlyFirstReplyShare * 100),

    // Подрядчик
    cStaff: formatInt(CONTRACTOR.staff),
    cOnShift: formatDecimal(CONTRACTOR.avgManagersOnShift),
    cOnShiftRounded: formatInt(CONTRACTOR_ON_SHIFT_ROUNDED),
    cActivity: formatDecimal(CONTRACTOR.recordedActivityHoursPerManager),
    cActivityTotal: formatInt(getContractorActivityHours(CONTRACTOR)),
    cCalls: formatInt(CONTRACTOR.callAttemptsPerManagerPerDay),
    cMessages: formatInt(CONTRACTOR.messagesPerManagerPerDay),
    cPhone: formatInt(CONTRACTOR.phoneMinutesPerDay),

    // Воронки
    warmPaid: formatInt(warmFunnelPaid),
    hotPaid: formatInt(hotFunnelPaid),

    // Пороги статусов
    balanceFloorPct: formatInt(ASSUMPTIONS.balanceFloor * 100),
  };
}

/** KPI выбранного периода. */
export function getPeriodBindings(periodId) {
  const period = getPeriodMetrics(periodId);
  const delta = (growth) =>
    growth === null ? 'стартовая точка наблюдения' : `${formatSignedPercent(growth)} к ${period.previousLabelDative}`;

  return {
    kpiWarm: formatInt(period.warmPerDay),
    kpiWarmDelta: delta(period.warmGrowth),
    kpiHot: formatInt(period.hotPerDay),
    kpiHotDelta: delta(period.hotGrowth),
    kpiRatio: formatDecimal(period.warmPerHot),
    kpiRatioNote: `горячие — ${formatDecimal(period.hotShareOfWarm * 100)}% от тёплых`,
  };
}

/** Тексты и строки воронки. */
export function getFunnelViewModel(funnelId, periodId) {
  const view = getFunnelView(funnelId, periodId);
  const period = getPeriodMetrics(periodId);
  const [entry, dialog, order, paid] = view.rows;

  const insight =
    funnelId === 'hot'
      ? `Горячая заявка доходит до оплаты в ${formatInt(paid.per100)}% случаев — в ${formatDecimal(getHotVsWarmPaidRatio())}× чаще тёплого контакта. Её первое касание — приоритет №1.`
      : `Из ${formatInt(entry.per100)} тёплых контактов до полной оплаты доходят ${formatInt(paid.per100)}. Главная потеря — между диалогом и заказом: ${formatInt(dialog.per100)} → ${formatInt(order.per100)}.`;

  return {
    rows: view.rows.map((row) => ({
      label: row.label,
      per100: row.per100,
      perDayText: `≈ ${formatInt(row.perDay)} в день`,
      stepText: row.stepConversion === null ? '' : `${formatPercent(row.stepConversion)} с прошлого этапа`,
    })),
    bindings: {
      funnelLabel: view.label,
      funnelPeriodLabel: period.label,
      funnelPaidPer100: formatInt(view.paidPer100),
      funnelPaidPerDay: formatInt(view.paidPerDay),
      funnelInsight: insight,
    },
  };
}

const STATUS_MESSAGES = Object.freeze({
  [LOAD_STATUS.DEFICIT]: (a) =>
    `Не хватает ${formatDecimal(a.gapHours)} ч работы в день: очередь будет расти, первое касание затянется.`,
  [LOAD_STATUS.BALANCE]: (a) =>
    `Работа закрывается, свободно ${formatDecimal(a.freeHours)} ч в день. Для отпусков, болезней и пиков этого мало.`,
  [LOAD_STATUS.RESERVE]: (a) =>
    `Запас ${formatDecimal(a.freeHours)} ч в день — хватит на больничные и колебания потока.`,
});

/** Результат калькулятора загрузки. */
export function getTeamViewModel(managers, scenarioId) {
  const assessment = assessLoad({ managers, scenarioId });

  return {
    status: assessment.status,
    load: assessment.load,
    bindings: {
      teamManagers: formatInt(managers),
      teamStatusLabel: STATUS_LABELS[assessment.status],
      teamLoadPct: `${formatInt(assessment.load * 100)}%`,
      teamHoursPerManager: formatDecimal(assessment.hoursPerManager),
      teamContactsPerManager: formatInt(assessment.contactsPerManager),
      teamCapacity: formatInt(assessment.capacityHours),
      teamDemand: formatInt(assessment.scenario.demandHours),
      teamMessage: STATUS_MESSAGES[assessment.status](assessment),
      teamScenarioContacts: formatInt(assessment.scenario.contactsPerDay),
      teamScenarioRequired: formatInt(assessment.scenario.requiredPerShift),
      scenarioLabel: assessment.scenario.label,
    },
    requiredPerShift: assessment.scenario.requiredPerShift,
  };
}

/** Строка «ваш сценарий» в окне рекомендации. */
export function getRecoBindings(managers, scenarioId) {
  const { bindings } = getTeamViewModel(managers, scenarioId);
  return {
    recoScenario: `${bindings.scenarioLabel.toLowerCase()}: ${bindings.teamManagers} в смену → нагрузка ${bindings.teamLoadPct}, статус «${bindings.teamStatusLabel}».`,
  };
}

export const SCENARIO_OPTIONS = LOAD_SCENARIOS.map(({ id, label }) => ({ id, label }));
