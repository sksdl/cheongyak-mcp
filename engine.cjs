'use strict';
// 청약 판정 엔진. 같은 입력(프로필, 기준일, 스냅샷)이면 늘 같은 결과를 낸다. 현재 시각과 난수를 쓰지 않는다.
const fs = require('node:fs');
const path = require('node:path');

const R = require('./data/rules.json');
let SNAP = null;
function snap() {
  if (SNAP) return SNAP;
  const real = path.join(__dirname, 'data/snapshot.json');
  const f = process.env.CHEONGYAK_SNAPSHOT || (fs.existsSync(real) ? real : path.join(__dirname, 'data/sample_snapshot.json'));
  SNAP = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {listings: [], models: [], cmpet: [], scores: [], spsply: [], fetched_at: null};
  SNAP.byId = new Map(SNAP.listings.map(l => [String(l.HOUSE_MANAGE_NO), l]));
  return SNAP;
}
function useSnapshot(obj) { SNAP = obj; SNAP.byId = new Map(SNAP.listings.map(l => [String(l.HOUSE_MANAGE_NO), l])); }

// ---------- 날짜 ----------
const D = s => { if (s instanceof Date) return isNaN(s) ? null : new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate())); const m = String(s || '').match(/(\d{4})[-.\/ ]?(\d{1,2})[-.\/ ]?(\d{1,2})/); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null; };
const iso = d => d ? d.toISOString().slice(0, 10) : null;
function monthsBetween(a, b) { // a부터 b까지 꽉 찬 개월 수
  if (!a || !b || b < a) return 0;
  let m = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() < a.getUTCDate()) m -= 1;
  return Math.max(0, m);
}
const yearsBetween = (a, b) => Math.floor(monthsBetween(a, b) / 12);
const addYears = (d, y) => new Date(Date.UTC(d.getUTCFullYear() + y, d.getUTCMonth(), d.getUTCDate()));
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const withDay = s => { const d = D(s); return d ? `${iso(d)}(${WEEK[d.getUTCDay()]})` : null; };

// ---------- 지역 ----------
const SIDO = {서울특별시: '서울', 부산광역시: '부산', 대구광역시: '대구', 인천광역시: '인천', 광주광역시: '광주', 대전광역시: '대전', 울산광역시: '울산', 세종특별자치시: '세종', 경기도: '경기', 강원도: '강원', 강원특별자치도: '강원', 충청북도: '충북', 충청남도: '충남', 전라북도: '전북', 전북특별자치도: '전북', 전라남도: '전남', 경상북도: '경북', 경상남도: '경남', 제주특별자치도: '제주'};
const SIDO_SHORT = new Set(Object.values(SIDO));
function normSido(s) {
  const t = String(s || '').trim();
  if (SIDO[t]) return SIDO[t];
  if (SIDO_SHORT.has(t)) return t;
  for (const [k, v] of Object.entries(SIDO)) if (t.startsWith(k) || t.startsWith(v)) return v;
  return t.slice(0, 2);
}
function placeOf(listing) {
  const parts = String(listing.HSSPLY_ADRES || '').trim().split(/\s+/);
  const sido = normSido(listing.SUBSCRPT_AREA_CODE_NM || parts[0]);
  let sigungu = parts[1] || '';
  if (/시$/.test(sigungu) && /구$/.test(parts[2] || '')) sigungu = `${sigungu} ${parts[2]}`; // 성남시 분당구
  return {sido, sigungu};
}
const isCapital = sido => R.areas.capital.includes(sido);

// ---------- 주택형 ----------
const exclusive = houseTy => { const m = String(houseTy || '').match(/(\d+(?:\.\d+)?)/); return m ? +m[1] : null; };
const band = area => area == null ? null : area <= 60 ? 'le60' : area <= 85 ? 'le85' : 'gt85';
const BAND_KO = {le60: '60㎡ 이하', le85: '60~85㎡', gt85: '85㎡ 초과'};

// ---------- 프로필 ----------
const LABEL = {
  birth: '생년월일', married: '혼인 여부', householder: '세대주인지', residence: '사는 곳(시·도, 시·군·구)과 전입일',
  homes_owned: '세대원 전체가 가진 주택 수', homeless_since: '마지막으로 집을 처분한 날(처음부터 없었으면 없음)',
  account: '청약통장 가입일과 납입 인정 회차·금액', dependents: '같은 등본의 가족(배우자, 부모, 자녀)', wins: '세대원의 지난 청약 당첨 이력'
};
function checkProfile(p = {}, asOf) {
  const at = D(asOf) || D(R.basis_date);
  const ask = [];
  const warn = [];
  if (!D(p.birth)) ask.push('birth');
  if (p.married === undefined) ask.push('married');
  if (p.householder === undefined) ask.push('householder');
  if (!p.residence?.sido) ask.push('residence');
  if (p.homes_owned === undefined) ask.push('homes_owned');
  if (!p.account?.open_date) ask.push('account');
  if (p.married && !D(p.marriage_date)) warn.push('혼인신고일이 있으면 무주택기간을 정확히 셉니다.');
  if (!Array.isArray(p.dependents)) ask.push('dependents');
  if (!Array.isArray(p.wins)) ask.push('wins');
  const birth = D(p.birth);
  const age = birth ? yearsBetween(birth, at) : null;
  return {
    complete: ask.length === 0,
    ask: ask.slice(0, 3).map(k => ({field: k, question: LABEL[k]})),
    missing: ask,
    age,
    warnings: warn,
    as_of: iso(at)
  };
}

// ---------- 가점 ----------
function stepPoints(steps, value) { for (const [lim, pt] of steps) if (value < lim) return pt; return steps.at(-1)[1]; }

function homelessStart(p) {
  const birth = D(p.birth);
  const age30 = birth ? addYears(birth, 30) : null;
  const marry = p.married ? D(p.marriage_date) : null;
  let start = [age30, marry].filter(Boolean).sort((a, b) => a - b)[0] || null;
  const sold = D(p.homeless_since);
  if (sold && (!start || sold > start)) start = sold;
  return start;
}

function countDependents(p, at) {
  const rows = [];
  for (const d of p.dependents || []) {
    const rel = d.relation;
    const since = D(d.same_registry_since);
    let ok = true; let why = '';
    if (rel === '본인') { ok = false; why = '본인은 부양가족에 넣지 않음(부적격 사유 6위)'; }
    else if (rel === '배우자') { why = '배우자는 등본이 달라도 인정'; }
    else if (['부', '모', '조부', '조모', '배우자의 부', '배우자의 모'].includes(rel)) {
      const yrs = since ? monthsBetween(since, at) / 12 : 0;
      if (p.householder === false) { ok = false; why = '부모를 부양가족으로 넣으려면 신청자가 세대주여야 함'; }
      else if (!since || yrs < 3) { ok = false; why = `같은 등본 ${since ? yrs.toFixed(1) + '년' : '기간 모름'}, 3년 이상이어야 함`; }
      else if (d.homeless === false) { ok = false; why = '부모(또는 그 배우자) 중 한 명이라도 집이 있으면 두 사람 다 빠짐'; }
      else if (d.lives_together === false) { ok = false; why = '등본만 같고 같이 살지 않으면 빠짐(2026-11-24부터 명문화)'; }
      else why = `같은 등본·같이 거주 ${yrs.toFixed(1)}년(건강보험자격득실확인서 제출)`;
    } else if (['자녀', '아들', '딸'].includes(rel)) {
      const b = D(d.birth);
      const age = b ? yearsBetween(b, at) : null;
      if (d.married) { ok = false; why = '혼인한 자녀는 빠짐'; }
      else if (age != null && age >= 30) {
        const yrs = since ? monthsBetween(since, at) / 12 : 0;
        if (yrs < 1) { ok = false; why = '만 30세 이상 자녀는 1년 이상 같은 등본이어야 함(2027-11-25 공고부터 3년)'; } else why = '만 30세 이상, 같은 등본 1년 이상';
      } else why = age != null ? `만 ${age}세 미혼 자녀` : '미혼 자녀';
    } else if (rel === '태아') { why = '임신 중인 자녀(증빙 필요)'; }
    else { ok = false; why = '부양가족으로 세지 않는 관계'; }
    rows.push({relation: rel, counted: ok, why});
  }
  return rows;
}

function calcScore(p = {}, asOf) {
  const at = D(asOf) || D(R.basis_date);
  const notes = [];
  // 무주택기간
  let homelessYears = 0; let homelessPts = 0;
  const owns = Number(p.homes_owned || 0) > 0;
  const start = homelessStart(p);
  if (owns) notes.push({level: '확인', text: '세대원 중 집이 있으면 무주택기간은 0점입니다(소형·저가주택 예외는 따로 확인).'});
  else if (!start || start > at) notes.push({level: '참고', text: '만 30세 전 미혼이면 무주택기간을 세지 않아 0점입니다.'});
  else { homelessYears = monthsBetween(start, at) / 12; homelessPts = stepPoints(R.score.homeless.steps, homelessYears); }
  // 부양가족
  const deps = countDependents(p, at);
  const nDep = deps.filter(d => d.counted).length;
  const depPts = R.score.dependents.points[Math.min(nDep, 6)];
  for (const d of deps.filter(x => !x.counted)) notes.push({level: '주의', text: `${d.relation}: ${d.why}. 넣으면 가점 착오로 부적격이 될 수 있습니다.`});
  // 통장
  const open = D(p.account?.open_date);
  const accMonths = open ? monthsBetween(open, at) : 0;
  const accPts = open ? stepPoints(R.score.account.steps_months, accMonths) : 0;
  let spousePts = 0;
  const sOpen = D(p.spouse_account_open);
  if (p.married && sOpen) {
    spousePts = stepPoints(R.score.account.spouse_bonus.by_years, monthsBetween(sOpen, at) / 12);
  }
  const accTotal = Math.min(R.score.account.max, accPts + spousePts);
  const total = homelessPts + depPts + accTotal;
  return {
    as_of: iso(at),
    total, max: 84,
    parts: [
      {item: '무주택기간', points: homelessPts, max: 32, basis: owns ? '세대원 주택 보유' : start ? `${iso(start)}부터 ${homelessYears.toFixed(1)}년` : '기산 전'},
      {item: '부양가족', points: depPts, max: 35, basis: `${nDep}명 인정`, rows: deps},
      {item: '청약통장 가입기간', points: accTotal, max: 17, basis: open ? `${iso(open)} 가입, ${Math.floor(accMonths / 12)}년 ${accMonths % 12}개월${spousePts ? `, 배우자 통장 +${spousePts}점` : ''}` : '가입일 모름'}
    ],
    notes
  };
}

// ---------- 공고 ----------
function listingStatus(l, at) {
  const begin = D(l.SPSPLY_RCEPT_BGNDE) || D(l.RCEPT_BGNDE) || D(l.GNRL_RNK1_CRSPAREA_RCPTDE);
  const end = D(l.GNRL_RNK2_ETC_AREA_ENDDE) || D(l.GNRL_RNK2_CRSPAREA_ENDDE) || D(l.RCEPT_ENDDE) || D(l.GNRL_RNK1_CRSPAREA_ENDDE);
  if (begin && at < begin) return 'upcoming';
  if (end && at <= end) return 'open';
  return 'closed';
}
function regulation(l) {
  if (l.SPECLT_RDN_EARTH_AT === 'Y') return 'regulated_speculative';
  if (l.MDAT_TRGET_AREA_SECD === 'Y') return 'regulated_adjust';
  return 'other';
}
const REG_KO = {regulated_speculative: '투기과열지구', regulated_adjust: '조정대상지역', other: '비규제 지역'};

function modelsOf(id) { return snap().models.filter(m => String(m.HOUSE_MANAGE_NO) === String(id)); }

// 단지 대략 좌표(data/geo.json, geocode.cjs가 만든다)와 카카오맵 주소 검색 링크
let GEO = null; let NEAR = null;
const PRECISION_KO = {address: '번지 기준', name: '단지 이름 기준', road: '길 기준', dong: '동·리 기준', sigungu: '시·군 중심'};
function geoOf(id) {
  if (!GEO) { const f = path.join(__dirname, 'data/geo.json'); GEO = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).items || {} : {}; }
  // nearby.cjs가 더 자세히 찾은 위치가 있으면 그것을 쓴다
  if (!NEAR) { const f = path.join(__dirname, 'data/nearby.json'); NEAR = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).items || {} : {}; }
  const n = NEAR[String(id)];
  if (n) return {lat: n.lat, lng: n.lng, approx: PRECISION_KO[n.precision] || '대략'};
  const g = GEO[String(id)];
  return g ? {lat: g.lat, lng: g.lng, approx: g.level === 'sigungu' ? '시·군 중심' : '동·리 기준'} : null;
}
// 카카오맵 검색어: 시·도 시·군·구 + 읍·면·동·리 + 번지까지만(블록·지구 이름까지 붙이면 검색이 안 될 수 있다)
function mapQuery(l) {
  const words = String(l.HSSPLY_ADRES || '').replace(/\(.*?\)/g, ' ').replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean);
  const {sigungu} = placeOf(l);
  const head = words.slice(0, 1 + sigungu.split(' ').length);
  const rest = words.slice(head.length);
  const out = [];
  for (const w of rest) {
    if (/^산?\d+(-\d+)?(번지)?$/.test(w)) { if (out.length || /[동리가]$/.test(head.at(-1))) out.push(w.replace('번지', '')); break; }
    if (/[동리가읍면]$/.test(w) && !/지구|단지|구역|블록|일원$/.test(w) && (!out.length || /[읍면]$/.test(out[0])) && out.length < 2) out.push(w);
    else break;
  }
  if (!out.length) out.push(...rest.filter(w => !/^(일원|내|공동주택|일반산업단지)$/.test(w)).slice(0, 2));
  return [...head, ...out].join(' ');
}
const mapUrl = l => l.HSSPLY_ADRES ? `https://map.kakao.com/link/search/${encodeURIComponent(mapQuery(l))}` : null;

function summarizeListing(l, at) {
  const {sido, sigungu} = placeOf(l);
  return {
    id: String(l.HOUSE_MANAGE_NO), name: l.HOUSE_NM, sido, sigungu, address: l.HSSPLY_ADRES,
    kind: l.HOUSE_DTL_SECD_NM || '', regulation: REG_KO[regulation(l)], price_cap: l.PARCPRC_ULS_AT === 'Y',
    status: listingStatus(l, at), notice_date: l.RCRIT_PBLANC_DE, total_units: Number(l.TOT_SUPLY_HSHLDCO || 0),
    schedule: {
      special: [withDay(l.SPSPLY_RCEPT_BGNDE), withDay(l.SPSPLY_RCEPT_ENDDE)],
      rank1_local: [withDay(l.GNRL_RNK1_CRSPAREA_RCPTDE), withDay(l.GNRL_RNK1_CRSPAREA_ENDDE)],
      rank1_other: [withDay(l.GNRL_RNK1_ETC_AREA_RCPTDE || l.GNRL_RNK1_ETC_GG_RCPTDE), withDay(l.GNRL_RNK1_ETC_AREA_ENDDE || l.GNRL_RNK1_ETC_GG_ENDDE)],
      winners: withDay(l.PRZWNER_PRESNATN_DE),
      contract: [withDay(l.CNTRCT_CNCLS_BGNDE), withDay(l.CNTRCT_CNCLS_ENDDE)]
    },
    url: l.PBLANC_URL || l.HMPG_ADRES || null,
    homepage: l.HMPG_ADRES || null,
    geo: geoOf(l.HOUSE_MANAGE_NO),
    map_url: mapUrl(l)
  };
}

// 도시근로자 가구원수별 월평균소득 100% 금액(2026 공고 적용, 3인 이하는 3인 금액)
function incomeBase(size) {
  const t = R.special.income_100;
  const n = Math.max(3, Number(size) || 1);
  if (n <= 8) return t[String(n)];
  return t['8'] + (n - 8) * t.per_extra;
}

module.exports = {incomeBase, PRECISION_KO,
  R, snap, useSnapshot, D, iso, withDay, monthsBetween, yearsBetween, normSido, placeOf, isCapital, exclusive, band, BAND_KO,
  checkProfile, calcScore, countDependents, homelessStart, listingStatus, regulation, REG_KO, modelsOf, summarizeListing
};
