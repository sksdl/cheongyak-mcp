'use strict';
// 청약 미리점검 MCP 서버 + 웹 화면.
//   로컬 MCP(stdio): node server.cjs
//   원격 MCP + 웹:  node server.cjs --http 8791   (POST /mcp, GET / 화면, POST /api/<도구>)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const T = require('./tools.cjs');
const E = require('./engine.cjs');
const EX = require('./data/examples.json');

const obj = (description, properties = {}, required = []) => ({type: 'object', description, properties, required, additionalProperties: true});
// 사용자 정보 칸. 빌더의 모델이 칸을 바르게 채우도록 처음 부르는 check_profile에 칸마다 뜻을 적고, 나머지 도구는 이 칸을 가리킨다(도구 목록이 너무 길어지지 않게).
const day = d => ({type: 'string', description: `${d}. YYYY-MM-DD, 일을 모르면 01`});
const won = d => ({type: 'integer', minimum: 0, description: `${d}. 원 단위 숫자(600만 원이면 6000000)`});
const yes = d => ({type: 'boolean', description: d});
const SIDO = '서울, 부산, 대구, 인천, 광주, 대전, 울산, 세종, 경기, 강원, 충북, 충남, 전북, 전남, 경북, 경남, 제주';
const PROFILE_FULL = obj('사용자 정보. 아는 칸만 채우고 모르는 칸은 비운다. 정보가 바뀌면 바뀐 칸만이 아니라 전체 정보를 다시 넘긴다. 모양은 get_example 결과의 profile을 참고한다.', {
  birth: day('본인 생년월일'),
  married: yes('혼인신고를 했으면 true'),
  marriage_date: day('혼인신고일'),
  householder: yes('본인이 세대주면 true'),
  residence: obj('지금 사는 곳', {sido: {type: 'string', description: `시·도 짧은 이름. ${SIDO} 중 하나`}, sigungu: {type: 'string', description: '시·군·구. 예: 강동구, 수원시, 성남시 분당구'}, since: day('지금 사는 시·군에 전입한 날')}),
  homes_owned: {type: 'integer', minimum: 0, description: '세대원 모두가 지금 가진 집 수. 없으면 0'},
  homeless_since: day('집을 팔아 무주택이 된 날. 처음부터 집이 없었으면 비운다'),
  ever_owned: yes('세대원 누구든 집을 가진 적이 있으면 true'),
  account: obj('본인 청약통장', {open_date: day('가입일'), payments: {type: 'integer', minimum: 0, description: '납입 인정 횟수'}, recognized_amount: won('납입 인정 금액')}),
  spouse_account_open: day('배우자 청약통장 가입일'),
  dependents: {type: 'array', description: '본인을 뺀 가족. 배우자는 {"relation":"배우자"} 한 줄. 부모·조부모는 같은 등본에 오른 날을 꼭 적는다(3년 이상이어야 부양가족)', items: obj('가족 한 사람', {
    relation: {type: 'string', enum: ['배우자', '자녀', '태아', '부', '모', '배우자의 부', '배우자의 모', '조부', '조모'], description: '본인과의 관계'},
    birth: day('생년월일'), same_registry_since: day('본인과 같은 주민등록등본에 오른 날'),
    homeless: yes('이 사람이 무주택이면 true'), married: yes('자녀가 혼인했으면 true'), lives_together: yes('실제로 같이 살면 true')
  }, ['relation'])},
  wins: {type: 'array', description: '세대원의 지난 청약 당첨. 없으면 빈 목록', items: obj('당첨 한 건', {date: day('당첨일'), who: {type: 'string', description: '누가(본인, 배우자, 부 등)'}, regulated: yes('규제지역(투기과열지구·조정대상지역) 단지였으면 true'), price_cap: yes('분양가상한제 단지였으면 true')}, ['date'])},
  household_applicants: {type: 'integer', minimum: 1, description: '이번에 같은 세대에서 청약을 넣는 사람 수(부부가 둘 다 넣으면 2). 가족 수가 아니다'},
  claimed_score: {type: 'integer', minimum: 0, maximum: 84, description: '사용자가 스스로 계산한 가점(말했을 때만)'},
  income_monthly: won('세대 월평균 소득(세전, 부부 합산)'),
  dual_income: yes('맞벌이면 true'),
  real_estate: won('세대 부동산 자산'),
  car_value: won('자동차 가액'),
  tax_years: {type: 'integer', minimum: 0, description: '본인이 소득세를 낸 햇수'},
  student: yes('본인이 대학생·대학원생이면 true(입학·복학 예정 포함). 행복주택 대학생 몫에 쓴다. 모르면 비운다'),
  housing_benefit: yes('세대가 주거급여 수급자면 true. 행복주택 주거급여 몫에 쓴다'),
  prefs: obj('보고 싶은 조건', {regions: {type: 'array', items: {type: 'string'}, description: `볼 시·도 짧은 이름 목록(${SIDO})`}, sizes: {type: 'array', items: {type: 'string', enum: ['le60', 'le85', 'gt85']}, description: '전용면적. le60은 60㎡ 이하, le85는 60~85㎡, gt85는 85㎡ 초과'}, max_price: won('최대 분양가')})
});
// 빌더(Be My Agent)는 칸이 적히지 않은 object를 빈 값으로 넘겨서, 모든 도구에 칸을 다 적는다.
const profile = PROFILE_FULL;
const asOf = {type: 'string', description: '기준일 YYYY-MM-DD. 비우면 오늘(한국 시간). 보통 비운다.'};
const listingId = {type: 'string', description: 'find_listings·rank_options 결과의 id(주택관리번호)'};

const tools = [
  {name: 'snapshot_info', description: '오늘 날짜(today), 청약홈 자료를 받은 날(data_date), 공고·당첨가점이 몇 건인지 알려 준다.', inputSchema: obj('없음')},
  {name: 'check_profile', description: '사용자 정보에서 빠진 것을 찾아 먼저 물을 질문(최대 3개)을 준다. 대화 처음과 정보를 받을 때마다 부른다.', inputSchema: obj('', {profile: PROFILE_FULL, as_of: asOf}, ['profile'])},
  {name: 'read_document', description: '사용자가 붙이거나 올린 서류의 글(주민등록표 등본, 혼인관계증명서, 청약통장 순위·가입확인서)에서 생년월일, 세대주, 사는 곳·전입일, 세대원 관계·생년월일·전입일, 혼인신고일, 통장 가입일·회차·인정 금액을 뽑아 profile에 넣을 값(profile)으로 준다. 주민등록번호 뒷자리와 이름은 버린다. 사진이면 모델이 읽은 글을 text로 넘긴다.', inputSchema: obj('', {text: {type: 'string', maxLength: 40000}}, ['text'])},
  {name: 'calc_score', description: '청약 가점(무주택기간 32, 부양가족 35, 통장 17)을 항목별로 계산하고, 직접 계산한 점수(claimed_score)와 다르면 어느 항목인지 짚는다. 지금 그대로일 때 3년 안에 가점이 오르는 날과 이유(next_up)도 준다.', inputSchema: obj('', {profile, as_of: asOf}, ['profile'])},
  {name: 'rank_options', description: '지금 넣을 수 있는(접수 중·예정) 분양 단지를 당첨 가능성 순으로, 지역별 요약과 함께 준다. LH·SH 공공분양 포함. 대상이 되는 LH·SH 임대 공고도 rentals로 함께 준다. 이 서비스의 중심 도구. stats에 지역 가점제 당첨자 점수와 내 연령대 당첨 비중이 있다.', inputSchema: obj('', {profile, as_of: asOf, limit: {type: 'integer', minimum: 1, maximum: 10}, offset: {type: 'integer', minimum: 0, description: '앞에서 이미 본 개수. 결과에 _omitted가 있을 때 다음 쪽을 보려고 넣는다'}}, ['profile'])},
  {name: 'find_listings', description: '조건에 맞는 공고 목록(일정, 주택형, 분양가). status: active(접수 중+예정), upcoming, open, closed, all.', inputSchema: obj('', {profile, as_of: asOf, status: {type: 'string', enum: ['active', 'upcoming', 'open', 'closed', 'all']}, limit: {type: 'integer'}, offset: {type: 'integer', minimum: 0, description: '앞에서 이미 본 개수. 결과에 _omitted가 있을 때 다음 쪽을 보려고 넣는다'}}, [])},
  {name: 'estimate_chance', description: '한 단지의 주택형마다 1순위·가점제·추첨제 대상 여부와 당첨 가능성, 비교한 지난 단지, 주변 실거래 대비 분양가(market), 같은 시·군·구 분양권 거래(listing.silv)를 준다.', inputSchema: obj('', {profile, listing_id: listingId, house_ty: {type: 'string'}, as_of: asOf}, ['profile', 'listing_id'])},
  {name: 'check_risks', description: '당첨 뒤 부적격으로 취소될 수 있는 줄(가점 착오, 세대원 중복 청약, 1순위 요건, 재당첨 제한)을 짚는다.', inputSchema: obj('', {profile, listing_id: listingId, as_of: asOf}, ['profile'])},
  {name: 'plan_schedule', description: '한 공고의 일정(특별공급·1순위·발표·계약, 임대는 접수·발표)과 오늘부터 남은 날, 준비 서류, 휴대폰 캘린더에 일정을 한 번에 넣는 링크(calendar_url)를 준다. 분양은 공고 번호, 임대는 find_rentals의 id를 넣는다.', inputSchema: obj('', {profile, listing_id: {type: 'string', description: '분양 공고 번호(주택관리번호) 또는 find_rentals 결과의 임대 id'}, as_of: asOf}, ['listing_id'])},
  {name: 'find_rentals', description: 'LH·SH·GH·iH·지방공사 임대(행복주택·국민임대·매입임대·장기전세 등) 모집공고 중 대상이 되는 것을 접수기간·보증금·월세와 함께 준다. LH 건설임대는 지난 경쟁률과 대략의 가능성, 주변 전세 대비 비율, 예비입주자 대기 인원도 준다.', inputSchema: obj('', {profile, as_of: asOf, limit: {type: 'integer'}, offset: {type: 'integer', minimum: 0, description: '앞에서 이미 본 개수. 결과에 _omitted가 있을 때 다음 쪽을 보려고 넣는다'}, include_ineligible: {type: 'boolean'}}, ['profile'])},
  {name: 'get_example', description: '시연 예시 1~3의 사용자 정보와 기준일을 준다.', inputSchema: obj('', {n: {type: 'integer', minimum: 1, maximum: 3}}, ['n'])}
];

const impl = {
  snapshot_info: () => T.snapshotInfo(),
  check_profile: a => T.checkProfile(a),
  read_document: a => T.readDocument(a),
  calc_score: a => T.calcScore(a),
  rank_options: a => T.rankOptions(a),
  find_listings: a => T.findListings(a),
  estimate_chance: a => T.estimateChance(a),
  check_risks: a => T.checkRisks(a),
  plan_schedule: a => T.planSchedule(a),
  find_rentals: a => T.findRentals(a),
  get_example: a => { const ex = EX.find(e => e.n === a.n); if (!ex) throw new Error('예시는 1~3입니다.'); return ex; }
};

// 빌더 모델이 넘긴 정보를 엔진이 읽는 모양으로 맞춘다(날짜 '2019-05' → 2019-05-01, '경기도' → 경기). 웹 상담과 같은 규칙.
const PROFILE_KEYS = Object.keys(PROFILE_FULL.properties);
const parse = v => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };
function normArgs(args) {
  const a = {...(parse(args) || {})};
  a.profile = parse(a.profile);
  // 칸을 profile 없이 바로 넘긴 경우
  if (!a.profile && PROFILE_KEYS.some(k => k in a)) { a.profile = {}; for (const k of PROFILE_KEYS) if (k in a) { a.profile[k] = a[k]; delete a[k]; } }
  if (a.profile && typeof a.profile === 'object') {
    for (const k of ['residence', 'account', 'prefs', 'dependents', 'wins']) if (typeof a.profile[k] === 'string') a.profile[k] = parse(a.profile[k]);
    const {normDates} = require('./agent.cjs');
    const p = normDates(a.profile);
    if (p.residence?.sido) p.residence = {...p.residence, sido: E.normSido(p.residence.sido)};
    if (Array.isArray(p.prefs?.regions)) p.prefs = {...p.prefs, regions: p.prefs.regions.map(E.normSido).filter(r => r && r !== '전국')};
    if (p.marriage_date && p.married == null) p.married = true;
    a.profile = p;
  }
  if (typeof a.as_of === 'string') a.as_of = require('./agent.cjs').normDates(a.as_of);
  return a;
}

// MCP 결과는 mcp_view.cjs가 짧게 만든다(빌더가 도구 결과를 앞 6,000자만 쓴다). 목록 도구는 offset으로 다음 쪽을 본다.
const {view} = require('./mcp_view.cjs');
const PAGE = {rank_options: 5, find_listings: 10, find_rentals: 10};
async function mcpCall(name, raw) {
  const args = parse(raw) || {};
  const off = Math.max(0, Number(args.offset) || 0);
  const a = PAGE[name] ? {...args, limit: off + (Number(args.limit) || PAGE[name])} : args;
  return view(name, await callTool(name, a), args);
}

async function callTool(name, args) {
  if (!impl[name]) throw new TypeError('도구 이름을 확인해 주세요.');
  if (process.env.CY_LOG_SHAPE) { const p = args?.profile; console.error('[call]', name, typeof args, Object.keys(args || {}).join(','), '| profile:', typeof p, p && typeof p === 'object' ? Object.keys(p).join(',') : String(p).slice(0, 60)); }
  return await impl[name](normArgs(args));
}

const INSTRUCTIONS = '청약 미리점검 도구. 자격·가점·당첨 가능성·부적격 위험은 도구 결과만 쓴다. 주민등록번호 전체, 통장 비밀번호, 인증서 정보는 받지 않는다. 청약 신청은 사용자가 청약홈에서 직접 한다.';

async function respond(msg) {
  const reply = {jsonrpc: '2.0', id: msg?.id ?? null};
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return {...reply, error: {code: -32600, message: 'Invalid Request'}};
  if (!Object.hasOwn(msg, 'id')) return null;
  switch (msg.method) {
    case 'initialize': {
      const versions = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
      const want = msg.params?.protocolVersion;
      return {...reply, result: {protocolVersion: versions.includes(want) ? want : versions.at(-1), capabilities: {tools: {}}, serverInfo: {name: 'cheongyak-check', version: '0.1.0'}, instructions: INSTRUCTIONS}};
    }
    case 'ping': return {...reply, result: {}};
    case 'tools/list': return {...reply, result: {tools}};
    case 'tools/call':
      try {
        const out = await mcpCall(msg.params?.name, msg.params?.arguments);
        // structuredContent는 outputSchema가 없으면 필요 없고, 같은 결과를 두 번 넘겨 길이만 늘린다
        return {...reply, result: {content: [{type: 'text', text: JSON.stringify(out)}]}};
      } catch (e) {
        return {...reply, result: {isError: true, content: [{type: 'text', text: e.message}]}};
      }
    default: return {...reply, error: {code: -32601, message: 'Method not found'}};
  }
}

function serveStdio() {
  const rl = readline.createInterface({input: process.stdin, crlfDelay: Infinity});
  rl.on('line', async line => {
    let msg;
    try { msg = JSON.parse(line); } catch { process.stdout.write('{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}\n'); return; }
    const out = Array.isArray(msg) ? (await Promise.all(msg.map(respond))).filter(Boolean) : await respond(msg);
    if (out && (!Array.isArray(out) || out.length)) process.stdout.write(JSON.stringify(out) + '\n');
  });
}

const WEB = path.join(__dirname, 'web');
const CHAT_HITS = new Map();
// AI(상담·사진 읽기)는 서버 전체로 하루 상한을 둔다. 키 한도(12/1부터 누적 5만 원)가 심사 전에 끊기지 않게. 날짜는 한국 시간.
const AI_DAILY = Number(process.env.CHEONGYAK_AI_DAILY || 300);
const aiDay = {date: '', n: 0};
function aiLeft() { const d = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); if (aiDay.date !== d) { aiDay.date = d; aiDay.n = 0; } return AI_DAILY - aiDay.n; }
const AI_REST = 'AI가 잠시 쉬는 중이에요. 내 정보, 넣을 단지, 부적격 점검 화면의 계산은 그대로 쓸 수 있어요.';
// AI 쪽 오류는 화면이 깨지지 않게 안내 문구로 바꾼다(키 끊김 401·403, 몰림 429, 응답 없음)
function aiError(e) {
  const m = String(e?.message || '');
  if (/키가 아직 없|AI 40[13]/.test(m)) return [503, {error: AI_REST, ai_off: true}];
  if (/AI 429/.test(m)) return [503, {error: 'AI 쪽에 요청이 몰렸어요. 잠시 뒤에 다시 물어봐 주세요.', ai_off: true}];
  if (/AI 5\d\d|시간 초과|응답 해석|ECONN|ENOTFOUND|EAI_AGAIN|socket/.test(m)) return [503, {error: 'AI가 응답하지 않아요. 잠시 뒤에 다시 물어봐 주세요.', ai_off: true}];
  return [400, {error: m}];
}
const sendJson = (res, code, obj) => { res.writeHead(code, {'content-type': 'application/json'}); res.end(JSON.stringify(obj)); };
const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.pdf': 'application/pdf'};

function readBody(req, res, cb) {
  let body = '';
  req.on('data', c => { body += c; if (body.length > 300000) req.destroy(); });
  req.on('end', () => { let msg; try { msg = JSON.parse(body || '{}'); } catch { res.writeHead(400); res.end('{"error":"JSON"}'); return; } cb(msg); });
}

function serveHttp(port, host = process.env.CY_HOST || '127.0.0.1') {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') { aiLeft(); sendJson(res, 200, {ok: true, snapshot: T.snapshotInfo().fetched_at, ai: {on: !!require('./ocr.cjs').aiConfig(), used_today: aiDay.n, daily_cap: AI_DAILY}}); return; }
    // 빌더 안 컨테이너로 띄우면 MCP 주소가 / 일 수 있어 POST / 도 MCP로 받는다(GET /은 웹 화면 그대로)
    if (url.pathname.startsWith('/mcp') || (url.pathname === '/' && req.method !== 'GET' && req.method !== 'HEAD')) {
      // 빌더가 브라우저에서 MCP를 불러도 되게 CORS를 연다(로그인·쿠키 없는 공개 도구라 출처를 가리지 않는다)
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
      res.setHeader('access-control-allow-headers', 'content-type, accept, authorization, mcp-session-id, mcp-protocol-version, last-event-id');
      res.setHeader('access-control-expose-headers', 'mcp-session-id');
      res.setHeader('access-control-max-age', '86400');
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
      if (req.method !== 'POST') { res.writeHead(405, {allow: 'POST, OPTIONS'}); res.end(); return; }
      return readBody(req, res, async msg => {
        const out = Array.isArray(msg) ? (await Promise.all(msg.map(respond))).filter(Boolean) : await respond(msg);
        if (!out || (Array.isArray(out) && !out.length)) { res.writeHead(202); res.end(); return; }
        res.writeHead(200, {'content-type': 'application/json'}); res.end(JSON.stringify(out));
      });
    }
    // 웹 화면의 AI 상담: {messages, profile} → {reply, steps, profile}. 남용을 막으려고 주소당 10분에 30번까지.
    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      const now = Date.now(); const hits = (CHAT_HITS.get(ip) || []).filter(t => now - t < 600000);
      if (hits.length >= 30) { res.writeHead(429, {'content-type': 'application/json'}); res.end(JSON.stringify({error: '잠시 뒤에 다시 물어봐 주세요(10분에 30번까지).'})); return; }
      if (aiLeft() <= 0) { sendJson(res, 503, {error: '오늘 AI 사용량이 다 찼어요. 내일 다시 쓸 수 있어요. 내 정보, 넣을 단지, 부적격 점검 화면의 계산은 그대로 쓸 수 있어요.', ai_off: true}); return; }
      hits.push(now); CHAT_HITS.set(ip, hits); aiDay.n++;
      return readBody(req, res, async a => {
        try {
          const out = await require('./agent.cjs').chat({messages: Array.isArray(a.messages) ? a.messages : [], profile: a.profile || {}, as_of: a.as_of || null, tools, callTool});
          sendJson(res, 200, out);
        } catch (e) { sendJson(res, ...aiError(e)); }
      });
    }
    // 웹 화면의 서류 올리기: {name, data(base64)} → 뽑은 값만 돌려준다. 파일은 저장하지 않는다.
    if (url.pathname === '/api/upload' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 17e6) req.destroy(); });
      req.on('end', async () => {
        try {
          const {name, data} = JSON.parse(body || '{}');
          const out = await require('./ocr.cjs').readUpload(String(name || ''), Buffer.from(String(data || ''), 'base64'), {ai: aiLeft() > 0});
          if (/^AI/.test(out.method || '')) aiDay.n++;
          sendJson(res, 200, out);
        } catch (e) { sendJson(res, ...aiError(e)); }
      });
      return;
    }
    // 단지 위치와 주변: /map/<공고 번호 또는 임대 id>
    const mapPath = url.pathname.match(/^\/map\/([A-Za-z0-9_-]{1,40})\/?$/);
    if (mapPath && req.method === 'GET') {
      const html = require('./map_page.cjs').render(mapPath[1]);
      if (!html) { res.writeHead(404, {'content-type': 'text/plain; charset=utf-8'}); res.end('단지를 찾지 못했습니다.'); return; }
      res.writeHead(200, {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache'}); res.end(html); return;
    }
    // 휴대폰 캘린더에 넣는 일정 파일: /ics/<공고 번호 또는 임대 id>.ics
    const icsPath = url.pathname.match(/^\/ics\/([A-Za-z0-9_-]{1,40})\.ics$/);
    if (icsPath && req.method === 'GET') {
      const c = T.calendarOf(icsPath[1]);
      if (!c || !c.events.length) { res.writeHead(404, {'content-type': 'text/plain; charset=utf-8'}); res.end('일정을 찾지 못했습니다.'); return; }
      res.writeHead(200, {'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `inline; filename="cheongyak-${icsPath[1]}.ics"`, 'cache-control': 'no-cache'});
      res.end(T.calendarIcs(c)); return;
    }
    if (url.pathname.startsWith('/api/') && req.method === 'POST') {
      const name = url.pathname.slice(5);
      return readBody(req, res, async args => {
        try { const out = await callTool(name, args); res.writeHead(200, {'content-type': 'application/json'}); res.end(JSON.stringify(out)); }
        catch (e) { res.writeHead(400, {'content-type': 'application/json'}); res.end(JSON.stringify({error: e.message})); }
      });
    }
    let rel = url.pathname; try { rel = decodeURIComponent(rel); } catch { /* 잘못된 주소는 그대로 */ }
    const file = path.normalize(path.join(WEB, rel === '/' ? 'index.html' : rel));
    if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('없음'); return; }
    res.writeHead(200, {'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache'});
    fs.createReadStream(file).pipe(res);
  });
  server.listen(port, host, () => process.stderr.write(`청약 미리점검 http://${host}:${port}/  (MCP /mcp)\n`));
  return server;
}

if (require.main === module) {
  const i = process.argv.indexOf('--http');
  if (i > -1) serveHttp(Number(process.argv[i + 1] || 8791)); else serveStdio();
}

module.exports = {respond, callTool, tools, serveHttp};
