const codeforces = (() => {
  const baseUrl = 'https://codeforces.com';
  const requestSpacing = 2150;
  const cacheLifetime = 2 * 60 * 1000;
  const beijingOffset = 8 * 60 * 60 * 1000;
  const inFlight = new Map();
  const cache = new Map();
  let requestQueue = Promise.resolve();
  let nextRequestAt = 0;

  const wait = delay => new Promise(resolve => setTimeout(resolve, delay));
  const beijingIso = timestamp => new Date(timestamp + beijingOffset).toISOString();
  const handleKey = handle => handle.toLowerCase();

  function schedule(operation) {
    const request = requestQueue.then(async () => {
      const remaining = nextRequestAt - performance.now();
      if (remaining > 0) await wait(remaining);
      nextRequestAt = performance.now() + requestSpacing;
      return operation();
    });
    requestQueue = request.catch(() => {});
    return request;
  }

  async function fetchResult(method, handle) {
    const url = new URL(`/api/${method}`, baseUrl);
    url.searchParams.set('handle', handle);
    url.searchParams.set('lang', 'en');

    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20_000);
      let response;
      let payload;
      try {
        response = await fetch(url, { signal: controller.signal, credentials: 'omit', cache: 'no-store' });
        if (response.headers.get('content-type')?.includes('json')) payload = await response.json();
      } catch (error) {
        if (controller.signal.aborted) throw new Error('Codeforces 请求超时，请重试。');
        if (error instanceof SyntaxError) throw new Error('Codeforces 返回的数据无法读取，请重试。');
        throw new Error('无法连接 Codeforces，请检查网络后重试。');
      } finally {
        clearTimeout(timeout);
      }

      if (response.ok && payload?.status === 'OK' && Array.isArray(payload.result)) return payload.result;
      const comment = typeof payload?.comment === 'string' ? payload.comment : '';
      const limited = response.status === 429 || /call limit exceeded/i.test(comment);
      if (limited && !attempt) {
        const retryAfter = Number(response.headers.get('retry-after'));
        const delay = retryAfter > 0 ? Math.min(10_000, retryAfter * 1000) : requestSpacing;
        await wait(Math.max(requestSpacing, delay));
        nextRequestAt = performance.now() + requestSpacing;
        continue;
      }
      if (limited) throw new Error('Codeforces 查询过于频繁，请稍后重试。');
      if (/not found|does not exist|no such user/i.test(comment)) throw new Error('找不到该 Codeforces 用户。');
      if (response.status === 403) throw new Error('Codeforces 暂时拒绝了请求，请稍后重试。');
      if (payload?.status === 'FAILED') throw new Error(`Codeforces 查询失败。${comment ? ` ${comment}` : ''}`);
      throw new Error(`Codeforces 暂时无法返回数据（HTTP ${response.status}），请重试。`);
    }
  }

  function cachedRequest(method, handle, normalize) {
    const key = `${method}/${handleKey(handle)}`;
    const saved = cache.get(key);
    if (saved && saved.expires > Date.now()) return Promise.resolve(saved.value);
    cache.delete(key);
    if (inFlight.has(key)) return inFlight.get(key);

    const request = schedule(() => fetchResult(method, handle)).then(result => {
      const value = normalize(result, handle);
      if (cache.size >= 24) cache.delete(cache.keys().next().value);
      cache.set(key, { value, expires: Date.now() + cacheLifetime });
      return value;
    }).finally(() => inFlight.delete(key));
    inFlight.set(key, request);
    return request;
  }

  function normalizeSubmissions(submissions, requestedHandle) {
    const rows = [];
    let handle = requestedHandle;
    for (const submission of submissions) {
      const { id, creationTimeSeconds, problem, author } = submission;
      if (!Number.isSafeInteger(id) || !Number.isFinite(creationTimeSeconds) || !problem) continue;
      const timestamp = creationTimeSeconds * 1000;
      const localDate = beijingIso(timestamp);
      const problemContest = problem.contestId ?? submission.contestId;
      const sourceContest = submission.contestId ?? problemContest;
      const index = String(problem.index ?? '');
      const name = problem.name || '未命名题目';
      const key = Number.isSafeInteger(problemContest)
        ? `${problemContest}/${index}`
        : `${problem.problemsetName ?? 'unknown'}/${index}/${name}`;
      const codeUrl = Number.isSafeInteger(sourceContest) && sourceContest > 0
        ? `${baseUrl}/${sourceContest >= 100000 ? 'gym' : 'contest'}/${sourceContest}/submission/${id}`
        : '';
      const matchingMember = author?.members?.find(member => typeof member.handle === 'string' && handleKey(member.handle) === handleKey(requestedHandle));
      if (matchingMember) handle = matchingMember.handle;

      rows.push({
        id,
        key,
        timestamp,
        date: localDate.slice(0, 10),
        time: localDate.slice(11, 19),
        problem: Number.isSafeInteger(problemContest) ? `${problemContest}${index}` : index,
        name,
        verdict: submission.verdict ?? 'TESTING',
        rating: Number.isSafeInteger(problem.rating) ? problem.rating : null,
        tags: Array.isArray(problem.tags) ? problem.tags : [],
        codeUrl,
      });
    }
    rows.sort((left, right) => right.timestamp - left.timestamp || right.id - left.id);

    const firstAccepted = new Map();
    const solvedRatings = new Map();
    let accepted = 0;
    for (const row of rows) {
      if (row.verdict !== 'OK') continue;
      accepted++;
      firstAccepted.set(row.key, row.id);
      if (!solvedRatings.has(row.key) || solvedRatings.get(row.key) === null) solvedRatings.set(row.key, row.rating);
    }

    const difficulties = {};
    for (const rating of solvedRatings.values()) {
      const level = rating ?? 'unrated';
      difficulties[level] = (difficulties[level] ?? 0) + 1;
    }

    return { handle, rows, firstAccepted, accepted, difficulties, total: firstAccepted.size };
  }

  function normalizeRatings(history) {
    return history.filter(change => Number.isFinite(change.ratingUpdateTimeSeconds) && Number.isFinite(change.newRating))
      .map(change => ({ time: change.ratingUpdateTimeSeconds * 1000, score: change.newRating }))
      .sort((left, right) => left.time - right.time);
  }

  return {
    today: () => beijingIso(Date.now()).slice(0, 10),
    submissions: handle => cachedRequest('user.status', handle, normalizeSubmissions),
    ratings: handle => cachedRequest('user.rating', handle, normalizeRatings),
  };
})();
