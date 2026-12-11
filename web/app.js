'use strict';
const $ = s => document.querySelector(s);
const main = $('#main');
const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const ico = n => `<svg class="ico"><use href="#i-${n}"/></svg>`;
const KEY = 'cheongyak-profile-v1';
const state = {profile: load(), snap: null, examples: {}};

function load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch { return {}; } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(state.profile)); } catch { /* 저장 안 돼도 화면은 돈다 */ } }
async function api(name, args = {}) {
  const r = await fetch(`api/${name}`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(args)});
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || '오류');
  return j;
}
function notice(t) { const n = $('#notice'); n.textContent = t; n.hidden = false; clearTimeout(notice.t); notice.t = setTimeout(() => { n.hidden = true; }, 2600); }
const won = m => m ? (m >= 10000 ? `${(m / 10000).toFixed(m % 10000 ? 1 : 0)}억 원` : `${m.toLocaleString('ko-KR')}만 원`) : '-';
const pct = c => c == null ? '-' : `${c}%`;
// ---------- 지도(Leaflet + OpenStreetMap, 키 없음) ----------
let leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletP) leafletP = new Promise((ok, no) => {
    const c = document.createElement('link'); c.rel = 'stylesheet'; c.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'; document.head.append(c);
    const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js'; s.onload = () => ok(window.L); s.onerror = () => { leafletP = null; no(new Error('지도')); }; document.head.append(s);
  });
  return leafletP;
}
const chanceColor = c => c == null ? '#7a8580' : c >= 50 ? '#16775f' : c >= 15 ? '#b4541a' : '#b3261e';
// points: [{lat, lng, label, html, approx, color}]
async function drawMap(elId, points) {
  const el = document.getElementById(elId);
  if (!el || !points.length) return;
  try {
    const L = await loadLeaflet();
    if (!document.body.contains(el) || el._map) return; // 그사이 화면이 바뀌었으면 그리지 않는다
    const map = L.map(el, {scrollWheelZoom: false}); el._map = map;
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 18, attribution: '&copy; OpenStreetMap 기여자'}).addTo(map);
    for (const p of points) {
      if (p.approx === '시·군 중심') L.circle([p.lat, p.lng], {radius: 4000, color: p.color, weight: 1, fillOpacity: 0.06}).addTo(map);
      const m = L.circleMarker([p.lat, p.lng], {radius: p.label ? 11 : 9, color: '#fff', weight: 2, fillColor: p.color, fillOpacity: 0.95}).addTo(map).bindPopup(p.html);
      if (p.label) m.bindTooltip(String(p.label), {permanent: true, direction: 'center', className: 'map-num'});
    }
    if (points.length === 1) map.setView([points[0].lat, points[0].lng], points[0].approx === '시·군 중심' ? 11 : 14);
    else map.fitBounds(points.map(p => [p.lat, p.lng]), {padding: [30, 30], maxZoom: 13});
  } catch { el.innerHTML = '<p class="muted" style="padding:16px">지도를 불러오지 못했어요. 카카오맵 링크로 위치를 보세요.</p>'; }
}
const optPoint = (o, i) => o.listing.geo && {lat: o.listing.geo.lat, lng: o.listing.geo.lng, label: i + 1, approx: o.listing.geo.approx, color: chanceColor(o.best.chance),
  html: `<b>${i + 1}. ${e(o.listing.name)}</b><br>${e(o.listing.sido)} ${e(o.listing.sigungu)} · 가능성 ${pct(o.best.chance)}<br><a href="#listing/${e(o.listing.id)}">단지 보기</a>${o.listing.map_url ? ` · <a href="${e(o.listing.map_url)}" target="_blank" rel="noopener">카카오맵</a>` : ''}`};
// 단지 주변(data/nearby.json): 걸어서 가는 곳, 차로 가는 도심
const NEAR_KO = {station: ['역', '#1f6feb'], elementary: ['초등학교', '#2da44e'], middle: ['중학교', '#2da44e'], hospital: ['병원', '#cf222e'], mart: ['마트', '#bf8700'], kids: ['어린이집·유치원', '#8250df'], park: ['공원', '#1a7f37']};
const nearPrecise = n => n && ['address', 'name', 'road'].includes(n.precision);
function nearList(n) {
  if (!n) return '';
  const rows = nearPrecise(n) ? Object.entries(NEAR_KO).flatMap(([k, [ko]]) => (n.places?.[k] || []).map(p => `<div class="event"><time>${ko}</time><span>${e(p.name)} <small class="muted">${p.dist_m > 2000 ? `${(p.dist_m / 1000).toFixed(1)}km` : `걸어서 ${p.walk_min}분 · ${p.dist_m >= 1000 ? (p.dist_m / 1000).toFixed(1) + 'km' : p.dist_m + 'm'}`}</small></span></div>`)) : [];
  const hubs = (n.hubs || []).map(h => `<div class="event"><time>차로</time><span>${e(h.name)} <small class="muted">${h.car_min}분 · ${h.km}km</small></span></div>`);
  return `<div style="padding:12px 18px"><div class="events">${rows.join('')}${hubs.join('')}</div><small class="muted">${nearPrecise(n) ? '' : '위치를 동 단위로만 찾아 주변 시설은 넣지 않았어요. '}${e(n.car_basis || '')}</small></div>`;
}
const nearPoints = n => nearPrecise(n) ? Object.entries(NEAR_KO).flatMap(([k, [ko, color]]) => (n.places?.[k] || []).filter(p => p.dist_m <= 2000).map(p => ({lat: p.lat, lng: p.lng, color, html: `<b>${ko}</b> ${e(p.name)}<br>걸어서 ${p.walk_min}분`}))) : [];
const homeUrl = u => !u ? null : /^https?:\/\//i.test(u.trim()) ? u.trim() : `http://${u.trim()}`;

const barCls = c => c == null ? 'vlow' : c >= 50 ? '' : c >= 15 ? 'mid' : c >= 3 ? 'low' : 'vlow';
const STATUS = {open: ['접수 중', 'open'], upcoming: ['접수 예정', 'accent'], closed: ['마감', '']};
const asOf = () => state.profile.__as_of || undefined;
const prof = () => { const p = {...state.profile}; delete p.__as_of; return p; };

// ---------- 내 정보 ----------
const v = (o, k) => o?.[k] ?? '';
function profilePage() {
  const p = state.profile;
  const r = p.residence || {};
  const a = p.account || {};
  const pr = p.prefs || {};
  const deps = p.dependents || [];
  main.innerHTML = `<section class="hero"><div class="hero-copy"><h1>내 정보로 청약 미리점검</h1>
    <p>넣을 수 있는 단지, 1순위인지, 가점, 당첨 가능성, 부적격이 될 줄을 한 번에 봅니다. 정보는 이 브라우저에만 남습니다.</p>
    <div class="tags"><a class="tag open" href="#chat">${ico('spark')} AI에게 말로 묻기</a><span class="tag accent">${ico('doc')} 청약홈 공공데이터</span><span class="tag">예시로 먼저 보기</span>
    ${[1, 2, 3].map(n => `<button class="minor" data-ex="${n}">예시 ${n}</button>`).join('')}</div></div>${$('#hero-art').innerHTML}</section>
  <div class="layout"><form class="form" id="pf">
    <fieldset class="quickcta"><legend>버튼으로 답하기 <span class="hint">질문 15~20개, 2분쯤</span></legend>
      <p class="hint">칸을 하나씩 채우기 번거로우면 질문에 버튼으로 답하세요. 서류 없이도 가점과 넣을 단지를 바로 볼 수 있어요.</p>
      <div class="actions"><a class="btn primary" href="#quick">${ico('check')} 버튼으로 답하기</a></div>
    </fieldset>
    <fieldset><legend>서류로 채우기 <span class="hint">정부24 주민등록표 등본, 혼인관계증명서(상세), 청약통장 순위·가입확인서의 PDF나 사진</span></legend>
      <label class="drop" id="drop">${ico('doc')} PDF·사진을 끌어 놓거나 눌러서 고르세요<input type="file" id="docfile" accept=".pdf,image/*" multiple hidden></label>
      <div id="docres">${docResults()}</div>
      <p class="hint">정부24 같은 곳의 내 정보는 본인 인증이 필요해 자동으로 가져올 수 없습니다. 직접 발급한 서류를 올리면 글을 읽어 채웁니다. 글자층이 있는 PDF는 서버에서 바로 읽고, 사진이나 스캔본은 AI가 글자를 옮겨 적습니다(주민등록번호 뒷자리는 가려서 옮김). 파일은 읽은 뒤 바로 지우고 서버에 남기지 않으며, 주민등록번호 뒷자리와 이름은 저장하지 않습니다.</p>
    </fieldset>
    <fieldset><legend>말로 채우기 <span class="hint">AI가 읽고 아래 칸을 채웁니다</span></legend>
      <textarea id="say" placeholder="예: 91년 11월생이고 작년 10월에 결혼했어요. 성남 분당구에 2022년 3월부터 살고 집은 없어요. 통장은 2015년에 만들어 매달 10만 원씩 넣었고, 아내랑 둘이 월 650만 원 벌어요.">${e(state.sayText || '')}</textarea>
      <div class="actions"><button type="button" class="primary" data-act="ai-fill">${ico('spark')}AI로 채우기</button><span class="hint">주민등록번호나 통장 비밀번호는 적지 마세요.</span></div>
      <div id="sayres">${state.fillMsg ? `<div class="bubble">${md(state.fillMsg.reply)}${aiSteps(state.fillMsg.steps)}</div>` : ''}</div>
    </fieldset>
    <fieldset><legend>나와 세대</legend><div class="grid">
      <label class="field">생년월일<input type="date" name="birth" value="${e(p.birth)}"></label>
      <label class="field">혼인<select name="married"><option value="">선택</option><option value="false"${p.married === false ? ' selected' : ''}>미혼</option><option value="true"${p.married === true ? ' selected' : ''}>기혼</option></select></label>
      <label class="field">혼인신고일<input type="date" name="marriage_date" value="${e(p.marriage_date)}"></label>
      <label class="field">세대주<select name="householder"><option value="">선택</option><option value="true"${p.householder === true ? ' selected' : ''}>세대주</option><option value="false"${p.householder === false ? ' selected' : ''}>세대원</option></select></label>
      <label class="field">세대원 전체 주택 수<input type="number" min="0" name="homes_owned" value="${e(p.homes_owned)}"></label>
      <label class="field">마지막으로 집 처분한 날<input type="date" name="homeless_since" value="${e(p.homeless_since)}"></label>
      <label class="check"><input type="checkbox" name="student"${p.student ? ' checked' : ''}>대학생·대학원생(입학·복학 예정 포함)</label>
      <label class="check"><input type="checkbox" name="housing_benefit"${p.housing_benefit ? ' checked' : ''}>주거급여 받는 세대</label>
    </div></fieldset>
    <fieldset><legend>사는 곳</legend><div class="grid">
      <label class="field">시·도<select name="r_sido">${['', '서울', '경기', '인천', '부산', '대구', '광주', '대전', '울산', '세종', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'].map(s => `<option${s === r.sido ? ' selected' : ''}>${s}</option>`).join('')}</select></label>
      <label class="field">시·군·구<input name="r_sigungu" placeholder="예: 강동구, 수원시" value="${e(r.sigungu)}"></label>
      <label class="field">전입일<input type="date" name="r_since" value="${e(r.since)}"></label>
    </div></fieldset>
    <fieldset><legend>청약통장</legend>
      <div class="grid">
        <label class="field">가입일<input type="date" name="a_open" value="${e(a.open_date)}"></label>
        <label class="field">납입 인정 회차<input type="number" min="0" name="a_payments" value="${e(a.payments)}"></label>
        <label class="field">납입 인정 금액(원)<input type="number" min="0" step="10000" name="a_amount" value="${e(a.recognized_amount)}"></label>
        <label class="field">배우자 통장 가입일<input type="date" name="spouse_account_open" value="${e(p.spouse_account_open)}"></label>
      </div>
      <label class="field">서류 글 붙여 넣기 <span class="hint">등본·혼인관계증명서·가입확인서 내용을 복사해 넣어도 됩니다.</span><textarea id="doc" placeholder="예: 가입일자 2012-06-20 / 납입인정회차 160회 / 납입인정금액 16,000,000원"></textarea></label>
      <div class="actions"><button type="button" data-act="read-doc">${ico('doc')} 글에서 읽기</button></div>
    </fieldset>
    <fieldset><legend>같은 등본의 가족 <span class="hint">본인 제외</span></legend>
      <div id="deps">${deps.map(depRow).join('')}</div>
      <div class="actions"><button type="button" data-act="add-dep">${ico('plus')} 가족 추가</button></div>
    </fieldset>
    <fieldset><legend>특별공급용 소득·자산 <span class="hint">신혼부부·생애최초·신생아 판정에 씀</span></legend><div class="grid">
      <label class="field">월평균 가구소득(원, 세전)<input type="number" min="0" step="10000" name="income_monthly" value="${e(p.income_monthly)}"></label>
      <label class="field">세대 부동산 합계(원)<input type="number" min="0" step="1000000" name="real_estate" value="${e(p.real_estate)}"></label>
      <label class="field">소득세 낸 햇수<input type="number" min="0" name="tax_years" value="${e(p.tax_years)}"></label>
      <label class="field">세대원 과거 주택 소유<select name="ever_owned"><option value="">모름</option><option value="false"${p.ever_owned === false ? ' selected' : ''}>없음</option><option value="true"${p.ever_owned === true ? ' selected' : ''}>있음</option></select></label>
      <label class="check"><input type="checkbox" name="dual_income"${p.dual_income ? ' checked' : ''}>맞벌이</label>
    </div></fieldset>
    <fieldset><legend>당첨 이력과 신청 계획</legend><div class="grid">
      <label class="field">세대원 마지막 당첨일<input type="date" name="win_date" value="${e(p.wins?.[0]?.date)}"></label>
      <label class="field">이번에 넣을 세대원 수<input type="number" min="1" name="household_applicants" value="${e(p.household_applicants ?? 1)}"></label>
      <label class="field">직접 계산한 내 가점<input type="number" min="0" max="84" name="claimed_score" value="${e(p.claimed_score)}"></label>
    </div></fieldset>
    <fieldset><legend>원하는 조건</legend><div class="grid">
      <label class="field">지역(쉼표로)<input name="pr_regions" placeholder="서울, 경기" value="${e((pr.regions || []).join(', '))}"></label>
      <label class="field">최대 분양가(억 원)<input type="number" min="0" step="0.5" name="pr_price" value="${pr.max_price ? pr.max_price / 1e8 : ''}"></label>
      <div class="field"><span class="hint">면적</span>${[['le60', '60㎡ 이하'], ['le85', '60~85㎡'], ['gt85', '85㎡ 초과']].map(([k, t]) => `<label class="check"><input type="checkbox" name="pr_size" value="${k}"${(pr.sizes || []).includes(k) ? ' checked' : ''}>${t}</label>`).join('')}</div>
    </div></fieldset>
    <div class="actions"><button class="primary">${ico('list')} 넣을 단지 보기</button><button type="button" data-act="clear">지우기</button></div>
  </form><aside id="score-card" class="score-card"><p class="muted">정보를 넣으면 가점을 바로 계산합니다.</p></aside></div>`;
  const drop = $('#drop');
  $('#docfile').onchange = ev => uploadDocs([...ev.target.files]);
  drop.ondragover = ev => { ev.preventDefault(); drop.classList.add('drag'); };
  drop.ondragleave = () => drop.classList.remove('drag');
  drop.ondrop = ev => { ev.preventDefault(); drop.classList.remove('drag'); uploadDocs([...ev.dataTransfer.files]); };
  $('#pf').oninput = debounce(() => { readForm(); refreshScore(); }, 350);
  $('#pf').onsubmit = ev => { ev.preventDefault(); readForm(); location.hash = '#options'; };
  refreshScore();
}
// ---------- 서류 올리기 ----------
state.docs = [];
const fileB64 = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
async function uploadDocs(files) {
  for (const f of files) {
    state.docs.push({file: f.name, busy: true}); $('#docres').innerHTML = docResults();
    try {
      const r = await fetch('api/upload', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({name: f.name, data: await fileB64(f)})});
      const j = await r.json();
      state.docs[state.docs.findIndex(d => d.file === f.name && d.busy)] = r.ok ? j : {file: f.name, error: j.error};
    } catch (err) { state.docs[state.docs.findIndex(d => d.file === f.name && d.busy)] = {file: f.name, error: err.message}; }
    $('#docres').innerHTML = docResults();
  }
}
function patchLines(pt = {}) {
  const out = [];
  if (pt.birth) out.push(`생년월일 ${pt.birth}`);
  if (pt.householder != null) out.push(pt.householder ? '세대주' : '세대원');
  if (pt.residence) out.push(`사는 곳 ${pt.residence.sido || ''} ${pt.residence.sigungu || ''}${pt.residence.since ? `, 전입 ${pt.residence.since}` : ''}`);
  if (pt.married != null) out.push(pt.married ? '기혼' : '미혼');
  if (pt.marriage_date) out.push(`혼인신고 ${pt.marriage_date}`);
  if (pt.dependents) out.push(`가족 ${pt.dependents.map(d => `${d.relation}${d.birth ? `(${d.birth.slice(0, 4)}년생)` : ''}`).join(', ')}`);
  if (pt.account?.open_date) out.push(`통장 가입 ${pt.account.open_date}`);
  if (pt.account?.payments != null) out.push(`납입 ${pt.account.payments}회`);
  if (pt.account?.recognized_amount != null) out.push(`인정 금액 ${pt.account.recognized_amount.toLocaleString('ko-KR')}원`);
  return out;
}
function docResults() {
  if (!state.docs?.length) return '';
  const ready = state.docs.filter(d => d.profile && Object.keys(d.profile).length);
  return `<div class="sheet">${state.docs.map(d => `<div class="data-row"><div class="data-icon">${ico('doc')}</div><div class="data-info">
    <strong>${e(d.file)} ${d.busy ? '<span class="tag">읽는 중</span>' : d.error ? '<span class="tag bad">못 읽음</span>' : `<span class="tag accent">${e(d.doc_type)}</span><span class="tag">${e(d.method)}</span>`}</strong>
    ${d.error ? `<small style="color:var(--bad)">${e(d.error)}</small>` : ''}
    ${d.profile ? `<small>${e(patchLines(d.profile).join(' · ') || '찾은 값 없음')}</small>` : ''}
    ${d.members?.length ? `<small class="muted">등본 세대원: ${e(d.members.map(m => `${m.relation_on_doc} ${m.name}${m.birth ? ` ${m.birth}` : ''}`).join(', '))}</small>` : ''}
    ${(d.notes || []).map(n => `<small class="muted">${e(n)}</small>`).join('')}</div></div>`).join('')}</div>
    ${ready.length ? `<div class="actions" style="margin-top:10px"><button type="button" class="primary" data-act="apply-docs">${ico('plus')} 읽은 값 내 정보에 넣기</button><button type="button" class="minor" data-act="clear-docs">지우기</button></div>` : ''}`;
}
function applyPatch(pt = {}) {
  const p = {...state.profile};
  for (const [k, v] of Object.entries(pt)) {
    if (v == null) continue;
    if (k === 'residence' || k === 'account') p[k] = {...(p[k] || {}), ...Object.fromEntries(Object.entries(v).filter(([, x]) => x != null))};
    else p[k] = v;
  }
  state.profile = p; save();
}

function depRow(d = {}) {
  const rels = ['배우자', '자녀', '부', '모', '배우자의 부', '배우자의 모', '조부', '조모', '태아'];
  return `<div class="dep-row"><label class="field">관계<select data-k="relation">${rels.map(r => `<option${r === d.relation ? ' selected' : ''}>${r}</option>`).join('')}</select></label>
  <label class="field">생년월일<input type="date" data-k="birth" value="${e(d.birth)}"></label>
  <label class="field">같은 등본이 된 날<input type="date" data-k="same_registry_since" value="${e(d.same_registry_since)}"></label>
  <label class="field">무주택<select data-k="homeless"><option value="true"${d.homeless !== false ? ' selected' : ''}>예</option><option value="false"${d.homeless === false ? ' selected' : ''}>아니요</option></select></label>
  <label class="field">같이 거주<select data-k="lives_together"><option value="true"${d.lives_together !== false ? ' selected' : ''}>예</option><option value="false"${d.lives_together === false ? ' selected' : ''}>아니요</option></select></label>
  <button type="button" class="minor" data-act="del-dep" aria-label="가족 빼기">${ico('close')}</button></div>`;
}
function readForm() {
  const f = new FormData($('#pf'));
  const g = k => (f.get(k) ?? '').toString().trim();
  const num = k => g(k) === '' ? undefined : Number(g(k));
  const bool = k => g(k) === '' ? undefined : g(k) === 'true';
  const p = {
    birth: g('birth') || undefined, married: bool('married'), marriage_date: g('marriage_date') || undefined, householder: bool('householder'),
    homes_owned: num('homes_owned'), homeless_since: g('homeless_since') || null,
    residence: {sido: g('r_sido') || undefined, sigungu: g('r_sigungu') || undefined, since: g('r_since') || undefined},
    account: {open_date: g('a_open') || undefined, payments: num('a_payments'), recognized_amount: num('a_amount')},
    spouse_account_open: g('spouse_account_open') || undefined,
    dependents: [...document.querySelectorAll('.dep-row')].map(row => {
      const d = {};
      row.querySelectorAll('[data-k]').forEach(i => { if (i.value !== '') d[i.dataset.k] = ['homeless', 'lives_together'].includes(i.dataset.k) ? i.value === 'true' : i.value; });
      return d;
    }),
    wins: g('win_date') ? [{date: g('win_date')}] : [],
    household_applicants: num('household_applicants') ?? 1,
    claimed_score: num('claimed_score'),
    income_monthly: num('income_monthly'), real_estate: num('real_estate'), tax_years: num('tax_years'), ever_owned: bool('ever_owned'), dual_income: f.get('dual_income') === 'on', student: f.get('student') === 'on' || undefined, housing_benefit: f.get('housing_benefit') === 'on' || undefined,
    prefs: {regions: g('pr_regions').split(/[,\s]+/).filter(Boolean), sizes: f.getAll('pr_size'), max_price: num('pr_price') ? num('pr_price') * 1e8 : undefined}
  };
  if (state.profile.__as_of) p.__as_of = state.profile.__as_of;
  state.profile = p; save();
}
async function refreshScore() {
  const card = $('#score-card');
  try {
    const [sc, ck] = await Promise.all([api('calc_score', {profile: prof(), as_of: asOf()}), api('check_profile', {profile: prof(), as_of: asOf()})]);
    card.innerHTML = `<div class="section-heading"><h3>내 청약 가점</h3><small>${e(sc.as_of)} 기준</small></div>
      <div class="score-big"><strong>${sc.total}</strong><span class="muted">/ 84점</span>${sc.claimed != null ? `<span class="tag bad">직접 계산 ${sc.claimed}점</span>` : ''}</div>
      ${sc.parts.map(x => `<div class="part"><div class="row"><span>${e(x.item)}</span><b>${x.points} / ${x.max}</b></div><div class="meter"><i style="width:${Math.round(x.points / x.max * 100)}%"></i></div><small>${e(x.basis)}</small></div>`).join('')}
      ${sc.notes.map(n => `<div class="note ${e(n.level)}">${e(n.text)}</div>`).join('')}
      ${sc.next_up?.length ? `<div><b>가점이 오르는 날</b><ul class="ask">${sc.next_up.map(x => `<li>${e(x.date)} ${x.total}점(+${x.gain}) · ${e(x.why)}</li>`).join('')}</ul><small class="muted">${e(sc.next_up_note)}</small></div>` : ''}
      ${ck.ask.length ? `<div><b>더 알려 주세요</b><ul class="ask">${ck.ask.map(q => `<li>${e(q.question)}</li>`).join('')}</ul></div>` : ''}`;
    $('#score-mini').innerHTML = `<small>내 가점</small><strong>${sc.total}점</strong>`;
  } catch (err) { card.innerHTML = `<p class="muted">${e(err.message)}</p>`; }
}

// ---------- 넣을 단지 ----------
async function optionsPage() {
  main.innerHTML = '<p role="status">단지를 고르는 중</p>';
  const r = await api('rank_options', {profile: prof(), as_of: asOf(), limit: 15});
  $('#score-mini').innerHTML = `<small>내 가점</small><strong>${r.my_score}점</strong>`;
  main.innerHTML = `${state.snap?.sample ? '<div class="banner">지금은 화면 확인용 가상 자료입니다. 청약홈 자료를 받으면 실제 단지로 바뀝니다.</div>' : ''}
  <section class="hero"><div class="hero-copy"><h1>넣을 수 있는 단지 ${r.count}곳</h1>
    <p>오늘(${e(r.as_of)}) 기준 접수 중이거나 예정인 공고 중(자료 ${e(r.data_date || '')} 받음), 사는 곳과 조건으로 넣을 수 있는 곳을 당첨 가능성 순으로 놓았습니다.</p>
    <div class="tags">${r.score_parts.map(x => `<span class="tag accent">${e(x.item)} ${x.points}</span>`).join('')}<span class="tag open">가점 ${r.my_score}점</span></div></div>${$('#hero-art').innerHTML}</section>
  ${aiBox('options', '넣을 단지 화면을 보고 있어요. 내 조건에서 어디에 넣는 게 좋을지 3곳을 골라 이유를 짧게 알려 주세요. 특별공급이나 임대 중 노려 볼 만한 게 있으면 한 줄로 덧붙여 주세요.', '이 순위에서 어디에 넣을지 골라 줍니다')}
  ${statsBox(r.stats, r.my_score)}
  <section><div class="section-heading"><h2>지역별</h2></div><div class="regions">${r.regions.map(g => `<div class="region"><strong>${ico('pin')} ${e(g.sido)} ${g.count}곳</strong><small>가장 높은 곳 ${pct(g.best_chance)} · ${e(g.best_name || '')}</small></div>`).join('') || '<p class="muted">조건에 맞는 지역이 없습니다.</p>'}</div></section>
  ${r.options.some(o => o.listing.geo) ? `<section><div class="section-heading"><h2>지도</h2><small>번호는 순위 · 색은 가능성 · 동·리 기준 대략 위치</small></div><div class="sheet"><div id="opt-map" class="map"></div></div></section>` : ''}
  <section><div class="section-heading"><h2>당첨 가능성 순위</h2><small>단지마다 가장 가능성 높은 주택형</small></div>
  <div class="sheet">${r.options.map((o, i) => optRow(o, i)).join('') || '<p class="empty">지금 넣을 수 있는 단지가 없습니다. 지역이나 분양가 조건을 넓혀 보세요.</p>'}</div>
  <p class="method">${e(r.method)}</p></section>
  ${r.recent_closed?.length ? `<section><div class="section-heading"><h2>최근 접수가 끝난 단지</h2><small>참고용 · 다음 공고 때 비슷한 단지를 보세요</small></div><div class="sheet" style="padding:16px 18px">${r.none_note ? `<p class="muted">${e(r.none_note)}</p>` : ''}<div class="events">${r.recent_closed.map(x => `<div class="event"><time>${e(x.closed_on)} 끝</time><span><a href="#listing/${e(x.id)}">${e(x.name)}</a> · ${e(x.where)} · 가능성 ${pct(x.chance)}</span></div>`).join('')}</div></div></section>` : ''}
  <section><div class="section-heading"><h2>LH·SH 임대 공고</h2><small>대상이 될 만한 모집공고 ${r.rentals.length}건</small></div>
  <div class="sheet">${r.rentals.map(rentalRow).join('') || '<p class="empty">조건에 맞는 임대 모집공고가 없습니다.</p>'}</div>
  <p class="method">LH 건설임대는 지난 1년 같은 지역·유형(행복주택은 같은 계층) 결과의 신청자 수와 공급 호수로 경쟁률과 대략의 가능성을 붙였습니다. SH 임대는 공개된 결과 자료가 없어 대상 여부만 봅니다. 접수 기간과 소득·자산 상한은 공고문에서 확인하세요.</p></section>`;
  drawMap('opt-map', r.options.map(optPoint).filter(Boolean));
}
function rentalRow(x) {
  const tag = x.eligible === true ? '<span class="tag open">대상</span>' : x.eligible === null ? '<span class="tag warn">확인 필요</span>' : '<span class="tag bad">대상 아님</span>';
  return `<a class="data-row" href="${e(x.url || '#')}" target="_blank" rel="noopener"><div class="data-icon"><b style="font-size:12px">${e(x.source)}</b></div><div class="data-info">
    <strong>${e(x.title)}</strong><div class="tags">${tag}<span class="tag accent">${e(x.type)}</span><span class="tag">${e(x.kind)}</span><span class="tag">${e(x.region || '-')}${x.sigungu ? ` ${e(x.sigungu)}` : ''}</span>${x.complex ? `<span class="tag">${e(x.complex)}</span>` : ''}<span class="tag">공고 ${e(x.notice_date || '-')}${x.close_date ? ` · 마감 ${e(x.close_date)}` : ''}</span></div>
    ${x.apply_begin || x.deposit != null ? `<small>${x.apply_begin ? `접수 ${e(x.apply_begin)}~${e(x.close_date || '')}` : ''}${x.announce ? ` · 발표 ${e(x.announce)}` : ''}${x.deposit != null ? ` · ${x.pick ? `${e(x.pick)} ` : ''}보증금 ${Math.round(x.deposit / 10000).toLocaleString('ko-KR')}만 원${x.rent ? `, 월 ${Math.round(x.rent / 10000).toLocaleString('ko-KR')}만 원` : ''}` : ''}${x.units ? ` · ${x.units}호` : ''}</small>` : ''}
    ${x.types?.some(t => t.target) ? `<div class="types">${x.types.map(t => `<span class="tag ${t.fit === true ? 'open' : t.fit === false ? 'off' : 'warn'}" title="${e(t.why || '')}">${e(t.name)}${t.units ? ` ${t.units}호` : ''}${t.fit === true ? ' · 나 해당' : t.fit === false ? '' : ' · 확인'}</span>`).join('')}</div>` : ''}
    ${x.market?.ratio_pct ? `<small style="color:var(--accent-dark)">주변 전세 시세의 약 ${x.market.ratio_pct}% (${e(x.market.local_basis)}, 전용 ${x.market.area}㎡(${(x.market.area / 3.3058).toFixed(1)}평) 기준)</small>` : x.market?.local_jeonse_m2_manwon ? `<small class="muted">${e(x.market.local_basis)} ㎡당 ${x.market.local_jeonse_m2_manwon}만 원</small>` : ''}
    ${x.market?.wait ? `<small class="muted">이 단지 예비입주자 대기 ${x.market.wait.count}명(${e(x.market.wait.types.join(', '))})</small>` : ''}
    <small>${e(x.checks.join(' · '))}</small>
    ${x.compare ? `<small class="muted">${e(x.compare.basis)} ${x.compare.count}건: 경쟁률 중앙값 ${x.compare.rate_median ?? '-'}:1, 미달 ${x.compare.undersubscribed}건 · 예: ${e(x.compare.sample.slice(0, 2).map(s => `${s.complex} ${s.unit || ''} ${s.applicants}/${s.supply}${s.cutoff ? ` (${s.cutoff})` : ''}`).join(', '))}</small>` : ''}</div>
    ${x.compare ? `<div class="chance"><div class="row"><span>가능성</span><b>${x.compare.chance}%</b></div><div class="bar"><i class="${barCls(x.compare.chance)}" style="width:${Math.max(2, x.compare.chance)}%"></i></div><small>${e(x.compare.label)}</small></div>` : ''}${ico('chevron')}</a>`;
}
const py = (a, sp) => a ? `전용 ${a}㎡(${(a / 3.3058).toFixed(1)}평)${sp ? ` · 공급 ${sp}평형` : ''}` : '-';
const pctTxt = v => v == null ? '-' : `${v > 0 ? '+' : ''}${v}%`;
function statsBox(st, my) {
  if (!st || (!st.score && !st.age)) return '';
  const a = st.score ? `<div class="region"><strong>지역 가점제 당첨자 중위 ${st.score.median_of_median}점</strong><small>지난 ${st.score.months}개월 해당지역 · 평균 ${st.score.avg}점 · 최저 ${st.score.low_min}점 · 내 가점 ${my}점</small></div>` : '';
  const b = st.age?.group ? `<div class="region"><strong>${e(st.age.group)} 당첨 비중 ${st.age.win_share}%</strong><small>신청 비중 ${st.age.req_share}% · 청약홈 신청·당첨자 통계 지난 ${st.age.months}개월</small></div>` : '';
  return `<section><div class="section-heading"><h2>나와 비슷한 사람들</h2><small>청약홈 신청·당첨자 통계</small></div><div class="regions">${a}${b}</div></section>`;
}
const mkTxt = m => m ? `분양가 ㎡당 ${m.my_m2_manwon}만 원, 주변 실거래 ㎡당 ${m.local_m2_manwon}만 원보다 ${m.diff_pct < 0 ? `${-m.diff_pct}% 낮음` : `${m.diff_pct}% 높음`} (${m.basis})` : '';
function optRow(o, i) {
  const l = o.listing; const b = o.best; const [st, cls] = STATUS[l.status] || ['', ''];
  const cmp = b.public ? `국민주택: 저축총액·납입횟수 순서로 뽑음${b.compare.rank1_rate_median != null ? ` · 비슷한 단지 1순위 경쟁률 중앙값 ${b.compare.rank1_rate_median}:1` : ''}` : b.chance_basis ? `${e(b.chance_basis)}${b.compare.rank1_rate_median != null ? ` · 1순위 경쟁률 중앙값 ${b.compare.rank1_rate_median}:1` : ''}` : '비교할 지난 단지 없음';
  return `<a class="opt" href="#listing/${e(l.id)}"><span class="rank-no">${i + 1}</span>
    <div class="data-info"><h3>${e(l.name)} <span class="tag ${cls}">${st}</span><span class="tag">${e(l.regulation)}</span></h3>
    <small>${ico('pin')} ${e(l.sido)} ${e(l.sigungu)} · ${e(b.reside)} · ${b.rank}순위${b.score_type ? ' · 가점제' : ''}${b.lottery ? ' · 추첨제' : ''}</small>
    <small>${e(b.house_ty)} · ${py(b.area, b.supply_pyeong)} · ${won(b.price_manwon)} · 1순위 해당지역 ${e(l.schedule.rank1_local[0] || '-')}${o.near ? ` · ${e(o.near)}` : ''}</small>
    <small class="muted">${cmp}</small>${b.market ? `<small style="color:${b.market.diff_pct < 0 ? 'var(--accent-dark)' : 'var(--warn)'}">${e(mkTxt(b.market))}</small>` : ''}${l.silv?.count ? `<small class="muted">같은 시·군·구 분양권 거래 최근 6개월 ${l.silv.count}건, ㎡당 중앙값 ${l.silv.m2_manwon}만 원</small>` : ''}${b.special?.some(x => x.ok) ? `<small>특별공급 가능: ${b.special.filter(x => x.ok).map(x => `${e(x.type)}${x.chance != null ? ` ${x.chance}%` : ''}`).join(', ')}</small>` : ''}${b.reasons.length ? `<small style="color:var(--bad)">${e(b.reasons.join(' · '))}</small>` : ''}</div>
    <div class="chance"><div class="row"><span>당첨 가능성</span><b>${pct(b.chance)}</b></div><div class="bar"><i class="${barCls(b.chance)}" style="width:${Math.max(2, b.chance || 0)}%"></i></div><small>${e(b.chance_label)}</small></div>${ico('chevron')}</a>`;
}

// ---------- 단지 상세 ----------
async function listingPage(id) {
  main.innerHTML = '<p role="status">불러오는 중</p>';
  const [ch, rk, pl] = await Promise.all([
    api('estimate_chance', {profile: prof(), listing_id: id, as_of: asOf()}),
    api('check_risks', {profile: prof(), listing_id: id, as_of: asOf()}),
    api('plan_schedule', {profile: prof(), listing_id: id, as_of: asOf()})
  ]);
  const l = ch.listing; const [st, cls] = STATUS[l.status] || ['', ''];
  // 넣을 단지 카드와 같은 기준: 내 조건(면적대, 최대 분양가) 안의 주택형 중 가능성이 가장 높은 것을 대표로
  const pr = prof().prefs || {};
  const fits = t => (!pr.sizes?.length || pr.sizes.includes(t.area <= 60 ? 'le60' : t.area <= 85 ? 'le85' : 'gt85')) && (!pr.max_price || !t.price_manwon || t.price_manwon * 10000 <= Number(pr.max_price));
  const best = [...(ch.types.some(fits) ? ch.types.filter(fits) : ch.types)].sort((a, b) => (b.chance ?? -1) - (a.chance ?? -1))[0];
  main.innerHTML = `<p><a class="minor" href="#options">← 넣을 단지</a></p>
  <section class="hero"><div class="hero-copy"><h1>${e(l.name)}</h1><p>${e(l.address)}</p>
    <div class="tags"><span class="tag ${cls}">${st}</span><span class="tag accent">${e(l.regulation)}</span>${l.price_cap ? '<span class="tag">분양가상한제</span>' : ''}<span class="tag">${l.total_units}세대</span><span class="tag open">내 가점 ${ch.my_score}점</span></div></div>${$('#hero-art').innerHTML}</section>
  <div class="layout"><div>
    ${aiBox(`listing-${id}`, `단지 ${l.name}(listing_id ${id})를 보고 있어요. estimate_chance, check_risks, plan_schedule로 이 단지에 넣을지 판단해 주세요. 어느 주택형이 나은지, 조심할 부적격 줄, 꼭 챙길 날짜를 짧게 알려 주세요.`, '이 단지에 넣을지, 어느 주택형이 나은지 봅니다')}
    <section><div class="section-heading"><h2>주택형별 가능성</h2></div><div class="sheet"><table><tr><th>주택형</th><th class="n">일반 세대</th><th class="n">분양가</th><th>내 자격</th><th class="n">비교 최저가점 중앙값</th><th class="n">경쟁률 중앙값</th><th class="n">가능성</th></tr>
      ${ch.types.map(t => `<tr${t === best ? ' class="mine"' : ''}><td>${e(t.house_ty)}<br><small>${py(t.area, t.supply_pyeong)}</small></td><td class="n">${t.units}</td><td class="n">${won(t.price_manwon)}${fits(t) ? '' : '<br><small class="muted">내 조건 밖</small>'}</td><td>${t.rank}순위 · ${e(t.reside)}<br><small>${t.score_type ? '가점제' : '가점제 아님'} · ${t.lottery ? '추첨제' : '추첨제 아님'}</small></td><td class="n">${t.public ? '<small>국민주택</small>' : t.compare.low_median ?? '-'}</td><td class="n">${t.compare.rank1_rate_median ? t.compare.rank1_rate_median + ':1' : '-'}</td><td class="n"><b>${pct(t.chance)}</b><br><small>${e(t.chance_label)}</small></td></tr>`).join('')}
    </table></div><p class="method">${e(ch.method)}</p></section>
    ${best?.compare.sample?.length ? `<section><div class="section-heading"><h2>비교한 지난 단지</h2><small>${e(best.house_ty)} 기준 · ${e(best.compare.level)} · ${e(best.compare.band)} · ${e(best.reside)}</small></div><div class="sheet"><table><tr><th>단지</th><th>공고일</th><th>주택형</th><th class="n">최저 당첨가점</th><th class="n">1순위 경쟁률</th><th>내가 넣었다면</th><th class="n">당첨 확률</th></tr>
      ${best.compare.sample.map(s => `<tr><td>${e(s.name)}<br><small>${e(s.sido)} ${e(s.sigungu)}</small></td><td>${e(s.notice)}</td><td>${e(s.house_ty)}<br><small>${(parseFloat(s.house_ty) / 3.3058).toFixed(1)}평</small></td><td class="n">${s.low ?? '-'}</td><td class="n">${s.rate != null ? s.rate + ':1' : '-'}</td><td>${e(s.how)}</td><td class="n"><b style="color:${s.p >= 50 ? 'var(--accent)' : s.p > 0 ? 'inherit' : 'var(--bad)'}">${s.p}%</b></td></tr>`).join('')}</table></div>${best.chance_basis ? `<p class="method">${e(best.chance_basis)}. 표는 그중 최근 ${best.compare.sample.length}개이고, 가능성은 이 주택형들에 내가 넣었다면 당첨됐을 확률의 평균이에요.</p>` : ''}</section>` : ''}
    ${best?.market ? `<section><div class="section-heading"><h2>주변 시세와 비교</h2><small>국토교통부 아파트 매매 실거래가</small></div><div class="sheet" style="padding:16px 18px"><p><b>${e(mkTxt(best.market))}</b></p>
      <p class="method">주변 같은 면적대 실거래 중앙값 ${(best.market.local_median_manwon / 10000).toFixed(1)}억 원 · 예: ${e(best.market.examples.map(x => `${x.name} ${x.area}㎡(${(x.area / 3.3058).toFixed(1)}평) ${(x.amount / 10000).toFixed(1)}억(${x.built}년 준공, ${x.ym.slice(0, 4)}.${x.ym.slice(4)})`).join(', '))}</p>
      ${l.silv?.count ? `<p class="method">같은 시·군·구 분양권 거래 최근 6개월 ${l.silv.count}건, ㎡당 중앙값 ${l.silv.m2_manwon}만 원 (${e(l.silv.names.join(', '))})</p>` : ''}</div></section>` : ''}
    ${best?.special?.length ? `<section><div class="section-heading"><h2>특별공급</h2><small>${e(best.house_ty)} 기준 · 소득은 2026년 공고 적용 도시근로자 월평균소득</small></div><div class="sheet"><table><tr><th>유형</th><th>자격</th><th>이유</th><th class="n">비슷한 단지 경쟁률</th><th class="n">가능성</th></tr>
      ${best.special.map(s => `<tr${s.ok ? ' class="mine"' : ''}><td><b>${e(s.type)}</b></td><td>${s.ok === true ? '가능' : s.ok === null ? '확인 필요' : '안 됨'}</td><td><small>${e(s.why)}</small></td><td class="n">${s.rate_median != null ? s.rate_median + ':1' : '-'}</td><td class="n">${s.chance != null ? s.chance + '%' : '-'}</td></tr>`).join('')}</table></div></section>` : ''}
    <section><div class="section-heading"><h2>위치와 주변</h2>${l.geo ? `<small>${e(l.geo.approx)} · 지도 OpenStreetMap</small>` : ''}</div><div class="sheet">${l.geo ? '<div id="listing-map" class="map"></div>' : ''}<div class="maplinks"><p>${ico('pin')} ${e(l.address)}</p><div><a class="btn primary" href="map/${encodeURIComponent(id)}" target="_blank" rel="noopener">지도 크게·주변 보기</a>${l.map_url ? `<a class="btn" href="${e(l.map_url)}" target="_blank" rel="noopener">카카오맵</a>` : ''}${ch.nearby?.plan_url ? `<a class="btn" href="${e(ch.nearby.plan_url)}" target="_blank" rel="noopener">평면도(세대안내)</a>` : l.homepage ? `<a class="btn" href="${e(homeUrl(l.homepage))}" target="_blank" rel="noopener">분양 홈페이지(평면도·모델하우스)</a>` : ''}${ch.nearby?.emodel_url ? `<a class="btn" href="${e(ch.nearby.emodel_url)}" target="_blank" rel="noopener">E모델하우스</a>` : ''}${ch.nearby?.notice_pdf ? `<a class="btn" href="${e(ch.nearby.notice_pdf)}" target="_blank" rel="noopener">모집공고문</a>` : ''}</div></div>${nearList(ch.nearby)}</div></section>
    <section><div class="section-heading"><h2>일정</h2>${pl.calendar_url ? `<a class="btn primary" href="ics/${encodeURIComponent(id)}.ics">휴대폰 캘린더에 넣기</a>` : ''}</div><div class="sheet" style="padding:16px 18px"><div class="events">${pl.events.map(x => `<div class="event"><time>${e(x.date)}</time><span>${e(x.title)} <small class="muted">${e(x.state || '')}</small>${x.google_add && x.state !== '지남' ? ` <a href="${e(x.google_add)}" target="_blank" rel="noopener"><small>구글 캘린더</small></a>` : ''}</span></div>`).join('')}</div><small class="muted">하루 전 오전 9시에 알림이 옵니다. 날짜는 공고문으로 한 번 더 확인하세요.</small></div></section>
  </div><aside class="score-card"><h3>${ico('shield')} 부적격 점검</h3>${rk.risks.map(x => `<div class="note ${e(x.level)}"><b>${e(x.item)}</b> ${e(x.text)}</div>`).join('')}
    <h3>준비 서류</h3><ul>${pl.documents.map(d => `<li>${e(d)}</li>`).join('')}</ul>${l.url ? `<a class="btn" href="${e(l.url)}" target="_blank" rel="noopener">청약홈 공고 보기</a>` : ''}</aside></div>`;
  if (l.geo) drawMap('listing-map', [{lat: l.geo.lat, lng: l.geo.lng, approx: l.geo.approx, color: chanceColor(best?.chance), html: `<b>${e(l.name)}</b><br>${e(l.geo.approx)}`},
    ...nearPoints(ch.nearby)]);
}

async function risksPage() {
  const r = await api('check_risks', {profile: prof(), as_of: asOf()});
  main.innerHTML = `<section class="hero"><div class="hero-copy"><h1>부적격 점검</h1><p>당첨된 뒤 취소될 수 있는 줄을 먼저 봅니다. 단지를 고르면 그 단지 기준으로 더 자세히 봅니다.</p><span class="tag open">가점 ${r.score}점</span></div>${$('#hero-art').innerHTML}</section>
  ${aiBox('risks', '부적격 점검 결과를 쉬운 말로 풀어 주세요. 당첨 취소로 이어질 수 있는 것부터, 지금 내가 확인하거나 고칠 일을 짧게 알려 주세요.', '취소될 수 있는 줄과 지금 할 일을 풀어 줍니다')}
  <section><div class="sheet">${r.risks.map(x => `<div class="data-row"><div class="data-icon">${ico('alert')}</div><div class="data-info"><strong>${e(x.item)} <span class="tag ${x.level === '높음' ? 'bad' : x.level === '중간' || x.level === '확인' ? 'warn' : ''}">${e(x.level)}</span></strong><small>${e(x.text)}</small></div></div>`).join('')}</div></section>`;
}

// ---------- AI 상담 ----------
const CKEY = 'cheongyak-chat-v1';
state.chat = (() => { try { return JSON.parse(sessionStorage.getItem(CKEY) || '[]'); } catch { return []; } })();
const saveChat = () => { try { sessionStorage.setItem(CKEY, JSON.stringify(state.chat.slice(-30))); } catch { /* 저장 안 돼도 대화는 돈다 */ } };
const ASK = ['넣을 수 있는 단지 중 당첨 가능성 높은 곳 알려줘', '내 가점은 몇 점이고 어디서 깎였어?', '당첨되고 취소될 만한 게 있는지 봐줘', '신혼부부 특별공급 받을 수 있어?', '지금 넣을 수 있는 임대주택 있어?'];
// AI 답의 짧은 목록과 굵은 글씨만 살린다(나머지는 글자 그대로)
function md(t) {
  const out = []; let list = null;
  const inline = x => e(x).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  for (const raw of String(t || '').split('\n')) {
    const line = raw.trim();
    const li = line.match(/^(?:[-•*]|\d+[.)])\s+(.*)$/);
    if (li) { const tag = /^\d/.test(line) ? 'ol' : 'ul'; if (!list || list.tag !== tag) { list = {tag, items: []}; out.push(list); } list.items.push(inline(li[1])); continue; }
    // 목록 아래 들여 쓴 줄은 그 항목에 붙인다
    if (list && line && /^\s{2,}/.test(raw)) { list.items[list.items.length - 1] += `<br><small>${inline(line)}</small>`; continue; }
    list = null;
    if (line) out.push(`<p>${inline(line.replace(/^#+\s*/, ''))}</p>`);
  }
  return out.map(x => typeof x === 'string' ? x : `<${x.tag}>${x.items.map(i => `<li>${i}</li>`).join('')}</${x.tag}>`).join('');
}
function msgHtml(m) {
  if (m.role === 'user') return `<div class="msg me"><div class="bubble">${e(m.content).replace(/\n/g, '<br>')}</div></div>`;
  const steps = m.steps?.length ? `<div class="steps"><small>부른 도구</small>${m.steps.map(x => `<span class="tag ${x.ok ? 'accent' : 'bad'}">${ico(x.ok ? 'check' : 'alert')}${e(x.label)}</span>`).join('')}</div>` : '';
  const body = m.pending ? '<p class="typing">도구를 골라 계산하는 중<i>.</i><i>.</i><i>.</i></p>' : md(m.content);
  return `<div class="msg ai${m.error ? ' err' : ''}"><div class="avatar">${ico('spark')}</div><div class="bubble">${body}${steps}</div></div>`;
}
function greet() {
  const t = state.profile.birth
    ? '화면에 넣어 둔 내 정보로 답할게요. 넣을 단지, 가점, 당첨 가능성, 특별공급, 부적격 걱정, 임대주택까지 물어보세요. 정보가 바뀌었으면 말로 알려 주셔도 내 정보에 넣고 다시 계산해요.'
    : '안녕하세요. 생년월일, 사는 곳과 전입일, 집이 있는지, 청약통장 가입일과 납입 횟수를 말로 알려 주시면 내 정보에 넣고 계산할게요. 말로 하기 번거로우면 위의 **버튼으로 내 정보 넣기**에서 질문에 버튼만 눌러도 되고, 서류가 있으면 **내 정보**에서 올려도 돼요.';
  return msgHtml({role: 'assistant', content: t});
}
function drawThread() {
  const th = $('#thread');
  if (!th) return;
  th.innerHTML = greet() + state.chat.map(msgHtml).join('') + (state.chatBusy ? msgHtml({role: 'assistant', pending: true}) : '');
  th.scrollTop = th.scrollHeight;
  if (window.matchMedia('(max-width: 900px)').matches) th.lastElementChild?.scrollIntoView({block: 'nearest'});
}
function chatPage() {
  main.innerHTML = `<section class="hero slim"><div class="hero-copy"><h1>AI 청약 상담</h1>
    <p>말로 물으면 AI가 필요한 계산 도구를 골라 부르고 그 결과로 답합니다. 가점, 순위, 당첨 가능성 숫자는 청약홈 자료와 주택공급에 관한 규칙으로 도구가 계산합니다.</p>
    <div class="tags"><a class="tag open" href="#quick">${ico('check')} 버튼으로 내 정보 넣기</a><span class="tag">예시로 먼저 보기</span>${[1, 2, 3].map(n => `<button class="minor" data-ex="${n}">예시 ${n}</button>`).join('')}</div></div>${$('#hero-art').innerHTML}</section>
  <div class="layout"><section class="chat" aria-label="AI 상담">
    <div class="thread" id="thread" aria-live="polite"></div>
    <div class="asks">${ASK.map(q => `<button type="button" class="chip" data-ask="${e(q)}">${e(q)}</button>`).join('')}</div>
    <form class="composer" id="composer"><textarea id="q" rows="2" aria-label="질문" placeholder="예: 저 내년 봄에 결혼하는데 지금 넣는 게 나아요, 결혼하고 넣는 게 나아요?"></textarea><button class="primary" id="send">${ico('send')}보내기</button></form>
    <p class="hint">대화와 내 정보는 답을 만들 때만 AI로 보내고 서버에 남기지 않습니다. 주민등록번호나 통장 비밀번호는 적지 마세요. 답은 참고용이니 신청 전에 공고문을 꼭 확인하세요. <button type="button" class="minor" data-act="clear-chat">대화 지우기</button></p>
  </section><aside id="score-card" class="score-card"><p class="muted">정보를 넣으면 가점을 바로 계산합니다.</p></aside></div>`;
  drawThread();
  const q = $('#q');
  q.onkeydown = ev => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); $('#composer').requestSubmit(); } };
  $('#composer').onsubmit = ev => { ev.preventDefault(); const t = q.value; q.value = ''; send(t); };
  $('#send').disabled = !!state.chatBusy;
  refreshScore();
}
async function send(text) {
  const q = String(text || '').trim();
  if (!q || state.chatBusy) return;
  state.chat.push({role: 'user', content: q});
  state.chatBusy = true; drawThread();
  if ($('#send')) $('#send').disabled = true;
  try {
    const r = await fetch('api/chat', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({messages: state.chat.filter(m => !m.error).map(m => ({role: m.role, content: m.content})), profile: prof(), as_of: asOf()})});
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || '오류');
    if (j.steps.some(x => x.tool === 'update_profile')) {
      state.profile = {...j.profile, ...(asOf() ? {__as_of: asOf()} : {})}; save();
      notice('대화에서 알려 준 정보를 내 정보에 넣었습니다.');
    }
    state.chat.push({role: 'assistant', content: j.reply, steps: j.steps});
  } catch (err) {
    state.chat.push({role: 'assistant', content: `답을 만들지 못했어요. ${err.message}`, error: true});
  }
  state.chatBusy = false; saveChat(); drawThread();
  if ($('#send')) { $('#send').disabled = false; $('#q').focus(); }
  if ($('#score-card') && $('#thread')) refreshScore();
}

// ---------- 화면마다 AI 풀이 ----------
// 버튼을 눌렀을 때만 AI를 부른다. 같은 내 정보로 받은 풀이는 다시 그 화면에 와도 보여 준다.
state.ai = {};
const aiSteps = st => st?.length ? `<div class="steps"><small>부른 도구</small>${st.map(x => `<span class="tag ${x.ok ? 'accent' : 'bad'}">${ico(x.ok ? 'check' : 'alert')}${e(x.label)}</span>`).join('')}</div>` : '';
function aiResult(key) {
  const x = state.ai[key];
  return `<div class="bubble">${md(x.reply)}${aiSteps(x.steps)}</div><button type="button" class="minor" data-ai-chat="${e(key)}">AI 상담에서 이어서 묻기 →</button>`;
}
function aiBox(key, q, label) {
  const done = state.ai[key] && state.ai[key].p === JSON.stringify(prof());
  return `<section class="aibox" data-aikey="${e(key)}" data-aiq="${e(q)}"><div class="aihead">${ico('spark')}<div><b>AI 풀이</b><small>${e(label)}</small></div><button type="button" class="primary" data-ai="${e(key)}">${done ? '다시 풀이' : 'AI에게 풀이 받기'}</button></div><div class="aibody">${done ? aiResult(key) : ''}</div></section>`;
}
async function runAi(sec) {
  const key = sec.dataset.aikey, q = sec.dataset.aiq;
  const body = sec.querySelector('.aibody'), btn = sec.querySelector('[data-ai]');
  btn.disabled = true;
  body.innerHTML = '<p class="typing">도구를 골라 계산하는 중<i>.</i><i>.</i><i>.</i></p>';
  try {
    const r = await fetch('api/chat', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({messages: [{role: 'user', content: q}], profile: prof(), as_of: asOf()})});
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || '오류');
    state.ai[key] = {p: JSON.stringify(prof()), q, reply: j.reply, steps: j.steps};
    body.innerHTML = aiResult(key);
  } catch (err) { body.innerHTML = `<p class="muted">AI 풀이를 받지 못했어요. ${e(err.message)}</p>`; }
  btn.disabled = false; btn.textContent = '다시 풀이';
}

// ---------- 버튼으로 답하기 ----------
// 칸을 채우는 대신 질문마다 버튼 하나를 눌러 내 정보를 만든다. 고를 때마다 바로 저장하고 가점을 다시 계산한다.
const SIDOS = ['서울', '경기', '인천', '부산', '대구', '광주', '대전', '울산', '세종', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];
const WHOLE = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '제주']; // 시·도 전체가 한 주택건설지역
const CITY = Object.fromEntries(Object.entries({
  경기: '수원시 성남시 고양시 용인시 부천시 안산시 안양시 남양주시 화성시 평택시 의정부시 시흥시 파주시 김포시 광명시 광주시 군포시 하남시 오산시 이천시 안성시 의왕시 양주시 구리시 포천시 여주시 동두천시 과천시 가평군 양평군 연천군',
  강원: '춘천시 원주시 강릉시 동해시 태백시 속초시 삼척시 홍천군 횡성군 영월군 평창군 정선군 철원군 화천군 양구군 인제군 고성군 양양군',
  충북: '청주시 충주시 제천시 보은군 옥천군 영동군 증평군 진천군 괴산군 음성군 단양군',
  충남: '천안시 공주시 보령시 아산시 서산시 논산시 계룡시 당진시 금산군 부여군 서천군 청양군 홍성군 예산군 태안군',
  전북: '전주시 군산시 익산시 정읍시 남원시 김제시 완주군 진안군 무주군 장수군 임실군 순창군 고창군 부안군',
  전남: '목포시 여수시 순천시 나주시 광양시 담양군 곡성군 구례군 고흥군 보성군 화순군 장흥군 강진군 해남군 영암군 무안군 함평군 영광군 장성군 완도군 진도군 신안군',
  경북: '포항시 경주시 김천시 안동시 구미시 영주시 영천시 상주시 문경시 경산시 의성군 청송군 영양군 영덕군 청도군 고령군 성주군 칠곡군 예천군 봉화군 울진군 울릉군',
  경남: '창원시 진주시 통영시 사천시 김해시 밀양시 거제시 양산시 의령군 함안군 창녕군 고성군 남해군 하동군 산청군 함양군 거창군 합천군'
}).map(([k, s]) => [k, s.split(' ')]));
const PARENTS = ['부', '모', '배우자의 부', '배우자의 모'];
const p2 = n => String(n).padStart(2, '0');
const kstNow = () => new Date(Date.now() + 9 * 3600e3);
const thisYear = () => kstNow().getUTCFullYear();
function monthsAgo(m) { const d = kstNow(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - Math.round(m)); return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-01`; }
const yearsDown = (a, b) => { const out = []; for (let y = a; y >= b; y--) out.push(y); return out; };
const ageOf = d => (kstNow() - Date.parse(d)) / (365.25 * 864e5);
const ymTxt = d => d ? `${d.slice(0, 4)}년 ${Number(d.slice(5, 7))}월` : '';
const kidsOf = p => (p.dependents || []).filter(d => d.relation === '자녀');
const setDeps = (p, keep, add) => { p.dependents = [...(p.dependents || []).filter(keep), ...add]; };
const town = p => WHOLE.includes(p.residence?.sido) ? p.residence.sido : (p.residence?.sigungu || p.residence?.sido || '');
// [이름, 넣을 값, 구간 시작] 목록 → 버튼. 넣을 값이 없으면 그 칸을 비운다.
const bandOpts = (list, cur, put) => list.map(([label, val, lo], i) => {
  const hi = list.slice(i + 1).find(x => x[2] != null)?.[2];
  return {label, on: lo != null && cur != null && cur >= lo && (hi == null || cur < hi), set: p => put(p, val)};
});
const putAcc = k => (p, v) => { p.account = {...(p.account || {})}; if (v == null) delete p.account[k]; else p.account[k] = v; };

const QS = [
  {title: '태어난 해와 달을 골라 주세요', hint: '만 30세가 된 날부터 무주택 기간을 셉니다.',
    ym: {years: () => yearsDown(thisYear() - 19, 1945), decades: true, cur: p => p.birth, put: (p, d) => { p.birth = d; }}},
  {title: '혼인신고를 했나요?', hint: '결혼식만 하고 아직 신고 전이면 "아직이에요"를 눌러 주세요.', opts: p => [
    {label: '아직이에요', on: p.married === false, set: p => { p.married = false; delete p.marriage_date; delete p.dual_income; delete p.spouse_account_open; setDeps(p, d => !/^배우자/.test(d.relation), []); }},
    {label: '했어요', on: p.married === true, set: p => { p.married = true; if (!(p.dependents || []).some(d => d.relation === '배우자')) setDeps(p, () => true, [{relation: '배우자'}]); }}]},
  {when: p => p.married === false && p.birth && ageOf(p.birth) < 40, title: '대학생이나 대학원생인가요?', hint: '행복주택에는 대학생만 넣을 수 있는 몫이 따로 있어요. 입학·복학 예정이어도 "네"예요.', opts: p => [
    {label: '네', on: p.student === true, set: p => { p.student = true; }},
    {label: '아니요', on: p.student === false, set: p => { p.student = false; }}]},
  {when: p => p.married, title: '혼인신고는 언제 했나요?', hint: '신혼부부 특별공급은 혼인신고 7년 안이에요.',
    ym: {years: () => yearsDown(thisYear(), 1970), decades: true, cur: p => p.marriage_date, put: (p, d) => { p.marriage_date = d; }}},
  {title: '같은 등본에 올라 있는 미혼 자녀는 몇 명인가요?', hint: '배 속의 아이는 따로 물어요.', opts: p => [0, 1, 2, 3, 4].map(n => {
    const k = kidsOf(p);
    return {label: n ? (n === 4 ? '4명 이상' : `${n}명`) : '없어요', on: Array.isArray(p.dependents) && (n === 4 ? k.length >= 4 : k.length === n), set: p => {
      const now = kidsOf(p);
      if (now.length !== n || !Array.isArray(p.dependents)) setDeps(p, d => d.relation !== '자녀', Array.from({length: n}, (_, i) => now[i] || {relation: '자녀'}));
    }};
  })},
  {when: p => kidsOf(p).length > 0, title: '막내는 몇 살인가요?', hint: '신생아·다자녀 특별공급을 보려고 물어요. 다른 아이는 두 살 터울로 넣으니, 다르면 내 정보에서 고쳐 주세요.', opts: p => {
    const ages = kidsOf(p).filter(d => d.birth).map(d => ageOf(d.birth));
    const young = ages.length ? Math.min(...ages) : null;
    return [['2살 안 됨', 1, 0, 2], ['2~5살', 3, 2, 6], ['6~12살', 9, 6, 13], ['13~18살', 15, 13, 19], ['19살 이상', 22, 19, 200]].map(([label, mid, lo, hi]) => ({label, on: young != null && young >= lo && young < hi, set: p => {
      const n = kidsOf(p).length;
      setDeps(p, d => d.relation !== '자녀', Array.from({length: n}, (_, i) => { const b = monthsAgo((mid + 2 * (n - 1 - i)) * 12); return {relation: '자녀', birth: b, same_registry_since: b}; }));
    }}));
  }},
  {when: p => p.married, title: '지금 아이를 가졌나요?', hint: '배 속의 아이도 부양가족과 신생아 특별공급에 들어가요(증빙 필요).', opts: p => {
    const has = (p.dependents || []).some(d => d.relation === '태아');
    return [{label: '아니요', on: Array.isArray(p.dependents) && !has, set: p => setDeps(p, d => d.relation !== '태아', [])},
      {label: '네', on: has, set: p => { if (!(p.dependents || []).some(d => d.relation === '태아')) setDeps(p, () => true, [{relation: '태아'}]); }}];
  }},
  {title: '주민등록등본에서 세대주인가요?', hint: '부모님 등본에 같이 올라 있으면 보통 세대원이에요. 투기과열지구 1순위는 세대주만 돼요.', opts: p => [
    {label: '세대주예요', on: p.householder === true, set: p => { p.householder = true; }},
    {label: '세대원이에요', on: p.householder === false, set: p => { p.householder = false; }}]},
  {when: p => p.householder !== false, title: '부모님과 같은 등본에 3년 넘게 함께 올라 있나요?', hint: p => `${p.married ? '배우자 부모님도 셉니다. ' : ''}부모님 중 한 분이라도 집이 있으면 두 분 다 부양가족에서 빠져요.`, opts: p => {
    const n0 = (p.dependents || []).filter(d => PARENTS.includes(d.relation)).length;
    return yearsDown(p.married ? 4 : 2, 0).reverse().map(n => ({label: n ? `${n}명` : '아니요', on: Array.isArray(p.dependents) && n0 === n, set: p => {
      const now = (p.dependents || []).filter(d => PARENTS.includes(d.relation));
      if (now.length !== n || !Array.isArray(p.dependents)) setDeps(p, d => !PARENTS.includes(d.relation), PARENTS.slice(0, n).map(relation => ({relation, same_registry_since: monthsAgo(37), homeless: true, lives_together: true})));
    }}));
  }},
  {title: '지금 주민등록이 된 시·도는요?', hint: '사는 곳에 따라 해당지역 1순위와 예치금이 달라져요.', wide: true, opts: p => SIDOS.map(s => ({label: s, on: p.residence?.sido === s, set: p => { if (p.residence?.sido !== s) p.residence = {sido: s}; }}))},
  {when: p => CITY[p.residence?.sido], title: p => `${p.residence.sido}에서 어느 시·군인가요?`, hint: '시 안의 구는 고르지 않아도 됩니다.', wide: true, opts: p => CITY[p.residence.sido].map(c => ({label: c, on: (p.residence.sigungu || '').split(' ')[0] === c, set: p => {
    if ((p.residence.sigungu || '').split(' ')[0] !== c) { p.residence = {...p.residence, sigungu: c}; delete p.residence.since; }
  }}))},
  {when: p => p.residence?.sido, title: p => `${town(p)}에는 언제부터 계속 살았나요?`, hint: '그 지역으로 주민등록을 옮긴 때예요. 같은 지역 안에서 이사했으면 처음 옮긴 때로 골라 주세요.',
    ym: {years: () => yearsDown(thisYear(), thisYear() - 9), cur: p => p.residence?.since, put: (p, d) => { p.residence = {...p.residence, since: d}; }, extra: () => [{label: '10년도 넘었어요', date: `${thisYear() - 10}-01-01`}]}},
  {title: '나나 같은 등본 가족 중에 지금 집을 가진 사람이 있나요?', hint: '분양권과 입주권도 집으로 셉니다.', opts: p => [['아무도 없어요', 0], ['1채', 1], ['2채 이상', 2]].map(([label, n]) => ({label, on: p.homes_owned != null && Math.min(2, p.homes_owned) === n, set: p => { p.homes_owned = n; }}))},
  {when: p => p.homes_owned === 0, title: '예전에 집을 가졌다가 판 적이 있나요?', hint: '나와 같은 등본 가족 모두 기준이에요. 생애최초 특별공급을 보려고 물어요.', opts: p => [
    {label: '없어요', on: p.ever_owned === false, set: p => { p.ever_owned = false; p.homeless_since = null; }},
    {label: '있어요', on: p.ever_owned === true, set: p => { p.ever_owned = true; }}]},
  {when: p => p.homes_owned === 0 && p.ever_owned === true, title: '마지막으로 집을 판 때는 언제인가요?', hint: '그때부터 무주택 기간을 다시 셉니다.',
    ym: {years: () => yearsDown(thisYear(), 1980), decades: true, cur: p => p.homeless_since, put: (p, d) => { p.homeless_since = d; }}},
  {title: '청약통장은 언제 만들었나요?', hint: '주택청약종합저축 가입일이에요. 은행 앱 청약통장 화면에 나와요.',
    ym: {years: () => yearsDown(thisYear(), 1980), decades: true, cur: p => p.account?.open_date, put: (p, d) => { p.account = {...(p.account || {}), open_date: d}; }, extra: () => [{label: '통장이 없어요', set: p => { p.account = {}; }}]}},
  {when: p => p.account?.open_date, title: '지금까지 몇 번 넣었나요?', hint: '은행 앱 청약통장 화면의 납입 회차(인정 회차)예요. 국민주택 1순위는 12번이나 24번이 필요해요.',
    opts: p => bandOpts([['12번 안 됨', 6, 0], ['12~23번', 12, 12], ['24~59번', 24, 24], ['60~119번', 60, 60], ['120번 이상', 120, 120], ['모르겠어요']], p.account?.payments, putAcc('payments'))},
  {when: p => p.account?.open_date, title: '통장에 들어 있는 돈은 얼마쯤인가요?', hint: '납입 인정 금액이에요. 민영주택 1순위 예치금(지역·면적별 200만~1,500만 원)을 보려고 물어요.',
    opts: p => bandOpts([['200만 원 안 됨', 1e6, 0], ['200~300만 원', 2e6, 2e6], ['300~600만 원', 3e6, 3e6], ['600~1,000만 원', 6e6, 6e6], ['1,000~1,500만 원', 1e7, 1e7], ['1,500만 원 넘음', 1.5e7, 1.5e7], ['모르겠어요']], p.account?.recognized_amount, putAcc('recognized_amount'))},
  {title: p => p.married ? '부부 소득을 합치면 한 달에 얼마쯤인가요?' : '한 달 소득은 얼마쯤인가요?', hint: '세전 월평균이고, 같은 등본 가족 중 버는 사람을 다 더해요. 특별공급 소득 기준에만 씁니다.',
    opts: p => bandOpts([['300만 원 안 됨', 250e4, 0], ['300~450만 원', 375e4, 300e4], ['450~600만 원', 525e4, 450e4], ['600~800만 원', 700e4, 600e4], ['800~1,000만 원', 900e4, 800e4], ['1,000만 원 넘음', 1100e4, 1000e4], ['건너뛰기']], p.income_monthly, (p, v) => { if (v == null) delete p.income_monthly; else p.income_monthly = v; })},
  {when: p => p.married, title: '맞벌이인가요?', hint: '맞벌이면 신혼부부·생애최초 소득 기준이 조금 높아져요.', opts: p => [
    {label: '맞벌이예요', on: p.dual_income === true, set: p => { p.dual_income = true; }},
    {label: '외벌이예요', on: p.dual_income === false, set: p => { p.dual_income = false; }}]},
  {title: '나나 같은 등본 가족이 청약에 당첨된 적이 있나요?', hint: '당첨되고 계약하지 않았어도 당첨으로 셉니다.', opts: p => [
    {label: '없어요', on: Array.isArray(p.wins) && !p.wins.length && !state.quick.won, set: p => { p.wins = []; state.quick.won = false; }},
    {label: '있어요', on: !!p.wins?.length || state.quick.won, set: p => { state.quick.won = true; if (!Array.isArray(p.wins)) p.wins = []; }}]},
  {when: p => state.quick.won || p.wins?.length, title: '마지막 당첨은 언제였나요?', hint: '규제지역에서 당첨됐으면 7~10년 동안 다시 당첨될 수 없어요.',
    ym: {years: () => yearsDown(thisYear(), thisYear() - 10), cur: p => p.wins?.[0]?.date, put: (p, d) => { p.wins = [{...(p.wins?.[0] || {}), date: d}]; }, extra: () => [{label: '10년도 넘었어요', date: `${thisYear() - 11}-01-01`}]}},
  {title: '어느 지역 단지를 볼까요?', hint: '나중에 내 정보에서 바꿀 수 있어요.', opts: p => {
    const s = p.residence?.sido; const r = (p.prefs?.regions || []).join();
    const put = regions => p => { p.prefs = {...(p.prefs || {}), regions}; };
    return [...(s ? [{label: `${s}만`, on: r === s, set: put([s])}] : []),
      {label: '서울·경기·인천', on: r === '서울,경기,인천', set: put(['서울', '경기', '인천'])},
      {label: '전국', on: !!p.prefs && !r, set: put([])}];
  }}
];
const newQuick = () => ({i: 0, dec: null, y: null, won: false, started: false, hist: [], opts: []});
state.quick = newQuick();
const qVal = (x, p) => typeof x === 'function' ? x(p) : x;
const qVisible = p => QS.map((_, i) => i).filter(i => !QS[i].when || QS[i].when(p));
function qBtn(o) {
  state.quick.opts.push(o);
  return `<button type="button" class="qopt${o.on ? ' on' : ''}${o.back ? ' back' : ''}" data-qo="${state.quick.opts.length - 1}">${o.on ? ico('check') : ''}${e(o.label)}</button>`;
}
function ymButtons(q, p) {
  const qk = state.quick; const ym = q.ym; const cur = ym.cur(p) || '';
  const extra = (ym.extra ? ym.extra(p) : []).map(x => qBtn({label: x.label, set: pp => (x.date ? ym.put(pp, x.date) : x.set(pp))})).join('');
  const dec = y => Math.floor(y / 10) * 10;
  if (qk.y == null) {
    const years = ym.years();
    if (ym.decades && qk.dec == null) return [...new Set(years.map(dec))].map(d => qBtn({label: `${d}년대`, on: !!cur && dec(+cur.slice(0, 4)) === d, stay: true, set: () => { qk.dec = d; }})).join('') + extra;
    const ys = qk.dec == null ? years : years.filter(y => dec(y) === qk.dec);
    return ys.map(y => qBtn({label: `${y}년`, on: +cur.slice(0, 4) === y, stay: true, set: () => { qk.y = y; }})).join('') + extra + (ym.decades ? qBtn({label: '← 다른 연대', back: true, stay: true, set: () => { qk.dec = null; }}) : '');
  }
  const now = kstNow(); const last = qk.y === now.getUTCFullYear() ? now.getUTCMonth() + 1 : 12;
  return Array.from({length: last}, (_, m) => qBtn({label: `${m + 1}월`, on: +cur.slice(0, 4) === qk.y && +cur.slice(5, 7) === m + 1, set: pp => ym.put(pp, `${qk.y}-${p2(m + 1)}-01`)})).join('')
    + qBtn({label: '달은 모르겠어요', set: pp => ym.put(pp, `${qk.y}-${p2(Math.min(7, last))}-01`)}) + qBtn({label: '← 해 다시 고르기', back: true, stay: true, set: () => { qk.y = null; }});
}
const quickHero = () => `<section class="hero slim"><div class="hero-copy"><h1>버튼으로 내 정보 넣기</h1>
  <p>질문마다 버튼 하나만 누르면 됩니다. 누를 때마다 오른쪽 가점이 바로 바뀌고, 모르는 건 건너뛰어도 됩니다. 정보는 이 브라우저에만 남습니다.</p></div>${$('#hero-art').innerHTML}</section>`;
const quickWrap = inner => { main.innerHTML = `${quickHero()}<div class="layout"><section class="quick" aria-live="polite">${inner}</section><aside id="score-card" class="score-card"><p class="muted">답하면 가점을 바로 계산합니다.</p></aside></div>`; refreshScore(); };
function quickSummary(p) {
  const out = patchLines(p);
  if (p.homes_owned != null) out.push(p.homes_owned ? `집 ${p.homes_owned >= 2 ? '2채 이상' : '1채'}` : `무주택${p.ever_owned ? `(집 판 때 ${ymTxt(p.homeless_since) || '모름'})` : p.ever_owned === false ? ', 집 가진 적 없음' : ''}`);
  if (p.student) out.push('대학생');
  if (p.housing_benefit) out.push('주거급여 받는 세대');
  if (p.income_monthly != null) out.push(`월 소득 약 ${Math.round(p.income_monthly / 1e4).toLocaleString('ko-KR')}만 원${p.dual_income ? '(맞벌이)' : ''}`);
  if (Array.isArray(p.wins)) out.push(p.wins.length ? `당첨 이력 ${ymTxt(p.wins[0].date)}` : '당첨 이력 없음');
  if (p.prefs) out.push(`볼 지역 ${(p.prefs.regions || []).join('·') || '전국'}`);
  return out;
}
function quickPage() {
  const qk = state.quick; const p = state.profile;
  qk.opts = [];
  if (!qk.started) {
    if (!Object.keys(prof()).length) qk.started = true;
    else return quickWrap(`<h2>${p.__as_of ? '예시 정보가 들어 있어요' : '넣어 둔 내 정보가 있어요'}</h2>
      <p class="muted">${e(quickSummary(prof()).join(' · ') || '일부 칸만 채워져 있어요.')}</p>
      <div class="qopts"><button type="button" class="qopt" data-q="fresh">비우고 처음부터</button><button type="button" class="qopt" data-q="continue">지금 정보에서 이어서 고치기</button></div>`);
  }
  const vis = qVisible(p);
  if (!vis.includes(qk.i)) qk.i = vis.find(x => x > qk.i) ?? QS.length;
  if (qk.i >= QS.length) {
    const all = qk.hist.length && !vis.some(i => i > qk.hist.at(-1));
    return quickWrap(`<h2>${all ? '다 답했어요' : '여기까지 넣었어요'}</h2>
      <ul class="qsum">${quickSummary(prof()).map(x => `<li>${e(x)}</li>`).join('') || '<li>아직 넣은 정보가 없어요.</li>'}</ul>
      <p class="hint">자녀 나이, 통장 금액, 소득처럼 구간으로 고른 값은 그 구간의 대표값으로 넣었어요. 정확한 값은 내 정보에서 고치거나 서류를 올리면 바뀝니다.${(p.dependents || []).some(d => PARENTS.includes(d.relation)) ? ' 부모님은 집이 없고 실제로 같이 산다고 넣었어요. 다르면 내 정보에서 고쳐 주세요.' : ''}</p>
      <div class="actions"><a class="btn primary" href="#options">${ico('list')} 넣을 단지 보기</a><a class="btn" href="#chat">${ico('spark')} AI에게 묻기</a><a class="btn" href="#profile">내 정보에서 고치기</a><button type="button" class="minor" data-q="again">처음 질문부터</button></div>`);
  }
  const q = QS[qk.i]; const n = vis.indexOf(qk.i) + 1;
  const cur = q.ym ? ymTxt(q.ym.cur(p)) : '';
  quickWrap(`<div class="qprog"><small>${n} / ${vis.length}</small><div class="meter"><i style="width:${Math.round((n - 1) / vis.length * 100)}%"></i></div></div>
    <h2>${e(qVal(q.title, p))}</h2>${q.hint ? `<p class="muted">${e(qVal(q.hint, p))}</p>` : ''}${cur ? `<p class="qnow">지금 넣어 둔 값: ${e(cur)}</p>` : ''}
    <div class="qopts${q.wide ? ' wide' : ''}">${q.ym ? ymButtons(q, p) : q.opts(p).map(qBtn).join('')}</div>
    <div class="qnav"><button type="button" class="minor" data-q="back"${qk.hist.length ? '' : ' disabled'}>← 이전</button><button type="button" class="minor" data-q="skip">건너뛰기</button><button type="button" data-q="done">여기까지 하고 결과 보기</button></div>`);
}
function quickGo(i) { const qk = state.quick; qk.dec = qk.y = null; qk.i = i; quickPage(); $('.quick')?.scrollIntoView({block: 'nearest'}); }
function quickNext() { const qk = state.quick; qk.hist.push(qk.i); quickGo(qVisible(state.profile).find(x => x > qk.i) ?? QS.length); }
function quickPick(o) {
  if (o.stay) { o.set(); return quickPage(); }
  const p = JSON.parse(JSON.stringify(state.profile)); o.set(p); state.profile = p; save();
  quickNext();
}
function quickNav(a) {
  const qk = state.quick;
  if (a === 'skip') return quickNext();
  if (a === 'back') return qk.hist.length ? quickGo(qk.hist.pop()) : null;
  if (a === 'done') { qk.hist.push(qk.i); return quickGo(QS.length); }
  if (a === 'fresh') { state.profile = {}; save(); state.ai = {}; state.fillMsg = null; state.sayText = ''; }
  if (a === 'fresh' || a === 'continue' || a === 'again') { Object.assign(qk, newQuick(), {started: true, won: !!state.profile.wins?.length}); return quickGo(0); }
}

// ---------- 공통 ----------
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
document.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-act],[data-ex],[data-ask],[data-ai],[data-ai-chat],[data-qo],[data-q]');
  if (!b) return;
  if (b.dataset.qo != null) { const o = state.quick.opts[Number(b.dataset.qo)]; if (o) quickPick(o); return; }
  if (b.dataset.q) { quickNav(b.dataset.q); return; }
  if (b.dataset.ex) {
    ev.preventDefault();
    const ex = await api('get_example', {n: Number(b.dataset.ex)});
    state.profile = {...ex.profile}; if (ex.as_of) state.profile.__as_of = ex.as_of; save();
    notice(`예시 ${ex.n}: ${ex.title}`); if (location.hash === '#chat' || !location.hash) chatPage(); else profilePage(); return;
  }
  if (b.dataset.ask) { send(b.dataset.ask); return; }
  if (b.dataset.ai) { runAi(b.closest('.aibox')); return; }
  if (b.dataset.aiChat) {
    const x = state.ai[b.dataset.aiChat];
    state.chat.push({role: 'user', content: x.q}, {role: 'assistant', content: x.reply, steps: x.steps}); saveChat();
    location.hash = '#chat'; return;
  }
  const act = b.dataset.act;
  if (act === 'add-dep') { $('#deps').insertAdjacentHTML('beforeend', depRow()); readForm(); refreshScore(); }
  if (act === 'del-dep') { b.closest('.dep-row').remove(); readForm(); refreshScore(); }
  if (act === 'clear') { state.profile = {}; save(); profilePage(); }
  if (act === 'read-doc') {
    readForm();
    const r = await api('read_document', {text: $('#doc').value});
    const n = patchLines(r.profile).length;
    if (n) { applyPatch(r.profile); profilePage(); }
    notice(n ? `${r.doc_type}: ${n}개 항목을 채웠습니다.` : '읽은 항목이 없습니다.');
  }
  if (act === 'apply-docs') {
    readForm();
    const order = {'주민등록표 등본': 1, '혼인관계증명서': 2, '청약통장 확인서': 3};
    const ds = state.docs.filter(d => d.profile).sort((a, b) => (order[a.doc_type] || 9) - (order[b.doc_type] || 9));
    for (const d of ds) applyPatch(d.profile);
    state.docs = []; profilePage();
    notice(`서류 ${ds.length}개에서 읽은 값을 채웠습니다. 부모 집 소유와 같이 사는지는 직접 확인해 주세요.`);
  }
  if (act === 'ai-fill') {
    readForm();
    const text = $('#say').value.trim();
    if (!text) { notice('내 상황을 먼저 적어 주세요.'); return; }
    state.sayText = text;
    b.disabled = true; $('#sayres').innerHTML = '<p class="typing">AI가 읽는 중<i>.</i><i>.</i><i>.</i></p>';
    try {
      const r = await fetch('api/chat', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({messages: [{role: 'user', content: `아래 글로 내 정보만 고쳐 주세요. update_profile만 부르고 다른 도구는 부르지 마세요. 고친 항목을 짧은 목록으로 알려 주고, 글에서 알 수 없어 비워 둔 중요한 항목이 있으면 끝에 한 줄로 알려 주세요.\n\n${text.slice(0, 1500)}`}], profile: prof(), as_of: asOf()})});
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || '오류');
      state.fillMsg = {reply: j.reply, steps: j.steps};
      if (j.steps.some(x => x.tool === 'update_profile')) { state.profile = {...j.profile, ...(asOf() ? {__as_of: asOf()} : {})}; save(); profilePage(); notice('AI가 읽은 값으로 내 정보를 채웠습니다. 맞는지 확인해 주세요.'); }
      else $('#sayres').innerHTML = `<div class="bubble">${md(j.reply)}</div>`;
    } catch (err) { $('#sayres').innerHTML = `<p class="muted">AI로 채우지 못했어요. ${e(err.message)}</p>`; }
    b.disabled = false;
    return;
  }
  if (act === 'clear-chat') { state.chat = []; saveChat(); drawThread(); }
  if (act === 'clear-docs') { state.docs = []; $('#docres').innerHTML = ''; }
});
async function route() {
  const h = location.hash.slice(1) || 'chat';
  const [page, arg] = h.split('/');
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === page || (page === 'listing' && a.dataset.nav === 'options') || (page === 'quick' && a.dataset.nav === 'profile')));
  try {
    if (page === 'quick') { state.quick = newQuick(); quickPage(); }
    else if (page === 'options') await optionsPage();
    else if (page === 'listing') await listingPage(decodeURIComponent(arg));
    else if (page === 'risks') await risksPage();
    else if (page === 'profile') profilePage();
    else chatPage();
  } catch (err) { main.innerHTML = `<p class="empty">${e(err.message)}</p>`; }
  main.focus({preventScroll: true});
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
(async () => {
  try {
    state.snap = await api('snapshot_info');
    const c = state.snap.counts;
    $('#snap-info').textContent = state.snap.fetched_at ? `청약홈 ${state.snap.fetched_at.slice(0, 10)} 기준 분양 ${c.listings}건 · LH 임대 ${c.lh_rentals}건 · SH 임대 ${c.sh_rentals}건${state.snap.sample ? ' (가상)' : ''}` : '청약홈 자료 없음';
  } catch { /* 자료 정보 없이도 돈다 */ }
  route();
})();
