/**
 * Исходные данные тестового задания (условные, вымышленные).
 * Единственный источник правды: все числа на странице вычисляются из этого файла.
 */

/** Период, который считается «текущим потоком» для расчёта штата. */
export const CURRENT_PERIOD_ID = 'august';

export const PERIODS = Object.freeze([
  Object.freeze({ id: 'june', label: 'Июнь', labelDative: 'июню', warmPerDay: 92, hotPerDay: 9 }),
  Object.freeze({ id: 'july', label: 'Июль', labelDative: 'июлю', warmPerDay: 127, hotPerDay: 14 }),
  Object.freeze({ id: 'august', label: 'Август', labelDative: 'августу', warmPerDay: 176, hotPerDay: 18 }),
]);

/** Дни живого запуска. */
export const LAUNCH = Object.freeze({
  avgContacts: 420,
  peakContacts: 690,
  peakHotPerDay: 86,
  peakDurationDays: 2,
});

/** Когда приходит поток. */
export const FLOW = Object.freeze({
  eveningShare: 0.64,
  eveningStart: '18:30',
  eveningEnd: '22:30',
  eveningHours: 4,
  hoursInDay: 24,
  workDaysPerWeek: 7,
});

/** Скорость обработки. */
export const SPEED = Object.freeze({
  medianFirstTouchMinutes: 8 * 60 + 40,
  answeredIn15MinShare: 0.06,
  answeredIn3WorkHoursShare: 0.34,
  autoOnlyFirstReplyShare: 0.65,
});

/** Текущая аутсорсинговая команда. */
export const CONTRACTOR = Object.freeze({
  staff: 12,
  avgManagersOnShift: 9.2,
  callAttemptsPerManagerPerDay: 96,
  messagesPerManagerPerDay: 118,
  phoneMinutesPerDay: 128,
  recordedActivityHoursPerManager: 6.2,
});

/** Воронки: сколько из 100 дошло до этапа. */
export const FUNNELS = Object.freeze({
  warm: Object.freeze({
    id: 'warm',
    label: 'Тёплые контакты',
    entryLabel: 'Новые тёплые контакты',
    stages: Object.freeze([
      Object.freeze({ label: 'Начали диалог', per100: 64 }),
      Object.freeze({ label: 'Оформили заказ или внесли деньги', per100: 18 }),
      Object.freeze({ label: 'Полностью оплатили за 14 дней', per100: 7 }),
    ]),
  }),
  hot: Object.freeze({
    id: 'hot',
    label: 'Горячие заявки',
    entryLabel: 'Горячие заявки',
    stages: Object.freeze([
      Object.freeze({ label: 'Начали диалог', per100: 82 }),
      Object.freeze({ label: 'Оформили заказ или внесли деньги', per100: 61 }),
      Object.freeze({ label: 'Полностью оплатили за 14 дней', per100: 43 }),
    ]),
  }),
});

/** Допущения для расчёта штата. */
export const ASSUMPTIONS = Object.freeze({
  /** Полезной работы в день при текущем потоке. */
  dailyWorkHours: 48,
  /** Полезных часов на менеджера за смену. */
  usefulHoursPerShift: 7,
  /** Смен в неделю у сотрудника при графике 5/2. */
  shiftsPerWeekStandard: 5,
  /** Смен в неделю у сотрудника по допущению ТЗ («6 смен в неделю»). */
  shiftsPerWeekExtended: 6,
  /** Резерв на отпуска и болезни. В ТЗ не задан — это наше допущение, оно показано на странице. */
  absenceReserveRate: 0.15,
  /** Нагрузка ниже порога — резерв, от порога до 100% — баланс, выше 100% — дефицит. */
  balanceFloor: 0.85,
});

/** Сценарии нагрузки для калькулятора (объём пересчитывается пропорционально контактам). */
export const LOAD_SCENARIOS = Object.freeze([
  Object.freeze({ id: 'normal', label: 'Обычный день', contactsFrom: 'currentPeriod' }),
  Object.freeze({ id: 'launch', label: 'День запуска', contactsFrom: 'launchAvg' }),
  Object.freeze({ id: 'peak', label: 'Пик запуска', contactsFrom: 'launchPeak' }),
]);

/** Границы слайдера «менеджеров в смене». */
export const SLIDER = Object.freeze({ min: 3, max: 30 });
