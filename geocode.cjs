'use strict';
// 공고 단지 주소 → 대략 좌표(data/geo.json). OpenStreetMap Nominatim(키 없음)을 1.2초 간격으로 부른다.
// 돌아온 장소가 건물·길이면 lot, 동·리·읍·면이면 dong, 시·군·구면 sigungu. 정확한 위치는 화면의 카카오맵 링크로 본다.
//   node geocode.cjs            접수 중·예정 공고 중 좌표가 없는 것만
//   node geocode.cjs --recent 120   공고일이 최근 120일 안인 것까지
const fs = require('node:fs');
const path = require('node:path');
const E = require('./engine.cjs');

const OUT = path.join(__dirname, 'data/geo.json');
const FULL = {서울: '서울특별시', 부산: '부산광역시', 대구: '대구광역시', 인천: '인천광역시', 광주: '광주광역시', 대전: '대전광역시', 울산: '울산광역시', 세종: '세종특별자치시', 경기: '경기도', 강원: '강원특별자치도', 충북: '충청북도', 충남: '충청남도', 전북: '전북특별자치도', 전남: '전라남도', 경북: '경상북도', 경남: '경상남도', 제주: '제주특별자치도'};
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 주소에서 찾을 말을 자세한 것부터 굵은 것까지 만든다
function queries(l) {
  const {sido, sigungu} = E.placeOf(l);
  const words = String(l.HSSPLY_ADRES || '').replace(/\(.*?\)/g, ' ').replace(/,/g, ' ').trim().split(/\s+/);
  const skip = 1 + sigungu.split(' ').length;
  const rest = words.slice(skip);
  const emd = [];
  let lot = null;
  for (const w of rest) {
    if (/^(.+[동리가읍면])$/.test(w) && !/지구|단지|구역|블록|일원$/.test(w) && emd.length < 2) emd.push(w);
    else if (emd.length && /^산?\d+(-\d+)?(번지)?$/.test(w)) { lot = w.replace('번지', ''); break; }
    else if (emd.length) break;
  }
  const s = FULL[sido] || sido;
  const gus = [sigungu];
  if (sigungu.includes(' ')) gus.push(sigungu.split(' ')[0]); // 새로 생긴 구(화성시 병점구 등)는 지도에 없을 수 있다
  const out = [];
  for (const g of gus) {
    if (emd.length && lot) out.push({q: `${s} ${g} ${emd.join(' ')} ${lot}`, level: 'lot'});
    if (emd.length > 1) out.push({q: `${s} ${g} ${emd.join(' ')}`, level: 'dong'});
    if (emd.length) out.push({q: `${s} ${g} ${emd[0]}`, level: 'dong'});
  }
  for (const g of gus) out.push({q: `${s} ${g}`, level: 'sigungu'});
  return out;
}

async function find(q) {
  const u = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({q, format: 'jsonv2', countrycodes: 'kr', limit: '1', 'accept-language': 'ko'});
  const r = await fetch(u, {headers: {'user-agent': 'cheongyak-check/0.1 (contest demo)'}});
  if (!r.ok) throw new Error(`Nominatim ${r.status}`);
  const j = await r.json();
  if (!j[0]) return null;
  // 돌아온 장소의 등급으로 정확도를 매긴다(번지를 넣어도 동 중심이 돌아오는 경우가 많다)
  const rank = Number(j[0].place_rank) || 0;
  return {lat: Math.round(+j[0].lat * 1e5) / 1e5, lng: Math.round(+j[0].lon * 1e5) / 1e5, level: rank >= 26 ? 'lot' : rank >= 16 ? 'dong' : 'sigungu', place: String(j[0].display_name || '').split(',')[0]};
}

(async () => {
  const recent = process.argv.includes('--recent') ? Number(process.argv[process.argv.indexOf('--recent') + 1]) : 0;
  const S = E.snap();
  const at = E.D(S.as_of) || new Date();
  const geo = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {source: 'OpenStreetMap Nominatim', items: {}};
  const want = S.listings.filter(l => {
    if (geo.items[String(l.HOUSE_MANAGE_NO)]) return false;
    const st = E.summarizeListing(l, at).status;
    if (st === 'open' || st === 'upcoming') return true;
    const nd = E.D(l.RCRIT_PBLANC_DE);
    return recent && nd && (at - nd) / 864e5 <= recent;
  });
  console.log(`좌표 찾을 공고 ${want.length}건`);
  for (const l of want) {
    let hit = null;
    for (const c of queries(l)) {
      const p = await find(c.q); await sleep(1200);
      if (p) { hit = {...p, q: c.q}; break; }
    }
    if (hit) geo.items[String(l.HOUSE_MANAGE_NO)] = hit;
    console.log(hit ? `${hit.level.padEnd(7)} ${l.HOUSE_NM} ← ${hit.q}` : `못 찾음  ${l.HOUSE_NM} (${l.HSSPLY_ADRES})`);
  }
  geo.updated_at = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  fs.writeFileSync(OUT, JSON.stringify(geo));
})();
