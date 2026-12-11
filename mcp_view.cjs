'use strict';
// MCP로 넘기는 결과를 짧게 만든다.
// Be My Agent 빌더는 도구 결과를 앞 6,000자만 모델에 넘기고 뒤를 자른다(2026-12-07 Playground에서 확인, keep_chars=6000).
// 그래서 도구마다 답에 쓰는 칸만 남기고, 그래도 길면 목록 뒤쪽을 빼고 몇 개를 뺐는지 적는다.
// 웹 화면(/api)은 이 파일을 거치지 않고 원래 결과를 쓴다.
const LIMIT = 5800;

const md = s => { const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[2]}-${m[3]}` : undefined; };
const rng = a => { if (!Array.isArray(a)) return md(a); const x = md(a[0]), y = md(a[1]); return x && y && x !== y ? `${x}~${y}` : x || y; };
const ty = h => { const m = String(h || '').trim().match(/^0*(\d+)\.(\d+)\s*([A-Za-z가-힣]*)/); return m ? `${m[1]}.${m[2].slice(0, 2)}${m[3]}` : (String(h || '').trim() || undefined); };
const short = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s || undefined; };
const nz = a => (Array.isArray(a) && a.length ? a : undefined);
const len = o => JSON.stringify(o).length;

function sched(s) {
  if (!s) return undefined;
  const r1 = rng(s.rank1_local), r1o = rng(s.rank1_other);
  return {special: rng(s.special), rank1: r1, rank1_other: r1o && r1o !== r1 ? r1o : undefined, winners: md(s.winners), contract: rng(s.contract)};
}
const specials = sp => {
  if (!Array.isArray(sp)) return {};
  const ok = sp.filter(x => x.ok).map(x => x.chance != null ? `${x.type} ${x.chance}%` : x.type);
  const no = sp.filter(x => x.ok === false).map(x => `${x.type}: ${short(x.why, 40)}`);
  return {special_ok: nz(ok), special_no: nz(no)};
};
// 부호를 모델이 거꾸로 읽은 적이 있어(2026-12-07) 숫자 대신 문장으로 준다
const vsMarket = d => d == null ? undefined : Math.abs(d) < 0.5 ? '주변 시세와 비슷' : `주변 시세보다 ${Math.abs(d)}% ${d > 0 ? '비쌈' : '쌈'}`;
const marketOf = m => (m && m.diff_pct != null ? {market: vsMarket(m.diff_pct), market_basis: short(m.basis, 60)} : {});

const STATUS = {upcoming: '접수 전', open: '접수 중', closed: '접수 끝'};
// 오늘 기준 다음 일정 하나와 남은 날
function nextStep(s, today) {
  if (!s || !today) return undefined;
  const d = x => String(x || '').slice(0, 10);
  const rows = [['특별공급', s.special], ['1순위', s.rank1_local], ['1순위 기타지역', s.rank1_other], ['당첨자 발표', [s.winners]], ['계약', s.contract]];
  for (const [k, [a, b]] of rows) {
    const st = d(a), en = d(b) || st;
    if (!st || en < today) continue;
    const left = Math.round((Date.parse(st) - Date.parse(today)) / 864e5);
    return `${k} ${rng([a, b])} ${left > 0 ? `D-${left}` : '오늘 진행 중'}`;
  }
  return '일정 모두 지남';
}
function listingHead(l, today) {
  return {id: l.id, name: short(l.name, 60), where: [l.sido, l.sigungu].filter(Boolean).join(' '), address: short(l.address, 50), kind: l.kind,
    reg: l.regulation, price_cap: l.price_cap || undefined, status: STATUS[l.status] || l.status, next: nextStep(l.schedule, today), sched: sched(l.schedule)};
}
const links = l => ({map_url: l.map_url, homepage: l.homepage, notice_url: l.url});

function typeView(t, withSample) {
  const c = t.compare || {};
  return {type: ty(t.house_ty), m2: t.area, size: t.supply_pyeong ? `${t.supply_pyeong}평형(공급 ${Math.round(t.supply_area * 10) / 10}㎡)` : undefined, units: t.units, special_units: t.special_units || undefined, price_manwon: t.price_manwon, reside: t.reside,
    rank1: t.rank === 1, score_type: t.score_type, lottery: t.lottery, chance: t.chance, label: t.chance_label, basis: t.chance_basis || c.basis,
    low_median: c.low_median ?? undefined, ...marketOf(t.market), ...specials(t.special), reasons: nz(t.reasons), check: nz(t.check),
    past: withSample && Array.isArray(c.sample) ? nz(c.sample.slice(0, 2).map(x => `${short(x.name, 24)} ${md(x.notice) || ''} ${ty(x.house_ty)} ${x.how || ''}${x.low != null ? ` 최저 ${x.low}점` : ''}${x.rate != null ? ` 경쟁률 ${x.rate}` : ''}`.trim())) : undefined};
}

function rentalView(r, full) {
  const fits = Array.isArray(r.types) ? r.types.filter(t => t.target) : [];
  const no = fits.filter(t => t.fit === false).map(t => `${t.name} ${short(t.why, 20) || ''}`.trim());
  return {id: r.id, agency: r.agency || r.source, type: r.type, title: short(r.title, full ? 60 : 40), complex: r.complex,
    where: [r.region, r.sigungu].filter(Boolean).join(' ') || undefined,
    apply: r.apply_begin ? `${md(r.apply_begin)}~${md(r.close_date) || ''}` : r.close_date ? `~${md(r.close_date)}` : undefined,
    eligible: r.eligible, pick: r.pick, deposit: r.deposit, rent: r.rent, units: r.units, near: r.near || undefined, map_page: full ? r.map_page : undefined,
    not_for_me: full ? nz(no.slice(0, 4)) : undefined,
    checks: nz((r.checks || []).slice(0, full ? 2 : 1).map(x => short(x, 70))),
    chance: r.compare?.chance, rate_median: full ? r.compare?.rate_median : undefined,
    vs_jeonse: r.market?.ratio_pct != null ? `보증금·월세가 주변 아파트 전세의 ${r.market.ratio_pct}% 수준` : undefined, wait: full ? r.market?.wait?.count : undefined, url: full ? r.url : undefined};
}

// 주변 정보: 걸어서 가는 곳과 차로 가는 도심을 문장으로
const PREC = {address: '번지 기준 위치', name: '단지 이름으로 찾은 위치', road: '길 기준 위치(수백 m 차이 날 수 있음)', dong: '동 중심 위치(1km 넘게 차이 날 수 있음)', sigungu: '시·군 중심 위치'};
const KO = {station: '역', elementary: '초등학교', middle: '중학교', hospital: '병원', mart: '마트', kids: '어린이집·유치원', park: '공원'};
const km = m => (m >= 1000 ? `${Math.round(m / 100) / 10}km` : `${m}m`);
function nearbyBrief(n, mapPageUrl) {
  if (!n) return {map_page: mapPageUrl, note: '주변 정보를 아직 만들지 않은 곳이다. map_page와 map_url로 위치를 본다'};
  const precise = ['address', 'name', 'road'].includes(n.precision);
  const pl = n.places || {};
  const walk = x => x.dist_m > 2000 ? `${x.name} ${km(x.dist_m)}(걸어가기엔 먼 거리)` : `${x.name} 걸어서 ${x.walk_min}분(${km(x.dist_m)}${x.walk_how === '직선거리 어림' ? ', 어림' : ''})`;
  const daily = ['hospital', 'mart', 'kids', 'park'].flatMap(k => (pl[k] || []).slice(0, 1).map(x => `${KO[k]}: ${walk(x)}`));
  return {precision: PREC[n.precision] || n.precision, map_page: mapPageUrl,
    stations: precise ? ((pl.station || []).length ? pl.station.map(walk) : ['3km 안에 지하철·기차역 없음']) : undefined,
    schools: precise ? nz([...(pl.elementary || []), ...(pl.middle || [])].map(walk)) : undefined,
    daily: precise ? nz(daily) : undefined,
    drive: nz((n.hubs || []).map(h => `${h.name} 차로 ${h.car_min}분(${h.km}km)`)), drive_basis: n.car_basis,
    note: precise ? undefined : '위치를 정확히 못 찾아 주변 시설은 넣지 않았다. map_url(카카오맵)으로 확인한다',
    plan_url: n.plan_url, emodel_url: n.emodel_url, notice_pdf: n.notice_pdf, checked: n.at};
}

// 목록이 길면 뒤에서부터 뺀다
function fit(o, key, hint) {
  const arr = o[key];
  if (!Array.isArray(arr)) return o;
  let n = 0;
  while (len(o) > LIMIT && arr.length > 1) { arr.pop(); n++; }
  if (n) o[`${key}_omitted`] = `${n}개는 길어서 뺐다. ${hint}`;
  return o;
}

function rankView(out) {
  const st = out.stats || {};
  const head = {as_of: out.as_of, data_date: out.data_date, my_score: out.my_score, score_parts: (out.score_parts || []).map(p => `${p.item} ${p.points}/${p.max}`),
    stats: st.score || st.age ? {area_score_median: st.score?.median_of_median, area_score_avg: st.score?.avg, area_score_low_min: st.score?.low_min, area_score_top_max: st.score?.top_max, score_months: st.score?.months,
      my_age_group: st.age?.group, my_age_win_share: st.age?.win_share, my_age_apply_share: st.age?.req_share} : undefined,
    regions: (out.regions || []).map(r => `${r.sido} ${r.count}곳 최고 ${r.best_chance}%`),
    count: out.count};
  const options = (out.options || []).map(o => {
    const l = o.listing || {}, b = o.best || {};
    const v = typeView(b, false);
    return {...listingHead(l, out.as_of), type: v.type, m2: v.m2, price_manwon: v.price_manwon, reside: v.reside, rank1: v.rank1, score_type: v.score_type, lottery: v.lottery,
      chance: v.chance, label: v.label, basis: v.basis, market: v.market, special_ok: v.special_ok, reasons: v.reasons, check: v.check,
      others: nz((o.others || []).slice(0, 3).map(x => `${ty(x.house_ty)} ${x.chance}% ${x.price_manwon}만원`)), near: o.near || undefined, homepage: l.homepage, calendar_url: o.calendar_url, map_page: o.map_page};
  });
  const rentals = (out.rentals || []).map(r => rentalView(r, false));
  const closed = out.recent_closed ? {none_note: out.none_note, recent_closed: out.recent_closed.map(x => `${short(x.name, 30)}(${x.where}, ${md(x.closed_on)} 접수 끝, ${ty(x.house_ty)} ${x.chance}%)`)} : {};
  const o = {...head, options, ...closed, rentals: rentals.slice(0, 4), rentals_total: rentals.length,
    note: '주택형별 근거·지난 단지·지도 링크는 estimate_chance, 임대 전체와 공고 링크는 find_rentals에 있다'};
  fit(o, 'rentals', '임대는 find_rentals로 본다');
  return fit(o, 'options', 'offset을 늘려 rank_options를 다시 부르면 다음 단지가 나온다');
}

function chanceView(out) {
  const l = out.listing || {};
  const o = {as_of: out.as_of, data_date: out.data_date, my_score: out.my_score, listing: {...listingHead(l, out.as_of), total_units: l.total_units, ...links(l), calendar_url: out.calendar_url,
    resale: l.silv ? {count: l.silv.count, m2_manwon: l.silv.m2_manwon} : undefined},
    types: (out.types || []).map(t => typeView(t, true)), nearby: nearbyBrief(out.nearby, out.map_page),
    floor_plan: '주택형 구조(방·욕실 배치)는 nearby.plan_url(분양 홈페이지 세대안내·평면안내), nearby.emodel_url(E모델하우스), nearby.notice_pdf(모집공고문)에서 본다. 같은 면적의 A·B는 구조가 다른 주택형이다'};
  // 길면 지난 단지 예시, 어림 생활시설, 주택형 순서로 뺀다
  if (len(o) > LIMIT) for (const t of o.types) delete t.past;
  if (len(o) > LIMIT && o.nearby) delete o.nearby.daily;
  return fit(o, 'types', 'house_ty를 넣어 다시 부르면 그 주택형만 나온다');
}

function rentalsView(out, offset) {
  const items = (out.items || []).slice(offset).map(r => rentalView(r, true));
  const o = {as_of: out.as_of, data_date: out.data_date, count: out.count, offset: offset || undefined, items, note: short(out.note, 160), calendar: 'plan_schedule에 임대 id를 넣으면 캘린더 링크가 나온다'};
  return fit(o, 'items', `offset ${(offset || 0) + items.length}부터 다시 부르면 다음 공고가 나온다`);
}

function listingsView(out, offset) {
  const items = (out.listings || []).slice(offset).map(l => {
    const ts = l.types || [];
    const prices = ts.map(t => t.price_manwon).filter(Boolean);
    return {...listingHead(l, out.as_of), reside: l.reside, types: ts.length, m2: nz([...new Set(ts.map(t => Math.round(t.area)))]),
      price_manwon: prices.length ? (Math.min(...prices) === Math.max(...prices) ? Math.min(...prices) : `${Math.min(...prices)}~${Math.max(...prices)}`) : undefined, homepage: l.homepage};
  });
  const o = {as_of: out.as_of, data_date: out.data_date, count: out.count, offset: offset || undefined, listings: items};
  return fit(o, 'listings', `offset ${(offset || 0) + items.length}부터 다시 부르면 다음 공고가 나온다`);
}

// 일정: 구글 캘린더 주소는 길어서 다음 일정 하나만 남긴다
function planView(out) {
  const l = out.listing || {};
  const head = l.schedule ? {...listingHead(l, out.as_of), ...links(l)} : {id: l.id, name: l.name, kind: l.kind, address: l.address, notice_url: l.url};
  const next = (out.events || []).find(e => e.state !== '지남');
  return {as_of: out.as_of, listing: head, events: (out.events || []).map(e => ({title: e.title, date: e.date, state: e.state})), documents: out.documents,
    calendar_url: out.calendar_url, google_add_next: next?.google_add, calendar_note: String(out.calendar_note || '').replace('google_add 주소로 일정을 하나씩', 'google_add_next 주소로 다음 일정을')};
}

// 도구 이름, 원래 결과, 모델이 넘긴 인자 → MCP로 넘길 결과
function view(name, out, args = {}) {
  if (!out || typeof out !== 'object') return out;
  const off = Math.max(0, Number(args.offset) || 0);
  let v = out;
  if (name === 'rank_options') v = rankView({...out, options: (out.options || []).slice(off)});
  else if (name === 'estimate_chance') v = chanceView(out);
  else if (name === 'find_rentals') v = rentalsView(out, off);
  else if (name === 'find_listings') v = listingsView(out, off);
  else if (name === 'plan_schedule') v = planView(out);
  if (off && name === 'rank_options') v.offset = off;
  // 다른 도구도 혹시 길면 잘리기 전에 알린다
  if (len(v) > 6000) return {...v, warning: '결과가 길어 뒤가 잘렸을 수 있다'};
  return v;
}

module.exports = {view, LIMIT};
