'use strict';
// 임대 공고의 주택형별 대상(대학생·청년·신혼부부·고령자·주거급여 등)과 호수·보증금·월세를 모아 data/supply.json으로 고정한다.
//   마이홈 공고 상세(robots 허용): 공급 표(주택형, 전용면적, 모집호수, 보증금, 월세). 한 쪽에 공고의 모든 단지가 들어 있다.
//   LH 청약플러스 공고 상세: 주택형 이름에 대상이 괄호로 적혀 있다(16형(대학생), 36형(신혼부부)). 마이홈에 대상이 빠진 주택형은 이걸로 채운다.
//   node supply.cjs          접수 중이거나 공고 1개월 안인 임대 공고 중 아직 없는 것만
//   node supply.cjs --all    있는 것도 다시
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const E = require('./engine.cjs');
const M = require('./market.cjs');

const OUT = path.join(__dirname, 'data/supply.json');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {timeout: 30000, headers: {'user-agent': 'Mozilla/5.0 (cheongyak-check)'}}, res => {
      let b = ''; res.setEncoding('utf8'); res.on('data', c => { b += c; }); res.on('end', () => resolve({status: res.statusCode, body: b}));
    });
    req.on('timeout', () => req.destroy(new Error('시간 초과')));
    req.on('error', reject);
  });
}
const num = v => v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v);

// 마이홈 공고 상세의 suplyList.push({...}) 묶음
async function myhomeSupply(pblancId) {
  const r = await get(`https://www.myhome.go.kr/hws/portal/sch/selectRsdtRcritNtcDetailView.do?pblancId=${pblancId}&houseSn=1`);
  if (r.status !== 200) throw new Error(`마이홈 ${r.status}`);
  return parseMyhome(r.body);
}
function parseMyhome(html) {
  return [...html.matchAll(/suplyList\.push\(\{([\s\S]*?)\}\)/g)].map(m => {
    const o = Object.fromEntries([...m[1].matchAll(/(\w+)\s*:\s*"([^"]*)"/g)].map(x => [x[1], x[2].trim()]));
    return {house: Number(o.houseSn), name: o.styleNm, area: num(o.prvuseAr), units: num(o.sumSuplyCo), deposit: num(o.rentGtn), rent: num(o.mtRntchrg)};
  }).filter(t => t.name);
}

// LH 공고 상세의 wrtancHsByfList3.set(...) 묶음(단지 이름, 주택형, 전용면적, 이번 공급 호수)
async function lhSupply(url) {
  const r = await get(url);
  if (r.status !== 200) throw new Error(`LH ${r.status}`);
  return parseLh(r.body);
}
function parseLh(html) {
  return html.split('new Map();').slice(1).map(b => Object.fromEntries([...b.matchAll(/\.set\('(\w+)', '([^']*)'\)/g)].map(x => [x[1], x[2].trim()])))
    .filter(o => o.htyNna).map(o => ({complex: o.sbdLgoNm || '', name: o.htyNna, area: num(o.ddoAr), units: num(o.nowHshCnt), deposit: num(o.lsGmy) || null, rent: num(o.rfe) || null}));
}

const key = s => String(s || '').replace(/행복주택|아파트|임대|단지|\s|역/g, '');
const base = n => String(n || '').replace(/\(.*$/, '').replace(/형$/, '').trim();
const same = (x, y) => x != null && y != null && Math.abs(x - y) < 0.01;
// 마이홈 주택형에 LH 이름(대상 포함)을 붙인다.
// 단지 짝: 이름이 겹치면 10점, 전용면적·호수가 같은 주택형마다 1점, 면적만 같으면 0.3점. 점수 높은 짝부터 하나씩 묶는다(마이홈과 LH의 단지 순서가 다를 수 있다).
// 주택형 짝: 같은 단지 안에서 면적·호수가 같은 것 → 이름·면적이 같은 것 → 면적만 같은 것 → 호수가 같고 면적이 0.5㎡ 안 순서.
function merge(mh, lh, houses) {
  const lhBy = new Map();
  for (const t of lh) { if (!lhBy.has(t.complex)) lhBy.set(t.complex, []); lhBy.get(t.complex).push(t); }
  const mine = h => mh.filter(t => t.house === h.houseSn);
  const pairs = [];
  for (const h of houses) for (const [n, ts] of lhBy) {
    const nameHit = key(n) && key(h.complex) && (key(n).includes(key(h.complex)) || key(h.complex).includes(key(n)));
    const sc = (nameHit ? 10 : 0) + mine(h).reduce((t, m) => t + (ts.some(x => same(x.area, m.area) && x.units === m.units) ? 1 : ts.some(x => same(x.area, m.area)) ? 0.3 : 0), 0);
    if (sc > 0) pairs.push({h: h.id, n, sc});
  }
  pairs.sort((x, y) => y.sc - x.sc);
  const pick = new Map(); const taken = new Set();
  for (const pr of pairs) if (!pick.has(pr.h) && !taken.has(pr.n)) { pick.set(pr.h, pr.n); taken.add(pr.n); }
  const out = {};
  for (const h of houses) {
    const cname = pick.get(h.id) || null;
    const pool = (cname ? lhBy.get(cname) : []).map(t => ({...t, used: false}));
    const take = test => { const t = pool.find(p => !p.used && test(p)); if (t) t.used = true; return t; };
    const ms = mine(h);
    const hit = new Map();
    for (const step of [(p, t) => same(p.area, t.area) && p.units === t.units, (p, t) => base(p.name) === base(t.name) && same(p.area, t.area), (p, t) => same(p.area, t.area), (p, t) => p.units === t.units && Math.abs(p.area - t.area) < 0.5])
      for (const t of ms) if (!hit.has(t)) { const m = take(p => step(p, t)); if (m) hit.set(t, m); }
    const types = ms.map(t => { const m = hit.get(t); return {name: m ? m.name : t.name, myhome_name: m && m.name !== t.name ? t.name : undefined, area: t.area, units: t.units, deposit: t.deposit, rent: t.rent}; });
    for (const p of pool.filter(p => !p.used)) types.push({name: p.name, area: p.area, units: p.units, deposit: p.deposit, rent: p.rent});
    out[h.id] = {complex: h.complex, lh_complex: cname || undefined, types};
  }
  return out;
}

if (require.main === module) (async () => {
  const all = process.argv.includes('--all');
  const S = E.snap();
  const at = E.D(S.as_of) || new Date();
  const active = x => {
    const nd = E.D(x.notice_date); const cd = E.D(x.close_date);
    return cd ? cd >= at : nd ? E.monthsBetween(nd, at) < 1 && nd <= at : false;
  };
  const old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  const items = all ? {} : (old.items || {});
  const errors = [];

  // 마이홈 임대 공고(공고 하나에 단지 여럿 = houseSn)
  const mh = M.myhomeItems().filter(x => x.kind === '임대' && active(x));
  const byP = new Map();
  for (const x of mh) {
    const [, pid, sn] = x.id.match(/^MH-(\d+)-(\d+)$/) || [];
    if (!pid) continue;
    if (!byP.has(pid)) byP.set(pid, []);
    byP.get(pid).push({id: x.id, houseSn: Number(sn), complex: x.complex, url: x.url, source: x.source});
  }
  const todo = [...byP].filter(([, hs]) => hs.some(h => !items[h.id]));
  console.log(`마이홈 임대 공고 ${byP.size}건 중 받을 것 ${todo.length}건`);
  for (const [pid, houses] of todo) {
    try {
      const sup = await myhomeSupply(pid); await sleep(1000);
      const lhUrl = (M.extra().myhome_rent || []).find(r => String(r.pblancId) === pid && /apply\.lh\.or\.kr/.test(r.url || ''))?.url;
      let lh = [];
      if (lhUrl) { lh = await lhSupply(lhUrl).catch(e => { errors.push(`LH ${pid}: ${e.message}`); return []; }); await sleep(1000); }
      Object.assign(items, merge(sup, lh, houses.sort((a, b) => a.houseSn - b.houseSn)));
      console.log(`${pid} 주택형 ${sup.length}개${lh.length ? ` · LH 이름 ${lh.length}개` : ''}`);
    } catch (e) { errors.push(`마이홈 ${pid}: ${e.message}`); console.log(`실패 ${pid} ${e.message}`); }
  }

  // 마이홈에 없는 LH 임대 공고(LH 공고문 API에서 온 것)
  const RT = JSON.parse(fs.readFileSync(path.join(__dirname, 'data/rentals.json'), 'utf8'));
  const norm = t => String(t || '').replace(/\[[^\]]*\]|\([^)]*\)|\s+/g, '');
  const seen = new Set(M.myhomeItems().map(x => norm(x.title)));
  const lhOnly = RT.items.filter(x => x.source === 'LH' && x.kind === '임대' && !seen.has(norm(x.title)) && active(x) && x.url && (all || !items[x.id]));
  console.log(`마이홈에 없는 LH 임대 공고 받을 것 ${lhOnly.length}건`);
  for (const x of lhOnly) {
    try {
      const lh = await lhSupply(x.url); await sleep(1000);
      if (lh.length) items[x.id] = {complex: [...new Set(lh.map(t => t.complex))].join(', '), types: lh.map(t => ({name: t.name, complex: t.complex, area: t.area, units: t.units, deposit: t.deposit, rent: t.rent}))};
      console.log(`${x.id} 주택형 ${lh.length}개`);
    } catch (e) { errors.push(`${x.id}: ${e.message}`); }
  }

  const out = {source: '마이홈 공고 상세 공급 표 + LH 청약플러스 공고 상세 주택형', fetched_at: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' '), as_of: S.as_of, errors, items};
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`저장 ${Object.keys(items).length}곳, 오류 ${errors.length}건`);
})();
module.exports = {parseMyhome, parseLh, merge};
