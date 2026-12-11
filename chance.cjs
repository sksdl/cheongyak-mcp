'use strict';
// 자격(1순위·가점제·추첨제·특별공급)과 당첨 가능성.
// 가능성은 "비슷한 지난 단지에 내가 같은 조건으로 넣었다면 당첨됐을 확률"을 단지마다 계산해 평균한 값이다.
// 해당지역 우선, 미달, 실제 최저 당첨가점, 1순위 경쟁률, 추첨 물량 비율, 무주택자 추첨 우선이 모두 실제 숫자로 들어간다.
const E = require('./engine.cjs');
const {R, D, iso, snap} = E;

const RESIDE_KO = {'01': '해당지역', '02': '기타지역', '03': '기타경기'};
const METRO = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '제주']; // 시·도 전체가 한 주택건설지역
const BLOC = [['서울', '인천', '경기'], ['대전', '세종', '충남'], ['충북'], ['광주', '전남'], ['전북'], ['대구', '경북'], ['부산', '울산', '경남'], ['강원'], ['제주']];
const blocOf = s => BLOC.findIndex(b => b.includes(s));
const city = sgg => String(sgg || '').trim().split(/\s+/)[0];

// 사용자가 이 공고에서 어느 거주 구분으로 청약하는지
function resideClass(p, l) {
  const {sido, sigungu} = E.placeOf(l);
  const my = E.normSido(p.residence?.sido);
  if (!my) return {code: null, label: '사는 곳 모름', why: []};
  const why = [];
  let local = false;
  if (METRO.includes(sido)) local = my === sido;
  else local = my === sido && !!city(p.residence?.sigungu) && city(sigungu).startsWith(city(p.residence.sigungu).replace(/(시|군)$/, ''));
  // 수도권 투기과열지구는 해당지역 2년 이상 거주자만 해당지역 우선(제4조⑤)
  if (local && E.isCapital(sido) && E.regulation(l) !== 'other') {
    const since = D(p.residence?.since);
    const notice = D(l.RCRIT_PBLANC_DE) || D(R.basis_date);
    const months = since ? E.monthsBetween(since, notice) : null;
    if (months == null) why.push('해당지역 거주기간 확인 필요(수도권 투기과열지구는 2년 이상)');
    else if (months < 24) { local = false; why.push(`해당지역 거주 ${Math.floor(months / 12)}년 ${months % 12}개월, 2년 미만이라 기타지역으로 신청해야 함`); }
  }
  if (local) return {code: '01', label: '해당지역', why};
  if (sido === '세종') return {code: '02', label: '기타지역(행복도시 전국 청약)', why};
  if (sido === '경기' && my === '경기' && l.LRSCL_BLDLND_AT === 'Y') return {code: '03', label: '기타경기', why};
  if (blocOf(sido) > -1 && blocOf(sido) === blocOf(my)) return {code: '02', label: E.isCapital(sido) ? '기타지역(수도권)' : '기타지역(인근 시·도)', why};
  return {code: null, label: '청약 가능 지역 아님', why};
}

function depositNeed(p, area) {
  const my = E.normSido(p.residence?.sido);
  const group = ['서울', '부산'].includes(my) ? '서울·부산' : R.areas.광역시.includes(my) ? '기타 광역시' : '기타 시·군';
  const i = area == null || area <= 85 ? 0 : area <= 102 ? 1 : area <= 135 ? 2 : 3;
  return {group, manwon: R.rank1.deposit_manwon[group][i], band: R.rank1.deposit_bands[i]};
}

const isPublic = l => l.HOUSE_DTL_SECD === '03';
const winsWithin = (p, notice, months, pred = () => true) => (p.wins || []).find(w => D(w.date) && E.monthsBetween(D(w.date), notice) < months && pred(w));

// 일반공급 1순위·가점제·추첨제 대상인지 (민영 기준, 국민주택은 순차제라 따로 표시)
function generalEligibility(p, l, area) {
  const notice = D(l.RCRIT_PBLANC_DE) || D(R.basis_date);
  const reg = E.regulation(l);
  const {sido} = E.placeOf(l);
  const reasons = []; const check = [];
  const need = reg !== 'other' ? R.rank1.months.regulated : E.isCapital(sido) ? R.rank1.months.capital : R.rank1.months.non_capital;
  const open = D(p.account?.open_date);
  const months = open ? E.monthsBetween(open, notice) : 0;
  let rank1 = true;
  if (!open) { rank1 = false; reasons.push('청약통장 가입일 모름'); }
  else if (months < need) { rank1 = false; reasons.push(`통장 ${months}개월, 1순위는 ${need}개월 이상`); }
  const homes = Number(p.homes_owned || 0);
  let babyPriority = false;
  if (isPublic(l)) {
    const cnt = Number(p.account?.payments ?? NaN);
    const needCnt = reg !== 'other' ? 24 : E.isCapital(sido) ? 12 : 6;
    if (Number.isFinite(cnt) && cnt < needCnt) { rank1 = false; reasons.push(`납입 ${cnt}회, 국민주택 1순위는 ${needCnt}회 이상`); }
    if (homes > 0) { rank1 = false; reasons.push('공공분양·국민주택은 무주택 세대구성원만'); }
    // 공공분양(공공주택 특별법 별표 6): 자산 기준, 60㎡ 이하는 소득 기준, 일반공급 50%는 2세 미만 자녀 가구 우선
    const PS = R.public_sale;
    const re = Number(p.real_estate ?? NaN); const car = Number(p.car_value ?? NaN);
    if (Number.isFinite(re) && re > PS.asset.real_estate_won) { rank1 = false; reasons.push(`부동산 ${Math.round(re / 1e4).toLocaleString('ko-KR')}만 원, 공공분양 자산 기준 2억1,550만 원 초과(출산 가구는 더 높음)`); }
    else if (!Number.isFinite(re)) check.push('공공분양 자산 기준(부동산 2억1,550만 원, 자동차 4,542만 원 이하)');
    if (Number.isFinite(car) && car > PS.asset.car_won) { rank1 = false; reasons.push('자동차 가액 4,542만 원 초과'); }
    const kids = (p.dependents || []).filter(d => d.relation === '태아' || (['자녀', '아들', '딸'].includes(d.relation) && D(d.birth) && E.monthsBetween(D(d.birth), notice) <= 24));
    babyPriority = kids.length > 0;
    if (area != null && area <= 60) check.push(`60㎡ 이하 공공분양은 소득 기준 있음(도시근로자 월평균소득 100%, 맞벌이 ${babyPriority ? 140 : 200}%)`);
  } else if (area != null) {
    const dep = depositNeed(p, area);
    const bal = Number(p.account?.recognized_amount ?? p.account?.balance ?? NaN);
    if (Number.isNaN(bal)) check.push(`예치금 ${dep.manwon}만 원(${dep.group} 거주, ${dep.band}) 이상인지`);
    else if (bal < dep.manwon * 10000) { rank1 = false; reasons.push(`예치금 ${Math.round(bal / 10000)}만 원, ${dep.band}는 ${dep.manwon}만 원 이상(${dep.group} 거주 기준)`); }
  }
  if (reg !== 'other') {
    if (p.householder === false) { rank1 = false; reasons.push(`${E.REG_KO[reg]}는 세대주만 1순위`); }
    const recent = winsWithin(p, notice, 60);
    if (recent) { rank1 = false; reasons.push(`세대원 ${iso(D(recent.date))} 당첨, 5년 안 당첨 이력이 있으면 규제지역 1순위가 아님`); }
    if (homes >= 2) { rank1 = false; reasons.push('2주택 이상 소유 세대는 규제지역 1순위가 아님'); }
  }
  let scoreOk = rank1 && homes === 0 && !isPublic(l);
  const gajeomWin = winsWithin(p, notice, 24, w => w.by_score);
  if (scoreOk && gajeomWin) { scoreOk = false; reasons.push('2년 안에 세대원이 가점제로 당첨돼 가점제는 안 되고 추첨제만'); }
  const lotteryOk = rank1 && !isPublic(l);
  if (rank1 && homes === 1 && !isPublic(l)) check.push('1주택 세대는 가점제에서 빠지고, 추첨 물량 75%는 무주택자에게 먼저 감');
  // 재당첨 제한(제54조): 규제지역 민영과 국민주택에 적용, 당첨일부터 10년(분상제·투기과열)·7년(청약과열)
  const restricted = (p.wins || []).find(w => {
    const d = D(w.date); if (!d) return false;
    const yrs = w.price_cap || w.regulated === 'speculative' || w.regulated === true ? 10 : w.regulated === 'adjust' ? 7 : null;
    if (yrs == null) return false;
    return E.monthsBetween(d, notice) < yrs * 12 && (reg !== 'other' || isPublic(l));
  });
  if (restricted) { rank1 = false; scoreOk = false; reasons.push(`재당첨 제한 기간 안(${iso(D(restricted.date))} 당첨)`); }
  else if ((p.wins || []).some(w => w.regulated === undefined && w.price_cap === undefined)) check.push('지난 당첨 주택이 규제지역·분양가상한제였는지(재당첨 제한 10년·7년)');
  return {rank: rank1 ? 1 : 2, score_type: scoreOk, lottery: lotteryOk, public: isPublic(l), baby_priority: babyPriority, reasons, check, regulation: E.REG_KO[reg], months, need_months: need};
}

const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const num = v => { const t = String(v ?? '').trim(); if (t === '' || t === '-') return null; const n = Number(t.replace(/[^\d.]/g, '')); return Number.isFinite(n) ? n : null; };

// 스냅샷 색인: (공고, 주택형) → 1순위 거주구분별 접수, 거주구분별 당첨가점
let IDX = null;
function index() {
  const S = snap();
  if (IDX && IDX.snap === S) return IDX;
  const c1 = new Map(); const sc = new Map();
  for (const c of S.cmpet) {
    if (String(c.SUBSCRPT_RANK_CODE) !== '1') continue;
    const k = `${c.HOUSE_MANAGE_NO}|${c.HOUSE_TY}`;
    if (!c1.has(k)) c1.set(k, {units: Number(c.SUPLY_HSHLDCO) || 0, req: {}});
    c1.get(k).req[String(c.RESIDE_SECD).padStart(2, '0')] = Number(c.REQ_CNT) || 0;
  }
  for (const s of S.scores) {
    const k = `${s.HOUSE_MANAGE_NO}|${s.HOUSE_TY}`;
    if (!sc.has(k)) sc.set(k, {});
    sc.get(k)[String(s.RESIDE_SECD).padStart(2, '0')] = {low: num(s.LWET_SCORE), avg: num(s.AVRG_SCORE), top: num(s.TOP_SCORE)};
  }
  IDX = {snap: S, c1, sc};
  return IDX;
}

// 지난 단지 하나에 같은 조건으로 넣었다면 당첨됐을 확률
function winProb(comp, reside, score, elig, share, homes) {
  const {units, req} = comp.c1;
  if (!units) return null;
  const r01 = req['01'] ?? 0;
  const mine = comp.sc?.[reside];
  const low = mine?.low > 0 ? mine.low : null;
  const ownerCut = homes === 1 ? 0.25 : 1; // 추첨 물량 75%는 무주택자 먼저
  if (reside === '01') {
    if (r01 < units) return {p: 1, how: '미달'};
    const rate = r01 / units;
    if (elig.score_type && low != null && score >= low) return {p: 1, how: '가점 넘음', low, rate};
    const pl = elig.lottery ? Math.min(1, share / Math.max(rate - (1 - share), share)) * ownerCut : 0;
    return {p: pl, how: low != null ? (elig.score_type ? '가점 못 넘음, 추첨' : '추첨') : '추첨(가점 자료 없음)', low, rate};
  }
  // 기타지역: 해당지역이 다 채우면 차례가 오지 않는다(대규모 택지는 기타지역 몫이 따로 있어 실제 가점이 있음)
  if (low != null) {
    const rr = (req[reside] ?? 0) / Math.max(1, units);
    if (elig.score_type && score >= low) return {p: 1, how: '가점 넘음', low, rate: rr};
    const pl = elig.lottery && rr > 0 ? Math.min(1, share / Math.max(rr - (1 - share), share)) * ownerCut : 0;
    return {p: pl, how: elig.score_type ? '가점 못 넘음, 추첨' : '추첨', low, rate: rr};
  }
  if (r01 >= units) return {p: 0, how: '해당지역에서 마감', rate: r01 / units};
  const left = units - r01;
  const other = req[reside] ?? 0;
  return {p: other <= left ? 1 : left / other, how: '해당지역 미달분'};
}

// 비슷한 지난 단지: 기준일 전 12개월, 같은 시·군·구(3곳 미만이면 같은 시·도), 같은 면적대, 같은 민영/국민
function comparables(l, area, at) {
  const S = snap();
  const X = index();
  const {sido, sigungu} = E.placeOf(l);
  const b = E.band(area);
  const from = new Date(Date.UTC(at.getUTCFullYear() - 1, at.getUTCMonth(), at.getUTCDate()));
  const rows = [];
  for (const m of S.models) {
    const pl = S.byId.get(String(m.HOUSE_MANAGE_NO));
    if (!pl || pl === l || pl.HOUSE_DTL_SECD !== l.HOUSE_DTL_SECD) continue;
    const nd = D(pl.RCRIT_PBLANC_DE);
    if (!nd || nd < from || nd >= at) continue;
    if (E.band(E.exclusive(m.HOUSE_TY)) !== b) continue;
    const c1 = X.c1.get(`${m.HOUSE_MANAGE_NO}|${m.HOUSE_TY}`);
    if (!c1 || !c1.units) continue;
    const place = E.placeOf(pl);
    rows.push({id: String(pl.HOUSE_MANAGE_NO), name: pl.HOUSE_NM, sido: place.sido, sigungu: place.sigungu, notice: pl.RCRIT_PBLANC_DE, house_ty: m.HOUSE_TY, big: pl.LRSCL_BLDLND_AT === 'Y', reg: E.regulation(pl), c1, sc: X.sc.get(`${m.HOUSE_MANAGE_NO}|${m.HOUSE_TY}`)});
  }
  let level = '같은 시·군·구';
  let pick = rows.filter(r => r.sido === sido && r.sigungu === sigungu);
  if (pick.length < 3) { level = '같은 시·도'; pick = rows.filter(r => r.sido === sido); }
  pick.sort((x, y) => String(y.notice).localeCompare(String(x.notice)) || x.id.localeCompare(y.id) || String(x.house_ty).localeCompare(String(y.house_ty)));
  return {level, band: E.BAND_KO[b], rows: pick};
}

// 특별공급 자격(주택공급규칙 기준. 공공분양 배점·자산 세부는 공고문 확인)
function specialEligibility(p, l, area, at) {
  const notice = D(l.RCRIT_PBLANC_DE) || at;
  const out = [];
  const homes = Number(p.homes_owned || 0);
  const kids = (p.dependents || []).filter(d => ['자녀', '아들', '딸', '태아'].includes(d.relation));
  const minors = kids.filter(d => d.relation === '태아' || (D(d.birth) && E.yearsBetween(D(d.birth), notice) < 19));
  const babies = kids.filter(d => d.relation === '태아' || (D(d.birth) && E.monthsBetween(D(d.birth), notice) <= 24));
  const size = 1 + (p.married ? 1 : 0) + kids.length + (p.dependents || []).filter(d => ['부', '모', '배우자의 부', '배우자의 모'].includes(d.relation) && D(d.same_registry_since) && E.monthsBetween(D(d.same_registry_since), notice) >= 12).length;
  const income = Number(p.income_monthly ?? NaN);
  const pct = Number.isFinite(income) ? Math.round(income / E.incomeBase(size) * 1000) / 10 : null;
  const re = Number(p.real_estate ?? NaN);
  const gen = generalEligibility(p, l, area);
  const pub = isPublic(l);
  const incomeCheck = (cap, capDual) => {
    const c = p.dual_income && capDual ? capDual : cap;
    if (pct == null) return {ok: null, why: `월평균 가구소득 확인 필요(${size}인 기준 ${c}% 이하)`};
    if (pct <= c) return {ok: true, why: `소득 ${pct}%(${size}인 기준) ${c}% 이하`};
    if (Number.isFinite(re) && re <= R.special.asset_cap_won) return {ok: true, why: `소득 ${pct}%로 기준 초과지만 부동산 ${Math.round(re / 1e4).toLocaleString('ko-KR')}만 원이 3억3,100만 원 이하라 추첨 물량만`};
    return {ok: false, why: `소득 ${pct}%(${size}인 기준) ${c}% 초과${Number.isFinite(re) ? '' : '. 부동산 3억3,100만 원 이하면 추첨 물량은 가능'}`};
  };
  const add = (type, blocks, inc, cap) => {
    let ok = !blocks.length;
    const why = [...blocks];
    if (ok && inc) { if (inc.ok === false) ok = false; else if (inc.ok === null) ok = null; why.push(inc.why); }
    out.push({type, ok, why: why.join(' · '), income_pct: pct, income_cap: cap});
  };
  if (area != null && area > 85 && !pub) return [{type: '특별공급', ok: false, why: '민영 85㎡ 초과는 신혼·생애최초·신생아 특별공급 대상 아님'}];
  // 신혼부부: 혼인 7년 이내, 무주택세대구성원
  {
    const md = D(p.marriage_date); const b = [];
    if (!p.married || !md) b.push('혼인 중이 아님');
    else if (E.monthsBetween(md, notice) >= 84) b.push(`혼인 ${E.yearsBetween(md, notice)}년, 7년 이내만`);
    if (homes > 0) b.push('무주택 세대구성원만');
    add('신혼부부', b, b.length ? null : incomeCheck(140, 160), p.dual_income ? 160 : 140);
  }
  // 생애최초: 세대 전원 과거 주택 소유 없음, 1순위 무주택, 5년 이상 소득세, 혼인 중이거나 자녀(아니면 60㎡ 이하 추첨만)
  {
    const b = [];
    if (p.ever_owned === true || homes > 0) b.push('세대원 중 집을 가진 적이 있음');
    if (gen.rank !== 1) b.push('일반공급 1순위가 아님');
    if (p.tax_years != null && Number(p.tax_years) < 5) b.push(`소득세 납부 ${p.tax_years}년, 5년 이상 필요`);
    if (!p.married && !kids.length && area != null && area > 60) b.push('미혼·무자녀는 60㎡ 이하만');
    if (pub && Number(p.account?.recognized_amount ?? 0) < 6e6) b.push('국민주택 생애최초는 저축액 600만 원 이상');
    add('생애최초', b, b.length ? null : pub ? incomeCheck(130) : incomeCheck(160), pub ? 130 : 160);
    const last = out.at(-1);
    if (last.ok !== false) {
      const notes = [];
      if (p.ever_owned === undefined) notes.push('세대원 전원 과거 주택 소유 이력 확인 필요');
      if (p.tax_years == null) notes.push('소득세 5년 이상 납부 확인 필요');
      if (!p.married && !kids.length) notes.push('미혼·무자녀라 60㎡ 이하 추첨 물량만');
      if (notes.length) { last.why = [last.why, ...notes].filter(Boolean).join(' · '); if (last.ok === true && (p.ever_owned === undefined || p.tax_years == null)) last.ok = null; }
    }
  }
  // 신생아: 공고일 현재 2세 미만 자녀(태아 포함), 1순위 무주택
  {
    const b = [];
    if (!babies.length) b.push('2세 미만 자녀(태아 포함) 없음');
    if (homes > 0) b.push('무주택 세대구성원만');
    if (gen.rank !== 1) b.push('일반공급 1순위가 아님');
    add('신생아', b, b.length ? null : pub ? incomeCheck(130) : incomeCheck(160), pub ? 130 : 160);
  }
  // 다자녀: 미성년 자녀 2명 이상(태아 포함), 무주택
  {
    const b = [];
    if (minors.length < 2) b.push(`미성년 자녀 ${minors.length}명, 2명 이상 필요`);
    if (homes > 0) b.push('무주택 세대구성원만');
    add('다자녀', b, b.length ? null : {ok: true, why: `미성년 자녀 ${minors.length}명`}, null);
  }
  // 노부모 부양: 65세 이상 직계존속 3년 이상 같은 등본·같이 거주, 1순위 무주택 세대주
  {
    const par = (p.dependents || []).filter(d => ['부', '모', '배우자의 부', '배우자의 모'].includes(d.relation));
    const b = [];
    if (!par.some(d => D(d.birth) && E.yearsBetween(D(d.birth), notice) >= 65 && D(d.same_registry_since) && E.monthsBetween(D(d.same_registry_since), notice) >= 36 && d.lives_together !== false)) b.push('65세 이상 부모를 3년 이상 같은 등본·같이 거주로 부양해야 함');
    if (p.householder === false) b.push('세대주만');
    if (homes > 0) b.push('무주택만');
    if (gen.rank !== 1) b.push('일반공급 1순위가 아님');
    add('노부모부양', b, b.length ? null : {ok: true, why: '65세 이상 부모 3년 이상 부양'}, null);
  }
  return out;
}

// 특별공급 유형별 접수 칸(특별공급 신청현황 API)
const SP = {
  신혼부부: {alloc: 'NWWDS_NMTW_HSHLDCO', cnt: 'NWWDS_NMTW'},
  생애최초: {alloc: 'LFE_FRST_HSHLDCO', cnt: 'LFE_FRST'},
  신생아: {alloc: 'NWBB_NWBBSHR_HSHLDCO', cnt: 'NWBB_NWBBSHR'},
  다자녀: {alloc: 'MNYCH_HSHLDCO', cnt: 'MNYCH'},
  노부모부양: {alloc: 'OLD_PARNTS_SUPORT_HSHLDCO', cnt: 'OPS'}
};
function specialRates(rows, type) {
  const S = snap();
  const ids = new Set(rows.map(r => `${r.id}|${r.house_ty}`));
  const k = SP[type];
  const rates = [];
  for (const s of S.spsply) {
    if (!ids.has(`${s.HOUSE_MANAGE_NO}|${s.HOUSE_TY}`)) continue;
    const a = Number(s[k.alloc]) || 0;
    const q = ['CRSPAREA', 'CTPRVN', 'ETC_AREA'].reduce((t, z) => t + (Number(s[`${z}_${k.cnt}_CNT`]) || 0), 0);
    if (a > 0) rates.push(q / a);
  }
  return rates;
}

// 가능성 근거 한 줄: 비슷한 지난 주택형 몇 개 중 어떻게 됐는지(미달, 가점으로 넘음, 추첨 몫 등)
function basisOf(per, comp) {
  if (!per.length) return null;
  const n = {};
  for (const x of per) { const k = /추첨/.test(x.how) ? '추첨' : x.how; n[k] = (n[k] || 0) + 1; }
  const parts = [];
  if (n['미달']) parts.push(`1순위 미달 ${n['미달']}개`);
  if (n['해당지역 미달분']) parts.push(`해당지역 미달로 몫이 남은 것 ${n['해당지역 미달분']}개`);
  if (n['가점 넘음']) parts.push(`내 가점이 최저 당첨가점 이상 ${n['가점 넘음']}개`);
  if (n['해당지역에서 마감']) parts.push(`해당지역에서 마감 ${n['해당지역에서 마감']}개`);
  if (n['추첨']) parts.push(`추첨 몫으로 셈 ${n['추첨']}개`);
  return `지난 12개월 ${comp.level} ${comp.band} 주택형 ${per.length}개 중 ${parts.join(', ')}`;
}

// 이 공고·주택형에서 당첨 가능성
function estimate(p, l, model, score, at) {
  const area = E.exclusive(model.HOUSE_TY);
  const reside = resideClass(p, l);
  const elig = generalEligibility(p, l, area);
  for (const w of reside.why) elig.check.unshift(w);
  const comp = comparables(l, area, at);
  const reg = E.regulation(l);
  const share = R.lottery_share[reg][E.band(area)];
  const homes = Number(p.homes_owned || 0);
  const per = [];
  if (reside.code && elig.rank === 1 && !elig.public) {
    for (const c of comp.rows) {
      const w = winProb(c, reside.code, score, elig, share, homes);
      if (w) per.push({...w, c});
    }
  }
  // 공공분양: 1순위 순차(30%)는 저축총액 순이라 남의 총액을 몰라 빼고, 신생아 우선(50%)과 추첨(20%)만 경쟁률로 대략 본다
  if (reside.code && elig.rank === 1 && elig.public) {
    for (const c of comp.rows) {
      const r01 = c.c1.req['01'] ?? 0;
      if (reside.code !== '01' && r01 >= c.c1.units) { per.push({p: 0, how: '해당지역에서 마감', rate: r01 / c.c1.units, c}); continue; }
      if (r01 < c.c1.units) { per.push({p: 1, how: '미달', c}); continue; }
      const rate = r01 / c.c1.units;
      const portion = (elig.baby_priority ? 0.5 : 0) + 0.2;
      per.push({p: Math.min(1, portion / rate), how: elig.baby_priority ? '신생아 우선+추첨분' : '추첨분', rate, c});
    }
  }
  const p0 = per.length ? Math.min(0.95, per.reduce((t, x) => t + x.p, 0) / per.length) : null;
  const rates = comp.rows.map(c => (c.c1.req['01'] ?? 0) / c.c1.units);
  const special = specialEligibility(p, l, area, at).map(s => {
    if (!s.ok || !SP[s.type]) return s;
    const r = median(specialRates(comp.rows, s.type));
    return {...s, rate_median: r == null ? null : Math.round(r * 100) / 100, chance: r == null ? null : Math.round(Math.min(0.95, r <= 1 ? 0.95 : 1 / r) * 100), basis: r == null ? null : r <= 1 ? '비슷한 지난 주택형 특별공급이 대체로 미달' : `비슷한 지난 주택형 특별공급 경쟁률 중앙값 ${Math.round(r * 10) / 10}:1`};
  });
  const lows = per.map(x => x.low).filter(Number.isFinite);
  const rm = median(rates);
  const basis = basisOf(per, comp);
  return {
    house_ty: model.HOUSE_TY, area, supply_area: Number(model.SUPLY_AR) || null, pyeong: area ? Math.round(area / 3.3058 * 10) / 10 : null, supply_pyeong: Number(model.SUPLY_AR) ? Math.round(Number(model.SUPLY_AR) / 3.3058) : null, units: Number(model.SUPLY_HSHLDCO || 0), special_units: Number(model.SPSPLY_HSHLDCO || 0), price_manwon: Number(model.LTTOT_TOP_AMOUNT || 0) || null,
    reside: reside.label, reside_code: reside.code, rank: elig.rank, score_type: elig.score_type, lottery: elig.lottery, public: elig.public, lottery_share: share,
    reasons: elig.reasons, check: elig.check,
    compare: {
      level: comp.level, band: comp.band, count: per.length || comp.rows.length,
      beaten: per.filter(x => x.p === 1).length,
      basis,
      low_median: median(lows), rank1_rate_median: rm == null ? null : Math.round(rm * 100) / 100,
      sample: per.slice(0, 6).map(x => ({name: x.c.name, sido: x.c.sido, sigungu: x.c.sigungu, notice: x.c.notice, house_ty: x.c.house_ty, low: x.low ?? null, rate: x.rate != null ? Math.round(x.rate * 100) / 100 : null, how: x.how, p: Math.round(x.p * 100)}))
    },
    special,
    chance: p0 == null ? null : Math.round(p0 * 100),
    chance_basis: basis,
    chance_label: elig.public && p0 != null ? `${p0 >= 0.5 ? '높음' : p0 >= 0.15 ? '보통' : p0 >= 0.03 ? '낮음' : '매우 낮음'}(공공분양: ${elig.baby_priority ? '신생아 우선 50%와 ' : ''}추첨 20% 기준, 1순위 순차 30%는 저축총액 순)` : elig.public && elig.rank === 1 && reside.code ? '공공분양: 비교할 지난 단지 없음' : elig.public && elig.rank !== 1 ? '공공분양 1순위 아님' : !reside.code ? '청약 가능 지역 아님' : elig.rank !== 1 ? '2순위(1순위 미달 때만 기회)' : p0 == null ? '비교할 지난 단지 없음' : p0 >= 0.5 ? '높음' : p0 >= 0.15 ? '보통' : p0 >= 0.03 ? '낮음' : '매우 낮음'
  };
}

module.exports = {resideClass, generalEligibility, specialEligibility, comparables, estimate, depositNeed, median, RESIDE_KO};
