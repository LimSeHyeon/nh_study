#!/usr/bin/env node
'use strict';

/*
 * 문제 데이터 검증 스크립트 (배포에는 필요 없음)
 * 실행: node scripts/validate-data.js
 *
 * 검사 항목
 * - units.json 형식, 단원 코드/파일 중복, 목록에 있는데 파일이 없는 경우, track 값(common/hq/bank/ins)
 * - 단원 파일의 unit 값과 units.json 코드 일치
 * - 필수 필드 누락 (id, type, question, answer, explanation, 객관식 choices)
 * - ID 형식(단원코드-3자리 번호), ID 앞부분과 단원 일치, 전체 단원에 걸친 ID 중복
 * - answer 형식 (mcq: 보기 범위 안의 정수, ox: true/false, short: 비어 있지 않은 문자열 배열)
 * - (경고) data/에 있지만 units.json에 없는 단원 파일, 보기/허용 답안 중복 등
 *
 * 오류가 하나라도 있으면 종료 코드 1.
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const UNITS_FILE = 'units.json';
const TYPES = ['mcq', 'ox', 'short'];
// 시험(트랙) 코드 — app.js의 TRACKS와 같아야 한다
const TRACKS = ['common', 'hq', 'bank', 'ins'];

const errors = [];
const warnings = [];
const err = (where, msg) => errors.push(`${where}: ${msg}`);
const warn = (where, msg) => warnings.push(`${where}: ${msg}`);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const normalizeShort = (s) => String(s).normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

function readJson(file) {
  const full = path.join(DATA_DIR, file);
  let text;
  try {
    text = fs.readFileSync(full, 'utf8');
  } catch (e) {
    err(`data/${file}`, '파일을 찾을 수 없습니다');
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    err(`data/${file}`, `JSON 문법 오류 (${e.message})`);
    return undefined;
  }
}

function validateQuestion(q, i, unitCode, file, seenIds) {
  const where0 = `data/${file} questions[${i}]`;
  if (!isObj(q)) {
    err(where0, '문제가 객체가 아닙니다');
    return;
  }
  const where = isNonEmptyString(q.id) ? `data/${file} ${q.id}` : where0;

  // id
  if (!isNonEmptyString(q.id)) {
    err(where, 'id 누락');
  } else {
    const m = /^([a-z0-9]+)-(\d{3,})$/.exec(q.id);
    if (!m) err(where, `id 형식 오류 (예: ${unitCode}-001)`);
    else if (m[1] !== unitCode) err(where, `id의 단원 코드(${m[1]})가 파일의 단원(${unitCode})과 다릅니다`);
    if (seenIds.has(q.id)) err(where, `id 중복 (먼저 나온 곳: ${seenIds.get(q.id)})`);
    else seenIds.set(q.id, `data/${file}`);
  }

  // type
  if (!('type' in q)) {
    err(where, 'type 누락');
    return;
  }
  if (!TYPES.includes(q.type)) {
    err(where, `type은 ${TYPES.join('/')} 중 하나여야 합니다 (현재: ${JSON.stringify(q.type)})`);
    return;
  }

  if (!isNonEmptyString(q.question)) err(where, 'question 누락 또는 빈 문자열');
  if (!isNonEmptyString(q.explanation)) err(where, 'explanation 누락 또는 빈 문자열');
  if (!('answer' in q)) {
    err(where, 'answer 누락');
    return;
  }

  if (q.type === 'mcq') {
    if (!Array.isArray(q.choices)) {
      err(where, 'mcq에는 choices 배열이 필요합니다');
      return;
    }
    if (q.choices.length < 2) err(where, 'choices는 2개 이상이어야 합니다');
    q.choices.forEach((c, ci) => {
      if (!isNonEmptyString(c)) err(where, `choices[${ci}]가 빈 값이거나 문자열이 아닙니다`);
    });
    const uniq = new Set(q.choices.map((c) => String(c).trim()));
    if (uniq.size !== q.choices.length) warn(where, '같은 내용의 보기가 있습니다');
    if (!Number.isInteger(q.answer)) err(where, `mcq의 answer는 보기 인덱스(0부터 정수)여야 합니다 (현재: ${JSON.stringify(q.answer)})`);
    else if (q.answer < 0 || q.answer >= q.choices.length) err(where, `answer ${q.answer}가 보기 범위(0~${q.choices.length - 1})를 벗어났습니다`);
  } else if (q.type === 'ox') {
    if (typeof q.answer !== 'boolean') err(where, `ox의 answer는 true 또는 false여야 합니다 (현재: ${JSON.stringify(q.answer)})`);
    if ('choices' in q) warn(where, 'ox 문제에는 choices가 필요 없습니다');
  } else if (q.type === 'short') {
    if (!Array.isArray(q.answer) || q.answer.length === 0) {
      err(where, 'short의 answer는 허용 답안 문자열 배열이어야 합니다 (예: ["정답", "동의어"])');
    } else {
      q.answer.forEach((a, ai) => {
        if (!isNonEmptyString(a)) err(where, `answer[${ai}]가 빈 값이거나 문자열이 아닙니다`);
      });
      const norm = q.answer.filter((a) => typeof a === 'string').map(normalizeShort);
      if (new Set(norm).size !== norm.length) warn(where, '채점 기준(공백·대소문자 무시)으로 같은 허용 답안이 있습니다');
    }
    if ('choices' in q) warn(where, 'short 문제에는 choices가 필요 없습니다');
  }
}

function main() {
  const units = readJson(UNITS_FILE);
  const seenIds = new Map();
  const referencedFiles = new Set();
  let questionCount = 0;
  let unitCount = 0;

  if (units !== undefined) {
    if (!Array.isArray(units)) {
      err('data/units.json', '최상위가 배열이어야 합니다');
    } else {
      const codes = new Set();
      units.forEach((u, i) => {
        const where = `data/units.json [${i}]`;
        if (!isObj(u)) {
          err(where, '항목이 객체가 아닙니다');
          return;
        }
        let ok = true;
        for (const key of ['code', 'name', 'file']) {
          if (!isNonEmptyString(u[key])) {
            err(where, `${key} 누락 또는 빈 문자열`);
            ok = false;
          }
        }
        if (!ok) return;
        if (!/^[a-z0-9]+$/.test(u.code)) err(where, `code는 영문 소문자/숫자만 씁니다 (현재: ${u.code})`);
        if (!TRACKS.includes(u.track)) err(where, `track은 ${TRACKS.join('/')} 중 하나여야 합니다 (현재: ${JSON.stringify(u.track)})`);
        if (codes.has(u.code)) err(where, `단원 코드 중복: ${u.code}`);
        codes.add(u.code);
        if (referencedFiles.has(u.file)) err(where, `파일 중복: ${u.file}`);
        referencedFiles.add(u.file);

        const data = readJson(u.file);
        if (data === undefined) return;
        unitCount++;
        if (!isObj(data)) {
          err(`data/${u.file}`, '최상위가 객체여야 합니다');
          return;
        }
        if (data.unit !== u.code) {
          err(`data/${u.file}`, `unit 값(${JSON.stringify(data.unit)})이 units.json의 code(${u.code})와 다릅니다`);
        }
        if (!Array.isArray(data.questions)) {
          err(`data/${u.file}`, 'questions 배열이 없습니다');
          return;
        }
        if (data.questions.length === 0) warn(`data/${u.file}`, '문제가 없습니다');
        data.questions.forEach((q, qi) => validateQuestion(q, qi, u.code, u.file, seenIds));
        questionCount += data.questions.length;
      });
    }
  }

  // units.json에 없는 단원 파일
  try {
    for (const f of fs.readdirSync(DATA_DIR)) {
      if (f.endsWith('.json') && f !== UNITS_FILE && !referencedFiles.has(f)) {
        warn(`data/${f}`, 'units.json에 등록되지 않은 파일입니다 (앱에 표시되지 않음)');
      }
    }
  } catch {
    err('data/', '폴더를 읽을 수 없습니다');
  }

  console.log(`검사 대상: 단원 ${unitCount}개, 문제 ${questionCount}개`);
  if (warnings.length) {
    console.log(`\n경고 ${warnings.length}건`);
    warnings.forEach((w) => console.log(`  ⚠ ${w}`));
  }
  if (errors.length) {
    console.log(`\n오류 ${errors.length}건`);
    errors.forEach((e) => console.log(`  ✗ ${e}`));
    console.log('\n검증 실패');
    process.exit(1);
  }
  console.log('\n✓ 검증 통과');
}

main();
