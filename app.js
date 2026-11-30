const dateGroups = document.querySelector('#date-groups');
const recordCount = document.querySelector('#record-count');
const recordPagination = document.querySelector('#record-pagination');
const moreRecords = document.querySelector('#more-records');
const sortOrder = document.querySelector('#sort-order');
const filterButtons = [...document.querySelectorAll('[data-filter]')];
const lookupForm = document.querySelector('#lookup-form');
const handleInput = document.querySelector('#handle');
const lookupNote = document.querySelector('#lookup-note');
const recordsPerPage = 100;
const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'long', timeZone: 'Asia/Shanghai' });
const verdictLabels = {
  OK: '通过',
  TESTING: '评测中',
  WRONG_ANSWER: '答案错误',
  TIME_LIMIT_EXCEEDED: '超出时限',
  MEMORY_LIMIT_EXCEEDED: '超出内存',
  RUNTIME_ERROR: '运行错误',
  COMPILATION_ERROR: '编译错误',
  PRESENTATION_ERROR: '格式错误',
  IDLENESS_LIMIT_EXCEEDED: '空闲超时',
  SKIPPED: '已跳过',
  REJECTED: '已拒绝',
  CHALLENGED: '被 Hack',
  PARTIAL: '部分得分',
  SECURITY_VIOLATED: '违反安全规则',
  FAILED: '评测失败',
  CRASHED: '评测崩溃',
  INPUT_PREPARATION_CRASHED: '测试数据准备失败',
};
// Rating cutoffs, color bands sampled from the reference chart, and text colors for light backgrounds.
const cfRatingBands = [
  { minimum: 0, bandColor: '#cccccc', lightText: '#808080' },
  { minimum: 1200, bandColor: '#77ff7b', lightText: '#008000' },
  { minimum: 1400, bandColor: '#78debb', lightText: '#007a65' },
  { minimum: 1600, bandColor: '#abaafd', lightText: '#4a44b8' },
  { minimum: 1900, bandColor: '#ff87fe', lightText: '#aa00aa' },
  { minimum: 2100, bandColor: '#fecb8b', lightText: '#a75300' },
  { minimum: 2300, bandColor: '#feba5c', lightText: '#a75300' },
  { minimum: 2400, bandColor: '#fe757a', lightText: '#c51423' },
  { minimum: 2600, bandColor: '#fe2b3b', lightText: '#c51423' },
  { minimum: 3000, bandColor: '#a9000e', lightText: '#a9000e', darkText: '#ff6875' },
];
let activeFilter = 'solved';
let visibleLimit = recordsPerPage;
let lookupVersion = 0;
let recordData = null;

function escapeText(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function renderRow(row, showVerdict) {
  const tags = row.tags.length ? row.tags.map(tag => `<span>${escapeText(tag)}</span>`).join('') : '<span>—</span>';
  const ratingBand = row.rating == null ? null : cfRatingBands.findLast(({ minimum }) => row.rating >= minimum);
  const ratingStyle = ratingBand ? ` style="--rating-light:${ratingBand.lightText};--rating-dark:${ratingBand.darkText ?? ratingBand.bandColor}"` : '';
  const rating = `<span class="problem-rating"${ratingStyle}>${row.rating ?? '—'}</span>`;
  return `<tr>
    <td><time datetime="${row.date}T${row.time}+08:00">${row.time.slice(0, 5)}</time></td>
    <td>
      <div class="problem-cell">
        <span class="problem-id">${escapeText(row.problem)}</span><span class="problem-name">${escapeText(row.name)}</span>
        ${row.codeUrl ? `<a class="code-link" href="${row.codeUrl}" target="_blank" rel="noopener noreferrer">查看代码</a>` : ''}
      </div>
      <div class="mobile-details"><span>难度 ${rating}</span><div class="problem-tags">${tags}</div></div>
    </td>
    <td class="rating-cell">${rating}</td>
    ${showVerdict ? `<td><span class="verdict ${row.verdict === 'OK' ? 'passed' : row.verdict === 'TESTING' ? 'pending' : 'other'}">${verdictLabels[row.verdict] ?? '其他'}</span></td>` : ''}
    <td class="tags-cell"><div class="problem-tags">${tags}</div></td>
  </tr>`;
}

function matchesSubmissionFilter(row, filter, firstAccepted) {
  if (filter === 'solved') return firstAccepted.get(row.key) === row.id;
  if (filter === 'all') return true;
  if (filter === 'passed') return row.verdict === 'OK';
  return row.verdict !== 'OK' && row.verdict !== 'TESTING';
}

function renderTimeline() {
  if (!recordData) return;
  const solved = activeFilter === 'solved';
  const rows = recordData.rows.filter(row => matchesSubmissionFilter(row, activeFilter, recordData.firstAccepted));
  if (sortOrder.value === 'oldest') rows.reverse();

  const grouped = new Map();
  for (const row of rows.slice(0, visibleLimit)) {
    if (!grouped.has(row.date)) grouped.set(row.date, []);
    grouped.get(row.date).push(row);
  }

  const shown = Math.min(rows.length, visibleLimit);
  const counts = shown < rows.length ? `${shown} / ${rows.length}` : rows.length;
  recordCount.textContent = solved ? `${counts} 道题 · 每题首次 AC` : `显示 ${counts} 条记录`;
  recordPagination.hidden = shown === rows.length;
  moreRecords.textContent = `再显示 ${Math.min(recordsPerPage, rows.length - shown)} 条`;
  dateGroups.innerHTML = [...grouped.entries()].map(([date, submissions]) => {
    const [year, month, day] = date.split('-').map(Number);
    const dayLabel = weekday.format(new Date(`${date}T12:00:00+08:00`));
    return `<section aria-labelledby="date-${date}">
      <header class="date-heading">
        <h3 id="date-${date}"><time datetime="${date}">${year} 年 ${month} 月 ${day} 日</time><span>${dayLabel}</span></h3>
        <p>${submissions.length} ${solved ? '道题' : '次提交'}</p>
      </header>
      <table class="records" aria-labelledby="date-${date}">
        <colgroup><col class="time-column"><col><col class="rating-column">${solved ? '' : '<col class="verdict-column">'}<col class="tags-column"></colgroup>
        <thead><tr>
          <th scope="col">${solved ? '首次 AC' : '时间'}</th><th scope="col">题目</th>
          <th scope="col" class="rating-cell">难度</th>${solved ? '' : '<th scope="col">判定</th>'}<th scope="col" class="tags-cell">题目标签</th>
        </tr></thead>
        <tbody>${submissions.map(row => renderRow(row, !solved)).join('')}</tbody>
      </table>
    </section>`;
  }).join('') || `<p class="empty-state">${recordData.rows.length ? '没有符合筛选条件的提交记录。' : '该用户暂无公开提交记录。'}</p>`;
}

function resetTimeline() {
  visibleLimit = recordsPerPage;
  renderTimeline();
}

sortOrder.addEventListener('change', resetTimeline);
for (const button of filterButtons) {
  button.addEventListener('click', () => {
    activeFilter = button.dataset.filter;
    for (const item of filterButtons) item.setAttribute('aria-pressed', String(item === button));
    resetTimeline();
    if (document.querySelector('#activity-metric').value === 'follow') updateActivity();
  });
}
moreRecords.addEventListener('click', () => {
  visibleLimit += recordsPerPage;
  renderTimeline();
});

async function loadRecords() {
  const handle = handleInput.value.trim();
  if (!handle) {
    handleInput.setCustomValidity('请输入 Codeforces 用户名。');
    handleInput.reportValidity();
    return;
  }
  handleInput.value = handle;
  const version = ++lookupVersion;
  lookupNote.classList.remove('is-error');
  lookupNote.textContent = `正在查询 ${handle} 的提交记录…`;
  lookupForm.setAttribute('aria-busy', 'true');
  if (!recordData) {
    recordCount.textContent = '正在加载';
    dateGroups.innerHTML = '<p class="empty-state">正在从 Codeforces 获取提交记录…</p>';
  }

  try {
    const result = await codeforces.submissions(handle);
    if (version !== lookupVersion) return;
    recordData = result;
    if (handleInput.value === handle) handleInput.value = result.handle;
    document.querySelector('#display-handle').textContent = result.handle;
    document.querySelector('#total-count').textContent = result.rows.length;
    document.querySelector('#passed-count').textContent = result.accepted;
    document.querySelector('#solved-count').textContent = result.total;
    lookupNote.textContent = '数据来自 Codeforces，按北京时间（UTC+8）分组。';
    setActivitySubmissions(result);
    resetTimeline();
  } catch (error) {
    if (version !== lookupVersion) return;
    lookupNote.classList.add('is-error');
    lookupNote.textContent = `${handle}：${error.message}${recordData ? ` 当前仍显示 ${recordData.handle} 的记录。` : ''}`;
    if (!recordData) {
      recordCount.textContent = '查询失败';
      dateGroups.innerHTML = '<p class="empty-state">查询成功后会在这里显示提交记录。</p>';
    }
  } finally {
    if (version === lookupVersion) lookupForm.removeAttribute('aria-busy');
  }
}

function ensureRecordsLoaded() {
  if (!lookupVersion) loadRecords();
}

handleInput.addEventListener('input', () => handleInput.setCustomValidity(''));
lookupForm.addEventListener('submit', event => {
  event.preventDefault();
  loadRecords();
});
