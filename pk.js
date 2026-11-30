(() => {
  const tabs = [...document.querySelectorAll('.view-tabs [role="tab"]')];
  const switchView = (view, focus = false) => {
    for (const tab of tabs) {
      const selected = tab.dataset.view === view;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
      if (selected && focus) tab.focus();
    }
    if (view === 'pk') ensureComparisonLoaded();
    else ensureRecordsLoaded();
  };
  const setView = (view, focus = false) => {
    history.replaceState(null, '', view === 'pk' ? '#pk' : `${location.pathname}${location.search}`);
    switchView(view, focus);
  };

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => setView(tab.dataset.view));
    tab.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (direction === undefined && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      const target = direction === undefined
        ? (event.key === 'Home' ? 0 : tabs.length - 1)
        : (index + direction + tabs.length) % tabs.length;
      setView(tabs[target].dataset.view, true);
    });
  }
  const syncView = () => switchView(location.hash === '#pk' ? 'pk' : 'records');
  window.addEventListener('hashchange', syncView);

  const pkForm = document.querySelector('#pk-form');
  const pkInput = document.querySelector('#pk-handles');
  const pkFeedback = document.querySelector('#pk-feedback');
  const pkLegend = document.querySelector('#pk-legend');
  const difficulties = document.querySelector('#pk-difficulty');
  const pkCanvas = document.querySelector('#pk-chart');
  const drawing = pkCanvas.getContext('2d');
  const tooltip = document.querySelector('#pk-chart-tip');
  const emptyChart = document.querySelector('#pk-rating-empty');
  const theme = window.matchMedia('(prefers-color-scheme: dark)');
  const lineColors = ['#efbc46', '#287cdd', '#693bc2', '#007c58', '#df4c91', '#093e83', '#7a4719', '#097d89'];
  const reportDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });
  let participants = [];
  let comparisonVersion = 0;
  let scale = null;
  let pointerX = null;

  const colorFor = index => lineColors[index] ?? `hsl(${(index * 137.508) % 360} 68% 42%)`;
  const swatch = index => `<span class="pk-swatch" style="color:${colorFor(index)}" aria-hidden="true"></span>`;

  function writeComparison() {
    pkLegend.innerHTML = participants.map((profile, index) =>
      `<li>${swatch(index)}<span>${escapeText(profile.handle)}</span><strong>${profile.ratings.at(-1)?.score ?? '未定级'}</strong></li>`
    ).join('');
    const ratingSummary = participants.map(profile => `${profile.handle} 最新 Rating ${profile.ratings.at(-1)?.score ?? '未定级'}`).join('，');
    pkCanvas.setAttribute('aria-label', ratingSummary ? `Rating 折线图。${ratingSummary}。` : '查询后显示 Rating 历史。');

    const activeLevels = new Set();
    for (const { difficulties: counts } of participants) {
      for (const [level, count] of Object.entries(counts)) {
        if (count > 0) activeLevels.add(level);
      }
    }
    const hasUnrated = activeLevels.delete('unrated');
    const levels = [...activeLevels].sort((left, right) => Number(left) - Number(right));
    if (hasUnrated) levels.push('unrated');
    const peak = Math.max(1, ...participants.flatMap(profile => Object.values(profile.difficulties)));

    const rows = participants.map((profile, index) => `<tr>
      <th scope="row">${swatch(index)}${escapeText(profile.handle)}</th>
      ${levels.map(level => {
        const count = profile.difficulties[level] ?? 0;
        return `<td><div class="pk-ac-cell"><span class="pk-ac-count${count ? '' : ' is-zero'}">${count}</span>
          <span class="pk-ac-bar" aria-hidden="true"><span style="width:${count / peak * 100}%;color:${colorFor(index)}"></span></span></div></td>`;
      }).join('')}
      <td class="pk-row-total">${profile.total}</td>
    </tr>`).join('');

    difficulties.innerHTML = levels.length ? `<table class="pk-table" aria-labelledby="pk-difficulty-title">
      <thead><tr><th scope="col">选手</th>${levels.map(level => `<th scope="col">${level === 'unrated' ? '未标定' : level}</th>`).join('')}<th scope="col">总计</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>` : `<p class="pk-empty">${participants.length ? '所选用户暂无公开的 AC 题目。' : '查询后显示各难度的 AC 题数。'}</p>`;

    const hasRatings = participants.some(profile => profile.ratings.length > 0);
    pkCanvas.parentElement.hidden = !hasRatings;
    emptyChart.hidden = hasRatings;
    emptyChart.textContent = participants.length ? '所选用户暂无 Rating 历史。' : '查询后显示 Rating 历史。';
    if (!hasRatings) scale = null;
    tooltip.hidden = true;
    pointerX = null;
    drawRatingChart();
  }

  function drawRatingChart() {
    if (!drawing || !pkCanvas.clientWidth || !pkCanvas.clientHeight) return;
    const width = pkCanvas.clientWidth;
    const height = pkCanvas.clientHeight;
    const pixelRatio = window.devicePixelRatio || 1;
    const bitmapWidth = Math.round(width * pixelRatio);
    const bitmapHeight = Math.round(height * pixelRatio);
    if (pkCanvas.width !== bitmapWidth) pkCanvas.width = bitmapWidth;
    if (pkCanvas.height !== bitmapHeight) pkCanvas.height = bitmapHeight;
    drawing.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawing.clearRect(0, 0, width, height);

    const points = participants.flatMap(profile => profile.ratings);
    if (!points.length) return;
    const scores = points.map(({ score }) => score);
    const times = points.map(({ time }) => time);
    const min = Math.max(0, Math.floor((Math.min(...scores) - 100) / 200) * 200);
    const max = Math.ceil((Math.max(...scores) + 100) / 200) * 200;
    const datePadding = Math.max(43200000, (Math.max(...times) - Math.min(...times)) * .02);
    const start = Math.min(...times) - datePadding;
    const end = Math.max(...times) + datePadding;
    const left = 46;
    const right = width - 9;
    const top = 12;
    const bottom = height - 30;
    const x = time => left + (time - start) / (end - start) * (right - left);
    const y = score => bottom - (score - min) / (max - min) * (bottom - top);
    scale = { start, end, left, right };

    for (const [index, band] of cfRatingBands.entries()) {
      const lower = Math.max(min, band.minimum);
      const upper = Math.min(max, cfRatingBands[index + 1]?.minimum ?? max);
      if (lower >= upper) continue;
      drawing.fillStyle = band.bandColor;
      drawing.fillRect(left, y(upper), right - left, y(lower) - y(upper));
    }

    const textColor = theme.matches ? '#dedad2' : '#44444a';
    drawing.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';
    drawing.fillStyle = textColor;
    drawing.lineWidth = 1;
    drawing.strokeStyle = '#2b2b3450';
    drawing.textAlign = 'right';
    drawing.textBaseline = 'middle';
    const thresholds = cfRatingBands.map(band => band.minimum).filter(rating => rating > min && rating < max).reverse();
    const ticks = [max, ...thresholds, min];
    let labelY = top - 14;
    for (const [index, tick] of ticks.entries()) {
      const line = Math.round(y(tick)) + 0.5;
      const roomForRemainingLabels = bottom - (ticks.length - index - 1) * 14;
      labelY = Math.min(Math.max(line, labelY + 14), roomForRemainingLabels);
      drawing.beginPath();
      drawing.moveTo(left, line);
      drawing.lineTo(right, line);
      drawing.stroke();
      drawing.fillText(String(tick), left - 7, labelY);
    }

    const startDate = new Date(start);
    const endDate = new Date(end);
    const startMonth = startDate.getUTCFullYear() * 12 + startDate.getUTCMonth();
    const endMonth = endDate.getUTCFullYear() * 12 + endDate.getUTCMonth();
    const slots = Math.max(2, Math.floor((right - left) / 74));
    const tickMonths = [1, 2, 3, 6, 12, 24, 36].find(value => value >= (endMonth - startMonth) / slots) ?? 48;
    drawing.textAlign = 'center';
    for (let month = Math.ceil(startMonth / tickMonths) * tickMonths; month <= endMonth; month += tickMonths) {
      const time = Date.UTC(Math.floor(month / 12), month % 12, 1);
      const px = x(time);
      if (px < left + 20 || px > right - 20) continue;
      drawing.beginPath();
      drawing.moveTo(px, top);
      drawing.lineTo(px, bottom);
      drawing.stroke();
      const label = tickMonths >= 12 ? String(Math.floor(month / 12)) : `${String(Math.floor(month / 12)).slice(2)}/${month % 12 + 1}`;
      drawing.fillText(label, px, bottom + 16);
    }

    drawing.strokeStyle = '#42424b9c';
    drawing.strokeRect(left + 0.5, top + 0.5, right - left - 1, bottom - top - 1);

    for (const [index, profile] of participants.entries()) {
      if (!profile.ratings.length) continue;
      const color = colorFor(index);
      drawing.lineJoin = 'round';
      drawing.lineCap = 'round';
      drawing.beginPath();
      profile.ratings.forEach(({ time, score }) => drawing.lineTo(x(time), y(score)));
      drawing.strokeStyle = '#2b233a85';
      drawing.lineWidth = 3.6;
      drawing.stroke();
      drawing.strokeStyle = color;
      drawing.lineWidth = 2;
      drawing.stroke();

      drawing.fillStyle = '#fffaf0';
      drawing.lineWidth = 1.3;
      const markerRadius = profile.ratings.length > width / 3 ? 1.5 : 2.7;
      for (const { time, score } of profile.ratings) {
        drawing.beginPath();
        drawing.arc(x(time), y(score), markerRadius, 0, Math.PI * 2);
        drawing.fill();
        drawing.stroke();
      }
    }

    if (pointerX !== null) {
      drawing.strokeStyle = textColor;
      drawing.lineWidth = 1;
      drawing.setLineDash([4, 4]);
      drawing.beginPath();
      drawing.moveTo(pointerX, top);
      drawing.lineTo(pointerX, bottom);
      drawing.stroke();
      drawing.setLineDash([]);
    }
  }

  function clearPointer() {
    pointerX = null;
    tooltip.hidden = true;
    drawRatingChart();
  }

  pkCanvas.addEventListener('pointermove', event => {
    if (!scale) return;
    const position = event.clientX - pkCanvas.getBoundingClientRect().left;
    const { start, end, left, right } = scale;
    if (position < left || position > right) {
      if (pointerX !== null) clearPointer();
      return;
    }
    pointerX = position;
    const time = start + (position - left) / (right - left) * (end - start);
    tooltip.innerHTML = `<time>${reportDate.format(time)}</time>${participants.map((profile, index) => {
      const score = profile.ratings.findLast(point => point.time <= time)?.score ?? '—';
      return `<p><span>${swatch(index)} ${escapeText(profile.handle)}</span><strong>${score}</strong></p>`;
    }).join('')}`;
    tooltip.hidden = false;
    const tooltipLeft = position + 12 + tooltip.offsetWidth <= pkCanvas.clientWidth ? position + 12 : position - 12 - tooltip.offsetWidth;
    tooltip.style.left = `${Math.max(4, tooltipLeft)}px`;
    drawRatingChart();
  });
  pkCanvas.addEventListener('pointerleave', clearPointer);
  pkCanvas.addEventListener('pointercancel', clearPointer);

  function setFeedback(message, isError = false) {
    pkFeedback.textContent = message;
    pkFeedback.hidden = !message;
    pkFeedback.classList.toggle('is-error', isError);
  }

  async function loadComparison() {
    const inputValue = pkInput.value;
    const version = ++comparisonVersion;
    const distinct = new Map();
    for (const handle of inputValue.trim().split(/[\s,，、]+/u).filter(Boolean)) {
      if (!distinct.has(handle.toLowerCase())) distinct.set(handle.toLowerCase(), handle);
    }
    const handles = [...distinct.values()];
    if (handles.length < 2) {
      pkForm.removeAttribute('aria-busy');
      setFeedback('请输入至少两位不同的选手。', true);
      pkInput.setAttribute('aria-invalid', 'true');
      return;
    }

    let finished = 0;
    pkInput.removeAttribute('aria-invalid');
    pkForm.setAttribute('aria-busy', 'true');
    setFeedback(`正在查询 ${handles.length} 位选手…`);

    const results = await Promise.allSettled(handles.map(async handle => {
      try {
        const data = await codeforces.submissions(handle);
        const ratings = await codeforces.ratings(data.handle);
        return { handle: data.handle, total: data.total, difficulties: data.difficulties, ratings };
      } finally {
        finished++;
        if (version === comparisonVersion && finished < handles.length) setFeedback(`正在查询，已完成 ${finished} / ${handles.length} 位选手…`);
      }
    }));
    if (version !== comparisonVersion) return;
    pkForm.removeAttribute('aria-busy');

    const failures = results.flatMap((result, index) => result.status === 'rejected' ? [`${handles[index]}：${result.reason.message}`] : []);
    if (failures.length) {
      setFeedback(`${failures.join(' ')}${participants.length ? ' 当前仍显示上次成功的对比。' : ''}`, true);
      return;
    }
    participants = results.map(result => result.value);
    if (pkInput.value === inputValue) pkInput.value = participants.map(profile => profile.handle).join(', ');
    setFeedback('');
    writeComparison();
  }

  function ensureComparisonLoaded() {
    if (!comparisonVersion) loadComparison();
  }

  pkForm.addEventListener('submit', event => {
    event.preventDefault();
    loadComparison();
  });
  pkInput.addEventListener('input', () => {
    if (pkFeedback.classList.contains('is-error')) setFeedback('');
    pkInput.removeAttribute('aria-invalid');
  });

  new ResizeObserver(() => {
    pointerX = null;
    tooltip.hidden = true;
    drawRatingChart();
  }).observe(pkCanvas);
  theme.addEventListener('change', drawRatingChart);
  writeComparison();
  syncView();
})();
