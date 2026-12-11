'use strict';
// /map/<공고 번호 또는 임대 id>: 단지 위치 지도, 가까운 역·학교·생활시설과 걸리는 시간, 도심까지 차로 걸리는 시간, 집 구조(주택형·평면도 링크).
// 빌더 채팅에는 지도를 그릴 수 없어서 에이전트가 이 주소를 링크로 준다.
const E = require('./engine.cjs');
const M = require('./market.cjs');
const T = require('./tools.cjs');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const km = m => (m >= 1000 ? `${Math.round(m / 100) / 10}km` : `${m}m`);
const CAT = [['station', '역', '#1f6feb'], ['elementary', '초등학교', '#2da44e'], ['middle', '중학교', '#2da44e'], ['hospital', '병원', '#cf222e'], ['mart', '마트', '#bf8700'], ['kids', '어린이집·유치원', '#8250df'], ['park', '공원', '#1a7f37']];
const PREC = {address: '번지 기준 위치예요.', name: '단지 이름으로 찾은 위치예요.', road: '길 기준 위치라 실제 단지와 수백 m 차이 날 수 있어요.', dong: '동 중심 위치라 실제 단지와 1km 넘게 차이 날 수 있어요. 주변 시설은 넣지 않았어요.', sigungu: '시·군 중심 위치라 정확하지 않아요. 주변 시설은 넣지 않았어요.'};
const homeUrl = u => (!u ? null : /^https?:\/\//i.test(u.trim()) ? u.trim() : `http://${u.trim()}`);

function info(id) {
  id = String(id);
  const l = E.snap().byId.get(id);
  if (l) {
    const s = E.summarizeListing(l, E.D(new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)));
    const types = E.modelsOf(id).map(m => {
      const area = E.exclusive(m.HOUSE_TY); const sup = Number(m.SUPLY_AR) || null;
      return {ty: String(m.HOUSE_TY).trim(), area, pyeong: area ? Math.round(area / 3.3058 * 10) / 10 : null, sup, sup_py: sup ? Math.round(sup / 3.3058) : null, units: Number(m.SUPLY_HSHLDCO || 0) + Number(m.SPSPLY_HSHLDCO || 0), price: Number(m.LTTOT_TOP_AMOUNT || 0) || null};
    });
    return {id, kind: '분양', name: s.name, address: s.address, where: `${s.sido} ${s.sigungu}`, url: s.url, homepage: homeUrl(s.homepage), map_url: s.map_url, geo: s.geo, types, sched: s.schedule};
  }
  const r = M.myhomeItems().find(x => String(x.id) === id);
  if (r) return {id, kind: '임대', name: r.complex ? `${r.complex} ${r.type || ''}`.trim() : r.title, title: r.title, address: r.address, where: `${r.region || ''} ${r.sigungu || ''}`.trim(), url: r.url,
    map_url: r.address ? `https://map.kakao.com/link/search/${encodeURIComponent(String(r.address).trim())}` : null, deposit: r.deposit, rent: r.rent, apply: r.apply_begin ? `${r.apply_begin}~${r.close_date || ''}` : null};
  return null;
}

function render(id) {
  const x = info(id);
  if (!x) return null;
  const n = T.nearbyOf(id, x.address);
  const loc = n ? {lat: n.lat, lng: n.lng, precision: n.precision} : x.geo ? {lat: x.geo.lat, lng: x.geo.lng, precision: x.geo.approx === '시·군 중심' ? 'sigungu' : 'dong'} : null;
  const precise = loc && ['address', 'name', 'road'].includes(loc.precision);
  const pts = [];
  for (const [k, ko, color] of CAT) for (const p of (n?.places?.[k] || [])) pts.push({k, ko, color, name: p.name, lat: p.lat, lng: p.lng, dist: p.dist_m, walk: p.walk_min, how: p.walk_how});
  const walkRow = p => `<li><span class="dot" style="background:${p.color}"></span><b>${esc(p.ko)}</b> ${esc(p.name)} <span class="t">${p.dist > 2000 ? `${km(p.dist)} · 걸어가긴 먼 거리` : `걸어서 ${p.walk}분 · ${km(p.dist)}${p.how === '직선거리 어림' ? ' · 어림' : ''}`}</span></li>`;
  const won = v => (v ? `${(v / 10000).toFixed(v >= 1e8 ? 1 : 2)}억 원` : '-');
  const data = {loc, pts, name: x.name};
  const links = [
    x.map_url && `<a class="btn primary" href="${esc(x.map_url)}" target="_blank" rel="noopener">카카오맵에서 보기</a>`,
    n?.plan_url && `<a class="btn" href="${esc(n.plan_url)}" target="_blank" rel="noopener">평면도(세대안내)</a>`,
    n?.emodel_url && `<a class="btn" href="${esc(n.emodel_url)}" target="_blank" rel="noopener">E모델하우스</a>`,
    !n?.plan_url && x.homepage && `<a class="btn" href="${esc(x.homepage)}" target="_blank" rel="noopener">분양 홈페이지(평면도)</a>`,
    n?.notice_pdf && `<a class="btn" href="${esc(n.notice_pdf)}" target="_blank" rel="noopener">모집공고문(PDF)</a>`,
    x.url && `<a class="btn" href="${esc(x.url)}" target="_blank" rel="noopener">${x.kind === '분양' ? '청약홈 공고' : '공고 보기'}</a>`,
    `<a class="btn" href="../ics/${esc(encodeURIComponent(id))}.ics">휴대폰 캘린더에 넣기</a>`
  ].filter(Boolean).join('');
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(x.name)} 위치와 주변 · 청약 미리점검</title>
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css">
<style>
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;color:#1f2328;background:#f6f8f9;line-height:1.5}
header,section,footer{max-width:760px;margin:0 auto;padding:14px 16px}
header a.home{color:#0f6e56;text-decoration:none;font-weight:700;font-size:14px}
h1{font-size:21px;margin:6px 0 2px}h2{font-size:16px;margin:0 0 8px}
.muted,small{color:#57606a;font-size:13px}
#map{height:340px;max-width:760px;margin:0 auto;background:#e8ecee}
.card{background:#fff;border:1px solid #d8dee4;border-radius:10px;padding:14px 16px}
ul{list-style:none;margin:0;padding:0}li{padding:6px 0;border-bottom:1px solid #eef1f3}li:last-child{border:0}
.t{color:#57606a;font-size:14px;white-space:nowrap}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:6px 4px;border-bottom:1px solid #eef1f3}td.n,th.n{text-align:right}
.btns{display:flex;flex-wrap:wrap;gap:8px}
.btn{display:inline-block;padding:8px 12px;border:1px solid #d0d7de;border-radius:8px;background:#fff;color:#1f2328;text-decoration:none;font-size:14px;font-weight:600}
.btn.primary{background:#0f6e56;border-color:#0f6e56;color:#fff}
.note{background:#fff8c5;border-radius:8px;padding:8px 10px;font-size:13px}
</style></head><body>
<header><a class="home" href="../">청약 미리점검</a><h1>${esc(x.name)}</h1><div class="muted">${esc(x.where)} · ${esc(x.address || '')}</div>
${loc ? `<p class="muted">${esc(PREC[loc.precision] || '')}</p>` : '<p class="note">위치를 찾지 못했어요. 카카오맵 링크로 보세요.</p>'}</header>
${loc ? '<div id="map"></div>' : ''}
<section><div class="btns">${links}</div></section>
${pts.length ? `<section><div class="card"><h2>걸어서 가는 곳</h2><ul>${pts.map(walkRow).join('')}</ul><small>역·학교는 길 따라 걷는 시간(시속 약 5km), '어림'은 직선거리로 어림한 시간이에요.</small></div></section>` : precise ? '<section><div class="card"><h2>걸어서 가는 곳</h2><p class="muted">가까운 시설 자료가 없어요.</p></div></section>' : ''}
${n?.hubs?.length ? `<section><div class="card"><h2>차로 가는 곳</h2><ul>${n.hubs.map(h => `<li><b>${esc(h.name)}</b> <span class="t">차로 ${h.car_min}분 · ${h.km}km</span></li>`).join('')}</ul><small>${esc(n.car_basis)}. 출퇴근 시간에는 더 걸려요.</small></div></section>` : ''}
${x.types?.length ? `<section><div class="card"><h2>집 구조(주택형)</h2><table><tr><th>주택형</th><th class="n">전용</th><th class="n">공급</th><th class="n">세대</th><th class="n">분양가(최고)</th></tr>
${x.types.map(t => `<tr><td>${esc(t.ty.replace(/^0+/, '').replace(/^(\d+\.\d{2})\d*/, '$1'))}</td><td class="n">${t.area ? Math.round(t.area * 100) / 100 : '-'}㎡<br><small>${t.pyeong ?? '-'}평</small></td><td class="n">${t.sup ? Math.round(t.sup * 10) / 10 : '-'}㎡<br><small>${t.sup_py ?? '-'}평형</small></td><td class="n">${t.units}</td><td class="n">${t.price ? `${(t.price / 10000).toFixed(2)}억` : '-'}</td></tr>`).join('')}</table>
<small>전용은 집 안 넓이, 공급은 계단·복도까지 더한 넓이예요. 같은 면적의 A·B는 방 배치가 다른 주택형이에요. 방·욕실 배치는 ${n?.plan_url ? '위 평면도(세대안내) 링크' : '분양 홈페이지'}와 모집공고문에서 보세요.</small></div></section>` : ''}
${x.kind === '임대' && (x.deposit != null || x.apply) ? `<section><div class="card"><h2>공고</h2><p>${esc(x.title)}</p><p class="muted">${x.apply ? `접수 ${esc(x.apply)} · ` : ''}${x.deposit != null ? `보증금 ${won(x.deposit)}${x.rent ? `, 월 ${Math.round(x.rent / 10000)}만 원` : ''}` : ''}</p></div></section>` : ''}
<footer><small>지도 © OpenStreetMap 기여자. 주변 시설·길찾기 ${esc(n?.source || 'OpenStreetMap')}${n?.at ? `, ${esc(n.at)} 조사` : ''}. 시간과 거리는 참고 값이에요.</small></footer>
${loc ? `<script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js"></script>
<script>
const D = ${JSON.stringify(data).replace(/</g, '\\u003c')};
const map = L.map('map', {scrollWheelZoom: false});
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 18, attribution: '&copy; OpenStreetMap 기여자'}).addTo(map);
const R = {road: 300, dong: 1500, sigungu: 5000}[D.loc.precision];
if (R) L.circle([D.loc.lat, D.loc.lng], {radius: R, color: '#0f6e56', weight: 1, fillOpacity: 0.08}).addTo(map);
L.marker([D.loc.lat, D.loc.lng]).addTo(map).bindTooltip(D.name, {permanent: true, direction: 'top', offset: [-15, -12]});
for (const p of D.pts) L.circleMarker([p.lat, p.lng], {radius: 7, color: '#fff', weight: 2, fillColor: p.color, fillOpacity: 0.95}).addTo(map).bindPopup('<b>' + p.ko + '</b> ' + p.name.replace(/[<>&]/g, '') + '<br>' + (p.dist > 2000 ? (p.dist / 1000).toFixed(1) + 'km' : '걸어서 ' + p.walk + '분'));
const near = D.pts.filter(p => p.dist <= 2000);
if (near.length) map.fitBounds([[D.loc.lat, D.loc.lng], ...near.map(p => [p.lat, p.lng])], {padding: [30, 30], maxZoom: 16});
else map.setView([D.loc.lat, D.loc.lng], {address: 16, name: 16, road: 15, dong: 14, sigungu: 11}[D.loc.precision] || 14);
</script>` : ''}
</body></html>`;
  return html;
}

module.exports = {render};
