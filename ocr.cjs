'use strict';
// 올린 서류(PDF·사진)에서 글을 꺼낸다. 맥은 PDFKit·Vision(bin/docread), 리눅스 서버는 pdftotext·tesseract(kor) 순서.
// 파일은 임시 폴더에 잠깐 두었다가 바로 지운다. 원문 글은 돌려주지 않고 docparse로 뽑은 값만 돌려준다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {parse} = require('./docparse.cjs');

const BIN = path.join(__dirname, 'bin', 'docread');
function ensureBin() {
  if (process.platform !== 'darwin') return false;
  if (fs.existsSync(BIN)) return true;
  execFileSync('swiftc', ['-O', `${BIN}.swift`, '-o', BIN], {stdio: 'ignore', timeout: 120000});
  return fs.existsSync(BIN);
}
const has = cmd => { try { execFileSync('which', [cmd], {stdio: 'ignore'}); return true; } catch { return false; } };

// 서버(tesseract): 표 테두리 선이 글자 인식을 망쳐서, 키우고 흑백으로 바꾼 뒤 가로·세로 선을 지우고 읽는다
function tess(img) {
  let src = img;
  if (has('convert')) {
    const clean = `${img}.clean.png`;
    try {
      execFileSync('convert', [img, '-resize', '300%', '-colorspace', 'Gray', '-threshold', '60%', '-write', 'mpr:img', '+delete',
        'mpr:img', '-negate', '-morphology', 'Open', 'rectangle:120x1', '-write', 'mpr:h', '+delete',
        'mpr:img', '-negate', '-morphology', 'Open', 'rectangle:1x120', '-write', 'mpr:v', '+delete',
        'mpr:img', 'mpr:h', '-compose', 'plus', '-composite', 'mpr:v', '-compose', 'plus', '-composite', clean], {timeout: 120000});
      src = clean;
    } catch { /* 전처리가 안 되면 원본으로 */ }
  }
  const run = (f, psm) => execFileSync('tesseract', [f, '-', '-l', 'kor+eng', '--psm', psm], {encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'ignore']});
  const text = run(src, '6');
  // 선을 지운 그림에서 서류 종류를 못 알아보면 원본으로 한 번 더 읽어 합친다
  if (src !== img && !/주민등록표|혼인관계|가족관계|청약|순위|가입\s*확인/.test(text)) return `${text}\n${run(img, '3')}`;
  return text;
}

function extractText(file) {
  if (ensureBin()) {
    let raw;
    try { raw = execFileSync(BIN, [file], {encoding: 'utf8', timeout: 120000, maxBuffer: 20e6, stdio: ['ignore', 'pipe', 'pipe']}); }
    catch (e) { throw new Error(`서류 읽기 실패(종료 ${e.status ?? '-'}, 신호 ${e.signal ?? '-'}): ${String(e.stderr || e.stdout || '').split('\n').filter(Boolean).slice(-2).join(' ') || '오류 내용 없음'}`); }
    const out = JSON.parse(raw);
    if (out.error) throw new Error(out.error);
    return {method: out.method === 'pdf-text' ? 'PDF 글자' : 'OCR(사진·스캔)', pages: out.pages, text: out.text};
  }
  const isPdf = /\.pdf$/i.test(file);
  if (isPdf && has('pdftotext')) {
    const t = execFileSync('pdftotext', ['-layout', file, '-'], {encoding: 'utf8', timeout: 60000, maxBuffer: 20e6});
    if (t.trim().length >= 40) return {method: 'PDF 글자', text: t};
    if (has('pdftoppm') && has('tesseract')) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cy-pg-'));
      try {
        execFileSync('pdftoppm', ['-r', '200', '-png', '-l', '6', file, path.join(dir, 'p')], {timeout: 120000});
        const text = fs.readdirSync(dir).sort().map(f => tess(path.join(dir, f))).join('\n');
        return {method: 'OCR(사진·스캔)', text};
      } finally { fs.rmSync(dir, {recursive: true, force: true}); }
    }
  }
  if (!isPdf && has('tesseract')) return {method: 'OCR(사진·스캔)', text: tess(file)};
  throw new Error('이 서버에는 서류를 읽을 도구가 없습니다. 서류 글을 복사해 붙여 넣어 주세요.');
}

// ---------- AI 읽기 (Azure OpenAI 사진 입력 모델) ----------
// 키 파일(~/.config/contests/azure_cheongyak.env)이 있으면 사진·스캔 서류를 AI에게 글자만 옮겨 적게 하고,
// 값 뽑기는 docparse 규칙이 그대로 한다. AI가 없거나 실패하면 위 OCR로 돌아간다.
const https = require('node:https');
function aiConfig() {
  const env = {...process.env};
  const f = process.env.CHEONGYAK_AI_ENV || path.join(os.homedir(), '.config/contests/azure_cheongyak.env');
  try {
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
      if (m && !env[`CY_${m[1]}`]) env[`CY_${m[1]}`] = m[2].trim();
    }
  } catch { return null; }
  const base = env.CY_AZURE_OPENAI_BASE_URL, key = env.CY_AZURE_OPENAI_API_KEY, model = env.CY_AZURE_OPENAI_DEPLOYMENT;
  return base && key && model ? {base: base.replace(/\/?$/, '/'), key, model} : null;
}
const PROMPT = '한국 행정 서류(주민등록표 등본, 혼인관계증명서, 가족관계증명서, 청약통장 순위·가입확인서 등) 사진이다. 보이는 글자를 위에서 아래로 그대로 옮겨 적어라. 표는 한 행을 한 줄로 쓰고 칸 사이는 " | "로 나눈다. 날짜와 숫자는 보이는 그대로 쓴다. 주민등록번호는 앞 6자리와 뒤 첫 자리만 남기고 나머지는 *로 바꾼다(예: 870314-1******). 한자는 빼도 된다. 안 보이는 글자는 추측하지 말고 ?로 쓴다. 설명이나 머리말 없이 옮긴 글만 쓴다.';
function aiTranscribe(cfg, images) {
  const content = [{type: 'text', text: PROMPT}, ...images.map(b => ({type: 'image_url', image_url: {url: `data:image/png;base64,${b.toString('base64')}`, detail: 'high'}}))];
  const body = JSON.stringify({model: cfg.model, messages: [{role: 'user', content}], max_completion_tokens: 4000});
  return new Promise((resolve, reject) => {
    const req = https.request(`${cfg.base}chat/completions`, {method: 'POST', timeout: 90000, headers: {'content-type': 'application/json', 'api-key': cfg.key, 'content-length': Buffer.byteLength(body)}}, res => {
      let b = ''; res.on('data', c => { b += c; }); res.on('end', () => {
        try { const j = JSON.parse(b); if (res.statusCode >= 300) return reject(new Error(`AI ${res.statusCode}: ${j.error?.message || b.slice(0, 120)}`)); resolve(j.choices?.[0]?.message?.content || ''); }
        catch { reject(new Error(`AI 응답 해석 실패 ${res.statusCode}`)); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('AI 시간 초과')));
    req.on('error', reject);
    req.end(body);
  });
}
// 사진이나 글자층 없는 PDF를 AI에 보낼 PNG 묶음으로
function imagesFor(file, dir) {
  if (!/\.pdf$/i.test(file)) {
    if (/\.png$/i.test(file)) return [fs.readFileSync(file)];
    const png = path.join(dir, 'img.png');
    if (process.platform === 'darwin') execFileSync('sips', ['-s', 'format', 'png', file, '--out', png], {stdio: 'ignore', timeout: 60000});
    else if (has('convert')) execFileSync('convert', [file, png], {timeout: 60000});
    else return [fs.readFileSync(file)];
    return [fs.readFileSync(png)];
  }
  const out = path.join(dir, 'pages'); fs.mkdirSync(out);
  if (ensureBin()) execFileSync(BIN, ['--render', file, out], {timeout: 120000});
  else if (has('pdftoppm')) execFileSync('pdftoppm', ['-r', '150', '-png', '-l', '4', file, path.join(out, 'p')], {timeout: 120000});
  return fs.readdirSync(out).sort().slice(0, 4).map(f => fs.readFileSync(path.join(out, f)));
}
const fieldCount = r => JSON.stringify(r.profile || {}).split(':').length - 1;

// 파일 내용(Buffer)과 이름을 받아 뽑은 값만 돌려준다
async function readUpload(name, buf, opts = {}) {
  const ext = (String(name).match(/\.(pdf|png|jpe?g|heic|webp|tiff?|gif|bmp)$/i) || [])[1];
  if (!ext) throw new Error('PDF나 사진(PNG·JPG·HEIC) 파일만 읽을 수 있습니다.');
  if (buf.length > 12e6) throw new Error('파일이 12MB보다 큽니다.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cy-doc-'));
  const file = path.join(dir, `doc.${ext.toLowerCase()}`);
  try {
    fs.writeFileSync(file, buf, {mode: 0o600});
    let local = null, localErr = null;
    try { local = extractText(file); } catch (e) { localErr = e; }
    if (local && local.method === 'PDF 글자') return {file: name, method: local.method, pages: local.pages || null, ...parse(local.text)};
    const cfg = opts.ai === false ? null : aiConfig();
    if (cfg) {
      try {
        const text = await aiTranscribe(cfg, imagesFor(file, dir));
        const ai = {file: name, method: 'AI 읽기(사진·스캔)', ...parse(text)};
        const loc = local ? {file: name, method: local.method, ...parse(local.text)} : null;
        // AI가 더 많이 읽었거나 같으면 AI 결과, 아니면 로컬 OCR 결과
        return !loc || fieldCount(ai) >= fieldCount(loc) ? ai : loc;
      } catch (e) {
        if (!local) throw e;
        return {file: name, method: local.method, ...parse(local.text), notes: [/AI 40[13]/.test(e.message) ? 'AI가 잠시 쉬는 중이라 기본 OCR로 읽었습니다.' : 'AI 읽기가 실패해 기본 OCR로 읽었습니다.']};
      }
    }
    if (!local) throw localErr;
    return {file: name, method: local.method, pages: local.pages || null, ...parse(local.text)};
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
}

module.exports = {readUpload, extractText, aiConfig};
