'use strict';
// data/extra.json(마이홈·실거래가·대기현황·청약홈 통계)으로 판단을 덧붙인다. 같은 자료면 같은 값.
const fs = require('node:fs');
const path = require('node:path');
const E = require('./engine.cjs');
const {areaName} = require('./extra.cjs');

let X = null;
function extra() {
  if (X) return X;
  const f = process.env.CHEONGYAK_EXTRA || path.join(__dirname, 'data/extra.json');
  X = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {myhome_rent: [], myhome_sale: [], waits: [], lawd: {}, trades: {}, silv: {}, rents: {}, complexes: {}, stat_score: [], stat_win_age: [], stat_req_age: [], stat_rate: []};
  return X;
}
// 임대 공고의 주택형별 대상·호수·보증금(data/supply.json, supply.cjs가 만든다)
let SUP = null;
function supplyOf(id) {
  if (!SUP) { const f = path.join(__dirname, 'data/supply.json'); SUP = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).items || {} : {}; }
  return SUP[id] || null;
}
const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = v => v == null ? null : Math.round(v * 10) / 10;
const lawdOfAddr = addr => extra().lawd[areaName(addr)] || null;

// 분양 주택형 하나: 분양가 ㎡당 vs 같은 시·군·구 최근 6개월 실거래(같은 면적대 ±15%, 10년 이내 준공)
function saleMarket(l, model, at) {
  const c = lawdOfAddr(l.HSSPLY_ADRES); if (!c) return null;
  const trades = extra().trades[c.lawd] || []; if (!trades.length) return null;
  const area = E.exclusive(model.HOUSE_TY); const price = Number(model.LTTOT_TOP_AMOUNT) || null;
  if (!area || !price) return null;
  const near = trades.filter(t => t.area && t.amount && Math.abs(t.area - area) / area <= 0.15);
  const year = at.getUTCFullYear();
  const fresh = near.filter(t => t.built && t.built >= year - 10);
  const use = fresh.length >= 5 ? fresh : near;
  if (!use.length) return null;
  const m2 = median(use.map(t => t.amount / t.area));
  const mine = price / area;
  return {basis: `${areaName(l.HSSPLY_ADRES)} 최근 6개월 ${fresh.length >= 5 ? '10년 이내 준공 ' : ''}전용 ${Math.round(area * 0.85)}~${Math.round(area * 1.15)}㎡ 실거래 ${use.length}건`,
    count: use.length, local_m2_manwon: r1(m2), my_m2_manwon: r1(mine), diff_pct: m2 ? r1((mine - m2) / m2 * 100) : null,
    local_median_manwon: Math.round(median(use.map(t => t.amount))), examples: use.slice().sort((a, b) => String(b.ym).localeCompare(String(a.ym)) || String(a.name).localeCompare(String(b.name))).slice(0, 3).map(t => ({name: t.name, ym: t.ym, area: t.area, amount: t.amount, built: t.built}))};
}
// 같은 시·군·구 분양권 거래(최근 6개월)
function silvMarket(l) {
  const c = lawdOfAddr(l.HSSPLY_ADRES); if (!c) return null;
  const rows = (extra().silv[c.lawd] || []).filter(t => t.amount && t.area);
  if (!rows.length) return {count: 0};
  return {count: rows.length, m2_manwon: r1(median(rows.map(t => t.amount / t.area))), names: [...new Set(rows.map(t => t.name))].slice(0, 3)};
}

// 마이홈 공고 → 임대·분양 공고 목록 항목
const SIDO = [['서울', /^서울/], ['부산', /^부산/], ['대구', /^대구/], ['인천', /^인천/], ['광주', /^광주/], ['대전', /^대전/], ['울산', /^울산/], ['세종', /^세종/], ['경기', /^경기/], ['강원', /^강원/], ['충북', /^충청북|^충북/], ['충남', /^충청남|^충남/], ['전북', /^전라북|^전북/], ['전남', /^전라남|^전남/], ['경북', /^경상북|^경북/], ['경남', /^경상남|^경남/], ['제주', /^제주/]];
const sidoShort = n => { const t = String(n || '').trim(); const m = SIDO.find(([, re]) => re.test(t)); return m ? m[0] : t.slice(0, 2) || null; };
const d8 = s => /^\d{8}$/.test(String(s || '')) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : (s || null);
const agency = n => /토지주택|LH/i.test(n) ? 'LH' : /서울주택|SH/i.test(n) ? 'SH' : /경기주택|GH/i.test(n) ? 'GH' : /인천도시|iH/i.test(n) ? 'iH' : String(n || '').replace(/(도시공사|도시개발공사|개발공사|공사)$/, '') || '기타';
function myhomeItems() {
  const xs = extra();
  const rent = (xs.myhome_rent || []).map(x => ({source: agency(x.suplyInsttNm), agency: x.suplyInsttNm, id: `MH-${x.pblancId}-${x.houseSn}`, kind: '임대', type: x.suplyTyNm || '임대', title: x.pblancNm, region: sidoShort(x.brtcNm), sigungu: x.signguNm || null, complex: x.hsmpNm || null, address: x.fullAdres || null,
    notice_date: d8(x.rcritPblancDe), apply_begin: d8(x.beginDe), close_date: d8(x.endDe), announce: d8(x.przwnerPresnatnDe), units: Number(x.sumSuplyCo) || null, households: Number(x.totHshldCo) || null,
    deposit: Number(x.rentGtn) || null, rent: Number(x.mtRntchrg) || null, status: x.sttusNm || null, url: x.pcUrl || x.url || null, from: '마이홈'}));
  const sale = (xs.myhome_sale || []).map(x => ({source: agency(x.suplyInsttNm), agency: x.suplyInsttNm, id: `MH-${x.pblancId}-${x.houseSn}`, kind: '분양', type: '공공분양', title: x.pblancNm, region: sidoShort(x.brtcNm), sigungu: x.signguNm || null, complex: x.hsmpNm || null, address: x.fullAdres || null,
    notice_date: d8(x.rcritPblancDe), apply_begin: d8(x.beginDe), close_date: d8(x.endDe), announce: d8(x.przwnerPresnatnDe), units: Number(x.sumSuplyCo) || null, status: x.sttusNm || null, url: x.pcUrl || x.url || null, from: '마이홈'}));
  return [...rent, ...sale];
}

// 임대 공고 하나: 대기 인원, 단지 면적, 주변 전세 시세
function rentalMarket(x) {
  const xs = extra();
  const out = {};
  const nameHit = r => x.complex && r.complex && (r.complex.includes(x.complex) || x.complex.includes(r.complex));
  const waits = (xs.waits || []).filter(w => w.sigungu && x.sigungu && w.sigungu === x.sigungu && nameHit(w));
  if (waits.length) out.wait = {count: waits.reduce((t, w) => t + w.wait, 0), types: [...new Set(waits.map(w => w.type))].slice(0, 3)};
  const c = lawdOfAddr(x.address || `${x.region} ${x.sigungu || ''}`);
  if (c) {
    const cx = (xs.complexes[c.lawd] || []).filter(nameHit);
    const area = median(cx.map(r => r.area));
    if (area) out.area = r1(area);
    const jeonse = (xs.rents[c.lawd] || []).filter(t => t.deposit && !t.rent && t.area);
    if (jeonse.length) {
      const m2 = median(jeonse.map(t => t.deposit / t.area));
      out.local_jeonse_m2_manwon = r1(m2);
      out.local_basis = `${areaName(x.address) || x.sigungu} 최근 3개월 아파트 전세 ${jeonse.length}건`;
      if (area && x.deposit != null) {
        // 월세는 전월세전환율 5.5%로 보증금에 더해 비교(참고 값)
        const conv = (x.deposit + (x.rent || 0) * 12 / 0.055) / 10000;
        out.my_m2_manwon = r1(conv / area);
        out.ratio_pct = m2 ? Math.round(conv / area / m2 * 100) : null;
      }
    }
  }
  return Object.keys(out).length ? out : null;
}

// 청약홈 통계: 지난 12개월 지역 가점제 당첨자 점수, 연령대별 당첨 비중
const AREA_CODE_NM = s => s;
function scoreStats(sido, resideCode) {
  const rows = (extra().stat_score || []).filter(r => r.SUBSCRPT_AREA_CODE_NM === AREA_CODE_NM(sido) && (!resideCode || String(r.RESIDE_SECD).padStart(2, '0') === resideCode) && Number(r.MED_SCORE) > 0);
  if (!rows.length) return null;
  return {months: new Set(rows.map(r => r.STAT_DE)).size, median_of_median: median(rows.map(r => Number(r.MED_SCORE))), avg: r1(median(rows.map(r => Number(r.AVRG_SCORE)))), low_min: Math.min(...rows.map(r => Number(r.LWET_SCORE)).filter(v => v > 0)), top_max: Math.max(...rows.map(r => Number(r.TOP_SCORE)))};
}
function ageStats(age) {
  const w = extra().stat_win_age || []; const q = extra().stat_req_age || [];
  if (!w.length) return null;
  const sum = (rows, k) => rows.reduce((t, r) => t + (Number(r[k]) || 0), 0);
  const keys = ['AGE_30', 'AGE_40', 'AGE_50', 'AGE_60'];
  const wt = keys.reduce((t, k) => t + sum(w, k), 0); const qt = keys.reduce((t, k) => t + sum(q, k), 0);
  const k = age == null ? null : age < 40 ? 'AGE_30' : age < 50 ? 'AGE_40' : age < 60 ? 'AGE_50' : 'AGE_60';
  const label = {AGE_30: '30대 이하', AGE_40: '40대', AGE_50: '50대', AGE_60: '60대 이상'};
  return {group: k ? label[k] : null, win_share: k && wt ? r1(sum(w, k) / wt * 100) : null, req_share: k && qt ? r1(sum(q, k) / qt * 100) : null,
    all: keys.map(x => ({group: label[x], win_share: wt ? r1(sum(w, x) / wt * 100) : null, req_share: qt ? r1(sum(q, x) / qt * 100) : null})), months: new Set(w.map(r => r.STAT_DE)).size};
}

module.exports = {extra, saleMarket, silvMarket, myhomeItems, rentalMarket, scoreStats, ageStats, sidoShort, supplyOf};
