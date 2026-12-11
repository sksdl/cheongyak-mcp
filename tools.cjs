'use strict';
// MCP 도구 구현. 모델은 묻고 도구를 고르고 설명만 한다. 자격·가점·가능성·위험은 이 파일의 결과를 그대로 쓴다.
const E = require('./engine.cjs');
const C = require('./chance.cjs');
const M = require('./market.cjs');
const {D, iso, R} = E;

// 기준일을 따로 주지 않으면 오늘(한국 시간)로 본다. 자료 받은 날보다 이르면 자료 날짜로 본다.
// 접수가 끝난 공고를 추천하지 않으려는 것. 검사에서는 CY_TODAY로 날짜를 고정한다.
const todayKst = () => E.D(process.env.CY_TODAY) || E.D(new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10));
const dataDate = () => E.D(E.snap().as_of) || E.D(E.snap().fetched_at) || E.D(E.R.basis_date);
const asOfOf = a => { const x = E.D(a.as_of); if (x) return x; const t = todayKst(), d = dataDate(); return t > d ? t : d; };

function snapshotInfo() {
  const S = E.snap();
  const RT = rentals();
  return {today: iso(asOfOf({})), data_date: iso(dataDate()), fetched_at: S.fetched_at, as_of: S.as_of || null, source: S.source || null, counts: {listings: S.listings.length, models: S.models.length, scores: S.scores.length, cmpet: S.cmpet.length, spsply: S.spsply.length, lh_rentals: RT.items.filter(x => x.source === 'LH').length, sh_rentals: RT.items.filter(x => x.source === 'SH').length}, rentals_fetched_at: RT.fetched_at, sample: !!S.sample};
}

function checkProfile(a) { return E.checkProfile(a.profile || {}, a.as_of); }

// 지금 상황이 그대로일 때 앞으로 3년 안에 가점이 오르는 날. 한 달씩 보다가 바뀐 달 안에서 날짜를 좁힌다.
function addMonths(d, n) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)); x.setUTCDate(Math.min(d.getUTCDate(), new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate())); return x; }
function scoreTimeline(p, at, months = 36, max = 3) {
  const out = [];
  let prevAt = at; let prev = E.calcScore(p, at);
  for (let i = 1; i <= months && out.length < max; i++) {
    const t = addMonths(at, i);
    const sc = E.calcScore(p, t);
    if (sc.total === prev.total) { prevAt = t; continue; }
    let lo = prevAt.getTime(); let hi = t.getTime();
    while (hi - lo > 864e5) { const mid = lo + Math.floor((hi - lo) / 864e5 / 2) * 864e5; if (E.calcScore(p, new Date(mid)).total === prev.total) lo = mid; else hi = mid; }
    const day = new Date(hi); const got = E.calcScore(p, day);
    const why = got.parts.map((x, k) => x.points !== prev.parts[k].points ? `${x.item} ${prev.parts[k].points}점에서 ${x.points}점` : null).filter(Boolean).join(', ');
    out.push({date: E.withDay(iso(day)), total: got.total, gain: got.total - prev.total, why});
    prev = got; prevAt = day;
    if (prevAt.getTime() < t.getTime()) i--; // 같은 달 안에 또 바뀌는지 한 번 더 본다
    else prevAt = t;
  }
  return out;
}

function calcScore(a) {
  const at = asOfOf(a);
  const out = E.calcScore(a.profile || {}, at);
  out.next_up = scoreTimeline(a.profile || {}, at);
  out.next_up_note = out.next_up.length ? '결혼·이사·출산·주택 구입 없이 지금 그대로일 때입니다.' : '지금 그대로면 3년 안에 오르는 날이 없습니다.';
  const claimed = Number(a.profile?.claimed_score);
  if (Number.isFinite(claimed) && claimed !== out.total) {
    out.claimed = claimed;
    out.notes.unshift({level: '주의', text: `직접 계산한 ${claimed}점과 ${out.total}점이 ${Math.abs(claimed - out.total)}점 다릅니다. 높게 적어 당첨되면 부적격으로 취소될 수 있습니다.`});
  }
  return out;
}

function prefsOk(p, l, m) {
  const pr = p.prefs || {};
  const {sido} = E.placeOf(l);
  if (Array.isArray(pr.regions) && pr.regions.length && !pr.regions.map(E.normSido).includes(sido)) return false;
  const area = E.exclusive(m.HOUSE_TY);
  if (Array.isArray(pr.sizes) && pr.sizes.length && !pr.sizes.includes(E.band(area))) return false;
  const price = Number(m.LTTOT_TOP_AMOUNT || 0) * 10000;
  if (pr.max_price && price && price > Number(pr.max_price)) return false;
  return true;
}

function findListings(a) {
  const at = asOfOf(a);
  const p = a.profile || {};
  const want = a.status || 'active';
  const S = E.snap();
  const rows = [];
  for (const l of S.listings) {
    const st = E.listingStatus(l, at);
    if (want === 'active' ? st === 'closed' : want !== 'all' && st !== want) continue;
    const reside = C.resideClass(p, l);
    if (p.residence?.sido && !reside.code) continue;
    const models = E.modelsOf(l.HOUSE_MANAGE_NO).filter(m => prefsOk(p, l, m));
    if (!models.length) continue;
    rows.push({...E.summarizeListing(l, at), reside: reside.label, types: models.map(m => ({house_ty: m.HOUSE_TY, area: E.exclusive(m.HOUSE_TY), pyeong: E.exclusive(m.HOUSE_TY) ? Math.round(E.exclusive(m.HOUSE_TY) / 3.3058 * 10) / 10 : null, supply_pyeong: Number(m.SUPLY_AR) ? Math.round(Number(m.SUPLY_AR) / 3.3058) : null, general_units: Number(m.SUPLY_HSHLDCO || 0), special_units: Number(m.SPSPLY_HSHLDCO || 0), price_manwon: Number(m.LTTOT_TOP_AMOUNT || 0) || null}))});
  }
  rows.sort((x, y) => String(x.schedule.rank1_local[0] || x.notice_date).localeCompare(String(y.schedule.rank1_local[0] || y.notice_date)) || x.id.localeCompare(y.id));
  return {as_of: iso(at), data_date: iso(dataDate()), count: rows.length, listings: rows.slice(0, a.limit || 30)};
}

function estimateChance(a) {
  const at = asOfOf(a);
  const p = a.profile || {};
  const l = E.snap().byId.get(String(a.listing_id));
  if (!l) throw new Error('공고 번호를 찾지 못했습니다. find_listings 결과의 id를 넣어 주세요.');
  const score = E.calcScore(p, at).total;
  const models = E.modelsOf(l.HOUSE_MANAGE_NO).filter(m => !a.house_ty || m.HOUSE_TY === a.house_ty);
  return {as_of: iso(at), data_date: iso(dataDate()), listing: {...E.summarizeListing(l, at), silv: M.silvMarket(l)}, calendar_url: calendarUrl(l.HOUSE_MANAGE_NO), map_page: mapPage(l.HOUSE_MANAGE_NO), nearby: nearbyOf(l.HOUSE_MANAGE_NO), my_score: score, types: models.map(m => ({...C.estimate(p, l, m, score, at), market: M.saleMarket(l, m, at)})), method: METHOD};
}

const METHOD = '기준일 전 12개월 같은 시·군·구(3곳 미만이면 같은 시·도), 같은 면적대 지난 단지마다 내가 같은 조건으로 넣었다면 당첨됐을 확률을 계산해 평균한다. 해당지역 우선과 미달, 실제 최저 당첨가점, 1순위 경쟁률, 추첨 물량 비율, 추첨 물량의 무주택자 우선을 넣는다. 앞으로 열릴 단지의 실제 경쟁률은 모르므로 참고 값이다.';

// 메인: 내가 넣을 수 있는 단지를 가능성 순으로, 지역별로
function rankOptions(a) {
  const at = asOfOf(a);
  const p = a.profile || {};
  const sc = E.calcScore(p, at);
  const S = E.snap();
  const items = [];
  for (const l of S.listings) {
    if (E.listingStatus(l, at) === 'closed') continue;
    const reside = C.resideClass(p, l);
    if (!reside.code) continue;
    const models = E.modelsOf(l.HOUSE_MANAGE_NO).filter(m => prefsOk(p, l, m));
    if (!models.length) continue;
    const ests = models.map(m => ({...C.estimate(p, l, m, sc.total, at), market: M.saleMarket(l, m, at)}));
    ests.sort((x, y) => (y.chance ?? -1) - (x.chance ?? -1) || String(x.house_ty).localeCompare(String(y.house_ty)));
    const best = ests[0];
    items.push({listing: {...E.summarizeListing(l, at), silv: M.silvMarket(l)}, calendar_url: calendarUrl(l.HOUSE_MANAGE_NO), map_page: mapPage(l.HOUSE_MANAGE_NO), near: nearLine(nearbyOf(l.HOUSE_MANAGE_NO)), best, others: ests.slice(1, 4).map(e => ({house_ty: e.house_ty, chance: e.chance, price_manwon: e.price_manwon}))});
  }
  items.sort((x, y) => (y.best.chance ?? -1) - (x.best.chance ?? -1) || String(x.listing.notice_date).localeCompare(String(y.listing.notice_date)) || x.listing.id.localeCompare(y.listing.id));
  // 넣을 단지가 거의 없으면 최근 2주 안에 접수가 끝난 단지를 참고로 붙인다(다음 공고 때 비슷한 단지를 볼 때 쓰라고)
  let recentClosed;
  if (items.length < 3) {
    const rc = [];
    for (const l of S.listings) {
      if (E.listingStatus(l, at) !== 'closed') continue;
      const end = D(l.GNRL_RNK2_ETC_AREA_ENDDE) || D(l.GNRL_RNK2_CRSPAREA_ENDDE) || D(l.RCEPT_ENDDE) || D(l.GNRL_RNK1_CRSPAREA_ENDDE);
      if (!end || (at - end) / 864e5 > 14) continue;
      if (!C.resideClass(p, l).code) continue;
      const models = E.modelsOf(l.HOUSE_MANAGE_NO).filter(m => prefsOk(p, l, m));
      if (!models.length) continue;
      const best = models.map(m => C.estimate(p, l, m, sc.total, at)).sort((x, y) => (y.chance ?? -1) - (x.chance ?? -1))[0];
      rc.push({id: String(l.HOUSE_MANAGE_NO), name: l.HOUSE_NM, where: [E.placeOf(l).sido, E.placeOf(l).sigungu].filter(Boolean).join(' '), closed_on: iso(end), house_ty: best.house_ty, chance: best.chance});
    }
    recentClosed = rc.sort((x, y) => (y.chance ?? -1) - (x.chance ?? -1) || y.closed_on.localeCompare(x.closed_on) || x.id.localeCompare(y.id)).slice(0, 3);
  }
  const regions = {};
  for (const it of items) {
    const k = it.listing.sido;
    regions[k] = regions[k] || {sido: k, count: 0, best_chance: null, best_name: null};
    regions[k].count++;
    if ((it.best.chance ?? -1) > (regions[k].best_chance ?? -1)) { regions[k].best_chance = it.best.chance; regions[k].best_name = it.listing.name; }
  }
  return {
    as_of: iso(at), data_date: iso(dataDate()), my_score: sc.total, score_parts: sc.parts.map(x => ({item: x.item, points: x.points, max: x.max})),
    count: items.length, options: items.slice(0, a.limit || 10),
    ...(recentClosed ? {recent_closed: recentClosed, none_note: items.length ? '접수 전·접수 중인 단지가 적습니다.' : `오늘(${iso(at)}) 넣을 수 있는 분양 단지가 자료(${iso(dataDate())} 기준)에 없습니다. 새 공고는 보통 접수 열흘쯤 전에 나옵니다.`} : {}),
    regions: Object.values(regions).sort((x, y) => (y.best_chance ?? -1) - (x.best_chance ?? -1) || x.sido.localeCompare(y.sido)),
    rentals: findRentals({profile: p, as_of: iso(at), limit: 8}).items,
    stats: {score: p.residence?.sido ? M.scoreStats(E.normSido(p.residence.sido), '01') : null, age: M.ageStats(D(p.birth) ? E.yearsBetween(D(p.birth), at) : null)},
    method: METHOD
  };
}

// ---------- LH·SH 임대 ----------
const fs = require('node:fs');
const path = require('node:path');
let RENT = null;
function rentals() {
  if (RENT) return RENT;
  const f = process.env.CHEONGYAK_RENTALS || path.join(__dirname, 'data/rentals.json');
  RENT = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {items: [], fetched_at: null};
  return RENT;
}
const YOUTH = /청년|역세권|자립준비/; const NEWLY = /신혼|신생아|신혼희망/; const ELDER = /고령|어르신|노인|홀몸/;
// 주택형 이름에 적힌 대상: 16형(대학생), 36A(신혼부부·한부모가족), 고령자형, 29(주거약자). data/supply.json(마이홈·LH 공고 상세)에서 온다.
const TARGETS = [['student', /대학생/, '대학생'], ['youth', /청년|사회초년|사초/, '청년'], ['newly', /신혼|한부모|신생아|예비부부/, '신혼부부·한부모'],
  ['elder', /고령|실버/, '고령자'], ['benefit', /주거급여|수급자/, '주거급여 수급자'], ['weak', /주거약자/, '주거약자'], ['worker', /산단|산업단지|근로자/, '산업단지 근로자'], ['general', /일반/, '일반']];
const targetsOf = name => TARGETS.filter(([, re]) => re.test(String(name || ''))).map(([code, , ko]) => ({code, ko}));
function who(p, at) {
  const birth = D(p.birth); const age = birth ? E.yearsBetween(birth, at) : null;
  const md = D(p.marriage_date);
  const kids = (p.dependents || []).some(d => d.relation === '태아' || (['자녀', '아들', '딸'].includes(d.relation) && D(d.birth) && E.yearsBetween(D(d.birth), at) < 7));
  return {age, young: age != null && age >= 19 && age <= 39 && !p.married, newly: !!((p.married && md && E.monthsBetween(md, at) < 84) || kids), old: age != null && age >= 65};
}
// 대상 하나에 내가 맞는지. ok: true 맞음, false 아님, null 공고문 확인
function targetFit(p, code, w) {
  switch (code) {
    case 'student': return p.student === true ? (p.married ? {ok: false, why: '대학생 몫은 미혼만'} : {ok: true}) : {ok: false, why: '대학생만'};
    case 'youth': return w.age == null ? {ok: null, why: '청년(만 19~39세 미혼)만'} : w.young ? {ok: true} : {ok: false, why: '청년(만 19~39세 미혼)만'};
    case 'newly': return w.newly ? {ok: true} : {ok: false, why: '신혼부부·한부모만'};
    case 'elder': return w.old ? {ok: true} : {ok: w.age == null ? null : false, why: '고령자(만 65세 이상)만'};
    case 'benefit': return p.housing_benefit === true ? {ok: true} : {ok: false, why: '주거급여 수급자만'};
    case 'weak': return w.old ? {ok: true} : {ok: null, why: '주거약자(65세 이상·장애인 등) 먼저'};
    case 'general': return {ok: true};
    default: return {ok: null, why: '산업단지 근로자 몫(공고문 확인)'};
  }
}
// 주택형 하나: 대상이 여럿이면(대학생·청년) 하나라도 맞으면 된다. 대상 표기가 없는 행복주택 주택형은 계층으로 본다.
function typeFit(p, t, w, happy) {
  const ts = targetsOf(t.name);
  if (!ts.length) return happy ? (w.young || w.newly || w.old || p.housing_benefit || (p.student && !p.married) ? {ok: true, target: null} : {ok: false, target: null, why: '행복주택 계층(청년·신혼·고령자 등)만'}) : {ok: true, target: null};
  const fs_ = ts.map(x => targetFit(p, x.code, w));
  const ok = fs_.some(f => f.ok === true) ? true : fs_.some(f => f.ok == null) ? null : false;
  return {ok, target: ts.map(x => x.ko).join('·'), codes: ts.map(x => x.code), why: ok === true ? undefined : fs_.map(f => f.why).filter(Boolean).join(', ')};
}
// 임대 공고 하나에 대한 기본 자격(대상 계층·무주택·소득 비율). 세부 소득·자산 기준과 순위는 공고문마다 달라 공고문 확인으로 남긴다.
// 주택형마다 대상이 적혀 있으면(행복주택 16형(대학생) 등) 주택형별로 보고, 내가 넣을 수 있는 주택형의 보증금·월세를 고른다(pick).
function rentalCheck(p, x, at) {
  const checks = [];
  let ok = true; let unsure = false;
  const t = `${x.type} ${x.title}`;
  const w = who(p, at);
  const age = w.age;
  const homes = Number(p.homes_owned || 0);
  const types = (x.types || []).filter(y => y.units == null || y.units > 0);
  let fits = null; let pick = null;
  if (types.some(y => targetsOf(y.name).length)) {
    fits = types.map(y => ({...y, ...typeFit(p, y, w, /행복주택/.test(t))}));
    const yes = fits.filter(f => f.ok === true); const maybe = fits.filter(f => f.ok == null); const no = fits.filter(f => f.ok === false);
    pick = yes[0] || maybe[0] || null;
    const nm = f => `${f.name}${f.units ? ` ${f.units}호` : ''}`;
    if (yes.length) checks.push(`넣을 수 있는 주택형 ${yes.map(nm).join(', ')}`);
    else if (maybe.length) { unsure = true; checks.push(`확인할 주택형 ${maybe.map(f => `${nm(f)}(${f.why})`).join(', ')}`); }
    else { ok = false; checks.push('주택형마다 대상이 정해져 있는데 내 조건에 맞는 주택형이 없음'); }
    if (no.length) checks.push(no.map(f => `${f.name} ${f.why}`).join(', '));
    if (p.student == null && no.some(f => f.codes?.includes('student'))) checks.push('대학생이면 내 정보에서 대학생을 표시하세요');
  } else if (YOUTH.test(t)) {
    if (age != null && (age < 19 || age > 39)) { ok = false; checks.push(`청년(만 19~39세) 대상, 지금 만 ${age}세`); }
    if (p.married && !/신혼/.test(t)) { unsure = true; checks.push('청년형은 대부분 미혼만(공고문 확인)'); }
    if (/자립준비/.test(t)) { unsure = true; checks.push('자립준비청년(보호가 끝난 청년) 대상'); }
  } else if (NEWLY.test(t)) {
    if (!w.newly) { ok = false; checks.push('신혼(혼인 7년 이내)·예비신혼·6세 이하 자녀 가구 대상'); }
  } else if (ELDER.test(t)) {
    if (age != null && age < 65) { ok = false; checks.push(`고령자(만 65세 이상) 대상, 지금 만 ${age}세`); }
  } else if (/행복주택/.test(t)) {
    // 행복주택은 계층별 공급: 대학생·청년(만 19~39세 미혼), 신혼부부(혼인 7년 이내·예비·6세 이하 자녀), 고령자(65세 이상), 주거급여수급자
    // 주택형별 대상을 모를 때만 여기로 온다. 공고에 따라 대학생 몫만 있는 단지도 있다.
    if (w.young) checks.push('청년 계층(만 19~39세 미혼)');
    else if (w.newly) checks.push('신혼부부·한부모 계층');
    else if (w.old) checks.push('고령자 계층');
    else if (p.student && !p.married) checks.push('대학생 계층');
    else if (p.housing_benefit) checks.push('주거급여 수급자 계층');
    else { ok = false; checks.push('행복주택 계층(청년·신혼·고령자·주거급여 수급자)에 해당하지 않음'); }
    if (ok) checks.push('주택형별 대상(대학생 몫 등)은 공고문 확인');
  } else if (/영구임대/.test(t)) { unsure = true; checks.push('영구임대는 생계·의료급여 수급자, 국가유공자 등 대상(공고문 확인)'); }
  else if (/의료안심/.test(t)) { unsure = true; checks.push('의료안심주택은 대상 질환·소득 기준이 따로 있음(공고문 확인)'); }
  if (homes > 0) { ok = false; checks.push('공공임대는 무주택 세대구성원만'); }
  const size = 1 + (p.married ? 1 : 0) + (p.dependents || []).filter(d => d.relation !== '배우자').length;
  const base = R.rental.income_100[String(Math.min(size, 4))];
  const inc = Number(p.income_monthly ?? NaN);
  const pct = Number.isFinite(inc) && base && size <= 4 ? Math.round(inc / base * 1000) / 10 : null;
  if (pct != null) checks.push(`가구 소득은 공공임대 기준(마이홈 2026, ${size}인) ${pct}%. 유형별 상한은 공고문`);
  else checks.push('소득·자산 기준은 공고문 확인');
  return {ok: ok ? (unsure ? null : true) : false, checks, income_pct: pct, types: fits, pick};
}
// LH 건설임대 지난 1년 결과로 본 경쟁률·대략의 가능성(같은 시·도, 같은 유형, 행복주택은 같은 계층, 제목과 단지 이름이 겹치면 그 단지 먼저)
const LH_KINDS = ['행복주택', '국민임대', '영구임대', '통합공공임대', '공공임대'];
function rentalCompare(p, x, at, pick) {
  const rows = (rentals().lh_results?.rows) || [];
  const kind = LH_KINDS.find(k => `${x.type} ${x.title}`.includes(k));
  if (!kind || !x.region) return null;
  let pool = rows.filter(r => r.sido === E.normSido(x.region) && r.type && r.type.includes(kind) && r.supply > 0);
  if (kind === '행복주택') {
    const birth = D(p.birth); const age = birth ? E.yearsBetween(birth, at) : null;
    const md = D(p.marriage_date);
    const byCode = {student: /대학/, youth: /청년|사초|사회초년/, newly: /신혼|한부모/, elder: /고령/, benefit: /수급|주거급여/, weak: /주거약자|고령/};
    const code = pick?.codes?.find(c => pick.ok !== false && targetFit(p, c, who(p, at)).ok !== false);
    const cls = code && byCode[code] ? byCode[code] : age != null && age <= 39 && !p.married ? /청년|대학|사초|사회초년/ : (p.married && md && E.monthsBetween(md, at) < 84) ? /신혼|한부모/ : age != null && age >= 65 ? /고령/ : null;
    if (cls) pool = pool.filter(r => cls.test(`${r.unit} ${r.apply_type}`));
  }
  // 제목에서 단지 지명만 뽑는다(예: 서울가좌,휘경 → 가좌, 휘경 / 수원당수 1, 2단지 → 수원당수)
  const tokens = String(x.title).replace(/[\[\]()·,]/g, ' ').split(/\s+/)
    .map(t => t.replace(/^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(?=..)/, '').replace(/\d+(단지|블록|BL|bl)?$/, '').replace(/(단지|블록)$/, ''))
    .filter(t => t.length >= 2 && !/^\d/.test(t) && !/행복주택|국민임대|영구임대|공공임대|예비입주자|입주자|입주자격|모집|공고|추가|정정|지역본부|주택|완화|선계약|후검증|지역/.test(t));
  const same = pool.filter(r => tokens.some(t => String(r.complex).includes(t)));
  const use = same.length >= 2 ? same : pool;
  if (!use.length) return null;
  const rates = use.map(r => r.rate).filter(Number.isFinite);
  const med = C.median(rates);
  const short = use.filter(r => r.rate < 1 || /미달/.test(r.cutoff || '')).length;
  const chance = Math.round(Math.min(0.95, use.reduce((t, r) => t + (r.rate > 0 ? Math.min(1, 1 / r.rate) : 1), 0) / use.length) * 100);
  return {basis: same.length >= 2 ? '같은 단지 지난 모집' : `${E.normSido(x.region)} ${kind} 지난 1년`, count: use.length, rate_median: med == null ? null : Math.round(med * 100) / 100, undersubscribed: short, chance,
    label: kind === '국민임대' || kind === '영구임대' ? '대략(국민·영구임대는 순위·배점 순이라 참고 값)' : '대략(계층 안 추첨 가정)',
    sample: use.slice().sort((r1, r2) => String(r2.notice).localeCompare(String(r1.notice))).slice(0, 4).map(r => ({complex: r.complex, unit: r.unit, notice: r.notice, supply: r.supply, applicants: r.applicants, rate: r.rate, cutoff: r.cutoff}))};
}

function findRentals(a) {
  const at = asOfOf(a);
  const p = a.profile || {};
  const RT = rentals();
  const regions = (p.prefs?.regions || []).map(E.normSido);
  const out = [];
  // 마이홈(LH·SH·GH·iH·지방공사) 공고를 먼저 쓰고, 마이홈에 없는 LH 공고와 SH 게시판 공고를 더한다
  const norm = t => String(t || '').replace(/\[[^\]]*\]|\([^)]*\)|\s+/g, '');
  // 같은 공고를 정정공고로 다시 올리면 마이홈에 두 번 나온다. 제목·단지가 같으면 정정공고(없으면 나중 번호) 하나만 둔다.
  const pid = x => Number(String(x.id).split('-')[1]) || 0;
  const pickMh = new Map();
  for (const x of M.myhomeItems()) {
    const k = norm(x.title) + '|' + (x.complex || x.id);
    const o = pickMh.get(k);
    if (!o || (x.status === '정정공고') - (o.status === '정정공고') > 0 || ((x.status === '정정공고') === (o.status === '정정공고') && pid(x) > pid(o))) pickMh.set(k, x);
  }
  const mh = [...pickMh.values()];
  const seen = new Set(mh.map(x => norm(x.title)));
  const hasSH = mh.some(x => x.source === 'SH');
  const pool = [...mh, ...RT.items.filter(x => !seen.has(norm(x.title)) && !(x.source === 'SH' && hasSH))];
  for (const x of pool) {
    if (x.kind === '분양' && !a.include_sale) continue; // LH·SH 분양은 청약홈 순위에 이미 들어 있다
    const nd = D(x.notice_date);
    const cd = D(x.close_date);
    if (cd ? cd < at : nd ? E.monthsBetween(nd, at) >= 1 || nd > at : true) continue; // 마감 지났거나 공고 1개월 지난 것은 뺀다
    if (regions.length && x.region && x.region !== '전국' && !regions.includes(E.normSido(x.region))) continue;
    const sup = M.supplyOf(x.id);
    const xs = sup ? {...x, types: sup.types} : x;
    const c = rentalCheck(p, xs, at);
    if (c.ok === false && !a.include_ineligible) continue;
    // 주택형별 대상이 있으면 내가 넣을 수 있는 주택형(pick)의 보증금·월세·호수를 보여 준다
    const pk = c.pick;
    const types = (c.types || xs.types || []).map(y => ({name: y.name, area: y.area, units: y.units, deposit: y.deposit, rent: y.rent, target: y.target ?? undefined, fit: y.ok === undefined ? undefined : y.ok, why: y.why}));
    out.push({...x, raw: undefined, ...(pk ? {pick: pk.name, deposit: pk.deposit, rent: pk.rent, units: pk.units} : {}), types: types.some(t => t.target) ? types : undefined,
      eligible: c.ok, checks: c.checks, income_pct: c.income_pct, compare: x.source === 'LH' ? rentalCompare(p, xs, at, pk) : null, market: M.rentalMarket(x),
      ...(x.address ? {map_page: mapPage(x.id), near: nearLine(nearbyOf(x.id, x.address))} : {})});
  }
  out.sort((x, y) => (y.eligible === true) - (x.eligible === true) || String(y.notice_date).localeCompare(String(x.notice_date)) || x.id.localeCompare(y.id));
  return {as_of: iso(at), data_date: iso(dataDate()), fetched_at: RT.fetched_at, source: RT.source || null, count: out.length, items: out.slice(0, a.limit || 20), note: '공고는 마이홈(LH·SH·GH·iH·지방공사)과 LH 공고문 API에서 모은다. LH 건설임대는 지난 1년 같은 지역·유형(행복주택은 같은 계층) 결과로 경쟁률과 대략의 가능성을 붙인다. 보증금·월세는 같은 시·군·구 최근 3개월 아파트 전세 실거래와 비교한 참고 값이다(월세는 전환율 5.5%로 환산). 소득·자산 상한은 공고문에서 확인한다.'};
}

// 부적격이 될 수 있는 줄
function checkRisks(a) {
  const at = asOfOf(a);
  const p = a.profile || {};
  const risks = [];
  const sc = calcScore({profile: p, as_of: iso(at)});
  for (const n of sc.notes.filter(x => x.level === '주의')) risks.push({level: '높음', item: '가점', text: n.text});
  const l = a.listing_id ? E.snap().byId.get(String(a.listing_id)) : null;
  if (l) {
    const reg = E.regulation(l);
    const multi = Number(p.household_applicants || 1) > 1;
    if (multi && reg !== 'other') risks.push({level: '높음', item: '세대원 중복 청약', text: `${E.REG_KO[reg]} 1순위는 세대주만 넣을 수 있습니다. 배우자 등 세대원이 1순위로 넣으면 당첨돼도 부적격입니다. 세대주 한 명만 넣으세요.`});
    else if (multi) risks.push({level: '확인', item: '부부 각각 청약', text: '비규제 지역은 부부가 각각 넣을 수 있지만, 같은 날 발표 단지에 둘 다 당첨되면 먼저 접수한 사람만 인정됩니다(2024-03-25 개정).'});
    const el = C.generalEligibility(p, l, null);
    for (const r of el.reasons) risks.push({level: '높음', item: '1순위 요건', text: r});
    for (const w of C.resideClass(p, l).why) risks.push({level: '높음', item: '거주지역 선택', text: `${w}. 거주지역을 잘못 고르는 것이 부적격 사유 3위입니다.`});
    if (Number(p.homes_owned || 0) === 1) risks.push({level: '중간', item: '1주택', text: '가점제로 넣으면 부적격입니다. 추첨제는 기존 집 처분 조건을 공고에서 확인하세요.'});
    const rc = C.resideClass(p, l);
    if (rc.code === '01' && reg === 'other') risks.push({level: '확인', item: '거주기간', text: `해당지역 우선공급에 시·군이 정한 거주기간 요건이 있을 수 있습니다. 전입일 ${p.residence?.since || '모름'}을 공고문 요건과 맞춰 보세요.`});
  }
  for (const w of p.wins || []) risks.push({level: '확인', item: '재당첨 제한', text: `${w.date} 당첨 이력. 그 주택이 분양가상한제·투기과열지구면 10년, 청약과열지역이면 7년 동안 규제지역 민영·국민주택 당첨이 안 됩니다. 비규제 지역 민영주택에는 적용되지 않습니다.`});
  if ((p.dependents || []).some(d => ['부', '모', '배우자의 부', '배우자의 모'].includes(d.relation))) risks.push({level: '확인', item: '부모 부양 증빙', text: '부모를 부양가족으로 넣으면 당첨 뒤 건강보험 요양급여 내역과 건강보험자격득실확인서로 같이 산 것을 증명해야 합니다(2026-11-24 개정).'});
  if (!risks.length) risks.push({level: '없음', item: '-', text: '입력한 정보로는 부적격 위험을 찾지 못했습니다. 공고문 자격 요건을 함께 확인하세요.'});
  return {as_of: iso(at), score: sc.total, risks};
}

// ---------- 일정·캘린더 ----------
// 휴대폰에서 이 주소를 열면 캘린더 앱이 일정을 넣을지 묻는다(.ics, 하루 전 오전 9시 알림).
const PUBLIC_URL = process.env.CY_PUBLIC_URL || 'https://aii.ai.kr/cheongyak';
const calendarUrl = id => `${PUBLIC_URL}/ics/${encodeURIComponent(String(id))}.ics`;
const day10 = x => (x ? String(x).slice(0, 10) : null);

// ---------- 주변·지도 ----------
// data/nearby.json은 nearby.cjs가 만든다(가까운 역·학교·병원·마트, 걸어서·차로 걸리는 시간, 평면도 링크)
let NEARBY = null;
function nearbyAll() {
  if (!NEARBY) { const f = path.join(__dirname, 'data/nearby.json'); NEARBY = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {items: {}}; }
  return NEARBY;
}
function nearbyOf(id, address) {
  const N = nearbyAll().items;
  return N[String(id)] || (address ? Object.values(N).find(x => x.address === address) : null) || null;
}
const mapPage = id => `${PUBLIC_URL}/map/${encodeURIComponent(String(id))}`;
// 목록에 붙일 한 줄: 가까운 역과 걸어서 걸리는 시간
function nearLine(n) {
  if (!n) return null;
  if (!['address', 'name', 'road'].includes(n.precision)) return `위치를 ${E.PRECISION_KO[n.precision] || '대략'}으로만 찾음`;
  const st = n.places?.station?.[0];
  return st ? `${st.name} 걸어서 ${st.walk_min}분` : '3km 안에 역 없음';
}

// 분양 공고 번호나 임대 공고 id(LH-…, SH-…, MH-…)로 일정을 모은다
function calendarOf(id) {
  id = String(id || '');
  const l = E.snap().byId.get(id);
  if (l) {
    const s = E.summarizeListing(l, asOfOf({}));
    const sc = s.schedule;
    const same = day10(sc.rank1_local[0]) === day10(sc.rank1_other[0]) && day10(sc.rank1_local[1]) === day10(sc.rank1_other[1]);
    const rows = [['special', '특별공급 접수', sc.special], ['rank1', same ? '1순위 접수' : '1순위 해당지역 접수', sc.rank1_local],
      same ? null : ['rank1_other', '1순위 기타지역 접수', sc.rank1_other], ['winners', '당첨자 발표', [sc.winners]], ['contract', '계약', sc.contract]];
    const events = rows.filter(Boolean).map(([key, title, [a, b]]) => ({key, title, start: day10(a), end: day10(b) || day10(a)})).filter(e => e.start);
    return {id, kind: '분양', name: s.name, address: s.address, url: s.url, how: '청약홈(applyhome.co.kr) 누리집이나 앱에서 신청', events};
  }
  const r = [...M.myhomeItems(), ...rentals().items].find(x => String(x.id) === id);
  if (r) {
    const name = r.complex ? `${r.complex} ${r.type || '임대'}` : String(r.title || '임대 공고').slice(0, 30);
    const events = [];
    if (r.apply_begin || r.close_date) events.push({key: 'apply', title: '접수', start: day10(r.apply_begin || r.close_date), end: day10(r.close_date || r.apply_begin)});
    if (r.announce) events.push({key: 'announce', title: '당첨자 발표', start: day10(r.announce), end: day10(r.announce)});
    return {id, kind: '임대', name, address: r.address || null, url: r.url || null, how: `${r.agency || r.source || '공고 기관'} 누리집이나 마이홈에서 신청`, events};
  }
  return null;
}

// 구글 캘린더 일정 추가 주소(일정 하나씩)
function googleAdd(c, e) {
  const nd = iso(new Date(D(e.end).getTime() + 864e5)).replace(/-/g, '');
  const q = new URLSearchParams({action: 'TEMPLATE', text: `${c.name} ${e.title}`, dates: `${e.start.replace(/-/g, '')}/${nd}`, details: `${c.how}. 공고: ${c.url || ''}`, ctz: 'Asia/Seoul'});
  return `https://calendar.google.com/calendar/render?${q}`;
}

function calendarIcs(c) {
  const esc = v => String(v ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const ymd = v => v.replace(/-/g, '');
  const next = v => iso(new Date(D(v).getTime() + 864e5)).replace(/-/g, '');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  // 한 줄 75바이트를 넘으면 접는다(한글은 3바이트라 글자 중간에서 자르지 않게 센다)
  const fold = line => {
    const out = []; let cur = ''; let n = 0;
    for (const ch of line) { const b = Buffer.byteLength(ch); if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; n = 0; } cur += ch; n += b; }
    out.push(cur);
    return out.join('\r\n ');
  };
  const docs = '준비 서류: 주민등록표 등본·초본, 가족관계증명서, 청약통장 순위(가입)확인서';
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//aii.ai.kr//cheongyak//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(c.name + ' 청약 일정')}`, 'X-WR-TIMEZONE:Asia/Seoul'];
  c.events.forEach((e, i) => {
    const desc = [`${c.how}.`, c.url ? `공고: ${c.url}` : null, i === 0 && c.kind === '분양' ? docs : null, '날짜는 공고문으로 한 번 더 확인하세요. 청약 미리점검(aii.ai.kr/cheongyak)에서 만든 일정입니다.'].filter(Boolean).join('\n');
    L.push('BEGIN:VEVENT', `UID:${esc(`${c.id}-${e.key}@aii.ai.kr`)}`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd(e.start)}`, `DTEND;VALUE=DATE:${next(e.end)}`,
      `SUMMARY:${esc(`${c.name} ${e.title}`)}`, ...(c.address ? [`LOCATION:${esc(c.address)}`] : []), `DESCRIPTION:${esc(desc)}`, ...(c.url ? [`URL:${c.url}`] : []), 'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(`내일 ${c.name} ${e.title}`)}`, 'TRIGGER:-PT15H', 'END:VALARM', 'END:VEVENT');
  });
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

function planSchedule(a) {
  const at = asOfOf(a);
  const c = calendarOf(a.listing_id);
  if (!c) throw new Error('공고 번호를 찾지 못했습니다. 분양은 청약홈 공고 번호, 임대는 find_rentals의 id를 넣습니다.');
  const t = iso(at);
  const events = c.events.map(e => ({title: `${c.name} ${e.title}`, date: e.start === e.end ? E.withDay(e.start) : `${E.withDay(e.start)}~${E.withDay(e.end)}`,
    state: e.end < t ? '지남' : e.start <= t ? '진행 중' : `${Math.round((D(e.start) - at) / 864e5)}일 남음`, google_add: googleAdd(c, e)}));
  const docs = ['주민등록표 등본(세대원 전원, 주민번호 뒷자리 표시)', '주민등록표 초본(주소 변동 전체)', '가족관계증명서'];
  if (c.kind === '분양') docs.push('청약통장 순위(가입)확인서');
  else docs.push('소득·자산 확인 서류(공고문 목록대로)');
  if ((a.profile?.dependents || []).some(d => ['부', '모', '배우자의 부', '배우자의 모'].includes(d.relation))) docs.push('직계존속 3년 이상 부양 확인용 초본');
  if (a.profile?.married) docs.push('혼인관계증명서');
  const listing = c.kind === '분양' ? E.summarizeListing(E.snap().byId.get(c.id), at) : {id: c.id, name: c.name, kind: '임대', address: c.address, url: c.url};
  return {as_of: t, listing, events, documents: docs, calendar_url: c.events.length ? calendarUrl(c.id) : null,
    calendar_note: c.events.length ? '휴대폰에서 calendar_url을 열면 일정이 한 번에 캘린더에 들어가고 하루 전 오전 9시에 알림이 옵니다. 안드로이드 구글 캘린더는 google_add 주소로 일정을 하나씩 넣습니다.' : '공고 목록에 접수일이 없어 캘린더 일정을 만들지 못했습니다. 공고문(notice_url)에서 날짜를 확인합니다.'};
}

// 청약통장 가입확인서·순위확인서 글을 붙이면 프로필 값을 읽는다
// 서류 글(주민등록표 등본, 혼인관계증명서, 청약통장 순위·가입확인서)에서 판정에 필요한 값을 뽑는다.
// 사진·PDF는 웹 화면의 서류 올리기(/api/upload)가 글을 꺼내 같은 규칙으로 읽는다. 빌더에서는 모델이 읽은 글을 넘긴다.
function readDocument(a) {
  const r = require('./docparse.cjs').parse(String(a.text || ''));
  const acc = r.profile?.account || {};
  return {...r, found: {account_open_date: acc.open_date, account_payments: acc.payments, account_recognized_amount: acc.recognized_amount, birth: r.profile?.birth}};
}

module.exports = {findRentals, rentalCheck, snapshotInfo, checkProfile, calcScore, findListings, estimateChance, rankOptions, checkRisks, planSchedule, readDocument, calendarOf, calendarIcs, calendarUrl, nearbyOf, mapPage, METHOD};
