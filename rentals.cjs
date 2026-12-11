'use strict';
// LH·SH 임대(와 청약홈에 없는 분양) 모집공고를 모은다.
//   LH: 공공데이터포털 '한국토지주택공사_분양임대공고문 조회 서비스'(15058530). 활용신청 뒤 같은 계정 키로 호출.
//   SH: 공개 API가 없어 SH 누리집 '주택임대' 게시판 목록(robots.txt 허용 경로)을 읽는다. 목록 1~3쪽만, 요청 사이 1초 쉰다.
//   node rentals.cjs [--from 2026-09-01] [--out data/rentals.json]
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const {serviceKey} = require('./fetch.cjs');

function get(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {timeout: 30000, headers: {'user-agent': 'Mozilla/5.0 (cheongyak-check)', ...headers}}, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; });
      res.on('end', () => resolve({status: res.statusCode, body}));
    });
    req.on('timeout', () => req.destroy(new Error('시간 초과')));
    req.on('error', reject);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const unescape = s => String(s).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
const clean = s => unescape(String(s).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// 제목으로 임대 유형 가르기
const TYPES = [
  ['행복주택', /행복주택/], ['국민임대', /국민임대/], ['영구임대', /영구임대/], ['통합공공임대', /통합공공임대/],
  ['장기전세', /장기전세/], ['청년안심주택', /청년안심주택|역세권\s*청년/], ['장기안심주택', /장기안심주택/],
  ['매입임대(청년)', /청년.*매입임대|매입임대.*청년|청년형.*매입/], ['매입임대(신혼·신생아)', /(신혼|신생아).*매입임대|매입임대.*(신혼|신생아)/], ['매입임대', /매입임대/],
  ['전세임대', /전세임대/], ['재개발임대', /재개발임대/], ['사회주택', /사회주택/], ['의료안심주택', /의료안심주택/],
  ['신혼희망타운', /신혼희망타운/], ['공공분양', /공공분양|토지임대부\s*분양|뉴홈/], ['수요자맞춤형', /수요자맞춤형/], ['분양전환', /분양전환/]
];
const typeOf = t => (TYPES.find(([, re]) => re.test(t)) || ['기타'])[0];
const isRecruit = t => /모집|입주자\s*선정|공급\s*공고/.test(t) && !/당첨자|결과|서류제출|심사결과|재계약|계약\s*안내|일정\s*변경|발표|면접/.test(t);

async function sh(pages = 3) {
  const out = [];
  for (let page = 1; page <= pages; page++) {
    const url = `https://www.i-sh.co.kr/main/lay2/program/S1T294C297/www/brd/m_247/list.do?multi_itm_seq=2&page=${page}`;
    const r = await get(url);
    if (r.status !== 200) throw new Error(`SH 목록 ${r.status}`);
    for (const row of r.body.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || []) {
      const seq = row.match(/getDetailView\('(\d+)'\)/);
      if (!seq) continue;
      const cells = (row.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map(clean);
      const title = clean((row.match(/<a[^>]*getDetailView[^>]*>([\s\S]*?)<\/a>/) || [])[1] || '').replace(/^NEW\s*/, '');
      const date = cells.find(c => /^\d{4}-\d{2}-\d{2}$/.test(c));
      if (!title || !date || !isRecruit(title)) continue;
      out.push({source: 'SH', id: `SH-${seq[1]}`, kind: /분양/.test(title) && !/임대/.test(title) ? '분양' : '임대', type: typeOf(title), title, region: '서울', dept: cells[2] || null, notice_date: date, close_date: null, status: null, url: `https://www.i-sh.co.kr/main/lay2/program/S1T294C297/www/brd/m_247/view.do?seq=${seq[1]}`});
    }
    await sleep(1000);
  }
  return out;
}

const SIDO_MAP = [['서울', /^서울/], ['부산', /^부산/], ['대구', /^대구/], ['인천', /^인천/], ['광주', /^광주/], ['대전', /^대전/], ['울산', /^울산/], ['세종', /^세종/], ['경기', /^경기/], ['강원', /^강원/], ['충북', /^충청북|^충북/], ['충남', /^충청남|^충남/], ['전북', /^전라북|^전북/], ['전남', /^전라남|^전남/], ['경북', /^경상북|^경북/], ['경남', /^경상남|^경남/], ['제주', /^제주/], ['전국', /^전국/]];
const sidoShort = n => { const t = String(n || '').trim(); const m = SIDO_MAP.find(([, re]) => re.test(t)); return m ? m[0] : t.slice(0, 2) || null; };
const NOT_HOME = /어린이집|상가|토지|점포|공장|근린/;
const LH_TYPES = {'05': '분양주택', '06': '임대주택', '13': '주거복지', '39': '신혼희망타운'};
async function lh(from, to) {
  const key = serviceKey();
  const out = [];
  for (const upp of Object.keys(LH_TYPES)) {
    for (let page = 1; page <= 20; page++) {
      const qs = new URLSearchParams({serviceKey: key, PG_SZ: '100', PAGE: String(page), UPP_AIS_TP_CD: upp, PAN_NT_ST_DT: from.replace(/-/g, '.'), CLSG_DT: to.replace(/-/g, '.')});
      const r = await get(`https://apis.data.go.kr/B552555/lhLeaseNoticeInfo1/lhLeaseNoticeInfo1?${qs}`);
      let j;
      try { j = JSON.parse(r.body); } catch { throw new Error(`LH 응답 해석 실패 ${r.status}: ${r.body.slice(0, 160)}`); }
      // 응답은 [{dsSch:[...]}, {dsList:[...]}] 꼴
      const list = (Array.isArray(j) ? j.flatMap(x => x.dsList || []) : j.dsList || j.response?.body?.items || []) || [];
      for (const x of list) {
        const t = x.PAN_NM || '';
        if (NOT_HOME.test(`${x.AIS_TP_CD_NM} ${t}`)) continue;
        out.push({
          source: 'LH', id: `LH-${x.PAN_ID}`, kind: upp === '06' || upp === '13' ? '임대' : '분양', type: x.AIS_TP_CD_NM || typeOf(t), title: t,
          region: sidoShort(x.CNP_CD_NM),
          notice_date: (x.PAN_NT_ST_DT || x.PAN_DT || '').replace(/\./g, '-') || null, close_date: (x.CLSG_DT || '').replace(/\./g, '-') || null,
          status: x.PAN_SS || null, url: x.DTL_URL || null,
          raw: {PAN_ID: x.PAN_ID, SPL_INF_TP_CD: x.SPL_INF_TP_CD, CCR_CNNT_SYS_DS_CD: x.CCR_CNNT_SYS_DS_CD, UPP_AIS_TP_CD: x.UPP_AIS_TP_CD || upp, AIS_TP_CD: x.AIS_TP_CD}
        });
      }
      if (list.length < 100) break;
      await sleep(300);
    }
  }
  return out;
}

// LH 건설임대 지난 결과(공급호수·신청자수·당첨 합격점수). 한 번에 시·도 하나, 최대 1년.
const CNP = ['서울특별시', '부산광역시', '대구광역시', '인천광역시', '광주광역시', '대전광역시', '울산광역시', '세종특별자치시', '경기도', '강원특별자치도', '충청북도', '충청남도', '전북특별자치도', '전라남도', '경상북도', '경상남도', '제주특별자치도', '전남광주통합특별시'];
async function lhResults(endYmd) {
  const key = serviceKey();
  const end = new Date(`${endYmd.slice(0, 4)}-${endYmd.slice(4, 6)}-${endYmd.slice(6, 8)}T00:00:00Z`);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - 364);
  const ymd = d => d.toISOString().slice(0, 10).replace(/-/g, '');
  const out = [];
  for (const cnp of CNP) {
    const qs = new URLSearchParams({serviceKey: key, CNP_NM: cnp, SRCH_BGNG_YMD: ymd(start), SRCH_END_YMD: ymd(end)});
    const r = await get(`https://apis.data.go.kr/B552555/lhCsrLsPwiPneScrInfo/getCsrLsPwiPneScrInfo?${qs}`);
    let j; try { j = JSON.parse(r.body); } catch { continue; }
    for (const x of (Array.isArray(j) ? j.flatMap(y => y.dsList || []) : [])) {
      const supply = Number(x.SPL_RMNO) || 0; const req = Number(x.RQPR_CNT) || 0;
      out.push({sido: sidoShort(x.CNP_NM || cnp), sigungu: x.SGG_NM || null, type: x.SPL_TP_NM || null, complex: x.SBD_LGO_NM || null, unit: x.LTST_NM || null, apply_type: x.RQS_TP_NM || null, notice: String(x.RCR_PAN_DT || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'), supply, applicants: req, rate: supply ? Math.round(req / supply * 100) / 100 : null, cutoff: (x.PWI_PNE_SCR_CTS || '').trim() || null, deposit: Number(x.GMY_STND_DESC) || null, rent: Number(x.RFE_STND_DESC) || null, pan_id: x.PAN_ID || null});
    }
    await sleep(300);
  }
  return {range: {from: ymd(start), to: ymd(end)}, rows: out};
}

async function main() {
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
  const from = arg('--from', '2026-09-01');
  const to = arg('--to', '2027-12-31');
  const outFile = path.resolve(__dirname, arg('--out', 'data/rentals.json'));
  const errors = [];
  const shRows = await sh().catch(e => { errors.push(`SH: ${e.message}`); return []; });
  const lhRows = await lh(from, to).catch(e => { errors.push(`LH: ${e.message}`); return []; });
  const prev = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : null;
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
  const results = await lhResults(today).catch(e => { errors.push(`LH 결과: ${e.message}`); return prev?.lh_results || {rows: []}; });
  // 같은 제목이 다시 올라오면(재공고) 최신 것만 남긴다
  const seen = new Set();
  const items = [...lhRows, ...shRows].sort((a, b) => String(b.notice_date).localeCompare(String(a.notice_date))).filter(x => { const k = `${x.source}|${x.title.replace(/\s+/g, '')}`; if (seen.has(k)) return false; seen.add(k); return true; });
  // LH가 막혀 있으면 지난번 LH 자료를 남긴다
  if (!lhRows.length && prev) items.push(...prev.items.filter(x => x.source === 'LH'));
  const snap = {source: 'LH 분양임대공고문 조회 서비스(공공데이터포털), SH 누리집 주택임대 게시판 목록', fetched_at: new Date().toISOString().slice(0, 16).replace('T', ' '), as_of: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), range: {from, to}, errors, counts: {LH: items.filter(x => x.source === 'LH').length, SH: items.filter(x => x.source === 'SH').length, LH_results: results.rows.length}, items, lh_results: results};
  fs.writeFileSync(outFile, JSON.stringify(snap, null, 1));
  process.stderr.write(`저장 ${outFile} ${JSON.stringify(snap.counts)}${errors.length ? ' 오류: ' + errors.join(' / ') : ''}\n`);
}

if (require.main === module) main().catch(e => { process.stderr.write(`실패: ${e.message}\n`); process.exit(1); });
module.exports = {typeOf, isRecruit, sh, lh, lhResults};
