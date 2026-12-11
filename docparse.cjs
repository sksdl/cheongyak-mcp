'use strict';
// 서류 글(PDF 글자층이나 OCR 결과)에서 청약 판정에 필요한 값만 뽑는다.
// 주민등록번호는 앞 6자리와 성별 자리로 생년월일만 계산하고 버린다. 이름은 가려서만 돌려준다.
const pad = n => String(n).padStart(2, '0');
const norm = t => String(t || '').replace(/\r/g, '').replace(/[|｜]/g, ' ').replace(/[ \t]*\n[ \t]*/g, ' ').replace(/\s*\/\s*/g, ' / ').replace(/[ \t]+/g, ' ');
const maskName = n => n.length <= 1 ? n : n.length === 2 ? `${n[0]}*` : `${n[0]}${'*'.repeat(n.length - 2)}${n.at(-1)}`;
const kdate = s => { const m = String(s || '').match(/(\d{4})\s*[년.\-/]\s*(\d{1,2})\s*[월.\-/]\s*(\d{1,2})/); return m ? `${m[1]}-${pad(m[2])}-${pad(m[3])}` : null; };
function birthFromRrn(front, g) {
  const yy = Number(front.slice(0, 2)), mm = front.slice(2, 4), dd = front.slice(4, 6);
  const cent = ['1', '2', '5', '6'].includes(g) ? 1900 : ['3', '4', '7', '8'].includes(g) ? 2000 : ['9', '0'].includes(g) ? 1800 : null;
  if (!cent || Number(mm) < 1 || Number(mm) > 12 || Number(dd) < 1 || Number(dd) > 31) return null;
  return {birth: `${cent + yy}-${mm}-${dd}`, sex: ['1', '3', '5', '7', '9'].includes(g) ? '남' : '여'};
}
const SIDO = [['서울', /^서울/], ['부산', /^부산/], ['대구', /^대구/], ['인천', /^인천/], ['광주', /^광주/], ['대전', /^대전/], ['울산', /^울산/], ['세종', /^세종/], ['경기', /^경기/], ['강원', /^강원/], ['충북', /^충청북|^충북/], ['충남', /^충청남|^충남/], ['전북', /^전라북|^전북/], ['전남', /^전라남|^전남/], ['경북', /^경상북|^경북/], ['경남', /^경상남|^경남/], ['제주', /^제주/]];
function splitAddress(addr) {
  const p = String(addr || '').trim().split(/\s+/);
  const s = SIDO.find(([, re]) => re.test(p[0] || ''));
  if (!s) return null;
  let sigungu = p[1] || '';
  if (/시$/.test(sigungu) && /구$/.test(p[2] || '')) sigungu += ` ${p[2]}`;
  return {sido: s[0], sigungu};
}

function detect(t) {
  if (/주민등록표/.test(t) && /등\s*본/.test(t)) return '주민등록표 등본';
  if (/혼인\s*관계\s*[증중]\s*명\s*서|혼인\s*사항/.test(t)) return '혼인관계증명서';
  if (/가족\s*관계\s*[증중]\s*명\s*서/.test(t)) return '가족관계증명서';
  if (/청약|주택청약|순위\s*\(?\s*가입\s*\)?\s*확인서|가입\s*확인서/.test(t)) return '청약통장 확인서';
  return null;
}

// 세대주 기준 관계 → 신청자(세대주) 기준 부양가족 관계
const REL = [
  ['배우자의 부', /배우자의\s*부/], ['배우자의 모', /배우자의\s*모/], ['배우자', /배우자|처|남편/], ['본인', /본인/],
  ['자녀', /아들|딸|자/], ['부', /^부$|부친/], ['모', /^모$|모친/], ['배우자의 부', /시부|장인/], ['배우자의 모', /시모|장모/], ['조부', /조부/], ['조모', /조모/]
];
// OCR 잡음(한자 자리 영문, 괄호 빠짐, 별표 대신 기호)을 견디게: 이름과 주민번호 사이, 주민번호 뒤에 숫자 아닌 글자 몇 개를 허용
const REL_RE = /(배우자의\s*부|배우자의\s*모|배우자|본인|아들|딸|손자|손녀|조부|조모|시부|시모|장인|장모|며느리|사위|남편|형제|자매|동거인|처|부|모|자|형|제)\s*([가-힣]{2,4})(?:\s.{0,20}?|\s?)(\d{6})\s*-\s*([0-9])\S{0,10}\s*(\d{4}-\d{2}-\d{2})?(?:\s*\/\s*(\d{4}-\d{2}-\d{2}))?/g;

function parseDeungbon(t) {
  const out = {members: [], notes: []};
  const head = t.match(/세대주\s*성명\s*\(?\s*한자\s*\)?\s*([가-힣]{2,4})/);
  if (head) out.householder_name = maskName(head[1]);
  const since = t.match(/세대구성\s*사유\s*및\s*일자\s*\S*?\s*(\d{4}-\d{2}-\d{2})/);
  const addr = t.match(/현\s*주\s*소\s*:?\s*(.+?)(?=\s*번호\s|\s*세대주\s*관계|$)/);
  if (addr) { out.address = addr[1].replace(/\s*,\s*/g, ', ').trim(); out.residence = splitAddress(out.address); }
  for (const m of t.matchAll(REL_RE)) {
    const b = birthFromRrn(m[3], m[4]);
    const raw = m[1].replace(/\s+/g, ' ');
    const rel = (REL.find(([, re]) => re.test(raw)) || [null])[0];
    out.members.push({relation_on_doc: raw, relation: rel, name: maskName(m[2]), birth: b?.birth || null, sex: b?.sex || null, moved_in: m[5] || null, changed: m[6] || null});
  }
  const self = out.members.find(x => x.relation === '본인');
  const moveIn = self?.moved_in || since?.[1] || null;
  if (out.residence && moveIn) out.residence.since = moveIn;
  const patch = {};
  if (self?.birth) patch.birth = self.birth;
  if (self) patch.householder = true;
  if (out.residence) patch.residence = out.residence;
  const deps = [];
  for (const x of out.members) {
    if (!x.relation || x.relation === '본인') continue;
    if (x.relation === '자녀') deps.push({relation: '자녀', birth: x.birth, same_registry_since: x.moved_in});
    else if (x.relation === '배우자') deps.push({relation: '배우자'});
    else deps.push({relation: x.relation, birth: x.birth, same_registry_since: x.moved_in});
  }
  if (deps.length) patch.dependents = deps;
  if (out.members.some(x => x.relation === '배우자')) patch.married = true;
  const others = out.members.filter(x => !x.relation);
  if (others.length) out.notes.push(`부양가족으로 세지 않는 관계: ${others.map(x => x.relation_on_doc).join(', ')}`);
  if (out.members.some(x => ['부', '모', '배우자의 부', '배우자의 모'].includes(x.relation))) out.notes.push('부모가 집을 갖고 있는지와 실제로 같이 사는지는 서류에 없어 확인이 필요합니다.');
  if (!self) out.notes.push('등본에서 "본인" 줄을 찾지 못했습니다. 신청자가 세대원이면 세대주 기준 관계를 직접 고쳐 주세요.');
  return {...out, profile: patch};
}

// OCR이 숫자를 글자로 읽는 흔한 경우(O→0, S→5, I·l→1, B→8)를 되돌린다
const ocrNum = x => String(x).replace(/[Oo]/g, '0').replace(/[Ss]/g, '5').replace(/[Il|]/g, '1').replace(/B/g, '8');
function parseMarriage(t) {
  const patch = {};
  const loose = t.match(/신고\s*일자\s*\]?\s*:?\s*(\d{4})\s*년\s*([0-9OoSsIlB|]{1,2})\s*[월H]?\s*([0-9OoSsIlB|]{1,2})\s*일/);
  const m = t.match(/혼인[^]{0,40}?신고\s*일자\s*\]?\s*:?\s*(\d{4}\s*년\s*\d{1,2}\s*월\s*\d{1,2}\s*일|\d{4}[-.]\d{1,2}[-.]\d{1,2})/) || t.match(/혼인\s*신고일\s*:?\s*(\d{4}\s*년\s*\d{1,2}\s*월\s*\d{1,2}\s*일|\d{4}[-.]\d{1,2}[-.]\d{1,2})/);
  const divorced = /이혼/.test(t);
  if (m) { patch.marriage_date = kdate(m[1]); patch.married = !divorced; }
  else if (loose) {
    const mm = Number(ocrNum(loose[2])), dd = Number(ocrNum(loose[3]));
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) { patch.marriage_date = `${loose[1]}-${pad(mm)}-${pad(dd)}`; patch.married = !divorced; }
  }
  const self = t.match(/본인\s*[가-힣]{2,4}\s*(?:\([^)]{0,12}\)\s*)?(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (self) patch.birth = `${self[1]}-${pad(self[2])}-${pad(self[3])}`;
  return {profile: patch, notes: patch.marriage_date ? (divorced ? ['이혼 기록이 있어 혼인 상태를 직접 확인해 주세요.'] : []) : ['혼인신고일을 찾지 못했습니다. "상세" 증명서를 올리면 신고일자가 나옵니다.']};
}

function parseAccount(t) {
  const patch = {account: {}};
  const open = t.match(/(?:가입|신규|개설)\s*(?:일자|일)\s*:?\s*(\d{4}\s*[-.년/]\s*\d{1,2}\s*[-.월/]\s*\d{1,2})/);
  if (open) patch.account.open_date = kdate(open[1]);
  const cnt = t.match(/(?:납입\s*)?인정\s*(?:회차|횟수)\s*:?\s*([\d,]+)\s*회?/) || t.match(/납입\s*(?:회차|횟수)\s*:?\s*([\d,]+)/);
  if (cnt) patch.account.payments = Number(cnt[1].replace(/,/g, ''));
  const amt = t.match(/(?:납입\s*)?인정\s*금액\s*:?\s*([\d,.]+)\s*원/) || t.match(/(?:예치\s*금액|잔액)\s*:?\s*([\d,.]+)\s*원/);
  if (amt) patch.account.recognized_amount = Number(amt[1].replace(/[^\d]/g, ''));
  const birth = t.match(/생년월일\s*:?\s*(\d{4}\s*[-.년/]\s*\d{1,2}\s*[-.월/]\s*\d{1,2})/);
  if (birth) patch.birth = kdate(birth[1]);
  const rank = t.match(/([12])\s*순위/);
  return {profile: patch, rank_on_document: rank ? Number(rank[1]) : null, notes: Object.keys(patch.account).length ? [] : ['가입일·회차·금액을 찾지 못했습니다.']};
}

function parse(text) {
  const t = norm(text);
  const type = detect(t);
  let r;
  if (type === '주민등록표 등본') r = parseDeungbon(t);
  else if (type === '혼인관계증명서') r = parseMarriage(t);
  else if (type === '청약통장 확인서') r = parseAccount(t);
  else {
    // 종류를 모르면 셋 다 시도해 찾은 것만
    const a = parseAccount(t), m = parseMarriage(t), d = parseDeungbon(t);
    r = {profile: {...(d.members.length ? d.profile : {}), ...(m.profile.marriage_date ? m.profile : {}), ...(Object.keys(a.profile.account).length ? a.profile : {})}, notes: ['서류 종류를 알아보지 못해 찾을 수 있는 값만 읽었습니다.']};
  }
  return {doc_type: type || '알 수 없음', ...r, privacy: '주민등록번호 뒷자리와 이름은 저장하지 않습니다. 생년월일만 계산해 씁니다.'};
}

module.exports = {parse, norm, birthFromRrn, maskName};
