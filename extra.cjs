'use strict';
// 청약 판단에 덧붙이는 공공 API 자료를 한 번에 받아 data/extra.json으로 고정한다.
//   마이홈 공공주택 모집공고(임대·분양), 마이홈 예비입주자 대기현황, 마이홈 공공임대 단지정보,
//   국토부 아파트 매매·전월세·분양권 실거래가, 행안부 법정동코드, 청약홈 신청·당첨자 통계.
//   node extra.cjs   (data/snapshot.json, data/rentals.json을 먼저 받아 둔다)
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const {serviceKey} = require('./fetch.cjs');

const KEY = serviceKey();
const sleep = ms => new Promise(r => setTimeout(r, ms));
function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {timeout: 30000}, res => { let b = ''; res.setEncoding('utf8'); res.on('data', c => { b += c; }); res.on('end', () => resolve({status: res.statusCode, body: b})); });
    req.on('timeout', () => req.destroy(new Error('시간 초과')));
    req.on('error', reject);
  });
}
async function json(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try { const r = await get(url); return JSON.parse(r.body); } catch (e) { if (i === tries - 1) throw e; await sleep(800 * (i + 1)); }
  }
}
async function xmlItems(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await get(url);
      const items = r.body.match(/<item>[\s\S]*?<\/item>/g) || [];
      return items.map(it => Object.fromEntries([...it.matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map(m => [m[1], m[2].trim()])));
    } catch (e) { if (i === 2) throw e; await sleep(800 * (i + 1)); }
  }
}
const q = o => new URLSearchParams({serviceKey: KEY, ...o});
const ym = d => d.toISOString().slice(0, 7).replace('-', '');
const addMonths = (d, n) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + n); return x; };

// ---------- 마이홈 ----------
async function myhome(op, begin, end) {
  const out = [];
  for (let page = 1; page < 30; page++) {
    const j = await json(`https://apis.data.go.kr/1613000/HWSPR02/${op}?${q({numOfRows: '100', pageNo: String(page), yearMtBegin: begin, yearMtEnd: end})}`);
    const body = j?.response?.body; const items = body?.item ? (Array.isArray(body.item) ? body.item : [body.item]) : [];
    out.push(...items);
    if (items.length < 100) break;
    await sleep(200);
  }
  return out;
}
const BRTC = ['11', '26', '27', '28', '29', '30', '31', '36', '41', '42', '51', '43', '44', '45', '52', '46', '47', '48', '50'];
async function waits() {
  const out = [];
  for (const b of BRTC) {
    for (let page = 1; page < 40; page++) {
      const j = await json(`https://apis.data.go.kr/1613000/HWSPR03/moveWaitStsList?${q({numOfRows: '1000', pageNo: String(page), brtcCode: b})}`).catch(() => null);
      const body = j?.response?.body; const items = body?.item ? (Array.isArray(body.item) ? body.item : [body.item]) : [];
      for (const x of items) out.push({inst: x.rtsInsttNm, sido: x.brtcNm, sigungu: x.signguNm, complex: x.hsmpNm, type: x.suplyTyNm, house: x.houseTyNm, style: x.styleNm, wait: Number(x.waitCo) || 0, out: Number(x.trmnatCo) || 0});
      if (items.length < 1000) break;
      await sleep(200);
    }
  }
  return out;
}
async function complexes(sidoCd, sggCd) {
  const out = [];
  for (let page = 1; page < 10; page++) {
    const j = await json(`https://apis.data.go.kr/1613000/HWSPR04/rentalHouseGwList?${q({numOfRows: '500', pageNo: String(page), brtcCode: sidoCd, signguCode: sggCd})}`).catch(() => null);
    const body = j?.response?.body; const items = body?.item ? (Array.isArray(body.item) ? body.item : [body.item]) : [];
    for (const x of items) out.push({inst: x.insttNm, sido: x.brtcNm, sigungu: x.signguNm, complex: x.hsmpNm, address: x.rnAdres, built: x.competDe || null, households: Number(x.hshldCo) || null, type: x.suplyTyNm, style: x.styleNm, area: Number(x.suplyPrvuseAr) || null, deposit: Number(x.bassRentGtn) || null, rent: Number(x.bassMtRntchrg) || null});
    if (items.length < 500) break;
  }
  return out;
}

// ---------- 법정동코드 ----------
const lawd = {};
async function lawdOf(fullName) {
  if (lawd[fullName]) return lawd[fullName];
  // 2026년 새 행정구역 이름이 법정동코드표에 아직 없으면 옛 이름으로도 찾는다
  const rest = fullName.split(' ').slice(1).join(' ');
  const names = [fullName];
  if (/^전남광주통합특별시/.test(fullName)) names.push(`전라남도 ${rest}`, `광주광역시 ${rest}`);
  if (/^강원특별자치도/.test(fullName)) names.push(`강원도 ${rest}`);
  if (/^전북특별자치도/.test(fullName)) names.push(`전라북도 ${rest}`);
  for (const name of names) {
    for (let t = 0; t < 3; t++) {
      const j = await json(`https://apis.data.go.kr/1741000/StanReginCd/getStanReginCdList?${q({type: 'json', pageNo: '1', numOfRows: '20', locatadd_nm: name})}`).catch(() => null);
      const rows = (j?.StanReginCd || []).flatMap(x => x.row || []);
      await sleep(400);
      if (!j) continue;
      // 결과가 동 단위부터 올 수 있어, 이름이 맞는 아무 행의 앞 5자리(시·도 2 + 시·군·구 3)를 쓴다
      const hit = rows.find(r => r.locatadd_nm === name) || rows.find(r => String(r.locatadd_nm).startsWith(`${name} `));
      if (hit) return (lawd[fullName] = {lawd: hit.region_cd.slice(0, 5), sido: hit.sido_cd, sgg: hit.sgg_cd, name});
      break;
    }
  }
  return (lawd[fullName] = null);
}
// 주소에서 "시·도 시·군·구" 정식 이름(예: 경기도 용인시 처인구)
function areaName(addr) {
  const p = String(addr || '').trim().split(/\s+/);
  if (!p.length) return null;
  let name = p[0];
  if (p[1]) name += ` ${p[1]}`;
  if (/시$/.test(p[1] || '') && /구$/.test(p[2] || '')) name += ` ${p[2]}`;
  return name;
}

// ---------- 실거래가 ----------
async function rtms(kind, lawdCd, months) {
  const ep = {trade: 'RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev', rent: 'RTMSDataSvcAptRent/getRTMSDataSvcAptRent', silv: 'RTMSDataSvcSilvTrade/getRTMSDataSvcSilvTrade'}[kind];
  const out = [];
  for (const m of months) {
    for (let page = 1; page < 10; page++) {
      const items = await xmlItems(`https://apis.data.go.kr/1613000/${ep}?${q({LAWD_CD: lawdCd, DEAL_YMD: m, pageNo: String(page), numOfRows: '1000'})}`).catch(() => []);
      for (const x of items) {
        if (x.cdealType && x.cdealType.trim()) continue; // 해제된 거래 제외
        const amt = Number(String(x.dealAmount || '').replace(/,/g, '')) || null;
        out.push({ym: m, name: x.aptNm, area: Number(x.excluUseAr) || null, built: Number(x.buildYear) || null, amount: amt, deposit: Number(String(x.deposit || '').replace(/,/g, '')) || null, rent: Number(String(x.monthlyRent || '').replace(/,/g, '')) || 0, kind: x.ownershipGbn || null});
      }
      if (items.length < 1000) break;
    }
    await sleep(150);
  }
  return out;
}

// ---------- 청약홈 통계 ----------
async function stat(op, from) {
  const out = [];
  for (let page = 1; page < 20; page++) {
    const j = await json(`https://api.odcloud.kr/api/ApplyhomeStatSvc/v1/${op}?${q({page: String(page), perPage: '1000', 'cond[STAT_DE::GTE]': from})}`).catch(() => null);
    out.push(...(j?.data || []));
    if (!j?.data || j.data.length < 1000) break;
  }
  return out;
}

async function main() {
  const dir = path.join(__dirname, 'data');
  const snap = JSON.parse(fs.readFileSync(path.join(dir, 'snapshot.json'), 'utf8'));
  const asOf = new Date(`${snap.as_of}T00:00:00Z`);
  const log = m => process.stderr.write(m + '\n');
  const out = {fetched_at: new Date().toISOString().slice(0, 16).replace('T', ' '), as_of: snap.as_of, errors: []};

  log('마이홈 모집공고');
  const b = ym(addMonths(asOf, -2)); const e = ym(addMonths(asOf, 1));
  out.myhome_rent = await myhome('rsdtRcritNtcList', b, e).catch(x => { out.errors.push(`마이홈 임대: ${x.message}`); return []; });
  out.myhome_sale = await myhome('ltRsdtRcritNtcList', b, e).catch(x => { out.errors.push(`마이홈 분양: ${x.message}`); return []; });

  log('예비입주자 대기현황');
  out.waits = await waits().catch(x => { out.errors.push(`대기현황: ${x.message}`); return []; });

  // 실거래가를 볼 시·군·구: 접수 중·예정 분양 단지 + 마이홈 임대 공고
  const E = require('./engine.cjs');
  const active = snap.listings.filter(l => E.listingStatus(l, asOf) !== 'closed');
  const areas = new Set(active.map(l => areaName(l.HSSPLY_ADRES)).filter(Boolean));
  const rentAreas = new Set(out.myhome_rent.map(x => areaName(x.fullAdres) || `${x.brtcNm} ${x.signguNm}`).filter(Boolean));
  out.lawd = {};
  for (const a of new Set([...areas, ...rentAreas])) out.lawd[a] = await lawdOf(a);

  const months6 = [...Array(6)].map((_, i) => ym(addMonths(asOf, -i - 1)));
  const months3 = months6.slice(0, 3);
  const prev = fs.existsSync(path.join(dir, 'extra.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'extra.json'), 'utf8')) : null;
  const reuse = prev && prev.as_of === out.as_of;
  out.trades = reuse ? prev.trades : {}; out.silv = reuse ? prev.silv : {}; out.rents = reuse ? prev.rents : {}; out.complexes = reuse ? prev.complexes : {};
  for (const a of areas) {
    const c = out.lawd[a]; if (!c || out.trades[c.lawd]) continue;
    log(`실거래 ${a}`);
    out.trades[c.lawd] = await rtms('trade', c.lawd, months6);
    out.silv[c.lawd] = await rtms('silv', c.lawd, months6);
  }
  for (const a of rentAreas) {
    const c = out.lawd[a]; if (!c) continue;
    if (!out.rents[c.lawd]) { log(`전월세 ${a}`); out.rents[c.lawd] = await rtms('rent', c.lawd, months3); }
    if (!out.complexes[c.lawd]) out.complexes[c.lawd] = await complexes(c.sido, c.sgg);
  }

  log('청약홈 신청·당첨자 통계');
  const from = ym(addMonths(asOf, -12));
  out.stat_score = await stat('getAPTApsPrzwnerStat', from);
  out.stat_win_age = await stat('getAPTPrzwnerAgeStat', from);
  out.stat_req_age = await stat('getAPTReqstAgeStat', from);
  out.stat_rate = await stat('getAPTCmpetrtAreaStat', from);

  // 쓰는 칸만 남겨 파일을 줄인다
  for (const k of Object.keys(out.rents)) out.rents[k] = out.rents[k].filter(t => t.deposit && !t.rent && t.area).map(t => ({area: t.area, deposit: t.deposit}));
  for (const k of Object.keys(out.trades)) out.trades[k] = out.trades[k].map(t => ({ym: t.ym, name: t.name, area: t.area, built: t.built, amount: t.amount}));
  for (const k of Object.keys(out.silv)) out.silv[k] = out.silv[k].map(t => ({ym: t.ym, name: t.name, area: t.area, amount: t.amount}));
  const rentNames = new Set(out.myhome_rent.map(x => x.hsmpNm).filter(Boolean));
  for (const k of Object.keys(out.complexes)) out.complexes[k] = out.complexes[k].filter(c => [...rentNames].some(n => c.complex && (c.complex.includes(n) || n.includes(c.complex)))).map(c => ({complex: c.complex, sigungu: c.sigungu, area: c.area, deposit: c.deposit, rent: c.rent, built: c.built, households: c.households}));
  out.counts = {myhome_rent: out.myhome_rent.length, myhome_sale: out.myhome_sale.length, waits: out.waits.length, lawd: Object.keys(out.lawd).length,
    trades: Object.values(out.trades).reduce((t, x) => t + x.length, 0), silv: Object.values(out.silv).reduce((t, x) => t + x.length, 0),
    rents: Object.values(out.rents).reduce((t, x) => t + x.length, 0), complexes: Object.values(out.complexes).reduce((t, x) => t + x.length, 0),
    stat_score: out.stat_score.length, stat_win_age: out.stat_win_age.length, stat_rate: out.stat_rate.length};
  fs.writeFileSync(path.join(dir, 'extra.json'), JSON.stringify(out));
  log(`저장 data/extra.json ${JSON.stringify(out.counts)}${out.errors.length ? ' 오류: ' + out.errors.join(' / ') : ''}`);
}

if (require.main === module) main().catch(e => { process.stderr.write(`실패: ${e.message}\n`); process.exit(1); });
module.exports = {areaName};
