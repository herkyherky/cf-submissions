const activity = document.querySelector('.activity');
const canvas = document.querySelector('#activity-canvas');
const context = canvas.getContext('2d');
const rangeSelect = document.querySelector('#activity-range');
const metricSelect = document.querySelector('#activity-metric');
const chartType = document.querySelector('#activity-type');
const chartUnit = document.querySelector('#activity-unit');
const controls = document.querySelector('#activity-controls');
const dateFields = document.querySelector('#activity-dates');
const startInput = document.querySelector('#activity-start');
const endInput = document.querySelector('#activity-end');
const plotButton = document.querySelector('#activity-plot-button');
const activityToggle = document.querySelector('#activity-toggle');
const summary = document.querySelector('#activity-summary');

const dayMs = 86400000;
const parseDate = date => Date.parse(`${date}T00:00:00Z`);
const dateKey = millis => new Date(millis).toISOString().slice(0, 10);
const compactDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', timeZone: 'UTC' });
const fullActivityDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' });
const unitLabels = { day: '按天', week: '按周', month: '按月', year: '按年' };
const activityMetrics = {
  solved: { label: '首次 AC', unit: '道题', empty: '该时段没有首次 AC' },
  all: { label: '全部提交', unit: '次', empty: '该时段没有提交' },
  passed: { label: '通过提交', unit: '次', empty: '该时段没有通过的提交' },
  other: { label: '未通过提交', unit: '次', empty: '该时段没有未通过的提交' },
};

let activityDays = null;
let earliestActivityDate = null;

function setActivityDateBounds() {
  const today = codeforces.today();
  for (const input of [startInput, endInput]) {
    input.min = earliestActivityDate && earliestActivityDate < '2010-01-01' ? earliestActivityDate : '2010-01-01';
    input.max = today;
  }
  if (!startInput.value) startInput.value = dateKey(parseDate(today) - 6 * dayMs);
  if (!endInput.value) endInput.value = today;
}

function setActivitySubmissions({ rows, firstAccepted }) {
  activityDays = new Map();
  const filters = Object.keys(activityMetrics);
  for (const row of rows) {
    const day = parseDate(row.date);
    if (!activityDays.has(day)) activityDays.set(day, { solved: 0, all: 0, passed: 0, other: 0 });
    const counts = activityDays.get(day);
    for (const filter of filters) {
      if (matchesSubmissionFilter(row, filter, firstAccepted)) counts[filter]++;
    }
  }
  earliestActivityDate = rows.at(-1)?.date ?? null;
  setActivityDateBounds();
  updateActivity();
}

function selectRange() {
  const last = parseDate(codeforces.today());
  if (rangeSelect.value === 'all') return [earliestActivityDate ? Math.min(last, parseDate(earliestActivityDate)) : last, last];
  if (rangeSelect.value !== 'custom') return [last - (Number(rangeSelect.value) - 1) * dayMs, last];
  const start = parseDate(startInput.value);
  const end = parseDate(endInput.value);
  if (!startInput.validity.valid || !endInput.validity.valid || start > end) return null;
  return [start, end];
}

function bucketStart(millis, unit) {
  const date = new Date(millis);
  if (unit === 'week') return millis - ((date.getUTCDay() + 6) % 7) * dayMs;
  if (unit === 'month') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  if (unit === 'year') return Date.UTC(date.getUTCFullYear(), 0, 1);
  return millis;
}

function nextBucket(millis, unit) {
  const date = new Date(millis);
  if (unit === 'week') return millis + 7 * dayMs;
  if (unit === 'month') return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  if (unit === 'year') return Date.UTC(date.getUTCFullYear() + 1, 0, 1);
  return millis + dayMs;
}

function bucketLabel(millis, unit, multiYear) {
  const date = new Date(millis);
  if (unit === 'year') return `${date.getUTCFullYear()} 年`;
  if (unit === 'month') return multiYear ? `${date.getUTCFullYear()}/${date.getUTCMonth() + 1}` : `${date.getUTCMonth() + 1} 月`;
  return compactDate.format(date);
}

let chartBuckets = [];

function selectedActivityMode() {
  return metricSelect.value === 'follow' ? activeFilter : metricSelect.value;
}

function updateActivity() {
  chartBuckets = [];
  if (!activityDays) {
    summary.textContent = '';
    canvas.setAttribute('aria-label', '查询后显示提交趋势');
    drawActivity();
    return;
  }
  const range = selectRange();
  if (!range) {
    summary.textContent = '请选择有效的起止日期，开始日期应早于或等于结束日期。';
    canvas.setAttribute('aria-label', '日期范围无效');
    drawActivity();
    return;
  }

  const [start, end] = range;
  const unit = chartUnit.value;
  const mode = selectedActivityMode();
  const metric = activityMetrics[mode];
  const counts = new Map();
  let total = 0;
  for (const [day, dayCounts] of activityDays) {
    if (day < start || day > end) continue;
    const count = dayCounts[mode];
    const bucket = bucketStart(day, unit);
    counts.set(bucket, (counts.get(bucket) ?? 0) + count);
    total += count;
  }

  const multiYear = new Date(start).getUTCFullYear() !== new Date(end).getUTCFullYear();
  for (let bucket = bucketStart(start, unit); bucket <= end; bucket = nextBucket(bucket, unit)) {
    chartBuckets.push({ label: bucketLabel(bucket, unit, multiYear), count: counts.get(bucket) ?? 0 });
  }

  const dates = start === end ? fullActivityDate.format(start) : `${fullActivityDate.format(start)} – ${fullActivityDate.format(end)}`;
  summary.textContent = `${dates} · ${metric.label} ${total} ${metric.unit}`;
  const values = chartBuckets.length <= 24 ? `。${chartBuckets.map(({ label, count }) => `${label} ${count} ${metric.unit}`).join('，')}` : '';
  canvas.setAttribute('aria-label', `${unitLabels[unit]}的${chartType.value === 'line' ? '折线图' : '柱状图'}，${summary.textContent}${values}`);
  drawActivity();
}

function drawActivity() {
  if (!context) return;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  context.scale(scale, scale);
  context.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';

  if (!chartBuckets.length || chartBuckets.every(({ count }) => count === 0)) {
    context.fillStyle = '#c3d1f2';
    context.textAlign = 'center';
    const message = !activityDays ? '查询后显示提交趋势'
      : chartBuckets.length ? activityMetrics[selectedActivityMode()].empty : '请选择有效的日期范围';
    context.fillText(message, width / 2, height / 2);
    return;
  }

  const peak = Math.max(...chartBuckets.map(({ count }) => count));
  const step = Math.max(1, Math.ceil(peak / 4));
  const topValue = Math.ceil(peak / step) * step;
  const left = 31;
  const right = width - 7;
  const top = 12;
  const bottom = height - 25;
  const spacing = (right - left) / chartBuckets.length;
  const y = count => bottom - count / topValue * (bottom - top);

  context.textAlign = 'right';
  context.textBaseline = 'middle';
  context.fillStyle = '#c3d1f2';
  context.strokeStyle = '#a1b7e744';
  for (let tick = 0; tick <= topValue; tick += step) {
    const lineY = Math.round(y(tick)) + 0.5;
    context.beginPath();
    context.moveTo(left, lineY);
    context.lineTo(right, lineY);
    context.stroke();
    context.fillText(String(tick), left - 7, lineY);
  }

  const x = index => left + (index + 0.5) * spacing;
  const labelEvery = Math.max(1, Math.ceil(43 / spacing));
  context.textAlign = 'center';
  for (let index = 0; index < chartBuckets.length; index += labelEvery) {
    const labelX = Math.min(right - 12, Math.max(left + 11, x(index)));
    context.fillText(chartBuckets[index].label, labelX, height - 9);
  }

  if (chartType.value === 'line') {
    context.lineWidth = 2;
    context.lineJoin = 'round';
    context.strokeStyle = '#adc7ff';
    context.beginPath();
    chartBuckets.forEach(({ count }, index) => context.lineTo(x(index), y(count)));
    context.stroke();
    if (chartBuckets.length <= 35) {
      context.fillStyle = '#d5e2ff';
      chartBuckets.forEach(({ count }, index) => {
        context.beginPath();
        context.arc(x(index), y(count), 3, 0, Math.PI * 2);
        context.fill();
      });
    }
    return;
  }

  const barWidth = Math.max(1, Math.min(36, spacing * 0.64));
  for (const [index, { count }] of chartBuckets.entries()) {
    if (!count) continue;
    const barHeight = bottom - y(count);
    context.fillStyle = index === chartBuckets.length - 1 ? '#c5d7ff' : '#8eacff';
    context.beginPath();
    context.roundRect(x(index) - barWidth / 2, y(count), barWidth, barHeight, [Math.min(5, barWidth / 2, barHeight), Math.min(5, barWidth / 2, barHeight), 0, 0]);
    context.fill();
  }

  if (chartBuckets.length <= 10 && spacing >= 25) {
    context.fillStyle = '#e1eaff';
    for (const [index, { count }] of chartBuckets.entries()) {
      context.fillText(String(count), x(index), Math.max(7, y(count) - 8));
    }
  }
}

function setActivityExpanded(expanded) {
  const custom = rangeSelect.value === 'custom';
  activity.classList.toggle('is-expanded', expanded);
  activityToggle.textContent = expanded ? '收起分析' : '展开分析';
  activityToggle.setAttribute('aria-expanded', String(expanded));
  plotButton.setAttribute('aria-expanded', String(expanded));
  plotButton.setAttribute('aria-label', expanded ? '收起提交分析' : '展开提交分析');
  controls.hidden = !expanded;
  dateFields.hidden = !custom;
  document.querySelector('#activity-label').textContent = expanded ? '提交分析' : '提交趋势';
}

for (const button of [plotButton, activityToggle]) {
  button.addEventListener('click', () => setActivityExpanded(!activity.classList.contains('is-expanded')));
}
rangeSelect.addEventListener('change', () => {
  setActivityExpanded(rangeSelect.value === 'custom' || activity.classList.contains('is-expanded'));
  updateActivity();
});
for (const control of [metricSelect, chartType, chartUnit, startInput, endInput]) {
  control.addEventListener('change', updateActivity);
}
new ResizeObserver(drawActivity).observe(canvas);
setActivityDateBounds();
updateActivity();
