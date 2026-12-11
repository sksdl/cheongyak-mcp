'use strict';
// 웹 화면의 AI 상담: Azure OpenAI 모델이 묻고, 도구(MCP와 같은 11개 + 화면 정보 고치기)를 골라 부르고, 결과로 답한다.
// 자격·가점·가능성 숫자는 도구가 정한다. 모델은 도구 결과에 없는 숫자를 만들지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const {aiConfig} = require('./ocr.cjs');

const GUIDE = fs.readFileSync(path.join(__dirname, '지침.md'), 'utf8');
const E = require('./engine.cjs');
// update_profile이 쓰는 칸 이름과 뜻. 모델이 '가구원 수'를 엉뚱한 칸에 넣지 않게 하나하나 적는다.
const FIELDS = `칸 이름은 아래만 쓴다.
- birth 생년월일 / married 혼인신고를 했으면 true / marriage_date 혼인신고일 / householder 세대주면 true
- residence {sido 시·도 짧은 이름(서울, 경기, 인천, 부산 등), sigungu 시·군·구(마포구, 수원시, 성남시 분당구처럼), since 지금 주소 전입일}
- homes_owned 세대원 모두가 가진 집 수(없으면 0) / homeless_since 집을 팔아 무주택이 된 날(처음부터 없으면 null) / ever_owned 세대원 누구든 집을 가진 적이 있으면 true
- account {open_date 청약통장 가입일, payments 납입 인정 횟수, recognized_amount 납입 인정 금액(원)} / spouse_account_open 배우자 청약통장 가입일
- dependents [{relation 배우자|자녀|태아|부|모|배우자의 부|배우자의 모|조부|조모, birth, same_registry_since 같은 등본에 오른 날, homeless, married, lives_together}] 본인은 넣지 않고 배우자는 {relation:'배우자'} 한 줄. 고칠 때는 기존 가족까지 합친 전체 목록을 넘긴다.
- wins [{date 당첨일, who 누구, regulated 규제지역이었으면 true}] 세대원의 지난 당첨
- household_applicants 이번에 같은 세대에서 청약을 넣는 사람 수(부부가 둘 다 넣으면 2). 가족 수가 아니다.
- income_monthly 세대 월평균 소득(원, 세전, 부부 합산) / dual_income 맞벌이면 true / real_estate 세대 부동산 자산(원) / car_value 자동차 가액(원) / tax_years 본인이 소득세를 낸 햇수
- student 본인이 대학생·대학원생이면 true(입학·복학 예정 포함) / housing_benefit 세대가 주거급여 수급자면 true. 행복주택 대학생·주거급여 몫에 쓴다
- claimed_score 사용자가 스스로 계산한 가점 / prefs {regions [시·도], sizes [le60|le85|gt85], max_price 최대 분양가(원)}
날짜는 YYYY-MM-DD, 일을 모르면 01. 금액은 원 단위 숫자(650만 원이면 6500000).`;
const LABEL = {snapshot_info: '자료 기준일', check_profile: '빠진 정보 확인', read_document: '서류 글 읽기', calc_score: '가점 계산', rank_options: '넣을 단지 순위', find_listings: '공고 찾기', estimate_chance: '단지별 가능성', check_risks: '부적격 점검', plan_schedule: '일정·서류', find_rentals: '임대 공고', get_example: '예시', update_profile: '내 정보 고치기'};

function post(cfg, body) {
  const data = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = https.request(`${cfg.base}chat/completions`, {method: 'POST', timeout: 90000, headers: {'content-type': 'application/json', 'api-key': cfg.key, 'content-length': Buffer.byteLength(data)}}, res => {
      let b = ''; res.on('data', c => { b += c; }); res.on('end', () => {
        try { const j = JSON.parse(b); if (res.statusCode >= 300) return reject(new Error(`AI ${res.statusCode}: ${j.error?.message || b.slice(0, 160)}`)); resolve(j); }
        catch { reject(new Error(`AI 응답 해석 실패 ${res.statusCode}`)); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('AI 시간 초과')));
    req.on('error', reject);
    req.end(data);
  });
}

// 대화에서 받은 날짜를 YYYY-MM-DD로 맞춘다(일을 모르면 1일). '2019-05'를 엔진이 잘못 읽지 않게.
const pad2 = n => String(n).padStart(2, '0');
function normDates(x) {
  if (typeof x === 'string') {
    let m = x.trim().match(/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]?\s*(?:(\d{1,2})\s*일?)?\.?$/);
    if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${pad2(m[2])}-${pad2(m[3] || 1)}`;
    return x;
  }
  if (Array.isArray(x)) return x.map(normDates);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, normDates(v)]));
  return x;
}
function mergeProfile(base = {}, pt = {}, fromUser = false) {
  const p = {...base};
  for (const [k, v] of Object.entries(normDates(pt || {}))) {
    if (v == null) continue;
    if ((k === 'residence' || k === 'account' || k === 'prefs') && typeof v === 'object' && !Array.isArray(v)) p[k] = {...(p[k] || {}), ...v};
    else p[k] = v;
  }
  if (p.residence?.sido) p.residence = {...p.residence, sido: E.normSido(p.residence.sido)};
  if (p.marriage_date && p.married == null) p.married = true;
  // 혼인했다고 들었는데 가족 목록에 배우자가 없으면 넣는다(배우자는 등본이 달라도 부양가족으로 센다)
  if (fromUser && (pt?.married === true || pt?.marriage_date) && p.married !== false && !(p.dependents || []).some(d => d.relation === '배우자')) p.dependents = [{relation: '배우자'}, ...(p.dependents || [])];
  return p;
}
// 도구 결과는 길어서 모델에 넘길 때 줄인다(숫자와 이름은 남기고 긴 배열은 앞부분만)
function compact(x, depth = 0) {
  if (Array.isArray(x)) return x.slice(0, depth === 0 ? 10 : 6).map(v => compact(v, depth + 1));
  if (x && typeof x === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(x)) {
      if (['examples', 'sample', 'members', 'privacy', 'method', 'raw', 'url', 'others'].includes(k) && depth > 0) continue;
      o[k] = compact(v, depth + 1);
    }
    return o;
  }
  return x;
}

// 자주 쓰는 도구 결과는 모델이 숫자를 섞지 않게 한 줄씩 정리해서 넘긴다
const py = a => a ? `전용 ${Math.round(a * 10) / 10}㎡(${(a / 3.3058).toFixed(1)}평)` : '';
const eok = m => m ? `${(m / 10000).toFixed(2)}억 원` : '분양가 미상';
const lab = l => { const t = String(l || ''); return t.split('(')[0] + (/공공분양/.test(t) ? ', 공공분양 추첨분 기준' : ''); };
const mk = m => m ? ` | ㎡당 분양가가 주변 실거래보다 ${Math.abs(m.diff_pct)}% ${m.diff_pct < 0 ? '낮음' : '높음'}` : '';
function brief(name, out) {
  if (!out || out.error) return null;
  if (name === 'rank_options') {
    const lines = out.options.map((o, i) => { const b = o.best; const l = o.listing;
      return `${i + 1}. ${l.name} | ${l.sido} ${l.sigungu} | ${l.status === 'open' ? '접수 중' : l.status === 'closed' ? '접수 끝' : '접수 예정'} | 1순위 해당지역 접수 ${l.schedule.rank1_local[0] || '-'} | 주택형 ${b.house_ty} ${py(b.area)} | ${eok(b.price_manwon)} | ${b.reside} ${b.rank}순위 | 가능성 ${b.chance == null ? '-' : b.chance + '%'}(${lab(b.chance_label)})${b.chance_basis ? ` | 근거: ${b.chance_basis}` : ''}${mk(b.market)}${b.reasons.length ? ` | 막힌 이유: ${b.reasons.join(', ')}` : ''}${b.special?.filter(x => x.ok).length ? ` | 특별공급 가능: ${b.special.filter(x => x.ok).map(x => x.type + (x.chance != null ? ` ${x.chance}%` : '')).join(', ')}` : ''}`; });
    const r = (out.rentals || []).slice(0, 5).map(x => `- ${x.source} ${x.type} | ${x.title} | ${x.eligible === true ? '대상' : x.eligible === null ? '확인 필요' : '대상 아님'}${x.pick ? ` | 넣을 주택형 ${x.pick}${x.deposit != null ? ` 보증금 ${Math.round(x.deposit / 1e4)}만 월 ${Math.round((x.rent || 0) / 1e4)}만` : ''}` : ''}${x.apply_begin ? ` | 접수 ${x.apply_begin}~${x.close_date}` : ''}${x.compare ? ` | 지난 경쟁률 ${x.compare.rate_median}:1, 가능성 ${x.compare.chance}%` : ''}`);
    return `기준일 ${out.as_of} · 내 가점 ${out.my_score}점(${out.score_parts.map(x => `${x.item} ${x.points}`).join(', ')}) · 넣을 수 있는 분양 ${out.count}곳\n${lines.join('\n')}${out.stats?.score ? `\n지역 가점제 당첨자 중위 ${out.stats.score.median_of_median}점(청약홈 월별 통계 ${out.stats.score.months}개월치)` : ''}${out.stats?.age?.group ? ` · ${out.stats.age.group} 당첨 비중 ${out.stats.age.win_share}%` : ''}${r.length ? `\n임대 공고:\n${r.join('\n')}` : ''}`;
  }
  if (name === 'estimate_chance') {
    return `${out.listing.name} (${out.listing.sido} ${out.listing.sigungu}, ${out.listing.regulation}) · 내 가점 ${out.my_score}점\n${out.types.map(t => `- ${t.house_ty} ${py(t.area)} | ${eok(t.price_manwon)} | 일반 ${t.units}세대 | ${t.reside} ${t.rank}순위 ${t.score_type ? '가점제' : ''}${t.lottery ? '·추첨제' : ''} | 가능성 ${t.chance == null ? '-' : t.chance + '%'}(${lab(t.chance_label)})${t.chance_basis ? ` | 근거: ${t.chance_basis}` : ''}${t.compare.low_median != null ? ` | 비슷한 단지 최저 당첨가점 중앙값 ${t.compare.low_median}점` : ''}${mk(t.market)}`).join('\n')}`;
  }
  return null;
}

const slimProfile = s => s?.properties?.profile ? {...s, properties: {...s.properties, profile: {type: 'object', description: '비워 둔다. 서버가 화면의 내 정보를 넣는다.'}}, required: (s.required || []).filter(x => x !== 'profile')} : s;

async function chat({messages = [], profile = {}, as_of = null, tools, callTool}) {
  const cfg = aiConfig();
  if (!cfg) throw new Error('AI 키가 아직 없습니다.');
  let current = normDates({...profile});
  const fnTools = [
    // 웹 상담에서는 서버가 화면 정보를 profile로 넣으므로 MCP용 긴 칸 설명은 빼고 넘긴다(토큰 절약)
    ...tools.map(t => ({type: 'function', function: {name: t.name, description: t.description, parameters: slimProfile(t.inputSchema)}})),
    {type: 'function', function: {name: 'update_profile', description: `사용자가 대화에서 알려 준 정보로 화면의 내 정보를 고친다. 바뀐 칸만 patch로 넘긴다.\n${FIELDS}`, parameters: {type: 'object', properties: {patch: {type: 'object', description: 'profile과 같은 모양의 바뀐 칸'}}, required: ['patch']}}}
  ];
  const info = require('./tools.cjs').snapshotInfo();
  const today = as_of || info.today;
  const system = `${GUIDE}

## 이 화면에서
- 여기는 aii.ai.kr/cheongyak 웹 화면의 AI 상담이다. 사용자가 화면에 넣어 둔 정보(profile)는 아래와 같다. 도구를 부를 때 profile을 다시 적지 않아도 서버가 이 정보를 넣는다. 사용자가 새 정보를 말하면 먼저 update_profile로 고친 뒤 도구를 부른다.
- 오늘은 ${today}이고, 청약홈 자료는 ${info.data_date}에 받았다. 사용자가 '작년', '올해', '3년 전'이라고 하면 오늘을 기준으로 날짜를 바꾼다. 접수가 끝난 단지는 넣으라고 하지 않는다.
- 화면 정보: ${JSON.stringify(current)}
- 답은 존댓말(해요체)로 짧고 쉽게. 표 대신 짧은 목록. 단지를 알려 줄 때는 3~5곳만, 한 곳에 한 줄(단지 이름, 시·군·구, 전용 ㎡(평), 분양가, 가능성 %, 접수일)로 쓰고 하위 목록을 만들지 않는다. 가능성 뒤 괄호에 도구 결과의 근거를 '지난 주택형 24개 중 미달 16개'처럼 짧게 붙인다. 가능성은 지난 단지로 낸 참고 값이라고 한 번만 밝힌다. 끝에 더 볼 것을 한 줄로 권한다. 숫자, 면적, 평수, 분양가, 단지 이름은 도구 결과의 줄을 그대로 옮긴다. 여러 단지의 숫자를 섞지 않는다. 가능성은 %를 붙여 쓴다.
- 자격·가점·순위·가능성·특별공급·부적격·임대 대상 질문은 반드시 도구를 불러 그 결과로 답한다. 규칙을 일반론으로 설명하고 끝내지 않는다. 특별공급은 rank_options나 estimate_chance 결과의 특별공급 줄로 답하고, 빠진 정보(소득 등)가 있으면 그것만 묻는다.
- 빠진 정보가 있어도 지금 정보로 먼저 답한다(넣을 곳을 물으면 rank_options를 부른다). 빠진 정보는 답 끝에 결과를 바꿀 만한 것 1~2개만 묻는다.
- 주민등록번호, 통장 비밀번호, 인증서는 묻지 않는다. 서류는 화면의 '서류로 채우기'에 올리라고 안내한다.`;
  const msgs = [{role: 'system', content: system}, ...messages.slice(-16).map(m => ({role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 2000)}))];
  const steps = [];
  let usage = 0;
  for (let round = 0; round < 6; round++) {
    const j = await post(cfg, {model: cfg.model, messages: msgs, tools: fnTools, tool_choice: 'auto', max_completion_tokens: 1800});
    usage += j.usage?.total_tokens || 0;
    const m = j.choices?.[0]?.message || {};
    if (!m.tool_calls?.length) return {reply: m.content || '', steps, profile: current, usage};
    msgs.push({role: 'assistant', content: m.content || null, tool_calls: m.tool_calls});
    for (const tc of m.tool_calls) {
      let args = {};
      try { args = JSON.parse(tc.function.arguments || '{}'); } catch { /* 빈 값 */ }
      let out;
      try {
        if (tc.function.name === 'update_profile') { current = mergeProfile(current, args.patch, true); out = {ok: true, profile: current}; }
        else {
          const props = tools.find(t => t.name === tc.function.name)?.inputSchema?.properties || {};
          if ('profile' in props) args.profile = mergeProfile(current, args.profile);
          if (as_of && 'as_of' in props && !args.as_of) args.as_of = as_of;
          out = await callTool(tc.function.name, args);
        }
      } catch (e) { out = {error: e.message}; }
      steps.push({tool: tc.function.name, label: LABEL[tc.function.name] || tc.function.name, ok: !out?.error});
      const b = brief(tc.function.name, out);
      msgs.push({role: 'tool', tool_call_id: tc.id, content: b || JSON.stringify(compact(out)).slice(0, 14000)});
    }
  }
  return {reply: '도구를 여러 번 불렀지만 답을 마무리하지 못했습니다. 질문을 조금 좁혀 다시 물어봐 주세요.', steps, profile: current, usage};
}

module.exports = {chat, LABEL, mergeProfile, normDates};
