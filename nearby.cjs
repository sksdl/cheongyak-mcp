'use strict';
// 단지 주변 정보(data/nearby.json): 위치, 가까운 역·학교·병원·마트·어린이집·공원과 걸어서 걸리는 시간,
// 주요 도심까지 차로 걸리는 시간, 평면도(세대안내)·E모델하우스·모집공고문 링크.
// 카카오 REST 키(~/.config/contests/kakao.env 안 KAKAO_REST_KEY=...)가 있으면 카카오 로컬(주소·키워드·카테고리 검색)과
// 카카오모빌리티 길찾기(차)를 쓰고, 없으면 OpenStreetMap(Nominatim, Overpass)과 FOSSGIS OSRM으로 낸다.
// 걸어서 걸리는 시간은 둘 다 FOSSGIS OSRM 도보 길찾기(길 따라, 시속 약 5km)로 낸다.
//   node nearby.cjs              접수 중·예정 분양과 접수 중 임대(주소 있는 것) 중 아직 없는 것
//   node nearby.cjs --force      있는 것도 다시
//   node nearby.cjs --id 2026000612   하나만
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const E = require('./engine.cjs');
const M = require('./market.cjs');

const OUT = path.join(__dirname, 'data/nearby.json');
const UA = 'cheongyak-check/0.2 (contest demo; aii.ai.kr/cheongyak)';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FULL = {서울: '서울특별시', 부산: '부산광역시', 대구: '대구광역시', 인천: '인천광역시', 광주: '광주광역시', 대전: '대전광역시', 울산: '울산광역시', 세종: '세종특별자치시', 경기: '경기도', 강원: '강원특별자치도', 충북: '충청북도', 충남: '충청남도', 전북: '전북특별자치도', 전남: '전라남도', 경북: '경상북도', 경남: '경상남도', 제주: '제주특별자치도'};

function kakaoKey() {
  if (process.env.KAKAO_REST_KEY) return process.env.KAKAO_REST_KEY.trim();
  const f = path.join(os.homedir(), '.config/contests/kakao.env');
  if (!fs.existsSync(f)) return null;
  const m = fs.readFileSync(f, 'utf8').match(/^KAKAO_REST_KEY\s*=\s*['"]?([^'"\s]+)/m);
  return m ? m[1] : null;
}
const KEY = kakaoKey();

const R = 6371000;
const dist = (a, b) => { const r = x => x * Math.PI / 180; const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng); const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2; return Math.round(2 * R * Math.asin(Math.sqrt(h))); };

async function getJson(url, headers = {}, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, {headers: {'user-agent': UA, ...headers}, signal: AbortSignal.timeout(40000)});
      if (r.status === 429 || r.status >= 500) throw new Error(`${r.status}`);
      if (!r.ok) return null;
      return await r.json();
    } catch (e) { if (i === tries - 1) { console.error(`  실패 ${url.slice(0, 80)}: ${e.message}`); return null; } await sleep(3000 * (i + 1)); }
  }
}

// ---------- 주요 도심 ----------
const HUB = {
  서울시청: [37.5663, 126.9779], 강남역: [37.4979, 127.0276], 인천시청: [37.4563, 126.7052],
  부산시청: [35.1798, 129.0750], 서면역: [35.1579, 129.0592], 동대구역: [35.8793, 128.6286], 반월당역: [35.8657, 128.5934],
  광주시청: [35.1601, 126.8515], 광주송정역: [35.1375, 126.7910], 대전시청: [36.3505, 127.3848], 대전역: [36.3326, 127.4344],
  울산시청: [35.5394, 129.3114], 울산역: [35.5518, 129.1386], 정부세종청사: [36.5040, 127.2650], 오송역: [36.6200, 127.3270]
};
const BY_SIDO = {서울: ['서울시청', '강남역'], 경기: ['서울시청', '강남역'], 인천: ['인천시청', '서울시청'], 부산: ['부산시청', '서면역'], 대구: ['동대구역', '반월당역'],
  광주: ['광주시청', '광주송정역'], 대전: ['대전시청', '대전역'], 울산: ['울산시청', '울산역'], 세종: ['정부세종청사', '오송역']};
const METRO = ['서울시청', '서면역', '반월당역', '광주시청', '대전시청', '울산시청', '인천시청'];
const hub = name => ({name, lat: HUB[name][0], lng: HUB[name][1]});

// ---------- 위치 ----------
// 견본주택·홍보관은 단지와 다른 곳에 있어서 이름으로 찾을 때 뺀다
const SALES_OFFICE = /견본주택|모델하우스|홍보관|분양사무|분양홍보|주택전시관/;
const shortName = n => String(n || '').replace(/\(.*?\)/g, ' ').replace(/공공분양주택|공공분양|국민임대|행복주택|영구임대|매입임대|아파트$/g, ' ').replace(/\s+/g, ' ').trim();
const cleanAddr = a => String(a || '').replace(/\(.*?\)/g, ' ').replace(/일원|번지|외\s*\d+필지/g, ' ').replace(/[A-Z]?\d*-?\d*\s*(BL|블록|블럭)\b.*/i, ' ').replace(/\s+/g, ' ').trim();

async function kakao(pathq) {
  const j = await getJson(`https://dapi.kakao.com${pathq}`, {authorization: `KakaoAK ${KEY}`});
  await sleep(150);
  return j?.documents || [];
}
async function locateKakao(addr, name, near) {
  const a = cleanAddr(addr);
  let rough = null;
  if (a) {
    const d = (await kakao(`/v2/local/search/address.json?${new URLSearchParams({query: a, size: '1'})}`))[0];
    // 번지(지번 본번)나 도로명 건물번호까지 맞으면 정확한 위치, 동까지만 맞으면 대략
    if (d && (d.road_address || d.address?.main_address_no)) return {lat: +d.y, lng: +d.x, precision: 'address', place: d.address_name};
    if (d) rough = {lat: +d.y, lng: +d.x, precision: 'dong', place: d.address_name};
  }
  const c = rough || near;
  if (name && c) {
    const short = String(name).replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
    const d = (await kakao(`/v2/local/search/keyword.json?${new URLSearchParams({query: short, x: String(c.lng), y: String(c.lat), radius: '15000', size: '5'})}`))
      .find(x => !SALES_OFFICE.test(x.place_name + ' ' + x.category_name));
    if (d) return {lat: +d.y, lng: +d.x, precision: 'name', place: d.place_name};
  }
  return rough;
}
async function locateOsm(q) {
  const j = await getJson('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({q, format: 'jsonv2', countrycodes: 'kr', limit: '1', 'accept-language': 'ko'}));
  await sleep(1200);
  if (!j?.[0]) return null;
  const rank = Number(j[0].place_rank) || 0;
  const place = String(j[0].display_name || '').split(',')[0];
  // 행정복지센터·주민센터를 찍으면 건물이라도 동 중심과 같다
  let precision = rank >= 30 ? 'address' : rank >= 26 ? 'road' : rank >= 16 ? 'dong' : 'sigungu';
  if (/행정복지센터|주민센터|사무소|면사무소|읍사무소/.test(place)) precision = 'dong';
  return {lat: Math.round(+j[0].lat * 1e5) / 1e5, lng: Math.round(+j[0].lon * 1e5) / 1e5, precision, place};
}
// OSM은 번지·동·시군 순서로 찾는다(geocode.cjs와 같은 방식)
function osmQueries(addr, sido, sigungu) {
  const s = FULL[sido] || sido;
  const words = cleanAddr(addr).split(' ');
  const out = [cleanAddr(addr)];
  const i = words.findIndex(w => /[동리가읍면로길]$/.test(w) && !/지구|단지|구역/.test(w));
  if (i > 0) out.push(words.slice(0, i + 1).join(' '));
  out.push(`${s} ${sigungu}`);
  return [...new Set(out.filter(Boolean))];
}

// Photon(OpenStreetMap)으로 단지 이름을 찾는다. 단지 이름이 붙은 버스정류장·건물이 나오면 그 자리를 쓴다.
async function photonName(name, base) {
  const nm = shortName(name).replace(/\s+/g, '');
  if (nm.length < 3) return null;
  const q = {q: shortName(name), limit: '8', lang: 'default'};
  if (base) Object.assign(q, {lat: String(base.lat), lon: String(base.lng)});
  const j = await getJson(`https://photon.komoot.io/api/?${new URLSearchParams(q)}`);
  await sleep(1200);
  for (const f of j?.features || []) {
    const pn = String(f.properties?.name || '').replace(/\s+/g, '');
    const [lng, lat] = f.geometry?.coordinates || [];
    if (!lat || SALES_OFFICE.test(pn) || !(pn.includes(nm) || nm.includes(pn.replace(/아파트$/, '')) && pn.length >= 4)) continue;
    if (base && dist({lat, lng}, base) > 15000) continue;
    return {lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5, precision: 'name', place: f.properties.name};
  }
  return null;
}

async function townHall(sido, sigungu, near) {
  const city = String(sigungu || '').split(' ')[0];
  if (!city) return null;
  const q = `${city}청`;
  if (KEY) {
    const d = (await kakao(`/v2/local/search/keyword.json?${new URLSearchParams({query: q, x: String(near.lng), y: String(near.lat), radius: '20000', size: '1'})}`))[0];
    if (d) return {name: d.place_name, lat: +d.y, lng: +d.x};
  }
  const p = await locateOsm(`${FULL[sido] || sido} ${q}`);
  return p && dist(p, near) < 50000 ? {name: q, lat: p.lat, lng: p.lng} : null;
}

// ---------- 주변 시설 ----------
const CATS = [['station', '역'], ['elementary', '초등학교'], ['middle', '중학교'], ['hospital', '병원'], ['mart', '마트'], ['kids', '어린이집·유치원'], ['park', '공원']];

async function placesKakao(p) {
  const cat = async (code, radius, filter = () => true) => (await kakao(`/v2/local/search/category.json?${new URLSearchParams({category_group_code: code, x: String(p.lng), y: String(p.lat), radius: String(radius), sort: 'distance', size: '15'})}`))
    .filter(filter).map(d => ({name: d.place_name, lat: +d.y, lng: +d.x, dist_m: Number(d.distance), detail: d.category_name}));
  const out = {};
  out.station = (await cat('SW8', 3000)).slice(0, 2);
  const sc = await cat('SC4', 2000);
  out.elementary = sc.filter(x => /초등학교$/.test(x.name)).slice(0, 1);
  out.middle = sc.filter(x => /중학교$/.test(x.name)).slice(0, 1);
  const hp = await cat('HP8', 5000);
  out.hospital = (hp.filter(x => /종합병원|대학병원/.test(x.detail)).slice(0, 1).length ? hp.filter(x => /종합병원|대학병원/.test(x.detail)) : hp).slice(0, 1);
  out.mart = (await cat('MT1', 3000)).slice(0, 1);
  out.kids = (await cat('PS3', 1000)).slice(0, 1);
  const park = (await kakao(`/v2/local/search/keyword.json?${new URLSearchParams({query: '공원', x: String(p.lng), y: String(p.lat), radius: '1500', sort: 'distance', size: '5'})}`)).filter(d => /공원/.test(d.category_name));
  out.park = park.slice(0, 1).map(d => ({name: d.place_name, lat: +d.y, lng: +d.x, dist_m: Number(d.distance)}));
  return out;
}

async function placesOsm(p) {
  const a = `${p.lat},${p.lng}`;
  const q = `[out:json][timeout:40];(
    node(around:3000,${a})["railway"="station"];
    node(around:3000,${a})["public_transport"="station"]["subway"="yes"];
    nwr(around:2000,${a})["amenity"="school"];
    nwr(around:5000,${a})["amenity"="hospital"];
    nwr(around:3000,${a})["shop"~"^(supermarket|department_store|mall)$"];
    nwr(around:1000,${a})["amenity"="kindergarten"];
    nwr(around:1500,${a})["leisure"="park"]["name"];
  );out center tags;`;
  // overpass-api.de가 붐빌 때가 많아(2026-12-07 502·시간 초과) 다른 공개 서버를 먼저 쓴다
  let j = null;
  for (const host of ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass-api.de/api/interpreter']) {
    try {
      const r = await fetch(host, {method: 'POST', headers: {'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded'}, body: `data=${encodeURIComponent(q)}`, signal: AbortSignal.timeout(60000)});
      if (r.ok) j = await r.json().catch(() => null);
    } catch { j = null; }
    await sleep(1500);
    if (j?.elements) break;
    console.error(`  Overpass ${host.split('/')[2]} 실패, 다음 서버`);
  }
  const els = (j?.elements || []).map(e => ({tags: e.tags || {}, lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon})).filter(e => e.lat && (e.tags['name:ko'] || e.tags.name));
  const nm = e => e.tags['name:ko'] || e.tags.name;
  const near = arr => arr.map(e => ({name: nm(e), lat: e.lat, lng: e.lng, dist_m: dist(p, e), tags: e.tags})).sort((x, y) => x.dist_m - y.dist_m);
  const uniq = arr => { const seen = new Set(); return arr.filter(x => { const k = x.name.replace(/역$/, ''); if (seen.has(k)) return false; seen.add(k); return true; }); };
  const out = {};
  out.station = uniq(near(els.filter(e => e.tags.railway === 'station' || e.tags.subway === 'yes'))).slice(0, 2)
    .map(x => ({...x, name: /역$/.test(x.name) ? x.name : `${x.name}역`, detail: x.tags.line || x.tags.operator || undefined}));
  const schools = near(els.filter(e => e.tags.amenity === 'school'));
  out.elementary = schools.filter(x => /초등학교$/.test(x.name)).slice(0, 1);
  out.middle = schools.filter(x => /중학교$/.test(x.name)).slice(0, 1);
  const hp = near(els.filter(e => e.tags.amenity === 'hospital' && /병원|의료원/.test(nm(e))));
  out.hospital = (hp.filter(x => /대학교|종합|의료원|대학병원/.test(x.name)).slice(0, 1).length ? hp.filter(x => /대학교|종합|의료원|대학병원/.test(x.name)) : hp).slice(0, 1);
  const shops = near(els.filter(e => e.tags.shop));
  const big = shops.filter(x => /이마트|홈플러스|롯데마트|코스트코|트레이더스|하나로마트|메가마트|롯데백화점|현대백화점|신세계/.test(x.name));
  out.mart = (big.length ? big : shops.filter(x => x.tags.shop !== 'supermarket' || x.dist_m < 800)).slice(0, 1);
  out.kids = near(els.filter(e => e.tags.amenity === 'kindergarten')).slice(0, 1);
  out.park = near(els.filter(e => e.tags.leisure === 'park')).slice(0, 1);
  for (const k of Object.keys(out)) out[k] = out[k].map(({tags, ...x}) => x);
  return out;
}

// ---------- 걸리는 시간 ----------
async function osrm(profile, a, b) {
  const j = await getJson(`https://routing.openstreetmap.de/routed-${profile}/route/v1/${profile === 'car' ? 'driving' : 'foot'}/${a.lng},${a.lat};${b.lng},${b.lat}?overview=false`);
  await sleep(1100);
  const r = j?.routes?.[0];
  return r ? {min: Math.max(1, Math.round(r.duration / 60)), km: Math.round(r.distance / 100) / 10} : null;
}
async function carKakao(a, b) {
  const j = await getJson(`https://apis-navi.kakaomobility.com/v1/directions?${new URLSearchParams({origin: `${a.lng},${a.lat}`, destination: `${b.lng},${b.lat}`, priority: 'RECOMMEND'})}`, {authorization: `KakaoAK ${KEY}`});
  await sleep(200);
  const s = j?.routes?.[0]?.summary;
  return s ? {min: Math.max(1, Math.round(s.duration / 60)), km: Math.round(s.distance / 100) / 10} : null;
}
const walkGuess = m => Math.max(1, Math.round(m * 1.3 / 75));

// ---------- 분양 홈페이지·청약홈 링크 ----------
async function pageText(url) {
  try {
    const r = await fetch(url, {headers: {'user-agent': 'Mozilla/5.0 (cheongyak-check)'}, redirect: 'follow', signal: AbortSignal.timeout(20000)});
    if (!r.ok) return null;
    return {html: await r.text(), url: r.url};
  } catch { return null; }
}
async function homepageLinks(home) {
  if (!home || /apply\.lh\.or\.kr|myhome\.go\.kr/.test(home)) return {};
  const u = /^https?:/.test(home) ? home : `http://${home}`;
  const pg = await pageText(u);
  if (!pg) return {};
  const as = [...pg.html.matchAll(/<a[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)].map(m => [m[1], m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()]);
  const abs = h => { try { return new URL(h, pg.url).href; } catch { return null; } };
  const pick = res => { for (const re of res) { const hit = as.find(([h, t]) => re.test(t) && !/^javascript:/i.test(h)); if (hit) return abs(hit[0]); } return undefined; };
  return {plan_url: pick([/평면/, /세대\s*안내|세대\s*정보|유니트|유닛|^unit$/i, /타입\s*안내|type/i]), emodel_url: pick([/e\s*-?\s*모델|사이버|견본주택|모델하우스/i])};
}
async function noticePdf(l) {
  const pg = l.PBLANC_URL ? await pageText(l.PBLANC_URL) : null;
  const m = pg?.html.match(/https:\/\/static\.applyhome\.co\.kr\/ai\/aia\/getAtchmnfl\.do\?[^"'\s<>]+/);
  return m ? m[0].replace(/&amp;/g, '&') : undefined;
}

// ---------- 한 곳 ----------
async function build(t) {
  const fallback = t.geo ? {lat: t.geo.lat, lng: t.geo.lng} : null;
  let loc = null;
  if (KEY) loc = await locateKakao(t.address, t.name, fallback);
  if (!loc) {
    const cands = [];
    for (const q of osmQueries(t.address, t.sido, t.sigungu)) { const p = await locateOsm(q); if (p) { cands.push(p); break; } }
    // 주소가 동까지만 맞으면 단지 이름으로 한 번 더 찾는다(가까운 곳만, 견본주택 빼고)
    if (!cands[0] || !['address', 'road'].includes(cands[0].precision)) {
      const base = cands[0] || fallback;
      const p = await photonName(t.name, base);
      if (p) cands.unshift(p);
    }
    loc = cands[0] || null;
  }
  if (!loc && fallback) loc = {...fallback, precision: t.geo.level === 'lot' ? 'road' : t.geo.level || 'sigungu', place: t.geo.place};
  if (!loc) return null;
  const precise = ['address', 'name', 'road'].includes(loc.precision);
  const places = precise ? await (KEY ? placesKakao(loc) : placesOsm(loc)) : {};
  // 걸어서: 가까운 역 둘, 초등학교·중학교는 길 따라 계산하고, 나머지는 직선거리로 어림한다
  for (const [k] of CATS) {
    for (const [i, x] of (places[k] || []).entries()) {
      const walk = (k === 'station' || k === 'elementary' || k === 'middle') && x.dist_m <= 2500 && i < 2 ? await osrm('foot', loc, x) : null;
      x.walk_min = walk ? walk.min : walkGuess(x.dist_m);
      x.walk_how = walk ? '길 따라' : '직선거리 어림';
    }
  }
  const hubs = (BY_SIDO[t.sido] || []).map(hub);
  if (!BY_SIDO[t.sido] || t.sido === '경기') {
    const th = await townHall(t.sido, t.sigungu, loc);
    if (th && dist(th, loc) > 300) hubs.push(th);
  }
  if (!BY_SIDO[t.sido]) {
    const m = METRO.map(hub).map(h => ({...h, d: dist(h, loc)})).sort((x, y) => x.d - y.d)[0];
    if (m && m.d < 80000) hubs.push(m);
  }
  const car = [];
  for (const h of hubs) {
    const r = KEY ? (await carKakao(loc, h)) || (await osrm('car', loc, h)) : await osrm('car', loc, h);
    // 섬(백령도 등)은 배 시간까지 들어가 차로 걸리는 시간이 아니게 된다. 3시간 넘으면 뺀다.
    if (r && r.min <= 180) car.push({name: h.name, lat: h.lat, lng: h.lng, car_min: r.min, km: r.km});
  }
  const links = t.kind === '분양' ? {...await homepageLinks(t.homepage), notice_pdf: await noticePdf(t.raw)} : {};
  return {id: t.id, kind: t.kind, name: t.name, address: t.address, lat: loc.lat, lng: loc.lng, precision: loc.precision, place: loc.place,
    source: KEY ? '카카오 로컬·카카오모빌리티' : 'OpenStreetMap·FOSSGIS OSRM', car_basis: KEY ? '카카오모빌리티 추천 경로(조사한 때 교통)' : '막히지 않을 때 차 기준',
    places, hubs: car, ...links, at: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)};
}

function targets() {
  const S = E.snap();
  const at = (() => { const t = E.D(new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)); const d = E.D(S.as_of); return d && d > t ? d : t; })();
  const geo = fs.existsSync(path.join(__dirname, 'data/geo.json')) ? JSON.parse(fs.readFileSync(path.join(__dirname, 'data/geo.json'), 'utf8')).items : {};
  const out = [];
  for (const l of S.listings) {
    if (E.listingStatus(l, at) === 'closed') continue;
    const {sido, sigungu} = E.placeOf(l);
    out.push({id: String(l.HOUSE_MANAGE_NO), kind: '분양', name: l.HOUSE_NM, address: l.HSSPLY_ADRES, sido, sigungu, homepage: l.HMPG_ADRES, geo: geo[String(l.HOUSE_MANAGE_NO)], raw: l});
  }
  const seen = new Set();
  for (const x of M.myhomeItems()) {
    const cd = E.D(x.close_date);
    if (x.kind !== '임대' || !x.address || !cd || cd < at || seen.has(x.address)) continue;
    seen.add(x.address);
    out.push({id: String(x.id), kind: '임대', name: x.complex ? `${x.complex} ${x.type || ''}`.trim() : x.title, address: x.address, sido: E.normSido(x.region), sigungu: x.sigungu || '', geo: null});
  }
  return out;
}

(async () => {
  const force = process.argv.includes('--force');
  const one = process.argv.includes('--id') ? process.argv[process.argv.indexOf('--id') + 1] : null;
  const data = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {items: {}};
  const list = targets().filter(t => (one ? t.id === one : force || !data.items[t.id]));
  console.log(`주변 정보 만들 곳 ${list.length}곳 (${KEY ? '카카오 키 있음' : '카카오 키 없음, OpenStreetMap'})`);
  for (const t of list) {
    const r = await build(t).catch(e => { console.error(`  ${t.name}: ${e.message}`); return null; });
    if (r) data.items[t.id] = r;
    const st = r?.places?.station?.[0];
    console.log(r ? `${r.precision.padEnd(7)} ${t.kind} ${t.name.slice(0, 30)} | ${st ? `${st.name} 걸어서 ${st.walk_min}분` : '역 없음'} | ${r.hubs.map(h => `${h.name} ${h.car_min}분`).join(', ')}${r.plan_url ? ' | 평면' : ''}` : `못 찾음 ${t.name}`);
    data.updated_at = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
    fs.writeFileSync(OUT, JSON.stringify(data));
  }
})();
