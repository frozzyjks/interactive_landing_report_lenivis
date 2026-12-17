/**
 * Точка входа: состояние страницы и связывание модели с DOM.
 */
import { ASSUMPTIONS, CURRENT_PERIOD_ID, FLOW, FUNNELS, PERIODS, SLIDER } from './data.js';
import { formatInt } from './format.js';
import { getScenario, getStaffingPlan } from './model.js';
import {
  CONTRACTOR_ON_SHIFT_ROUNDED,
  SCENARIO_OPTIONS,
  getFunnelViewModel,
  getPeriodBindings,
  getRecoBindings,
  getSummaryBindings,
  getTeamViewModel,
} from './view-model.js';

/** Максимум шкалы датчика загрузки (150%): всё, что выше, упирается в край. */
const GAUGE_SCALE_MAX = 1.5;

const state = {
  periodId: CURRENT_PERIOD_ID,
  funnelId: 'warm',
  scenarioId: 'normal',
  managers: getStaffingPlan().requiredPerShift,
};

/* ───────────── DOM-утилиты ───────────── */

function query(selector, root = document) {
  const node = root.querySelector(selector);
  if (!node) throw new Error(`Элемент не найден: ${selector}`);
  return node;
}

function bind(bindings) {
  for (const [key, value] of Object.entries(bindings)) {
    document.querySelectorAll(`[data-bind="${key}"]`).forEach((node) => {
      node.textContent = value;
    });
  }
}

function createElement(tag, { className, text, attrs = {} } = {}, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

const toPercent = (ratio) => `${(ratio * 100).toFixed(2)}%`;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/* ───────────── Сегментированный переключатель ───────────── */

/**
 * Группа радиокнопок в виде сегментов (нативная клавиатурная навигация и a11y).
 * @returns {(value: string) => void} функция синхронизации выбранного значения
 */
function mountSegmented(name, options, onChange) {
  const container = query(`[data-segmented="${name}"]`);
  container.classList.add('segmented');
  container.setAttribute('role', 'radiogroup');

  const inputs = options.map(({ id, label }) => {
    const input = createElement('input', { attrs: { type: 'radio', name, value: id } });
    container.append(createElement('label', { className: 'segmented__item' }, [input, createElement('span', { text: label })]));
    return input;
  });

  container.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.checked) onChange(event.target.value);
  });

  return (value) => inputs.forEach((input) => { input.checked = input.value === value; });
}

/* ───────────── Столбчатые графики ───────────── */

function mountBarChart(kind, onSelect) {
  const container = query(`[data-chart="${kind}"]`);
  const key = kind === 'warm' ? 'warmPerDay' : 'hotPerDay';
  const max = Math.max(...PERIODS.map((period) => period[key]));

  const buttons = PERIODS.map((period) => {
    const button = createElement(
      'button',
      { className: 'bar', attrs: { type: 'button', 'data-period': period.id, 'aria-label': `${period.label}: ${period[key]} в день` } },
      [
        createElement('span', { className: 'bar__value', text: formatInt(period[key]) }),
        createElement('span', { className: 'bar__track' }, [
          createElement('span', { className: 'bar__fill', attrs: { style: `--h:${toPercent(period[key] / max)}` } }),
        ]),
        createElement('span', { className: 'bar__label', text: period.label }),
      ],
    );
    button.addEventListener('click', () => onSelect(period.id));
    container.append(button);
    return button;
  });

  return (periodId) => buttons.forEach((button) => {
    const selected = button.dataset.period === periodId;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
}

/* ───────────── Воронка ───────────── */

function mountFunnel() {
  const list = query('[data-funnel-rows]');
  const rowCount = FUNNELS.warm.stages.length + 1;

  const rows = Array.from({ length: rowCount }, (_, index) => {
    const label = createElement('span', { className: 'frow__label' });
    const value = createElement('b', { className: 'frow__value' });
    const fill = createElement('span', { className: 'frow__fill' });
    const meta = createElement('span', { className: 'frow__meta' });
    list.append(
      createElement('li', { className: `frow${index === rowCount - 1 ? ' frow--final' : ''}` }, [
        createElement('div', { className: 'frow__head' }, [label, value]),
        createElement('span', { className: 'frow__track' }, [fill]),
        meta,
      ]),
    );
    return { label, value, fill, meta };
  });

  return (viewModel) => {
    viewModel.rows.forEach((data, index) => {
      const row = rows[index];
      row.label.textContent = data.label;
      row.value.textContent = String(data.per100);
      row.fill.style.width = `${data.per100}%`;
      row.meta.textContent = [data.perDayText, data.stepText].filter(Boolean).join(' · ');
    });
  };
}

/* ───────────── Шкала суток и датчик загрузки ───────────── */

function mountTimeline() {
  const [startHours, startMinutes] = FLOW.eveningStart.split(':').map(Number);
  const start = (startHours + startMinutes / 60) / FLOW.hoursInDay;
  const windowNode = query('[data-timeline-window]');
  windowNode.style.left = toPercent(start);
  windowNode.style.width = toPercent(FLOW.eveningHours / FLOW.hoursInDay);
}

function mountGauge() {
  const floor = ASSUMPTIONS.balanceFloor;
  const [reserve, balance, deficit] = document.querySelectorAll('[data-gauge-zones] .gauge__zone');
  reserve.style.width = toPercent(floor / GAUGE_SCALE_MAX);
  balance.style.width = toPercent((1 - floor) / GAUGE_SCALE_MAX);
  deficit.style.width = toPercent((GAUGE_SCALE_MAX - 1) / GAUGE_SCALE_MAX);

  const ticks = query('[data-gauge-ticks]');
  [[0, '0%'], [floor, `${formatInt(floor * 100)}%`], [1, '100%'], [GAUGE_SCALE_MAX, '150%+']].forEach(([value, text]) => {
    const tick = createElement('span', { text });
    tick.style.left = toPercent(value / GAUGE_SCALE_MAX);
    ticks.append(tick);
  });

  const pointer = query('[data-gauge-pointer]');
  return (load) => { pointer.style.left = toPercent(Math.min(load, GAUGE_SCALE_MAX) / GAUGE_SCALE_MAX); };
}

/* ───────────── Сборка страницы ───────────── */

function init() {
  bind(getSummaryBindings());

  const syncPeriod = mountSegmented('period', PERIODS, (id) => update({ periodId: id }));
  const syncFunnel = mountSegmented('funnel', Object.values(FUNNELS), (id) => update({ funnelId: id }));
  const syncScenario = mountSegmented('scenario', SCENARIO_OPTIONS, (id) => update({ scenarioId: id }));
  const syncWarmBars = mountBarChart('warm', (id) => update({ periodId: id }));
  const syncHotBars = mountBarChart('hot', (id) => update({ periodId: id }));
  const renderFunnelRows = mountFunnel();
  const moveGauge = mountGauge();
  mountTimeline();

  const calc = query('.calc');
  const slider = query('#managers');
  slider.min = String(SLIDER.min);
  slider.max = String(SLIDER.max);

  function render() {
    syncPeriod(state.periodId);
    syncFunnel(state.funnelId);
    syncScenario(state.scenarioId);
    syncWarmBars(state.periodId);
    syncHotBars(state.periodId);
    bind(getPeriodBindings(state.periodId));

    const funnel = getFunnelViewModel(state.funnelId, state.periodId);
    renderFunnelRows(funnel);
    bind(funnel.bindings);

    const team = getTeamViewModel(state.managers, state.scenarioId);
    bind(team.bindings);
    calc.dataset.state = team.status;
    slider.value = String(state.managers);
    slider.setAttribute('aria-valuetext', `${state.managers} менеджеров в смене, ${team.bindings.teamStatusLabel}`);
    moveGauge(team.load);
  }

  function update(patch) {
    Object.assign(state, patch);
    render();
  }

  slider.addEventListener('input', () => {
    const parsed = Number.parseInt(slider.value, 10);
    update({ managers: Number.isNaN(parsed) ? state.managers : clamp(parsed, SLIDER.min, SLIDER.max) });
  });

  document.querySelectorAll('[data-preset]').forEach((button) => {
    button.addEventListener('click', () => {
      const target =
        button.dataset.preset === 'required' ? getScenario(state.scenarioId).requiredPerShift : CONTRACTOR_ON_SHIFT_ROUNDED;
      update({ managers: clamp(target, SLIDER.min, SLIDER.max) });
    });
  });

  mountRecommendationDialog(() => getRecoBindings(state.managers, state.scenarioId));
  render();
}

function mountRecommendationDialog(getBindings) {
  const dialog = query('#reco');

  document.querySelectorAll('[data-open-reco]').forEach((button) => {
    button.addEventListener('click', () => {
      bind(getBindings());
      dialog.showModal();
    });
  });
  document.querySelectorAll('[data-close-reco]').forEach((control) => {
    control.addEventListener('click', () => dialog.close());
  });
  // Клик по затемнённой подложке закрывает окно.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

init();
