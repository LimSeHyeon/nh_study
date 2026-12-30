'use strict';

/*
 * 범농협 교육과정 문제 풀이 앱
 * - 순수 JS, 외부 라이브러리 없음
 * - 사용자 데이터는 localStorage에만 저장 (문제별 기록 + 모의고사 임시저장)
 * - 설계와 운영 규칙은 CLAUDE.md 참고
 */
(() => {
  // ---------------------------------------------------------------------------
  // 상수
  // ---------------------------------------------------------------------------
  const RECORDS_KEY = 'quizapp.records.v1'; // { questionId: { wrongCount, lastResult, lastAnsweredAt } }
  // 모의고사 임시저장 (문제 본문은 저장하지 않음). 시험(트랙)마다 따로: 공통교육은 예전 키 그대로, 나머지는 뒤에 .트랙코드
  const DRAFT_KEY_BASE = 'quizapp.mockDraft.v1';
  const draftKeyFor = (track) => (track === 'common' ? DRAFT_KEY_BASE : `${DRAFT_KEY_BASE}.${track}`);
  const draftKey = () => draftKeyFor(state.track);
  const FAVORITES_KEY = 'quizapp.favorites.v1'; // 즐겨찾기 { questionId: addedAt }
  const UNIT_PROGRESS_KEY = 'quizapp.unitProgress.v1'; // 단원별 풀기 이어서 풀 위치 { unitCode: { questionId, updatedAt } }
  const SETTINGS_KEY = 'quizapp.settings.v1'; // 설정 { timerOn, timerSeconds, track, trackB }
  const TIMER_OPTIONS = [10, 15, 20]; // 문제별 제한 시간(초)
  const TYPES = ['mcq', 'ox', 'short'];
  const TYPE_LABEL = { mcq: '객관식', ox: 'OX', short: '단답형' };
  const GRADING_OPTIONS = [
    { value: 'instant', label: '즉시 피드백' },
    { value: 'batch', label: '일괄 채점' },
  ];
  const GRADING_HINT = {
    instant: '문제마다 제출하면 바로 정답과 해설을 보여줍니다.',
    batch: '끝까지 푼 뒤 한 번에 채점합니다.',
  };
  const COUNT_OPTIONS = [10, 20, 30];
  // 시험(트랙): 첫 화면에서 고른다. 단원은 units.json의 track 값으로 나뉜다. 단원이 없는 트랙은 '준비 중'.
  const TRACKS = [
    { code: 'common', name: '공통교육', icon: '📚' },
    { code: 'hq', name: '중앙회', icon: '🏛', group: '계열사별 교육' },
    { code: 'bank', name: '은행', icon: '🏦', group: '계열사별 교육' },
    { code: 'ins', name: '손해보험', icon: '🛡', group: '계열사별 교육' },
  ];
  const trackInfo = (code) => TRACKS.find((t) => t.code === code);
  // 링크(사이트)별로 보여줄 시험: 기존 주소는 공통교육·중앙회, /b 주소는 공통교육·은행·손해보험.
  // /b는 vercel.json rewrite로 같은 index.html을 연다. 로컬 정적 서버에서는 ?site=b로 확인.
  const SITES = {
    main: ['common', 'hq'],
    b: ['common', 'bank', 'ins'],
  };
  const SITE = /^\/b(\/|$)/.test(location.pathname) || new URLSearchParams(location.search).get('site') === 'b' ? 'b' : 'main';
  const siteTracks = TRACKS.filter((t) => SITES[SITE].includes(t.code));
  const inSite = (code) => SITES[SITE].includes(code);
  // 고른 시험은 링크마다 따로 저장(기존 주소 track, /b 주소 trackB) → 두 링크를 오가도 서로 덮어쓰지 않는다
  const TRACK_FIELD = SITE === 'b' ? 'trackB' : 'track';
  // 실전 모의고사(트랙별): 단원별 문항 수와 유형별 문항 수를 동시에 맞춘다. 구성이 없는 트랙은 자유 설정만.
  const EXAM_PLANS = {};
  EXAM_PLANS.common = {
    title: '실전 모의고사',
    types: { mcq: 35, ox: 10, short: 10 },
    units: [
      ['u01', 10],
      ['u02', 5],
      ['u03', 6],
      ['u04', 6],
      ['u05', 6],
      ['u06', 1],
      ['u07', 5],
      ['u08', 6],
      ['u09', 5],
      ['u10', 5],
    ],
  };
  let examPlan = null; // 지금 고른 트랙의 실전 구성 (applyTrack에서 정함)
  let examTotal = 0;
  const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];

  const state = {
    // 전체 데이터(모든 트랙). 아래 units/unitMap/qMap/qByUnit은 고른 트랙의 것만 담는다(applyTrack).
    all: { units: [], unitMap: new Map(), qMap: new Map(), qByUnit: new Map() },
    track: null, // 지금 고른 트랙 코드
    units: [], // [{ code, name, file, track }]
    unitMap: new Map(), // code -> unit
    qMap: new Map(), // id -> question (+ unit)
    qByUnit: new Map(), // code -> [question]
    loadErrors: [],
    records: {},
    session: null, // 진행 중인 풀이
    result: null, // 마지막 결과
    resultFilter: 'all',
    unitGrading: 'instant',
    // 오답 다시 풀기 / 안 푼 문제 풀기 화면의 선택 상태 (메모리에만 보관)
    // excluded: 선택 해제한 단원 코드, excludedQs: 선택 해제한 문제 ID, open: '문제 번호로 고르기' 펼침
    picks: {
      wrong: { excluded: new Set(), excludedQs: new Set(), open: false, grading: 'instant' },
      unsolved: { excluded: new Set(), excludedQs: new Set(), open: false, grading: 'instant' },
    },
    favGrading: 'instant',
    favorites: {},
    retryGrading: 'instant',
    mockForm: null,
    settings: { timerOn: false, timerSeconds: 15, track: null, trackB: null },
  };

  // ---- 설정 (타이머) ----
  function loadSettings() {
    const raw = readJSON(SETTINGS_KEY);
    const o = isObj(raw) ? raw : {};
    return {
      timerOn: o.timerOn === true,
      timerSeconds: TIMER_OPTIONS.includes(o.timerSeconds) ? o.timerSeconds : 15,
      track: trackInfo(o.track) ? o.track : null,
      trackB: trackInfo(o.trackB) ? o.trackB : null,
    };
  }

  function saveSettings() {
    writeJSON(SETTINGS_KEY, state.settings);
  }

  // ---- 문제별 타이머: 화면이 바뀔 때마다(render) 멈추고, 풀이 화면이 필요하면 다시 건다 ----
  let timerHandle = null;
  function stopTimer() {
    if (timerHandle) clearInterval(timerHandle);
    timerHandle = null;
  }

  const app = document.getElementById('app');

  // ---------------------------------------------------------------------------
  // 유틸
  // ---------------------------------------------------------------------------
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);
  const range = (n) => Array.from({ length: n }, (_, i) => i);

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function isPermutation(arr, n) {
    if (!Array.isArray(arr) || arr.length !== n) return false;
    const seen = new Set();
    for (const v of arr) {
      if (!Number.isInteger(v) || v < 0 || v >= n || seen.has(v)) return false;
      seen.add(v);
    }
    return true;
  }

  /** DOM 생성 도우미. 문자열은 항상 텍스트로 넣어 HTML 주입을 막는다. */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k in el && typeof v !== 'string') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : String(c));
    }
    return el;
  }

  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
  }

  function ymd(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  }

  // ---------------------------------------------------------------------------
  // localStorage
  // ---------------------------------------------------------------------------
  function readJSON(key) {
    try {
      const s = localStorage.getItem(key);
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      console.warn(e);
      toast('브라우저 저장소에 기록하지 못했습니다.');
      return false;
    }
  }

  function sanitizeRecord(r) {
    if (!isObj(r) || typeof r.lastResult !== 'boolean') return null;
    return {
      wrongCount: Number.isInteger(r.wrongCount) && r.wrongCount >= 0 ? r.wrongCount : 0,
      lastResult: r.lastResult,
      lastAnsweredAt: typeof r.lastAnsweredAt === 'string' ? r.lastAnsweredAt : null,
    };
  }

  function sanitizeRecords(obj) {
    const out = {};
    if (!isObj(obj)) return out;
    for (const [id, r] of Object.entries(obj)) {
      const s = sanitizeRecord(r);
      if (s) out[id] = s;
    }
    return out;
  }

  const loadRecords = () => sanitizeRecords(readJSON(RECORDS_KEY));
  const saveRecords = () => writeJSON(RECORDS_KEY, state.records);

  function updateRecord(id, correct) {
    const prev = state.records[id];
    state.records[id] = {
      wrongCount: (prev ? prev.wrongCount : 0) + (correct ? 0 : 1),
      lastResult: correct,
      lastAnsweredAt: new Date().toISOString(),
    };
  }

  // ---- 즐겨찾기 ----
  function sanitizeFavorites(obj) {
    const out = {};
    if (!isObj(obj)) return out;
    for (const [id, at] of Object.entries(obj)) {
      if (typeof id === 'string' && id) out[id] = typeof at === 'string' ? at : new Date().toISOString();
    }
    return out;
  }
  const loadFavorites = () => sanitizeFavorites(readJSON(FAVORITES_KEY));
  const saveFavorites = () => writeJSON(FAVORITES_KEY, state.favorites);
  const isFav = (id) => Object.prototype.hasOwnProperty.call(state.favorites, id);
  /** 데이터에 있는 즐겨찾기 문제만, 데이터 순서대로 */
  const favoriteQuestions = () => [...state.qMap.values()].filter((q) => isFav(q.id));

  function toggleFav(id) {
    if (isFav(id)) delete state.favorites[id];
    else state.favorites[id] = new Date().toISOString();
    saveFavorites();
    return isFav(id);
  }

  // 데이터에 없는 ID는 기록에 남겨두되 화면 계산에서는 무시한다.
  function statsFor(questions) {
    let solved = 0;
    let correct = 0;
    let wrong = 0;
    for (const q of questions) {
      const r = state.records[q.id];
      if (!r) continue;
      solved++;
      if (r.lastResult) correct++;
      if (r.wrongCount > 0) wrong++;
    }
    return {
      total: questions.length,
      solved,
      correct,
      wrong,
      rate: solved ? Math.round((correct / solved) * 100) : null,
    };
  }

  const fmtRate = (rate) => (rate == null ? '-' : `${rate}%`);
  const everWrong = (id) => (state.records[id]?.wrongCount || 0) > 0;

  // ---------------------------------------------------------------------------
  // 데이터 로딩
  // ---------------------------------------------------------------------------
  async function fetchJSON(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`${url} (HTTP ${res.status})`);
    return res.json();
  }

  function isValidQuestion(q) {
    if (!isObj(q) || typeof q.id !== 'string' || typeof q.question !== 'string') return false;
    if (q.type === 'mcq') {
      return (
        Array.isArray(q.choices) &&
        q.choices.length >= 2 &&
        q.choices.every((c) => typeof c === 'string') &&
        Number.isInteger(q.answer) &&
        q.answer >= 0 &&
        q.answer < q.choices.length
      );
    }
    if (q.type === 'ox') return typeof q.answer === 'boolean';
    if (q.type === 'short') {
      return Array.isArray(q.answer) && q.answer.length > 0 && q.answer.every((a) => typeof a === 'string');
    }
    return false;
  }

  async function loadData() {
    const A = state.all;
    const units = await fetchJSON('data/units.json');
    if (!Array.isArray(units)) throw new Error('data/units.json 형식이 올바르지 않습니다.');

    for (const u of units) {
      if (!isObj(u) || typeof u.code !== 'string' || typeof u.name !== 'string' || typeof u.file !== 'string') {
        state.loadErrors.push('units.json에 형식이 잘못된 항목이 있어 건너뛰었습니다.');
        continue;
      }
      if (A.unitMap.has(u.code)) {
        state.loadErrors.push(`단원 코드 ${u.code}가 중복되어 뒤의 항목을 건너뛰었습니다.`);
        continue;
      }
      const track = u.track === undefined ? 'common' : u.track;
      if (!trackInfo(track)) {
        state.loadErrors.push(`단원 ${u.code}의 track 값(${track})을 알 수 없어 건너뛰었습니다.`);
        continue;
      }
      if (!inSite(track)) continue; // 이 링크에서 보이지 않는 시험의 단원은 불러오지 않는다
      const unit = { code: u.code, name: u.name, file: u.file, track };
      A.units.push(unit);
      A.unitMap.set(u.code, unit);
      A.qByUnit.set(u.code, []);
    }

    const results = await Promise.allSettled(A.units.map((u) => fetchJSON(`data/${encodeURI(u.file)}`)));
    results.forEach((res, i) => {
      const unit = A.units[i];
      if (res.status === 'rejected' || !isObj(res.value) || !Array.isArray(res.value.questions)) {
        state.loadErrors.push(`'${unit.name}' 문제 파일(${unit.file})을 불러오지 못했습니다.`);
        return;
      }
      let skipped = 0;
      for (const q of res.value.questions) {
        if (!isValidQuestion(q) || A.qMap.has(q.id)) {
          skipped++;
          continue;
        }
        const question = { ...q, explanation: typeof q.explanation === 'string' ? q.explanation : '', unit: unit.code };
        A.qMap.set(q.id, question);
        A.qByUnit.get(unit.code).push(question);
      }
      if (skipped) state.loadErrors.push(`'${unit.name}'에서 형식이 잘못되었거나 중복된 문제 ${skipped}개를 건너뛰었습니다.`);
    });
  }

  /** 트랙별 문제 수 */
  const trackQuestionCount = (code) =>
    state.all.units.filter((u) => u.track === code).reduce((n, u) => n + (state.all.qByUnit.get(u.code) || []).length, 0);

  /** 고른 트랙의 단원·문제만 state에 담는다. 다른 화면들은 이 범위만 본다. */
  function applyTrack(code) {
    const A = state.all;
    state.track = code;
    state.units = A.units.filter((u) => u.track === code);
    state.unitMap = new Map(state.units.map((u) => [u.code, u]));
    state.qByUnit = new Map(state.units.map((u) => [u.code, A.qByUnit.get(u.code) || []]));
    state.qMap = new Map();
    for (const qs of state.qByUnit.values()) for (const q of qs) state.qMap.set(q.id, q);
    examPlan = EXAM_PLANS[code] || null;
    examTotal = examPlan ? examPlan.units.reduce((a, [, n]) => a + n, 0) : 0;
    // 트랙이 바뀌면 화면 선택 상태·진행 중 풀이·결과는 비운다(기록·즐겨찾기는 전체 공통으로 그대로)
    state.session = null;
    state.result = null;
    for (const k of Object.keys(state.picks)) state.picks[k] = { excluded: new Set(), excludedQs: new Set(), open: false, grading: 'instant' };
    state.mockForm = {
      units: new Set(state.units.map((u) => u.code)),
      count: COUNT_OPTIONS[0],
      types: new Set(TYPES),
      priority: true,
      grading: 'batch',
      preset: 'custom', // 'custom' | 'exam'(실전)
    };
  }

  function selectTrack(code) {
    if (code === state.track) {
      go('#/');
      return;
    }
    applyTrack(code);
    state.settings[TRACK_FIELD] = code;
    saveSettings();
    go('#/');
  }

  const unitName = (code) => state.unitMap.get(code)?.name ?? code;

  // ---------------------------------------------------------------------------
  // 채점
  // ---------------------------------------------------------------------------
  /** 단답형 비교용: 앞뒤 공백 제거, 연속 공백 정리, 대소문자 무시 */
  function normalizeShort(s) {
    return String(s).normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function isAnswered(q, a) {
    if (a === undefined || a === null) return false;
    if (q.type === 'short') return normalizeShort(a) !== '';
    return true;
  }

  function grade(q, a) {
    if (!isAnswered(q, a)) return false;
    if (q.type === 'short') {
      const mine = normalizeShort(a);
      return q.answer.some((x) => normalizeShort(x) === mine);
    }
    return a === q.answer;
  }

  const choiceLabel = (pos) => CIRCLED[pos] || `(${pos + 1})`;

  /** order: 화면에 보인 보기 순서(원래 인덱스 배열). 번호는 화면 순서 기준으로 표시. */
  function fmtAnswer(q, a, order) {
    if (!isAnswered(q, a)) return '(미응답)';
    if (q.type === 'mcq') {
      const pos = order ? order.indexOf(a) : a;
      return `${choiceLabel(pos)} ${q.choices[a]}`;
    }
    if (q.type === 'ox') return a ? 'O' : 'X';
    return String(a).trim();
  }

  function fmtCorrect(q, order) {
    if (q.type === 'short') {
      const [main, ...rest] = q.answer;
      return rest.length ? `${main} (허용: ${rest.join(', ')})` : main;
    }
    return fmtAnswer(q, q.answer, order);
  }

  // ---------------------------------------------------------------------------
  // 풀이 세션
  // ---------------------------------------------------------------------------
  /*
   * 세션 형식 (모의고사는 이 형태 그대로 임시저장):
   * { v, mode, title, grading, questionIds, choiceOrders: { id: [원래 인덱스…] },
   *   answers: { id: 값 }, checked: { id: true }, index }
   * - 객관식 answers 값은 원래 보기 인덱스. choiceOrders는 화면 표시용.
   * - checked: 즉시 피드백 모드에서 이미 제출(기록 반영)한 문제.
   * - timer: 문제별 제한 시간(초, 0이면 끔). 시작할 때 설정값을 복사한다.
   *   timeLeft: { id: 남은 초 } (문제를 벗어나면 멈추고, 돌아오면 남은 시간부터), timedOut: { id: true } (시간 초과 → 오답)
   * - 단원별 풀기만: unit(단원 코드), startIndex(이어서 풀기로 시작한 위치, 처음부터면 0)
   *   → 이어서 풀어도 단원 전체 문제를 담아 앞 문제로 돌아갈 수 있다.
   *     시작 위치 앞의 문제 중 답하지 않은 것은 채점에서 뺀다(isSkipped).
   */
  function makeSession({ mode, title, grading, ids, shuffleChoices, unit, startIndex = 0 }) {
    const choiceOrders = {};
    for (const id of ids) {
      const q = state.qMap.get(id);
      if (q.type === 'mcq') {
        const order = range(q.choices.length);
        choiceOrders[id] = shuffleChoices ? shuffle(order) : order;
      }
    }
    return {
      v: 1,
      mode,
      title,
      grading,
      questionIds: ids.slice(),
      choiceOrders,
      answers: {},
      checked: {},
      index: startIndex,
      createdAt: new Date().toISOString(),
      timer: state.settings.timerOn ? state.settings.timerSeconds : 0,
      timeLeft: {},
      timedOut: {},
      ...(unit ? { unit, startIndex } : {}),
    };
  }

  /** 임시저장을 현재 데이터 기준으로 정리. 사라진 문제는 빼고, 보기 수가 바뀐 문제는 다시 섞고 답을 지운다. */
  function sanitizeSession(s) {
    if (!isObj(s) || !Array.isArray(s.questionIds)) return null;
    const seen = new Set();
    const ids = s.questionIds.filter((id) => {
      if (typeof id !== 'string' || !state.qMap.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    if (!ids.length) return null;

    const orders = isObj(s.choiceOrders) ? s.choiceOrders : {};
    const answers = isObj(s.answers) ? s.answers : {};
    const checked = isObj(s.checked) ? s.checked : {};
    const out = {
      v: 1,
      mode: typeof s.mode === 'string' ? s.mode : 'mock',
      title: typeof s.title === 'string' ? s.title : '모의고사',
      grading: s.grading === 'instant' ? 'instant' : 'batch',
      questionIds: ids,
      choiceOrders: {},
      answers: {},
      checked: {},
      index: 0,
      createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
      timer: TIMER_OPTIONS.includes(s.timer) ? s.timer : 0,
      timeLeft: {},
      timedOut: {},
    };
    const timeLeft = isObj(s.timeLeft) ? s.timeLeft : {};
    const timedOut = isObj(s.timedOut) ? s.timedOut : {};

    for (const id of ids) {
      const q = state.qMap.get(id);
      let a = answers[id];
      if (q.type === 'mcq') {
        const n = q.choices.length;
        if (isPermutation(orders[id], n)) {
          out.choiceOrders[id] = orders[id].slice();
          if (!(Number.isInteger(a) && a >= 0 && a < n)) a = undefined;
        } else {
          out.choiceOrders[id] = shuffle(range(n));
          a = undefined;
        }
      } else if (q.type === 'ox') {
        if (typeof a !== 'boolean') a = undefined;
      } else if (typeof a !== 'string') {
        a = undefined;
      }
      if (a !== undefined) out.answers[id] = a;
      if (out.timer && timedOut[id] === true) {
        out.timedOut[id] = true;
        if (out.grading === 'instant') out.checked[id] = true;
      } else if (checked[id] === true && a !== undefined) out.checked[id] = true;
      const left = timeLeft[id];
      if (out.timer && typeof left === 'number' && left >= 0 && left <= out.timer) out.timeLeft[id] = left;
    }

    // 현재 위치는 '보던 문제'를 기준으로 맞춘다.
    const oldIndex = Number.isInteger(s.index) ? s.index : 0;
    const currentId = s.questionIds[oldIndex];
    const found = ids.indexOf(currentId);
    out.index = found >= 0 ? found : clamp(oldIndex, 0, ids.length - 1);
    return out;
  }

  function loadDraft() {
    const raw = readJSON(draftKey());
    if (raw == null) return null;
    const s = sanitizeSession(raw);
    if (!s) clearDraft();
    return s;
  }

  function clearDraft() {
    try {
      localStorage.removeItem(draftKey());
    } catch {
      /* 무시 */
    }
  }

  function persist() {
    const s = state.session;
    if (!s) return;
    if (s.mode === 'mock') writeJSON(draftKey(), s);
    else if (s.mode === 'unit') saveUnitPosition();
  }

  // ---- 단원별 풀기: 이어서 풀 위치 (문제 ID 하나만 저장, 답은 저장하지 않음) ----
  function loadUnitProgress() {
    const raw = readJSON(UNIT_PROGRESS_KEY);
    return isObj(raw) ? raw : {};
  }

  function setUnitResume(code, questionId) {
    const all = loadUnitProgress();
    if (questionId) all[code] = { questionId, updatedAt: new Date().toISOString() };
    else delete all[code];
    writeJSON(UNIT_PROGRESS_KEY, all);
  }

  /** 이어서 풀 문제의 단원 내 인덱스. 없거나, 데이터에서 사라졌거나, 첫 문제면 null. */
  function getUnitResumeIndex(code) {
    const p = loadUnitProgress()[code];
    if (!isObj(p) || typeof p.questionId !== 'string') return null;
    const i = (state.qByUnit.get(code) || []).findIndex((q) => q.id === p.questionId);
    return i > 0 ? i : null;
  }

  /** 지금 보고 있는 문제를 저장. 즉시 피드백에서 이미 제출한 문제면 다음 문제를 저장(마지막이면 삭제). */
  function saveUnitPosition() {
    const s = state.session;
    const id = s.questionIds[s.index];
    const done = (s.grading === 'instant' && s.checked[id]) || isTimedOut(s, id);
    setUnitResume(s.unit, done ? s.questionIds[s.index + 1] || null : id);
  }

  /** 채점하고 끝낼 때: 마지막으로 답한 문제의 다음 문제를 저장(끝까지 풀었으면 삭제). 답한 문제가 없으면 현재 위치 유지. */
  function saveUnitPositionOnFinish(s) {
    let last = -1;
    s.questionIds.forEach((id, i) => {
      if (isTimedOut(s, id) || isAnswered(state.qMap.get(id), s.answers[id])) last = i;
    });
    if (last >= 0) setUnitResume(s.unit, s.questionIds[last + 1] || null);
  }

  function startUnit(unit, fromIndex) {
    const qs = state.qByUnit.get(unit.code) || [];
    startSession(
      makeSession({
        mode: 'unit',
        unit: unit.code,
        title: unit.name,
        grading: state.unitGrading,
        ids: qs.map((q) => q.id),
        shuffleChoices: false,
        startIndex: clamp(fromIndex, 0, Math.max(qs.length - 1, 0)),
      }),
    );
  }

  /** 이어서 풀기로 시작한 세션에서, 시작 위치 앞의 문제 중 답하지 않은(시간 초과도 아닌) 문제(채점에서 제외) */
  function isSkipped(s, i) {
    const id = s.questionIds[i];
    return i < (s.startIndex || 0) && !isTimedOut(s, id) && !isAnswered(state.qMap.get(id), s.answers[id]);
  }

  function isTimedOut(s, id) {
    return !!(s.timedOut && s.timedOut[id]);
  }

  /** 세션 안에서의 정답 여부: 시간 초과면 답과 관계없이 오답 */
  function isCorrectIn(s, id) {
    return !isTimedOut(s, id) && grade(state.qMap.get(id), s.answers[id]);
  }

  function startSession(session) {
    state.session = session;
    // 단원별 풀기는 시작만 하고 바로 나가도 예전 위치가 지워지지 않게, 첫 이동/제출 때부터 저장한다.
    if (session.mode !== 'unit') persist();
    go('#/quiz');
  }

  function mockPool(f) {
    return [...state.qMap.values()].filter((q) => f.units.has(q.unit) && f.types.has(q.type));
  }

  /** 우선 출제면 '안 푼 문제 + 틀린 적 있는 문제'를 앞에, 나머지를 뒤에(각각 무작위) 둔 순서 */
  function priorityOrder(qs, priority) {
    if (!priority) return shuffle(qs.slice());
    const first = [];
    const rest = [];
    for (const q of qs) (!state.records[q.id] || everWrong(q.id) ? first : rest).push(q);
    return [...shuffle(first), ...shuffle(rest)];
  }

  /**
   * 실전 모의고사 출제: 단원별 문항 수(examPlan.units)와 유형별 문항 수(examPlan.types)를 함께 맞춘다.
   * ① 단원마다 (우선순위 순서로) 할당량만큼 뽑아 유형 구성을 정하고
   * ② 유형 합계가 목표와 다르면, 단원 안에서 유형을 바꾸는 교환(필요하면 여러 단원을 거치는 경로)으로 맞춘다.
   * 단원 문제가 모자라거나 유형을 맞출 수 없으면 가능한 만큼 출제하고 notices로 알린다.
   */
  function planExam(priority) {
    const notices = [];
    const rows = [];
    for (const [code, quota] of examPlan.units) {
      const unit = state.unitMap.get(code);
      const qs = state.qByUnit.get(code) || [];
      if (!unit || !qs.length) {
        notices.push(`${unit ? unit.name : code} 단원 문제가 없어 ${quota}문항을 출제하지 못했습니다.`);
        continue;
      }
      const ordered = priorityOrder(qs, priority);
      const pools = {};
      for (const t of TYPES) pools[t] = ordered.filter((q) => q.type === t);
      const take = Math.min(quota, qs.length);
      if (take < quota) notices.push(`${unit.name} 단원 문제가 ${qs.length}개뿐이라 ${take}문항만 출제합니다.`);
      const x = {};
      for (const t of TYPES) x[t] = 0;
      for (const q of ordered.slice(0, take)) x[q.type] += 1;
      rows.push({ unit, pools, x });
    }

    const sum = (t) => rows.reduce((a, r) => a + r.x[t], 0);
    const target = examPlan.types;
    // 유형 a의 문제 하나를 같은 단원의 유형 c로 바꿀 수 있는 단원 찾기
    const canMove = (r, a, c) => r.x[a] > 0 && r.x[c] < r.pools[c].length;
    for (let guard = 0; guard < 500; guard++) {
      const over = TYPES.filter((t) => sum(t) > target[t]);
      const under = new Set(TYPES.filter((t) => sum(t) < target[t]));
      if (!over.length || !under.size) break;
      // 넘치는 유형에서 모자란 유형까지의 교환 경로를 BFS로 찾는다 (단원 순서는 무작위)
      const order = shuffle(rows.slice());
      const prev = new Map(over.map((t) => [t, null]));
      const queue = over.slice();
      let end = null;
      while (queue.length && !end) {
        const a = queue.shift();
        for (const c of TYPES) {
          if (prev.has(c)) continue;
          const r = order.find((row) => canMove(row, a, c));
          if (!r) continue;
          prev.set(c, { from: a, row: r });
          if (under.has(c)) {
            end = c;
            break;
          }
          queue.push(c);
        }
      }
      if (!end) break;
      for (let c = end; prev.get(c); c = prev.get(c).from) {
        const { from, row } = prev.get(c);
        row.x[from] -= 1;
        row.x[c] += 1;
      }
    }
    const off = TYPES.filter((t) => sum(t) !== target[t]);
    if (off.length) {
      notices.push(`유형별 문항 수를 정확히 맞추지 못했습니다 (${TYPES.map((t) => `${TYPE_LABEL[t]} ${sum(t)}`).join(' · ')}).`);
    }
    const ids = [];
    for (const r of rows) for (const t of TYPES) ids.push(...r.pools[t].slice(0, r.x[t]).map((q) => q.id));
    return { ids, notices };
  }

  function buildMock(f) {
    const pool = mockPool(f);
    const n = Math.min(f.count, pool.length);
    let picked;
    if (f.priority) {
      // 1순위: 안 푼 문제 + 한 번이라도 틀린 문제, 모자라면 나머지에서 채운다.
      const first = [];
      const rest = [];
      for (const q of pool) (!state.records[q.id] || everWrong(q.id) ? first : rest).push(q.id);
      picked = [...shuffle(first), ...shuffle(rest)].slice(0, n);
    } else {
      picked = shuffle(pool.map((q) => q.id)).slice(0, n);
    }
    return makeSession({ mode: 'mock', title: '모의고사', grading: f.grading, ids: shuffle(picked), shuffleChoices: true });
  }

  function buildExam(f) {
    const { ids, notices } = planExam(f.priority);
    const session = ids.length
      ? makeSession({ mode: 'mock', title: examPlan.title, grading: f.grading, ids: shuffle(ids), shuffleChoices: true })
      : null;
    return { session, notices };
  }

  function finishSession() {
    const s = state.session;
    const items = [];
    s.questionIds.forEach((id, i) => {
      const q = state.qMap.get(id);
      if (!q || isSkipped(s, i)) return; // 이어서 풀기 시작 위치 앞의 안 푼 문제는 채점하지 않음
      const answer = s.answers[id];
      const correct = isCorrectIn(s, id);
      if (!s.checked[id]) updateRecord(id, correct); // 즉시 피드백에서 제출한 문제는 이미 반영됨
      items.push({ id, answer, correct, no: i + 1, ...(isTimedOut(s, id) ? { timedOut: true } : {}) });
    });
    saveRecords();
    state.result = { title: s.title, items, choiceOrders: s.choiceOrders };
    state.resultFilter = 'all';
    if (s.mode === 'mock') clearDraft();
    if (s.mode === 'unit') saveUnitPositionOnFinish(s);
    state.session = null;
    go('#/result');
  }

  function confirmFinish() {
    const s = state.session;
    const unanswered = s.questionIds.filter(
      (id, i) => !isSkipped(s, i) && !isTimedOut(s, id) && !isAnswered(state.qMap.get(id), s.answers[id]),
    ).length;
    let msg = null;
    if (unanswered > 0) msg = `아직 답하지 않은 문제가 ${unanswered}개 있습니다.\n미응답 문제는 오답으로 처리됩니다. 채점할까요?`;
    else if (s.grading === 'batch') msg = '제출하고 채점할까요?';
    stopTimer(); // 확인 창이 떠 있는 동안에는 시간이 흐르지 않게
    if (msg && !confirm(msg)) {
      rerender();
      return;
    }
    finishSession();
  }

  function exitQuiz() {
    const s = state.session;
    if (s.mode === 'mock') {
      persist();
      state.session = null;
      toast('진행 상황을 저장했습니다. 나중에 이어서 풀 수 있어요.');
      go('#/');
      return;
    }
    let msg =
      s.grading === 'instant'
        ? '풀이를 그만둘까요?\n지금까지 제출한 문제의 기록은 저장되어 있습니다.'
        : '풀이를 그만둘까요?\n일괄 채점 모드라 지금까지 고른 답은 저장되지 않습니다.';
    if (s.mode === 'unit') msg += '\n다음에 단원별 풀기에서 이어서 풀 수 있습니다.';
    stopTimer();
    if (!confirm(msg)) {
      rerender();
      return;
    }
    state.session = null;
    go('#/');
  }

  function goToQuestion(i) {
    const s = state.session;
    s.index = clamp(i, 0, s.questionIds.length - 1);
    persist();
    render();
    window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------------------
  // 라우팅
  // ---------------------------------------------------------------------------
  const ROUTES = {
    '/': viewHome,
    '/select': viewSelect,
    '/units': viewUnits,
    '/mock': viewMock,
    '/wrong': viewWrong,
    '/unsolved': viewUnsolved,
    '/favorites': viewFavorites,
    '/quiz': viewQuiz,
    '/result': viewResult,
    '/data': viewData,
  };

  function go(hash) {
    if (location.hash === hash) {
      render();
      window.scrollTo(0, 0);
    } else {
      location.hash = hash;
    }
  }

  function render() {
    stopTimer();
    const route = location.hash.replace(/^#/, '') || '/';
    // 시험을 아직 고르지 않았으면 어느 화면이든 시험 선택 화면
    const view = (state.track ? ROUTES[route] || viewHome : viewSelect)();
    if (view) app.replaceChildren(view);
  }

  /** 같은 화면을 다시 그리되 스크롤 위치는 유지 */
  function rerender() {
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  }

  // ---------------------------------------------------------------------------
  // 공통 컴포넌트
  // ---------------------------------------------------------------------------
  function topbar(title, onBack, showTrack = true) {
    const t = showTrack && trackInfo(state.track);
    return h(
      'header',
      { class: 'topbar' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': '뒤로', onclick: onBack }, '‹'),
      h('h1', { class: 'topbar-title' }, title),
      t ? h('span', { class: 'track-pill' }, t.name) : null,
    );
  }

  function section(title, ...children) {
    return h('section', { class: 'card' }, h('h2', { class: 'section-title' }, title), ...children);
  }

  function progressBar(ratio, cls = '') {
    return h(
      'div',
      { class: `bar ${cls}` },
      h('div', { class: 'bar-fill', style: `width:${Math.round(clamp(ratio, 0, 1) * 100)}%` }),
    );
  }

  function segmented(name, options, current, onChange) {
    return h(
      'div',
      { class: 'seg', role: 'radiogroup' },
      options.map((o) => {
        const on = String(o.value) === String(current);
        return h(
          'label',
          { class: `seg-item${on ? ' on' : ''}` },
          h('input', { type: 'radio', name, value: String(o.value), checked: on, onchange: () => onChange(o.value) }),
          h('span', null, o.label),
        );
      }),
    );
  }

  function chip(label, checked, onChange) {
    return h(
      'label',
      { class: `chip${checked ? ' on' : ''}` },
      h('input', { type: 'checkbox', checked, onchange: (e) => onChange(e.target.checked) }),
      h('span', null, label),
    );
  }

  function gradingPicker(name, current, onChange) {
    return [
      segmented(name, GRADING_OPTIONS, current, onChange),
      h('p', { class: 'hint' }, GRADING_HINT[current]),
    ];
  }

  function loadErrorNotice() {
    if (!state.loadErrors.length) return null;
    return h(
      'section',
      { class: 'notice' },
      h('strong', null, '일부 데이터를 불러오지 못했습니다'),
      h('ul', null, state.loadErrors.map((m) => h('li', null, m))),
    );
  }

  function draftBanner(draft, onNew) {
    const answered = Object.keys(draft.answers).length;
    const grading = GRADING_OPTIONS.find((o) => o.value === draft.grading)?.label;
    return h(
      'section',
      { class: 'card banner' },
      h('p', { class: 'banner-title' }, '풀던 모의고사가 있어요'),
      h(
        'p',
        { class: 'muted' },
        `${draft.questionIds.length}문항 중 ${answered}문항 응답 · ${draft.index + 1}번 문제에서 멈춤 · ${grading}`,
      ),
      h(
        'div',
        { class: 'btn-row' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            onclick: () => {
              state.session = draft;
              go('#/quiz');
            },
          },
          '이어서 풀기',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn',
            onclick: () => {
              if (!confirm('풀던 모의고사를 삭제하고 새로 시작할까요?')) return;
              clearDraft();
              onNew();
            },
          },
          '새로 시작',
        ),
      ),
    );
  }

  function answerInfo(q, answer, order, timedOut = false) {
    return h(
      'dl',
      { class: 'answer-info' },
      h('dt', null, '내 답'),
      h('dd', null, fmtAnswer(q, answer, order) + (timedOut ? ' · ⏰ 시간 초과' : '')),
      h('dt', null, '정답'),
      h('dd', null, fmtCorrect(q, order)),
      h('dt', null, '해설'),
      h('dd', { class: 'pre' }, q.explanation || '(해설 없음)'),
      h('dt', null, '단원'),
      h('dd', null, unitName(q.unit)),
    );
  }

  /** 별표 버튼: 누르면 바로 저장하고 버튼 모양만 바꾼다(다시 그리지 않음 → 단답형 입력 포커스 유지). onChange가 있으면 이어서 호출. */
  function starButton(id, onChange) {
    const paint = (btn, on) => {
      btn.textContent = on ? '★' : '☆';
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', on ? '즐겨찾기 해제' : '즐겨찾기 추가');
    };
    const btn = h('button', {
      type: 'button',
      class: 'star',
      onclick: () => {
        const on = toggleFav(id);
        paint(btn, on);
        toast(on ? '즐겨찾기에 추가했어요' : '즐겨찾기에서 뺐어요');
        if (onChange) onChange(on);
      },
    });
    paint(btn, isFav(id));
    return btn;
  }

  function tags(q) {
    return h(
      'div',
      { class: 'tags' },
      h('span', { class: 'tag' }, unitName(q.unit)),
      h('span', { class: 'tag tag-type' }, TYPE_LABEL[q.type]),
      starButton(q.id),
    );
  }

  // ---------------------------------------------------------------------------
  // 화면: 홈
  // ---------------------------------------------------------------------------
  function timerSettingCard() {
    const set = state.settings;
    return h(
      'section',
      { class: 'card timer-setting' },
      h(
        'label',
        { class: 'switch-row' },
        h(
          'span',
          { class: 'switch-text' },
          h('span', { class: 'switch-title' }, '⏱ 문제별 타이머'),
          h('span', { class: 'switch-desc' }, set.timerOn ? `문제마다 ${set.timerSeconds}초 · 시간이 다 되면 오답` : '꺼짐 · 시간 제한 없이 풉니다'),
        ),
        h('input', {
          type: 'checkbox',
          class: 'switch',
          role: 'switch',
          checked: set.timerOn,
          'aria-checked': String(set.timerOn),
          onchange: (e) => {
            set.timerOn = e.target.checked;
            saveSettings();
            rerender();
          },
        }),
      ),
      set.timerOn
        ? segmented('timer-seconds', TIMER_OPTIONS.map((t) => ({ value: t, label: `${t}초` })), set.timerSeconds, (v) => {
            set.timerSeconds = Number(v);
            saveSettings();
            rerender();
          })
        : null,
    );
  }

  function viewHome() {
    const st = statsFor([...state.qMap.values()]);
    const draft = loadDraft();
    const stat = (label, value) =>
      h('div', { class: 'stat' }, h('div', { class: 'stat-value' }, String(value)), h('div', { class: 'stat-label' }, label));
    const menu = (icon, title, desc, hash) =>
      h(
        'button',
        { type: 'button', class: 'card menu-item', onclick: () => go(hash) },
        h('span', { class: 'menu-icon', 'aria-hidden': 'true' }, icon),
        h('span', { class: 'menu-body' }, h('span', { class: 'menu-title' }, title), h('span', { class: 'menu-desc' }, desc)),
        h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'),
      );

    return h(
      'div',
      { class: 'view' },
      h(
        'header',
        { class: 'hero' },
        h(
          'button',
          { type: 'button', class: 'track-switch', 'aria-label': `시험 바꾸기 (지금: ${trackInfo(state.track).name})`, onclick: () => go('#/select') },
          h('span', { 'aria-hidden': 'true' }, trackInfo(state.track).icon),
          trackInfo(state.track).name,
          h('span', { class: 'track-change' }, '변경 ›'),
        ),
        h('h1', null, '범농협 교육과정 문제 풀이'),
        h('p', { class: 'muted' }, '단원별 연습 · 모의고사 · 오답 복습'),
      ),
      loadErrorNotice(),
      draft ? draftBanner(draft, () => go('#/mock')) : null,
      h(
        'section',
        { class: 'card stats' },
        stat(`${trackInfo(state.track).name} 문제`, st.total),
        stat('푼 문제', st.solved),
        stat('정답률', fmtRate(st.rate)),
        stat('오답 문제', st.wrong),
      ),
      timerSettingCard(),
      h(
        'nav',
        { class: 'menu' },
        menu('📘', '단원별 풀기', '단원을 골라 순서대로 풀기', '#/units'),
        menu('📝', '모의고사', examPlan ? `실전 ${examTotal}문항 · 자유 설정` : '조건을 정해 무작위로 출제', '#/mock'),
        menu('📋', '안 푼 문제 풀기', `아직 풀지 않은 문제 ${st.total - st.solved}개`, '#/unsolved'),
        menu('🔁', '오답 다시 풀기', `한 번이라도 틀린 문제 ${st.wrong}개`, '#/wrong'),
        menu('⭐', '즐겨찾기 풀기', `별표한 문제 ${favoriteQuestions().length}개`, '#/favorites'),
        menu('💾', '기록 관리', '내보내기 · 가져오기 · 초기화', '#/data'),
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // 화면: 시험 선택 (첫 진입, 홈의 '변경')
  // ---------------------------------------------------------------------------
  function viewSelect() {
    const card = (t) => {
      const units = state.all.units.filter((u) => u.track === t.code);
      const total = trackQuestionCount(t.code);
      const ready = total > 0;
      const current = t.code === state.track;
      let solved = 0;
      for (const u of units) for (const q of state.all.qByUnit.get(u.code) || []) if (state.records[q.id]) solved++;
      return h(
        'button',
        {
          type: 'button',
          class: `card track-card${ready ? '' : ' off'}${current ? ' current' : ''}`,
          'aria-disabled': ready ? null : 'true',
          onclick: () => (ready ? selectTrack(t.code) : toast(`${t.name} 문제는 아직 준비 중입니다.`)),
        },
        h('span', { class: 'track-icon', 'aria-hidden': 'true' }, t.icon),
        h(
          'span',
          { class: 'menu-body' },
          h('span', { class: 'menu-title' }, t.name),
          h('span', { class: 'menu-desc' }, ready ? `${units.length}개 단원 · 문제 ${total} · 푼 문제 ${solved}` : '문제 준비 중'),
        ),
        ready
          ? current
            ? h('span', { class: 'track-badge on' }, '선택됨')
            : h('span', { class: 'chev', 'aria-hidden': 'true' }, '›')
          : h('span', { class: 'track-badge' }, '준비 중'),
      );
    };
    const list = [];
    let group = null;
    for (const t of siteTracks) {
      if (t.group && t.group !== group) list.push(h('p', { class: 'track-group' }, t.group));
      group = t.group || null;
      list.push(card(t));
    }
    return h(
      'div',
      { class: 'view' },
      state.track
        ? topbar('시험 선택', () => go('#/'), false)
        : h('header', { class: 'hero' }, h('h1', null, '범농협 교육과정 문제 풀이'), h('p', { class: 'muted' }, '어떤 시험을 준비하나요?')),
      state.track ? h('p', { class: 'hint hint-top' }, '어떤 시험을 준비하나요?') : null,
      loadErrorNotice(),
      h('div', { class: 'track-list' }, list),
      h('p', { class: 'hint center' }, '선택은 이 기기에 저장되어 다음부터는 바로 홈으로 들어갑니다. 홈 맨 위에서 언제든 바꿀 수 있어요.'),
    );
  }

  // ---------------------------------------------------------------------------
  // 화면: 단원별 풀기
  // ---------------------------------------------------------------------------
  function viewUnits() {
    return h(
      'div',
      { class: 'view' },
      topbar('단원별 풀기', () => go('#/')),
      section(
        '채점 방식',
        gradingPicker('unit-grading', state.unitGrading, (v) => {
          state.unitGrading = v;
          rerender();
        }),
      ),
      h(
        'div',
        { class: 'unit-list' },
        state.units.map((u) => {
          const qs = state.qByUnit.get(u.code) || [];
          const st = statsFor(qs);
          const info = [
            h('span', { class: 'unit-name' }, u.name),
            h('span', { class: 'unit-meta' }, `문제 ${st.total} · 푼 문제 ${st.solved} · 정답률 ${fmtRate(st.rate)}`),
            progressBar(st.total ? st.solved / st.total : 0),
          ];
          const resumeIdx = getUnitResumeIndex(u.code);
          if (resumeIdx == null) {
            return h(
              'button',
              { type: 'button', class: 'card unit-card', disabled: qs.length === 0, onclick: () => startUnit(u, 0) },
              info,
            );
          }
          return h(
            'div',
            { class: 'card unit-card' },
            info,
            h('span', { class: 'resume-note' }, `지난번에 ${resumeIdx + 1}번 문제에서 멈췄어요`),
            h(
              'div',
              { class: 'btn-row' },
              h('button', { type: 'button', class: 'btn btn-primary', onclick: () => startUnit(u, resumeIdx) }, `${resumeIdx + 1}번부터 이어서`),
              h('button', { type: 'button', class: 'btn', onclick: () => startUnit(u, 0) }, '처음부터'),
            ),
          );
        }),
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // 화면: 모의고사 설정
  // ---------------------------------------------------------------------------
  function viewMock() {
    const f = state.mockForm;
    const draft = loadDraft();
    const exam = f.preset === 'exam' && examPlan !== null;
    const presetPicker = !examPlan ? null : section(
      '출제 방식',
      segmented(
        'mock-preset',
        [
          { value: 'custom', label: '자유 설정' },
          { value: 'exam', label: `실전 ${examTotal}문항` },
        ],
        f.preset,
        (v) => {
          f.preset = v;
          rerender();
        },
      ),
      h('p', { class: 'hint' }, exam ? '실제 시험과 같은 단원별·유형별 문항 수로 무작위 출제합니다.' : '단원, 문항 수, 유형을 직접 고릅니다.'),
    );
    const priorityAndGrading = [
      section(
        '출제 옵션',
        h(
          'div',
          { class: 'chips' },
          chip('안 푼 문제와 틀린 문제 우선 출제', f.priority, (v) => {
            f.priority = v;
            rerender();
          }),
        ),
        h(
          'p',
          { class: 'hint' },
          exam
            ? '단원별 문항 수 안에서, 아직 안 푼 문제와 한 번이라도 틀린 문제를 먼저 뽑습니다.'
            : '아직 안 푼 문제와 한 번이라도 틀린 문제를 먼저 뽑고, 모자라면 나머지에서 채웁니다.',
        ),
      ),
      section(
        '채점 방식',
        gradingPicker('mock-grading', f.grading, (v) => {
          f.grading = v;
          rerender();
        }),
      ),
    ];

    if (exam) {
      const short = examPlan.units.filter(([code, n]) => (state.qByUnit.get(code) || []).length < n);
      return h(
        'div',
        { class: 'view' },
        topbar('모의고사', () => go('#/')),
        draft ? draftBanner(draft, rerender) : null,
        presetPicker,
        section(
          `출제 구성 · 총 ${examTotal}문항`,
          h(
            'p',
            { class: 'exam-types' },
            TYPES.map((t) => `${TYPE_LABEL[t]} ${examPlan.types[t]}`).join(' · '),
          ),
          h(
            'ol',
            { class: 'exam-plan' },
            examPlan.units.map(([code, n]) => {
              const u = state.unitMap.get(code);
              const have = (state.qByUnit.get(code) || []).length;
              return h(
                'li',
                { class: have < n ? 'warn' : '' },
                h('span', { class: 'exam-unit' }, u ? u.name : code),
                h('span', { class: 'exam-count' }, `${n}문항`),
              );
            }),
          ),
        ),
        ...priorityAndGrading,
        short.length
          ? h('p', { class: 'summary warn' }, '문제가 모자란 단원이 있어 일부만 출제됩니다.')
          : h('p', { class: 'summary' }, `단원별·유형별 구성에 맞춰 ${examTotal}문항을 무작위로 출제합니다.`),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary btn-block btn-lg',
            onclick: () => {
              if (loadDraft() && !confirm('풀던 모의고사가 삭제됩니다. 새로 시작할까요?')) return;
              const { session, notices } = buildExam(f);
              if (!session) {
                toast('출제할 문제가 없습니다.');
                return;
              }
              startSession(session);
              if (notices.length) toast(notices.join('\n'));
            },
          },
          `실전 모의고사 시작 (${examTotal}문항)`,
        ),
      );
    }

    const pool = mockPool(f);
    const n = Math.min(f.count, pool.length);
    const allSelected = state.units.length > 0 && state.units.every((u) => f.units.has(u.code));

    let summary;
    if (pool.length === 0) summary = '조건에 맞는 문제가 없습니다. 단원과 유형을 확인하세요.';
    else if (pool.length < f.count) summary = `조건에 맞는 문제가 ${pool.length}개뿐이라 ${n}문항만 출제합니다.`;
    else summary = `조건에 맞는 문제 ${pool.length}개 중 ${n}문항을 무작위로 출제합니다.`;

    return h(
      'div',
      { class: 'view' },
      topbar('모의고사', () => go('#/')),
      draft ? draftBanner(draft, rerender) : null,
      presetPicker,
      section(
        '단원',
        h(
          'div',
          { class: 'chips' },
          chip('전체', allSelected, (v) => {
            f.units = new Set(v ? state.units.map((u) => u.code) : []);
            rerender();
          }),
          state.units.map((u) =>
            chip(u.name, f.units.has(u.code), (v) => {
              if (v) f.units.add(u.code);
              else f.units.delete(u.code);
              rerender();
            }),
          ),
        ),
      ),
      section(
        '문항 수',
        segmented('mock-count', COUNT_OPTIONS.map((c) => ({ value: c, label: `${c}문항` })), f.count, (v) => {
          f.count = Number(v);
          rerender();
        }),
      ),
      section(
        '유형',
        h(
          'div',
          { class: 'chips' },
          TYPES.map((t) =>
            chip(TYPE_LABEL[t], f.types.has(t), (v) => {
              if (v) f.types.add(t);
              else f.types.delete(t);
              rerender();
            }),
          ),
        ),
      ),
      ...priorityAndGrading,
      h('p', { class: `summary${pool.length < f.count ? ' warn' : ''}` }, summary),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-primary btn-block btn-lg',
          disabled: n === 0,
          onclick: () => {
            if (loadDraft() && !confirm('풀던 모의고사가 삭제됩니다. 새로 시작할까요?')) return;
            startSession(buildMock(f));
          },
        },
        '모의고사 시작',
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // 화면: 오답 다시 풀기
  // ---------------------------------------------------------------------------
  function viewFavorites() {
    const favQs = favoriteQuestions();
    const children = [topbar('즐겨찾기 풀기', () => go('#/'))];

    if (!favQs.length) {
      children.push(
        h(
          'section',
          { class: 'card empty' },
          h('p', null, '아직 즐겨찾기한 문제가 없습니다.'),
          h('p', { class: 'muted' }, '문제를 풀 때 오른쪽 위의 ☆를 누르면 여기에 모입니다.'),
        ),
      );
      return h('div', { class: 'view' }, children);
    }

    children.push(
      section(
        `즐겨찾기한 문제 ${favQs.length}개`,
        h(
          'ul',
          { class: 'count-list' },
          state.units.map((u) => {
            const c = favQs.filter((q) => q.unit === u.code).length;
            return c ? h('li', null, h('span', null, u.name), h('span', { class: 'muted' }, `${c}개`)) : null;
          }),
        ),
      ),
      section(
        '채점 방식',
        gradingPicker('fav-grading', state.favGrading, (v) => {
          state.favGrading = v;
          rerender();
        }),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-primary btn-block btn-lg',
          onclick: () =>
            startSession(
              makeSession({
                mode: 'favorites',
                title: '즐겨찾기 풀기',
                grading: state.favGrading,
                ids: favQs.map((q) => q.id),
                shuffleChoices: false,
              }),
            ),
        },
        `${favQs.length}문제 풀기`,
      ),
      section(
        '즐겨찾기 목록',
        h('p', { class: 'hint' }, '★를 누르면 목록에서 빠집니다.'),
        h(
          'ul',
          { class: 'fav-list' },
          favQs.map((q) =>
            h(
              'li',
              { class: 'fav-item' },
              h(
                'div',
                { class: 'fav-body' },
                h('span', { class: 'tag' }, `${unitName(q.unit)} · ${TYPE_LABEL[q.type]}`),
                h('p', { class: 'fav-q' }, q.question),
              ),
              starButton(q.id, () => rerender()),
            ),
          ),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-danger btn-block',
            onclick: () => {
              if (!confirm(`즐겨찾기 ${favQs.length}개를 모두 해제할까요?`)) return;
              state.favorites = {};
              saveFavorites();
              toast('즐겨찾기를 모두 해제했습니다.');
              rerender();
            },
          },
          '모두 해제',
        ),
      ),
    );
    return h('div', { class: 'view' }, children);
  }

  // 오답 다시 풀기 / 안 푼 문제 풀기: 같은 화면 구조(단원 칩 → 문제 번호로 고르기 → 채점 방식 → 시작)
  const PICK_LISTS = {
    wrong: {
      title: '오답 다시 풀기',
      filter: (q) => everWrong(q.id),
      empty: ['아직 틀린 문제가 없습니다.', '문제를 풀다 틀리면 여기에 모입니다.'],
      heading: (n) => `틀린 적이 있는 문제 ${n}개`,
      hint: '한 번이라도 틀린 문제는 다시 맞혀도 이 목록에 남습니다.',
      meta: (q) => {
        const r = state.records[q.id];
        return `${TYPE_LABEL[q.type]} · 틀린 횟수 ${r.wrongCount}회 · 최근 ${r.lastResult ? '정답' : '오답'}`;
      },
    },
    unsolved: {
      title: '안 푼 문제 풀기',
      filter: (q) => !state.records[q.id],
      empty: ['안 푼 문제가 없습니다. 🎉', '모든 문제를 한 번 이상 풀었습니다.'],
      heading: (n) => `아직 풀지 않은 문제 ${n}개`,
      hint: '채점된 문제는 이 목록에서 빠집니다. 미응답으로 채점된 문제도 푼 문제(오답)로 기록됩니다.',
      meta: (q) => TYPE_LABEL[q.type],
    },
  };

  function viewWrong() {
    return viewPickList('wrong');
  }

  function viewUnsolved() {
    return viewPickList('unsolved');
  }

  function viewPickList(kind) {
    const cfg = PICK_LISTS[kind];
    const sel = state.picks[kind];
    const wrongQs = [...state.qMap.values()].filter(cfg.filter);
    const children = [topbar(cfg.title, () => go('#/'))];

    if (!wrongQs.length) {
      children.push(
        h('section', { class: 'card empty' }, h('p', null, cfg.empty[0]), h('p', { class: 'muted' }, cfg.empty[1])),
      );
      return h('div', { class: 'view' }, children);
    }

    // 해당 문제가 있는 단원만 고를 수 있게 보여준다. 기본은 전체 선택.
    const unitsWithWrong = state.units
      .map((u) => ({ unit: u, count: wrongQs.filter((q) => q.unit === u.code).length }))
      .filter((x) => x.count > 0);
    const excluded = sel.excluded;
    const excludedQs = sel.excludedQs;
    const inUnits = wrongQs.filter((q) => !excluded.has(q.unit)); // 선택한 단원의 오답
    const selectedQs = inUnits.filter((q) => !excludedQs.has(q.id)); // 그중 체크된 문제
    const allSelected = unitsWithWrong.every((x) => !excluded.has(x.unit.code));

    // 문제 번호 = 단원 안에서의 순서(단원별 풀기 화면의 번호와 같음)
    const numberOf = (q) => (state.qByUnit.get(q.unit) || []).indexOf(q) + 1;

    const pickGroups = unitsWithWrong
      .filter((x) => !excluded.has(x.unit.code))
      .map(({ unit }) => {
        const qs = inUnits.filter((q) => q.unit === unit.code);
        const allOn = qs.every((q) => !excludedQs.has(q.id));
        return h(
          'div',
          { class: 'pick-group' },
          h(
            'div',
            { class: 'pick-head' },
            h('span', { class: 'pick-unit' }, unit.name),
            h(
              'button',
              {
                type: 'button',
                class: 'btn-text pick-toggle',
                onclick: () => {
                  for (const q of qs) {
                    if (allOn) excludedQs.add(q.id);
                    else excludedQs.delete(q.id);
                  }
                  rerender();
                },
              },
              allOn ? '모두 해제' : '모두 선택',
            ),
          ),
          h(
            'ul',
            { class: 'pick-list' },
            qs.map((q) => {
              const on = !excludedQs.has(q.id);
              return h(
                'li',
                null,
                h(
                  'label',
                  { class: `pick-item${on ? ' on' : ''}` },
                  h('input', {
                    type: 'checkbox',
                    checked: on,
                    onchange: (e) => {
                      if (e.target.checked) excludedQs.delete(q.id);
                      else excludedQs.add(q.id);
                      rerender();
                    },
                  }),
                  h('span', { class: 'pick-no' }, `${numberOf(q)}번`),
                  h(
                    'span',
                    { class: 'pick-body' },
                    h('span', { class: 'pick-q' }, q.question),
                    h('span', { class: 'pick-meta' }, cfg.meta(q)),
                  ),
                ),
              );
            }),
          ),
        );
      });

    children.push(
      section(
        cfg.heading(wrongQs.length),
        h('p', { class: 'hint hint-top' }, '풀 단원을 고르세요.'),
        h(
          'div',
          { class: 'chips' },
          chip(`전체 (${wrongQs.length})`, allSelected, (v) => {
            sel.excluded = new Set(v ? [] : unitsWithWrong.map((x) => x.unit.code));
            rerender();
          }),
          unitsWithWrong.map(({ unit, count }) =>
            chip(`${unit.name} (${count})`, !excluded.has(unit.code), (v) => {
              if (v) excluded.delete(unit.code);
              else excluded.add(unit.code);
              rerender();
            }),
          ),
        ),
        h('p', { class: 'hint' }, cfg.hint),
      ),
      inUnits.length
        ? h(
            'details',
            {
              class: 'card pick-box',
              open: sel.open,
              ontoggle: (e) => {
                sel.open = e.target.open;
              },
            },
            h('summary', null, `문제 번호로 고르기 · ${inUnits.length}개 중 ${selectedQs.length}개 선택`),
            pickGroups,
          )
        : null,
      section(
        '채점 방식',
        gradingPicker(`${kind}-grading`, sel.grading, (v) => {
          sel.grading = v;
          rerender();
        }),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-primary btn-block btn-lg',
          disabled: selectedQs.length === 0,
          onclick: () =>
            startSession(
              makeSession({
                mode: kind,
                title: cfg.title,
                grading: sel.grading,
                ids: selectedQs.map((q) => q.id),
                shuffleChoices: false,
              }),
            ),
        },
        selectedQs.length ? `${selectedQs.length}문제 풀기` : inUnits.length ? '문제를 선택하세요' : '단원을 선택하세요',
      ),
    );
    return h('div', { class: 'view' }, children);
  }

  // ---------------------------------------------------------------------------
  // 화면: 풀이
  // ---------------------------------------------------------------------------
  function viewQuiz() {
    const s = state.session;
    if (!s) {
      go('#/');
      return null;
    }
    const total = s.questionIds.length;
    s.index = clamp(s.index, 0, total - 1);
    const id = s.questionIds[s.index];
    const q = state.qMap.get(id);
    const order = s.choiceOrders[id];
    const instant = s.grading === 'instant';
    const checked = instant && s.checked[id] === true;
    const timedOut = isTimedOut(s, id);
    const locked = checked || timedOut; // 더 이상 답을 바꿀 수 없음
    const answer = s.answers[id];
    const isLast = s.index === total - 1;

    const paletteCells = [];
    let submitBtn = null;
    let summaryEl = null;
    const answeredCount = () => s.questionIds.filter((qid) => isAnswered(state.qMap.get(qid), s.answers[qid])).length;

    function setAnswer(value, redraw = true) {
      if (locked) return;
      if (value === undefined) delete s.answers[id];
      else s.answers[id] = value;
      persist();
      if (redraw) {
        rerender();
        return;
      }
      // 단답형 입력 중에는 다시 그리지 않고(포커스 유지) 필요한 부분만 갱신
      const answered = isAnswered(q, s.answers[id]);
      paletteCells[s.index].classList.toggle('answered', answered);
      if (submitBtn) submitBtn.disabled = !answered;
      summaryEl.textContent = `문항 목록 · 응답 ${answeredCount()}/${total}`;
    }

    function submitCurrent() {
      if (locked || !isAnswered(q, s.answers[id])) return;
      s.checked[id] = true;
      updateRecord(id, grade(q, s.answers[id]));
      saveRecords();
      persist();
      rerender();
      document.querySelector('.feedback')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    function timeoutCurrent() {
      if (state.session !== s || s.questionIds[s.index] !== id || isTimedOut(s, id)) return;
      s.timedOut[id] = true;
      s.timeLeft[id] = 0;
      if (instant && !s.checked[id]) {
        s.checked[id] = true;
        updateRecord(id, false);
        saveRecords();
      }
      persist();
      toast('⏰ 시간 초과! 오답으로 처리됩니다.');
      rerender();
    }

    // 타이머
    let timerEl = null;
    if (s.timer > 0 && !locked) {
      const start = typeof s.timeLeft[id] === 'number' ? s.timeLeft[id] : s.timer;
      const fill = h('div', { class: 'timer-fill' });
      const text = h('span', { class: 'timer-text' });
      timerEl = h('div', { class: 'timer', role: 'timer', 'aria-label': '남은 시간' }, h('div', { class: 'timer-bar' }, fill), text);
      const t0 = performance.now();
      let shownSec = -1;
      const tick = (initial = false) => {
        if (state.session !== s || s.questionIds[s.index] !== id) {
          stopTimer();
          return;
        }
        const left = Math.max(0, start - (performance.now() - t0) / 1000);
        s.timeLeft[id] = Math.round(left * 10) / 10;
        fill.style.width = `${(left / s.timer) * 100}%`;
        const sec = Math.ceil(left);
        if (sec !== shownSec) {
          shownSec = sec;
          text.textContent = `⏱ ${sec}초`;
          timerEl.classList.toggle('warn', sec <= 5);
          if (s.mode === 'mock') writeJSON(draftKey(), s); // 남은 시간도 임시저장
        }
        if (left <= 0 && !initial) {
          stopTimer();
          timeoutCurrent();
        }
      };
      tick(true); // 첫 표시만 (시간 초과 처리는 그리기가 끝난 뒤 interval에서)
      stopTimer();
      timerHandle = setInterval(tick, 100);
    }

    // 답 입력 영역
    let answerArea;
    if (q.type === 'mcq') {
      answerArea = h(
        'div',
        { class: 'choices' },
        order.map((orig, pos) => {
          let cls = 'choice';
          if (answer === orig) cls += ' selected';
          if (checked) {
            if (orig === q.answer) cls += ' is-correct';
            else if (answer === orig) cls += ' is-wrong';
          }
          return h(
            'button',
            { type: 'button', class: cls, disabled: locked, 'aria-pressed': String(answer === orig), onclick: () => setAnswer(orig) },
            h('span', { class: 'choice-num' }, choiceLabel(pos)),
            h('span', { class: 'choice-text' }, q.choices[orig]),
          );
        }),
      );
    } else if (q.type === 'ox') {
      answerArea = h(
        'div',
        { class: 'ox' },
        [true, false].map((v) => {
          let cls = `ox-btn ${v ? 'ox-o' : 'ox-x'}`;
          if (answer === v) cls += ' selected';
          if (checked) {
            if (v === q.answer) cls += ' is-correct';
            else if (answer === v) cls += ' is-wrong';
          }
          return h(
            'button',
            { type: 'button', class: cls, disabled: locked, 'aria-pressed': String(answer === v), 'aria-label': v ? '맞다 (O)' : '틀리다 (X)', onclick: () => setAnswer(v) },
            v ? 'O' : 'X',
          );
        }),
      );
    } else {
      answerArea = h(
        'div',
        { class: 'short' },
        h('input', {
          type: 'text',
          class: 'short-input',
          value: typeof answer === 'string' ? answer : '',
          placeholder: '답을 입력하세요',
          'aria-label': '답 입력',
          disabled: locked,
          autocomplete: 'off',
          autocapitalize: 'off',
          spellcheck: false,
          enterkeyhint: instant ? 'done' : 'next',
          oninput: (e) => setAnswer(e.target.value.trim() === '' ? undefined : e.target.value, false),
          onkeydown: (e) => {
            if (e.key !== 'Enter' || e.isComposing) return; // 한글 조합 중 Enter 무시
            e.preventDefault();
            if (instant) submitCurrent();
            else if (!isLast) goToQuestion(s.index + 1);
          },
        }),
      );
    }

    // 즉시 피드백
    let feedback = null;
    if (checked) {
      const ok = isCorrectIn(s, id);
      feedback = h(
        'section',
        { class: `feedback ${ok ? 'ok' : 'ng'}`, 'aria-live': 'polite' },
        h('p', { class: 'feedback-title' }, ok ? '⭕ 정답입니다' : timedOut ? '⏰ 시간 초과 · 오답입니다' : '❌ 오답입니다'),
        answerInfo(q, answer, order, timedOut),
      );
    } else if (timedOut) {
      // 일괄 채점: 정답은 채점 후에 보여준다
      feedback = h(
        'section',
        { class: 'feedback ng', 'aria-live': 'polite' },
        h('p', { class: 'feedback-title' }, '⏰ 시간 초과'),
        h('p', { class: 'hint' }, '이 문제는 오답으로 처리됩니다. 다음 문제로 넘어가세요.'),
      );
    }

    // 주 버튼
    let primary = null;
    if (instant) {
      if (!checked) {
        primary = submitBtn = h(
          'button',
          { type: 'button', class: 'btn btn-primary btn-block btn-lg', disabled: !isAnswered(q, answer), onclick: submitCurrent },
          '제출',
        );
      } else if (isLast) {
        primary = h('button', { type: 'button', class: 'btn btn-primary btn-block btn-lg', onclick: confirmFinish }, '결과 보기');
      } else {
        primary = h(
          'button',
          { type: 'button', class: 'btn btn-primary btn-block btn-lg', onclick: () => goToQuestion(s.index + 1) },
          '다음 문제',
        );
      }
    } else if (isLast) {
      primary = h('button', { type: 'button', class: 'btn btn-primary btn-block btn-lg', onclick: confirmFinish }, '제출하고 채점');
    }

    const nav = h(
      'div',
      { class: 'nav-row' },
      h('button', { type: 'button', class: 'btn', disabled: s.index === 0, onclick: () => goToQuestion(s.index - 1) }, '‹ 이전'),
      h('button', { type: 'button', class: 'btn', disabled: isLast, onclick: () => goToQuestion(s.index + 1) }, '다음 ›'),
    );

    const showRecord = s.mode === 'unit';
    const palette = h(
      'div',
      { class: 'palette' },
      s.questionIds.map((qid, i) => {
        const qq = state.qMap.get(qid);
        let cls = 'cell';
        let status = ''; // 맞음/틀림/안 풂 (화면 읽기용)
        if (i === s.index) cls += ' current';
        if (instant && s.checked[qid]) status = isCorrectIn(s, qid) ? 'ok' : 'ng';
        else if (isTimedOut(s, qid)) status = 'ng';
        else if (showRecord) {
          // 단원별 풀기: 저장된 기록으로 색을 칠한다 (흰색 안 풂 / 파랑 맞음 / 빨강 틀린 적 있음)
          const rec = state.records[qid];
          if (rec) status = rec.lastResult ? 'ok' : 'ng';
        }
        // 단원별 풀기: 한 번이라도 틀린 문제는 다시 맞혀도 계속 빨강
        if (showRecord && state.records[qid]?.wrongCount > 0) status = 'ng';
        if (status) cls += status === 'ok' ? ' cell-ok' : ' cell-ng';
        // 이번 세션에서 답했지만 아직 채점 전이면 점으로 표시
        if (!(instant && s.checked[qid]) && !isTimedOut(s, qid) && isAnswered(qq, s.answers[qid])) cls += ' answered';
        const no = i + 1;
        const label = showRecord ? ` (${status === 'ok' ? '맞음' : status === 'ng' ? '틀린 적 있음' : '안 풂'})` : '';
        const b = h('button', { type: 'button', class: cls, 'aria-label': `${no}번 문제로 이동${label}`, onclick: () => goToQuestion(i) }, String(no));
        paletteCells.push(b);
        return b;
      }),
    );
    summaryEl = h('summary', null, `문항 목록 · 응답 ${answeredCount()}/${total}`);

    return h(
      'div',
      { class: 'view quiz' },
      h(
        'header',
        { class: 'topbar' },
        h('button', { type: 'button', class: 'btn-text', onclick: exitQuiz }, '나가기'),
        h('h1', { class: 'topbar-title' }, s.title),
        h('span', { class: 'counter' }, `${s.index + 1} / ${total}`),
      ),
      progressBar((s.index + 1) / total, 'bar-thin'),
      timerEl,
      h('article', { class: 'card question-card' }, tags(q), h('p', { class: 'question-text pre' }, q.question), answerArea),
      feedback,
      h('div', { class: 'actions' }, primary, nav),
      h(
        'details',
        { class: 'card palette-box', open: !instant },
        summaryEl,
        palette,
        showRecord
          ? h(
              'div',
              { class: 'palette-legend' },
              h('span', null, h('i', { class: 'lg' }), '안 풂'),
              h('span', null, h('i', { class: 'lg lg-ok' }), '맞음'),
              h('span', null, h('i', { class: 'lg lg-ng' }), '틀린 적 있음'),
              h('span', null, h('i', { class: 'lg lg-dot' }), '답함(채점 전)'),
            )
          : null,
        h('button', { type: 'button', class: 'btn btn-block', onclick: confirmFinish }, '채점하고 끝내기'),
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // 화면: 결과
  // ---------------------------------------------------------------------------
  function viewResult() {
    const r = state.result;
    if (!r) {
      go('#/');
      return null;
    }
    const items = r.items.filter((it) => state.qMap.has(it.id));
    const total = items.length;
    const correct = items.filter((it) => it.correct).length;
    const pct = total ? Math.round((correct / total) * 100) : 0;
    const wrongIds = items.filter((it) => !it.correct).map((it) => it.id);

    const byUnit = new Map();
    for (const it of items) {
      const code = state.qMap.get(it.id).unit;
      const e = byUnit.get(code) || { c: 0, t: 0 };
      e.t++;
      if (it.correct) e.c++;
      byUnit.set(code, e);
    }

    const shown = state.resultFilter === 'wrong' ? items.filter((it) => !it.correct) : items;

    return h(
      'div',
      { class: 'view' },
      topbar('결과', () => go('#/')),
      h(
        'section',
        { class: 'card score' },
        h('p', { class: 'muted' }, r.title),
        h('p', { class: 'score-big' }, `${pct}점`),
        h('p', null, `${total}문항 중 ${correct}문항 정답`),
      ),
      section(
        '단원별 정답률',
        h(
          'ul',
          { class: 'unit-rates' },
          state.units
            .filter((u) => byUnit.has(u.code))
            .map((u) => {
              const e = byUnit.get(u.code);
              return h(
                'li',
                null,
                h('div', { class: 'rate-row' }, h('span', null, u.name), h('span', { class: 'muted' }, `${e.c}/${e.t} · ${Math.round((e.c / e.t) * 100)}%`)),
                progressBar(e.c / e.t, 'bar-ok'),
              );
            }),
        ),
      ),
      wrongIds.length
        ? section(
            `틀린 문제 ${wrongIds.length}개`,
            gradingPicker('retry-grading', state.retryGrading, (v) => {
              state.retryGrading = v;
              rerender();
            }),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-primary btn-block',
                onclick: () =>
                  startSession(
                    makeSession({ mode: 'retry', title: '틀린 문제 다시 풀기', grading: state.retryGrading, ids: wrongIds, shuffleChoices: false }),
                  ),
              },
              '틀린 문제만 다시 풀기',
            ),
          )
        : h('section', { class: 'card empty' }, h('p', null, '모두 맞혔습니다! 🎉')),
      h(
        'div',
        { class: 'list-head' },
        h('h2', { class: 'section-title' }, '문제별 결과'),
        segmented('result-filter', [{ value: 'all', label: '전체' }, { value: 'wrong', label: '틀린 문제만' }], state.resultFilter, (v) => {
          state.resultFilter = v;
          rerender();
        }),
      ),
      shown.map((it) => {
        const q = state.qMap.get(it.id);
        return h(
          'article',
          { class: `card result-item ${it.correct ? 'ok' : 'ng'}` },
          h(
            'div',
            { class: 'result-head' },
            h('span', { class: 'mark', 'aria-label': it.correct ? '정답' : '오답' }, it.correct ? 'O' : 'X'),
            h('span', { class: 'result-no' }, `${it.no || items.indexOf(it) + 1}번`),
            tags(q),
          ),
          h('p', { class: 'question-text pre' }, q.question),
          answerInfo(q, it.answer, r.choiceOrders[it.id], it.timedOut),
        );
      }),
      h('button', { type: 'button', class: 'btn btn-block', onclick: () => go('#/') }, '홈으로'),
    );
  }

  // ---------------------------------------------------------------------------
  // 화면: 기록 관리 (내보내기 / 가져오기 / 초기화)
  // ---------------------------------------------------------------------------
  function exportRecords() {
    const data = { app: 'quizapp', version: 1, exportedAt: new Date().toISOString(), records: state.records, favorites: state.favorites };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `quiz-records-${ymd()}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('학습 기록 파일을 내려받았습니다.');
  }

  async function importRecords(file) {
    if (!file) return;
    let obj;
    try {
      obj = JSON.parse(await file.text());
    } catch {
      alert('JSON 파일을 읽을 수 없습니다.');
      return;
    }
    const raw = isObj(obj) && isObj(obj.records) ? obj.records : obj;
    if (!isObj(raw)) {
      alert('학습 기록 파일 형식이 아닙니다.');
      return;
    }
    const recs = sanitizeRecords(raw);
    const count = Object.keys(recs).length;
    const skipped = Object.keys(raw).length - count;
    // 즐겨찾기는 파일에 있을 때만 덮어쓴다(예전 내보내기 파일에는 없음).
    const favs = isObj(obj) && isObj(obj.favorites) ? sanitizeFavorites(obj.favorites) : null;
    const favCount = favs ? Object.keys(favs).length : 0;
    if (count === 0 && !favCount) {
      alert('가져올 수 있는 학습 기록이 없습니다.');
      return;
    }
    const skipNote = skipped ? ` (형식이 잘못된 ${skipped}개 제외)` : '';
    const favNote = favs ? `\n즐겨찾기 ${favCount}개도 함께 가져와 현재 즐겨찾기를 덮어씁니다.` : '';
    if (!confirm(`기록 ${count}개를 가져옵니다${skipNote}.\n현재 기록은 모두 덮어씁니다.${favNote}\n계속할까요?`)) return;
    state.records = recs;
    saveRecords();
    if (favs) {
      state.favorites = favs;
      saveFavorites();
    }
    toast('학습 기록을 가져왔습니다.');
    rerender();
  }

  function viewData() {
    const ids = Object.keys(state.records);
    const matched = ids.filter((id) => state.all.qMap.has(id)).length;
    const fileInput = h('input', {
      type: 'file',
      accept: 'application/json,.json',
      class: 'hidden',
      onchange: (e) => {
        importRecords(e.target.files[0]);
        e.target.value = '';
      },
    });

    return h(
      'div',
      { class: 'view' },
      topbar('기록 관리', () => go('#/')),
      section(
        '저장된 기록',
        h('p', null, `문제 ${ids.length}개의 기록 (현재 문제와 일치 ${matched}개)`),
        h('p', { class: 'hint' }, '기록은 모든 시험(공통교육·계열사)을 통틀어 이 브라우저에만 저장됩니다. 기기를 바꾸거나 브라우저 데이터를 지우기 전에 내보내 두세요.'),
      ),
      section(
        '내보내기',
        h('p', { class: 'hint' }, '학습 기록과 즐겨찾기를 JSON 파일로 내려받습니다.'),
        h('button', { type: 'button', class: 'btn btn-primary btn-block', onclick: exportRecords }, '기록 내보내기'),
      ),
      section(
        '가져오기',
        h('p', { class: 'hint' }, '내보낸 JSON 파일로 기록과 즐겨찾기를 복원합니다. 현재 내용은 덮어씁니다.'),
        h('button', { type: 'button', class: 'btn btn-block', onclick: () => fileInput.click() }, '파일 선택해서 가져오기'),
        fileInput,
      ),
      section(
        '초기화',
        h('p', { class: 'hint' }, '모든 시험(공통교육·계열사)의 풀이 기록, 모의고사 임시저장, 단원별 이어서 풀기 위치를 지웁니다. 즐겨찾기는 지우지 않습니다. 되돌릴 수 없습니다.'),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-danger btn-block',
            onclick: () => {
              if (!confirm('모든 학습 기록을 삭제할까요? 되돌릴 수 없습니다.')) return;
              state.records = {};
              saveRecords();
              try {
                for (const t of TRACKS) localStorage.removeItem(draftKeyFor(t.code));
                localStorage.removeItem(UNIT_PROGRESS_KEY);
              } catch {
                /* 무시 */
              }
              toast('기록을 초기화했습니다.');
              rerender();
            },
          },
          '기록 초기화',
        ),
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // 시작
  // ---------------------------------------------------------------------------
  function fatalView(err) {
    return h(
      'div',
      { class: 'view' },
      h(
        'section',
        { class: 'notice' },
        h('strong', null, '문제 데이터를 불러오지 못했습니다'),
        h('p', null, String(err && err.message ? err.message : err)),
        h('p', null, 'index.html 파일을 직접 열면(file://) 동작하지 않습니다. 정적 서버로 실행하세요. (README 참고)'),
      ),
    );
  }

  async function init() {
    try {
      await loadData();
    } catch (e) {
      console.error(e);
      app.replaceChildren(fatalView(e));
      return;
    }
    state.records = loadRecords();
    state.favorites = loadFavorites();
    state.settings = loadSettings();
    // 저장된 시험이 있고 문제가 있으면 바로 그 시험으로, 아니면 시험 선택 화면
    // (이 링크에서 고를 수 없는 시험이 저장돼 있으면 선택 화면)
    let saved = state.settings[TRACK_FIELD];
    // /b 첫 접속: 예전에 기존 주소에서 은행·손해보험을 골라 둔 사람은 그대로 이어서
    if (!saved && SITE === 'b' && ['bank', 'ins'].includes(state.settings.track)) {
      saved = state.settings.trackB = state.settings.track;
      saveSettings();
    }
    if (saved && inSite(saved) && trackQuestionCount(saved) > 0) applyTrack(saved);
    window.addEventListener('hashchange', () => {
      render();
      window.scrollTo(0, 0);
    });
    // 다른 탭에서 기록이 바뀌면 반영
    window.addEventListener('storage', (e) => {
      if (e.key === RECORDS_KEY) state.records = loadRecords();
      if (e.key === FAVORITES_KEY) state.favorites = loadFavorites();
      if (e.key === SETTINGS_KEY) state.settings = { ...loadSettings(), [TRACK_FIELD]: state.settings[TRACK_FIELD] };
    });
    render();
  }

  init();
})();
