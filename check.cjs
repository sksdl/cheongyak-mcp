'use strict';
// 예시 1~3을 두 번씩 돌려 같은 결과인지, 꼭 잡아야 할 것을 잡는지 본다.
// 계산은 도구 원래 결과로 보고, MCP(JSON-RPC)로 나가는 짧은 결과는 빌더 한도(6,000자) 안인지 따로 본다.
const assert = require('node:assert/strict');
const {respond, callTool, serveHttp} = require('./server.cjs');
const EX = require('./data/examples.json');
// 기준일을 비우면 도구는 오늘로 본다. 예시 검사는 자료 받은 날로 고정해야 날마다 결과가 바뀌지 않는다.
const E0 = require('./engine.cjs');
const DATA_DAY = String(E0.snap().as_of || E0.snap().fetched_at || '').slice(0, 10);
const PINNED = !!process.env.CY_TODAY;
if (!PINNED) process.env.CY_TODAY = DATA_DAY;

let id = 0;
const call = async (name, args) => JSON.parse(JSON.stringify(await callTool(name, args)));
const mcp = async (name, args) => {
  const r = await respond({jsonrpc: '2.0', id: ++id, method: 'tools/call', params: {name, arguments: args}});
  if (r.result?.isError) throw new Error(`${name}: ${r.result.content[0].text}`);
  return r.result.content[0].text;
};

async function flow(ex) {
  const p = ex.profile;
  const out = {};
  out.check = await call('check_profile', {profile: p});
  out.score = await call('calc_score', {profile: p});
  out.rank = await call('rank_options', {profile: p, limit: 10});
  const top = out.rank.options[0]?.listing.id;
  if (top) {
    out.chance = await call('estimate_chance', {profile: p, listing_id: top});
    out.risks = await call('check_risks', {profile: p, listing_id: top});
    out.plan = await call('plan_schedule', {profile: p, listing_id: top});
  }
  // 규제지역 단지 하나를 골라 부적격 점검(세대원 중복·5년 당첨)
  const reg = out.rank.options.find(o => o.listing.regulation !== '비규제 지역');
  if (reg) out.regRisks = await call('check_risks', {profile: p, listing_id: reg.listing.id});
  return out;
}

(async () => {
  const info = await call('snapshot_info', {});
  console.log(`자료: ${info.source} / ${info.fetched_at} / 공고 ${info.counts.listings}건${info.sample ? ' (가상)' : ''}`);
  const tops = [];
  for (const ex of EX) {
    const a = await flow(ex);
    const b = await flow(ex);
    assert.deepEqual(a, b, `예시 ${ex.n}: 두 번 결과가 다름`);
    assert.ok(a.check.complete, `예시 ${ex.n}: 프로필 빠진 값 ${a.check.missing}`);
    if (ex.n === 1) {
      assert.equal(a.score.claimed, 69);
      assert.notEqual(a.score.total, 69, '예시 1: 가점 착오를 잡아야 함');
      assert.ok(a.score.parts[1].rows.some(r => r.relation === '모' && !r.counted), '예시 1: 어머니(같은 등본 3년 미만)는 부양가족에서 빠져야 함');
    }
    if (ex.n === 2) assert.ok(a.score.total < 20, '예시 2: 가점이 낮아야 함');
    if (ex.n === 3 && a.regRisks) {
      const items = a.regRisks.risks.map(r => r.item);
      assert.ok(items.includes('세대원 중복 청약'), '예시 3: 규제지역 세대원 중복 청약을 짚어야 함');
      assert.ok(items.includes('1순위 요건'), '예시 3: 5년 안 당첨 이력을 짚어야 함');
    }
    // 추가 자료(data/extra.json)가 있으면 통계·시세·임대 접수기간이 붙어야 한다
    if (require('node:fs').existsSync(require('node:path').join(__dirname, 'data/extra.json'))) {
      assert.ok(a.rank.stats?.score?.median_of_median > 0, `예시 ${ex.n}: 지역 가점제 당첨자 통계가 없음`);
      if (a.rank.options.length) assert.ok(a.rank.options.some(o => o.best.market?.local_m2_manwon > 0), `예시 ${ex.n}: 주변 실거래 비교가 없음`);
      if (a.rank.rentals.length) assert.ok(a.rank.rentals.some(x => x.apply_begin || x.deposit != null), `예시 ${ex.n}: 임대 접수기간·보증금이 없음`);
    }
    // 시연에서 예시마다 다른 단지가 나오고, 가능성은 정수 %와 근거 문장이 붙어야 한다(자료를 새로 받으면 지역 공고가 바뀌니 여기서 먼저 걸린다)
    // 예시 1(수도권)은 넣을 단지가 2곳 이상. 다른 예시는 그 지역에 접수 중인 공고가 없을 수 있어, 없으면 안내 문장과 최근 끝난 단지 또는 임대가 있어야 한다
    if (ex.n === 1) assert.ok(a.rank.count >= 2, `예시 ${ex.n}: 넣을 단지가 ${a.rank.count}곳뿐. 예시 지역(prefs.regions)을 다시 고를 것`);
    if (!a.rank.count) {
      assert.ok(a.rank.none_note, `예시 ${ex.n}: 넣을 단지가 없을 때 안내 문장이 없음`);
      assert.ok((a.rank.recent_closed || []).length || a.rank.rentals.length, `예시 ${ex.n}: 넣을 단지가 없을 때 최근 끝난 단지나 임대라도 보여야 함`);
    }
    for (const o of a.rank.options) {
      if (o.best.chance != null) assert.ok(Number.isInteger(o.best.chance), `예시 ${ex.n}: 가능성은 정수 %`);
      if (o.best.chance != null && !o.best.public) assert.ok(o.best.chance_basis, `예시 ${ex.n} ${o.listing.name}: 가능성 근거 문장이 없음`);
    }
    // 지도: 넣을 단지마다 카카오맵 링크, 좌표 파일이 있으면 대략 좌표(자료를 새로 받으면 node geocode.cjs를 먼저 돌린다)
    for (const o of a.rank.options) {
      assert.ok(/^https:\/\/map\.kakao\.com\/link\/search\//.test(o.listing.map_url || ''), `예시 ${ex.n} ${o.listing.name}: 카카오맵 링크가 없음`);
      if (require('node:fs').existsSync(require('node:path').join(__dirname, 'data/geo.json'))) assert.ok(o.listing.geo?.lat > 33 && o.listing.geo?.lat < 39 && o.listing.geo?.lng > 124 && o.listing.geo?.lng < 132, `예시 ${ex.n} ${o.listing.name}: 좌표가 없거나 한국 밖. node geocode.cjs`);
    }
    tops.push(a.rank.options[0]?.listing.id);
    const t = a.rank.options[0];
    console.log(`예시 ${ex.n} 통과: 가점 ${a.score.total}${a.score.claimed != null ? `(직접 ${a.score.claimed})` : ''}, 넣을 단지 ${a.rank.count}곳, 1위 ${t ? `${t.listing.name} ${t.best.house_ty} ${t.best.chance}%` : '없음'}`);
  }
  const shown = tops.filter(Boolean);
  assert.equal(new Set(shown).size, shown.length, `예시마다 1위 단지가 달라야 함: ${tops.join(', ')}`);
  // 빌더 모델이 넘기는 모양: '2019-05', '경기도', 지역 '전국'도 같은 결과로 읽어야 한다
  {
    const list = (await respond({jsonrpc: '2.0', id: ++id, method: 'tools/list'})).result.tools;
    const pf = list.find(t => t.name === 'check_profile').inputSchema.properties.profile.properties;
    for (const k of ['birth', 'residence', 'account', 'dependents', 'wins', 'household_applicants', 'prefs']) assert.ok(pf[k]?.description, `check_profile profile.${k} 칸 설명이 없음`);
    const p = EX[0].profile;
    const loose = {...p, birth: '1987.03.14', residence: {...p.residence, sido: '서울특별시'}, account: {...p.account, open_date: '2012-06'}, prefs: {...p.prefs, regions: ['서울특별시', '경기도']}};
    const tight = {...p, account: {...p.account, open_date: '2012-06-01'}};
    assert.deepEqual(await call('calc_score', {profile: loose}), await call('calc_score', {profile: tight}), '느슨한 날짜·시·도 이름을 같게 읽어야 함');
    assert.equal((await call('rank_options', {profile: {...p, prefs: {...p.prefs, regions: ['전국']}}})).count >= (await call('rank_options', {profile: p})).count, true, "지역 '전국'은 전체로 봐야 함");
    console.log('MCP 입력 형식 통과: 칸 설명, 날짜·시·도 이름 맞추기, 전국');
  }
  // 주택형마다 대상이 정해진 임대(서울가좌·휘경 행복주택 2026-11-30 공고의 실제 주택형): 대학생 몫은 대학생만, 고른 주택형 값으로 보여 줌
  {
    const {rentalCheck} = require('./tools.cjs');
    const E = require('./engine.cjs');
    const at = E.D('2026-12-01');
    const T = (n, u, d) => ({name: n, units: u, deposit: d, rent: 1});
    const gajwa = {type: '행복주택', title: '서울가좌,휘경 행복주택 예비입주자 모집공고(2026.11.30)', types: [T('16형(대학생)', 100, 37400000), T('16형(청년)', 30, 39600000), T('29형(주거급여)', 20, 59400000), T('36형(신혼부부)', 30, 94800000)]};
    const hwigyeong = {type: '행복주택', title: gajwa.title, types: [T('14A(대학생)', 100, 36720000), T('14B(대학생)', 20, 36040000)]};
    const single = {birth: '1996-05-01', married: false, homes_owned: 0};
    const newly = {birth: '1992-05-01', married: true, marriage_date: '2024-03-01', homes_owned: 0, dependents: [{relation: '배우자'}]};
    const old = {birth: '1975-01-01', married: false, homes_owned: 0};
    let c = rentalCheck(single, gajwa, at);
    assert.equal(c.ok, true); assert.equal(c.pick.name, '16형(청년)', '30살 미혼은 대학생 몫이 아니라 청년 몫');
    assert.equal(rentalCheck(single, hwigyeong, at).ok, false, '대학생 몫만 있는 단지는 대학생이 아니면 대상 아님');
    c = rentalCheck({...single, student: true}, hwigyeong, at);
    assert.equal(c.ok, true); assert.equal(c.pick.name, '14A(대학생)');
    assert.equal(rentalCheck(newly, gajwa, at).pick.name, '36형(신혼부부)');
    assert.equal(rentalCheck(newly, hwigyeong, at).ok, false);
    assert.equal(rentalCheck(old, gajwa, at).ok, false, '51살 미혼은 가좌 주택형 어디에도 해당 안 됨');
    assert.equal(rentalCheck({...old, housing_benefit: true}, gajwa, at).pick.name, '29형(주거급여)');
    // 공개 결과에서도: 넣을 단지 임대 목록의 보증금은 고른 주택형 값
    const fr = await call('find_rentals', {profile: {...single, residence: {sido: '서울', sigungu: '마포구', since: '2020-01-01'}, prefs: {regions: ['서울']}}, limit: 30});
    for (const x of fr.items.filter(x => x.pick)) { const t = x.types.find(t => t.name === x.pick); assert.equal(t.fit, true); assert.equal(x.deposit, t.deposit); }
    assert.ok(!fr.items.some(x => x.types?.length && x.types.every(t => /대학생/.test(t.name) && !/청년/.test(t.name))), '대학생 몫만 있는 공고가 대학생 아닌 사람에게 나오면 안 됨');
    console.log(`주택형 대상 통과: 대학생 몫·청년·신혼·주거급여, 서울 임대 ${fr.items.length}건 중 주택형 고른 것 ${fr.items.filter(x => x.pick).length}건`);
  }
  // 서류 읽기: 가상 서류(사진·PDF)를 맥 Vision·PDFKit으로 읽어 값이 맞게 나오는지
  const fs = require('node:fs'); const path = require('node:path');
  const dir = path.join(__dirname, 'data/sample_docs');
  if (process.platform === 'darwin' && fs.existsSync(dir)) {
    const {readUpload} = require('./ocr.cjs');
    const d1 = await readUpload('등본.png', fs.readFileSync(path.join(dir, '등본_가상.png')));
    assert.equal(d1.doc_type, '주민등록표 등본'); assert.equal(d1.profile.birth, '1987-03-14'); assert.equal(d1.profile.residence.since, '2018-09-01');
    assert.deepEqual(d1.profile.dependents.map(x => x.relation), ['배우자', '자녀', '자녀', '모']);
    const d2 = await readUpload('등본.pdf', fs.readFileSync(path.join(dir, '등본_가상.pdf')));
    assert.deepEqual(d2.profile, d1.profile, 'PDF 글자층과 사진 OCR 결과가 같아야 함');
    assert.equal((await readUpload('혼인.png', fs.readFileSync(path.join(dir, '혼인관계_가상.png')))).profile.marriage_date, '2014-05-10');
    assert.equal((await readUpload('통장.png', fs.readFileSync(path.join(dir, '청약통장_가상.png')))).profile.account.payments, 160);
    console.log('서류 읽기 통과: 등본(사진·PDF), 혼인관계증명서, 청약통장 확인서');
  }
  // MCP 결과 길이: 빌더는 도구 결과를 앞 6,000자만 모델에 넘긴다
  {
    const sizes = [];
    for (const ex of EX) {
      const p = ex.profile;
      const r = JSON.parse(await mcp('rank_options', {profile: p}));
      assert.ok(r.stats && (r.options.length || r.none_note), `예시 ${ex.n}: rank_options 요약과 단지(없으면 안내 문장)가 있어야 함`);
      // 그 지역에 접수 중인 단지가 없으면 예시 1의 1위 단지로 단지별 도구 길이를 잰다
      const lid = r.options[0]?.id || JSON.parse(await mcp('rank_options', {profile: EX[0].profile})).options[0].id;
      const calls = [['get_example', {n: ex.n}], ['check_profile', {profile: p}], ['calc_score', {profile: p}], ['rank_options', {profile: p}], ['rank_options', {profile: p, offset: 5}],
        ['estimate_chance', {profile: p, listing_id: lid}], ['check_risks', {profile: p, listing_id: lid}], ['plan_schedule', {profile: p, listing_id: lid}],
        ['find_listings', {profile: p}], ['find_listings', {status: 'all'}], ['find_rentals', {profile: p}], ['find_rentals', {profile: p, include_ineligible: true}], ['snapshot_info', {}]];
      for (const [n, a] of calls) { const t = await mcp(n, a); sizes.push(t.length); assert.ok(t.length <= 6000, `예시 ${ex.n} ${n}: MCP 결과 ${t.length}자, 6,000자 넘음`); }
      const c = JSON.parse(await mcp('estimate_chance', {profile: p, listing_id: lid}));
      assert.ok(c.listing.map_url && c.types.length, `예시 ${ex.n}: estimate_chance에 지도 링크와 주택형이 있어야 함`);
    }
    console.log(`MCP 결과 길이 통과: 가장 긴 것 ${Math.max(...sizes)}자 (한도 6,000자)`);
  }
  // 가점이 오르는 날: 예시 1은 어머니가 같은 등본 3년을 채우는 날 부양가족 점수가 오른다
  {
    const s1 = await call('calc_score', {profile: EX[0].profile});
    assert.ok(s1.next_up.some(x => /부양가족/.test(x.why) && x.gain === 5), '예시 1: 어머니 3년 되는 날 부양가족 +5점이 나와야 함');
    for (const ex of EX) { const s = await call('calc_score', {profile: ex.profile}); let last = s.total; for (const x of s.next_up) { assert.ok(x.total > last && x.why, `예시 ${ex.n}: next_up 순서·이유`); last = x.total; } }
    console.log(`가점 오르는 날 통과: 예시 1 ${s1.next_up.map(x => `${x.date} ${x.total}점`).join(', ')}`);
  }
  // 캘린더: 일정 파일(.ics)과 임대 공고 일정
  {
    const {calendarOf, calendarIcs} = require('./tools.cjs');
    const r = await call('rank_options', {profile: EX[0].profile});
    const lid = r.options[0].listing.id;
    const pl = await call('plan_schedule', {profile: EX[0].profile, listing_id: lid});
    assert.ok(pl.calendar_url.endsWith(`/ics/${lid}.ics`) && pl.events.length >= 3 && pl.events.every(e => e.state && e.google_add), '분양 일정에 캘린더 링크·남은 날·구글 링크');
    const ics = calendarIcs(calendarOf(lid));
    const lines = ics.split('\r\n');
    assert.ok(lines.every(l => Buffer.byteLength(l) <= 75), 'ics 한 줄은 75바이트 이하');
    assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, pl.events.length);
    assert.equal((ics.match(/BEGIN:VALARM/g) || []).length, pl.events.length);
    const rent = (await call('find_rentals', {profile: EX[2].profile, limit: 30})).items.find(x => x.apply_begin);
    if (rent) { const rp = JSON.parse(await mcp('plan_schedule', {listing_id: rent.id})); assert.ok(rp.calendar_url && rp.events.length, `임대 ${rent.id}: 캘린더 링크`); }
    const srv = serveHttp(0);
    await new Promise(ok => srv.once('listening', ok));
    const base = `http://127.0.0.1:${srv.address().port}`;
    const res = await fetch(`${base}/ics/${lid}.ics`);
    assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/calendar/);
    assert.ok((await res.text()).startsWith('BEGIN:VCALENDAR'));
    assert.equal((await fetch(`${base}/ics/없는번호.ics`)).status, 404);
    assert.equal((await fetch(`${base}/ics/0000.ics`)).status, 404);
    srv.close();
    console.log(`캘린더 통과: 분양 ${lid} 일정 ${pl.events.length}개, 임대 ${rent ? rent.id : '없음'}, /ics 주소 응답`);
  }
  // 위치와 주변: 지도 페이지(/map), MCP의 nearby 요약, 집 구조(공급면적)
  {
    const fs = require('node:fs');
    const near = fs.existsSync(require('node:path').join(__dirname, 'data/nearby.json')) ? require('./data/nearby.json').items : {};
    const r = await call('rank_options', {profile: EX[0].profile});
    const lid = r.options[0].listing.id;
    const c = JSON.parse(await mcp('estimate_chance', {profile: EX[0].profile, listing_id: lid}));
    assert.ok(c.nearby?.map_page?.endsWith(`/map/${lid}`), 'estimate_chance에 지도 페이지 주소');
    assert.ok(c.types.every(t => !t.size || /평형\(공급/.test(t.size)), '주택형 공급면적·평형');
    let checked = 0;
    for (const [id, n] of Object.entries(near)) {
      if (n.kind !== '분양' || !E0.snap().byId.get(id)) continue;
      const t = await mcp('estimate_chance', {profile: EX[0].profile, listing_id: id});
      assert.ok(t.length <= 6000, `${id}: 주변 정보 붙인 estimate_chance ${t.length}자`);
      const j = JSON.parse(t);
      if (['address', 'name', 'road'].includes(n.precision) && n.places?.station?.length) assert.ok(j.nearby.stations?.[0]?.includes(n.places.station[0].name), `${id}: 가까운 역 요약`);
      if (n.hubs?.length) assert.ok(j.nearby.drive?.length, `${id}: 차로 걸리는 시간 요약`);
      checked++;
    }
    const srv = serveHttp(0);
    await new Promise(ok => srv.once('listening', ok));
    const base = `http://127.0.0.1:${srv.address().port}`;
    const page = await fetch(`${base}/map/${lid}`);
    assert.equal(page.status, 200); assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.ok(html.includes(r.options[0].listing.name.replace(/&/g, '&amp;').slice(0, 10)) && html.includes('집 구조'), '지도 페이지에 단지 이름과 집 구조');
    assert.equal((await fetch(`${base}/map/0000`)).status, 404);
    srv.close();
    console.log(`위치와 주변 통과: 지도 페이지, 주변 정보 있는 분양 ${checked}곳 MCP 6,000자 안`);
  }
  // 오늘 날짜: 자료 받은 날보다 3주 뒤로 보면 접수 끝난 단지는 추천에서 빠지고, 없으면 그렇다고 알린다
  {
    const keep = process.env.CY_TODAY;
    const later = new Date(Date.parse(DATA_DAY) + 21 * 864e5).toISOString().slice(0, 10);
    process.env.CY_TODAY = later;
    for (const ex of EX) {
      const r = await call('rank_options', {profile: ex.profile});
      assert.equal(r.as_of, later);
      assert.ok(r.options.every(o => o.listing.status !== 'closed'), `예시 ${ex.n}: 접수 끝난 단지가 추천에 남음`);
      if (!r.count) assert.ok(r.none_note && Array.isArray(r.recent_closed), `예시 ${ex.n}: 넣을 단지가 없을 때 안내`);
      const t = await mcp('rank_options', {profile: ex.profile});
      assert.ok(t.length <= 6000);
    }
    const info = await call('snapshot_info', {});
    assert.equal(info.today, later); assert.equal(info.data_date, DATA_DAY);
    process.env.CY_TODAY = keep;
    console.log(`오늘 날짜 통과: ${later}로 보면 접수 끝난 단지 빠짐`);
  }
  if (!PINNED) delete process.env.CY_TODAY;
  console.log('\n예시 3개 × 2회 일치, 검사 통과');
})().catch(e => { console.error(e.message); process.exit(1); });
