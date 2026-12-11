'use strict';
// 청약홈 공공 API(한국부동산원)에서 분양 공고·주택형·경쟁률·당첨가점·특별공급 신청현황을 받아 스냅샷 하나로 저장한다.
// 심사 기간에는 이 스냅샷만 읽어 같은 입력이면 같은 결과가 나온다. 새로 받을 때만 이 파일을 돌린다.
//   node fetch.cjs --from 2025-06-01 [--to 2026-12-31] [--out data/snapshot.json]
// 인증키: 환경변수 CHEONGYAK_SERVICE_KEY 또는 PUBLIC_DATA_SERVICE_KEY, 없으면 ~/.config/contests/data_go_kr.env, 그다음 ~/codex/c/.env의 KAC_FLIGHT_STATUS_SERVICE_KEY.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');

const BASE = 'https://api.odcloud.kr/api';
const EP = {
  detail: 'ApplyhomeInfoDetailSvc/v1/getAPTLttotPblancDetail',
  model: 'ApplyhomeInfoDetailSvc/v1/getAPTLttotPblancMdl',
  cmpet: 'ApplyhomeInfoCmpetRtSvc/v1/getAPTLttotPblancCmpet',
  score: 'ApplyhomeInfoCmpetRtSvc/v1/getAptLttotPblancScore',
  spsply: 'ApplyhomeInfoCmpetRtSvc/v1/getAPTSpsplyReqstStus'
};

function readEnvFile(file, names) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
      if (m && names.includes(m[1]) && m[2].trim()) return m[2].trim();
    }
  } catch { /* 없음 */ }
  return null;
}
function serviceKey() {
  return process.env.CHEONGYAK_SERVICE_KEY || process.env.PUBLIC_DATA_SERVICE_KEY
    || readEnvFile(path.join(os.homedir(), '.config/contests/data_go_kr.env'), ['CHEONGYAK_SERVICE_KEY', 'PUBLIC_DATA_SERVICE_KEY'])
    || readEnvFile(path.join(os.homedir(), 'codex/c/.env'), ['PUBLIC_DATA_SERVICE_KEY', 'KAC_FLIGHT_STATUS_SERVICE_KEY']);
}

function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {timeout: 30000}, res => {
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch { reject(new Error(`응답 해석 실패 ${res.statusCode}: ${body.slice(0, 200)}`)); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('시간 초과')));
    req.on('error', reject);
  });
}

async function pageAll(ep, cond, key, perPage = 1000) {
  const out = [];
  for (let page = 1; page < 200; page++) {
    const qs = new URLSearchParams({page: String(page), perPage: String(perPage), serviceKey: key});
    for (const [k, v] of Object.entries(cond)) qs.set(k, v);
    let r;
    for (let tryNo = 0; tryNo < 4; tryNo++) {
      try { r = await get(`${BASE}/${ep}?${qs}`); break; } catch (e) { if (tryNo === 3) throw e; await new Promise(s => setTimeout(s, 1500 * (tryNo + 1))); }
    }
    if (r.code && r.code < 0) throw new Error(`${ep}: ${r.msg} (${r.code})`);
    out.push(...(r.data || []));
    if (!r.data || r.data.length < perPage || out.length >= (r.matchCount ?? r.totalCount ?? 0)) break;
  }
  return out;
}

// 공고 하나에 딸린 자료를 공고번호로 받는다. 한꺼번에 너무 많이 부르지 않게 4개씩.
async function perListing(ep, listings, key) {
  const out = [];
  for (let i = 0; i < listings.length; i += 4) {
    const chunk = listings.slice(i, i + 4);
    const rows = await Promise.all(chunk.map(l => pageAll(ep, {'cond[HOUSE_MANAGE_NO::EQ]': l.HOUSE_MANAGE_NO}, key, 500).catch(e => { process.stderr.write(`  ${l.HOUSE_NM}: ${e.message}\n`); return []; })));
    rows.forEach(r => out.push(...r));
  }
  return out;
}

async function main() {
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
  const from = arg('--from', '2025-06-01');
  const to = arg('--to', '2027-12-31');
  const outFile = path.resolve(__dirname, arg('--out', 'data/snapshot.json'));
  const key = serviceKey();
  if (!key) throw new Error('공공데이터포털 인증키가 없습니다.');
  process.stderr.write(`공고 받는 중 (${from} ~ ${to})\n`);
  const listings = await pageAll(EP.detail, {'cond[RCRIT_PBLANC_DE::GTE]': from, 'cond[RCRIT_PBLANC_DE::LTE]': to}, key);
  process.stderr.write(`공고 ${listings.length}건. 주택형·경쟁률·당첨가점·특별공급 받는 중\n`);
  // 주택형·경쟁률·당첨가점·특별공급은 전체가 수만 건뿐이라 1,000건씩 다 받고 고른 공고 것만 남긴다(공고별 호출보다 훨씬 적다).
  const ids = new Set(listings.map(l => String(l.HOUSE_MANAGE_NO)));
  const mine = async ep => (await pageAll(ep, {}, key, 1000)).filter(r => ids.has(String(r.HOUSE_MANAGE_NO)));
  const models = await mine(EP.model);
  const cmpet = await mine(EP.cmpet);
  const scores = await mine(EP.score);
  const spsply = await mine(EP.spsply);
  const snap = {
    source: '한국부동산원 청약홈 분양정보 조회 서비스·청약접수 경쟁률 및 특별공급 신청현황 조회 서비스(공공데이터포털)',
    fetched_at: new Date().toISOString().slice(0, 16).replace('T', ' '),
    as_of: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10),
    range: {from, to},
    counts: {listings: listings.length, models: models.length, cmpet: cmpet.length, scores: scores.length, spsply: spsply.length},
    listings, models, cmpet, scores, spsply
  };
  fs.mkdirSync(path.dirname(outFile), {recursive: true});
  fs.writeFileSync(outFile, JSON.stringify(snap));
  process.stderr.write(`저장 ${outFile} ${JSON.stringify(snap.counts)}\n`);
}

if (require.main === module) main().catch(e => { process.stderr.write(`실패: ${e.message}\n`); process.exit(1); });
module.exports = {serviceKey, pageAll, EP};
