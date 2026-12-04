// 관리자 API 공용 기능 — 로그인 확인, GitHub에 파일 저장/읽기
// 비밀값은 Vercel 환경변수에만 둠: ADMIN_PASSWORD(관리자 비밀번호), GITHUB_TOKEN(저장소 쓰기 권한 토큰)
// 저장 대상 저장소·브랜치는 Vercel이 자동으로 넣어주는 값(VERCEL_GIT_*)을 사용 → 미리보기 배포는 그 브랜치에, 실제 사이트는 main에 저장
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const LOCAL = process.env.ADMIN_LOCAL === "1"; // 내 컴퓨터 테스트용(파일에 바로 저장)
const ROOT = path.join(__dirname, "..");
const OWNER = process.env.VERCEL_GIT_REPO_OWNER || process.env.GITHUB_OWNER || "kgh915";
const REPO = process.env.VERCEL_GIT_REPO_SLUG || process.env.GITHUB_REPO || "portfolio";
const BRANCH = process.env.GITHUB_BRANCH || process.env.VERCEL_GIT_COMMIT_REF || "main";
const SESSION_HOURS = 12;

function secret() {
  const p = process.env.ADMIN_PASSWORD || "";
  const t = process.env.GITHUB_TOKEN || "";
  return crypto.createHash("sha256").update("portfolio-admin|" + p + "|" + t).digest();
}
function sign(v) { return crypto.createHmac("sha256", secret()).update(v).digest("hex"); }
function makeSession() {
  const exp = String(Date.now() + SESSION_HOURS * 3600e3);
  return exp + "." + sign(exp);
}
function readCookie(req, name) {
  const m = (req.headers.cookie || "").split(/;\s*/).find(c => c.startsWith(name + "="));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : "";
}
function isAuthed(req) {
  const v = readCookie(req, "adm"); const [exp, sig] = v.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
function setSession(res, value, maxAge) {
  const secure = LOCAL ? "" : "; Secure";
  res.setHeader("Set-Cookie", `adm=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
}
function passwordOk(input) {
  const want = process.env.ADMIN_PASSWORD || "";
  if (!want) return false;
  const a = crypto.createHash("sha256").update(String(input || "")).digest();
  const b = crypto.createHash("sha256").update(want).digest();
  return crypto.timingSafeEqual(a, b);
}
function send(res, code, obj) {
  res.statusCode = code; res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(obj));
}
function requireAuth(req, res) {
  if (isAuthed(req)) return true;
  send(res, 401, { error: "로그인이 필요해요." }); return false;
}

// ── GitHub ─────────────────────────────────────────
// 토큰 상태: GitHub이 답할 때 만료일을 함께 알려 준다(만료 없음이면 알려 주지 않음). 주간 메일의 토큰 알림에 쓴다
const token = { exp: "", bad: false };
// 만료일("2027-12-01 00:00:00 UTC")을 한국 날짜와 남은 날수로. 만료 없음이면 null
function tokenLeft() {
  const m = /^(\S+) (\S+) (UTC|([+-]\d\d):?(\d\d))$/.exec(token.exp); if (!m) return null;
  const at = new Date(m[1] + "T" + m[2] + (m[3] === "UTC" ? "Z" : m[4] + ":" + m[5]));
  return isNaN(at) ? null : { left: Math.floor((at - Date.now()) / 864e5), day: at.toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" }) };
}
async function gh(pathname, opts = {}) {
  const r = await fetch("https://api.github.com/repos/" + OWNER + "/" + REPO + pathname, {
    ...opts,
    headers: { Authorization: "Bearer " + process.env.GITHUB_TOKEN, Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "portfolio-admin", ...(opts.headers || {}) },
  });
  token.bad = r.status === 401; if (!token.bad) token.exp = r.headers.get("github-authentication-token-expiration") || "";
  if (token.bad) throw new Error("GitHub 토큰이 만료되었거나 맞지 않아요. 토큰을 새로 바꿔 주세요.");
  if (!r.ok) { const t = await r.text(); throw new Error("GitHub " + r.status + ": " + t.slice(0, 200)); }
  if (opts.raw) return r.text();  // 파일 내용 그대로(글자)로 받기
  return r.headers.get("content-type")?.includes("json") ? r.json() : r.text();
}
// 브랜치 최신 버전 — 캐시된 옛 값을 받지 않도록 매번 다른 주소로 요청
async function headSha() { return (await gh("/git/ref/heads/" + encodeURIComponent(BRANCH) + "?t=" + Date.now(), { headers: { "Cache-Control": "no-cache" } })).object.sha; }
// 관리자 화면이 고치는 데이터 파일 — 이 파일들이 그사이 바뀌었을 때만 '충돌'로 봄
const DATA_FILES = ["data/site.json", "assets/detail/details.json"];
async function readFile(p, ref) {
  if (LOCAL) return fs.readFileSync(path.join(ROOT, p), "utf8");
  return gh("/contents/" + p + "?ref=" + ref, { raw: true, headers: { Accept: "application/vnd.github.raw+json" } });
}
// 관리자 화면이 올리거나 지울 수 있는 파일: assets/ 아래 jpg·png만 (상위 폴더로 나가는 경로 금지)
function assetPathOk(p) {
  return typeof p === "string" && p.length < 120 && /^assets\/[A-Za-z0-9_\-]+(\/[A-Za-z0-9_\-]+)*\.(jpg|png|webp)$/.test(p) && !p.includes("..") && !p.startsWith("assets/_orig_big");
}
// 이미지 1장을 GitHub에 blob으로만 올려 두고 sha를 돌려줌(커밋은 저장할 때). 내 컴퓨터 시험에서는 파일을 바로 씀.
async function uploadBlob(p, base64) {
  if (LOCAL) {
    const full = path.join(ROOT, p); fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.from(base64, "base64")); return "local";
  }
  return (await gh("/git/blobs", { method: "POST", body: JSON.stringify({ content: base64, encoding: "base64" }) })).sha;
}
async function repoSizeMB() {
  if (LOCAL) return null;
  try { return Math.round((await gh("")).size / 1024); } catch { return null; }
}
// files: [{path, content (utf8 text) | base64 | sha(미리 올린 blob) | remove:true}] 를 한 번의 커밋으로 저장
async function commitFiles(files, message, expectSha) {
  if (LOCAL) {
    for (const f of files) {
      const full = path.join(ROOT, f.path);
      if (f.remove) { fs.rmSync(full, { force: true }); continue; }
      if (f.sha) continue;  // 올릴 때 이미 파일로 씀
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, f.base64 ? Buffer.from(f.base64, "base64") : f.content);
    }
    require("child_process").execSync("python3 build.py", { cwd: ROOT });
    return "local";
  }
  // 파일 조각(blob)은 한 번만 만들어 두고, 커밋은 최신 버전 위에 올림
  const entries = [];
  for (const f of files) {
    if (f.remove) { entries.push({ path: f.path, mode: "100644", type: "blob", sha: null }); continue; }
    if (f.sha) { entries.push({ path: f.path, mode: "100644", type: "blob", sha: f.sha }); continue; }
    const blob = await gh("/git/blobs", { method: "POST", body: JSON.stringify(
      f.base64 ? { content: f.base64, encoding: "base64" } : { content: f.content, encoding: "utf-8" }) });
    entries.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
  }
  // 그사이 다른 저장(예: Claude의 작업 기록 커밋)이 있어도, 관리자 데이터 파일이 안 바뀌었으면 그대로 그 위에 저장.
  // 데이터 파일이 바뀌었을 때만 '충돌' 안내. 저장 순간 최신 버전이 또 바뀌면(422) 최대 3번 다시 시도.
  for (let attempt = 1; ; attempt++) {
    const head = await headSha();
    if (expectSha && head !== expectSha) {
      let touched = true;
      try {
        const cmp = await gh("/compare/" + expectSha + "..." + head);
        touched = cmp.status !== "ahead" || (cmp.files || []).some(x => DATA_FILES.includes(x.filename)) || (cmp.files || []).length >= 300;
      } catch (e) { touched = true; }
      if (touched) { const e = new Error("다른 곳에서 먼저 저장된 내용이 있어요. 새로고침한 뒤 다시 수정해 주세요."); e.conflict = true; throw e; }
    }
    const baseTree = (await gh("/git/commits/" + head)).tree.sha;
    const t = await gh("/git/trees", { method: "POST", body: JSON.stringify({ base_tree: baseTree, tree: entries }) });
    const c = await gh("/git/commits", { method: "POST", body: JSON.stringify({ message, tree: t.sha, parents: [head] }) });
    try {
      await gh("/git/refs/heads/" + encodeURIComponent(BRANCH), { method: "PATCH", body: JSON.stringify({ sha: c.sha }) });
      return c.sha;
    } catch (e) {
      if (attempt >= 3 || !/GitHub 422/.test(e.message)) throw e;
      await new Promise(r => setTimeout(r, 800 * attempt));
    }
  }
}
async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
// ── 통계 저장소(Upstash Redis, Vercel에서 연결하면 값이 자동으로 들어옴) ─────────
// 내 컴퓨터 시험에서는 임시 파일에 저장
const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
const kvReady = () => LOCAL || !!(KV_URL && KV_TOKEN);
const LOCAL_KV = path.join(require("os").tmpdir(), "portfolio-stats-local.json");
// cmds: [["HINCRBY", key, field, 1], ["HGETALL", key], ["EXPIRE", key, sec]] → 결과 배열
async function kv(cmds) {
  if (LOCAL) {
    let db = {}; try { db = JSON.parse(fs.readFileSync(LOCAL_KV, "utf8")); } catch {}
    const out = cmds.map(([c, k, f, n]) => {
      c = c.toUpperCase();
      if (c === "HINCRBY") { db[k] = db[k] || {}; db[k][f] = (db[k][f] || 0) + Number(n); return db[k][f]; }
      if (c === "HGETALL") return Object.entries(db[k] || {}).flat().map(String);
      if (c === "HSETNX") { db[k] = db[k] || {}; if (f in db[k]) return 0; db[k][f] = n; return 1; }
      return 1;
    });
    fs.writeFileSync(LOCAL_KV, JSON.stringify(db)); return out;
  }
  const r = await fetch(KV_URL.replace(/\/$/, "") + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + KV_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify(cmds) });
  if (!r.ok) throw new Error("통계 저장소 " + r.status);
  return (await r.json()).map(x => x.result);
}
// 한국 날짜(YYYY-MM-DD), offset일 전
function kstDay(offset = 0, from = Date.now()) { return new Date(from + 9 * 3600e3 - offset * 86400e3).toISOString().slice(0, 10); }
// 여러 날의 통계 읽기 → [{day, v, c:{키:수}, r:{사이트:수}, t:{키:그날 처음 누른 시각(ms)}, s:{섹션:본 수}, d:머문 초 합계, dn:잰 방문 수}]
async function readDays(n, from = Date.now()) {
  const days = Array.from({ length: n }, (_, i) => kstDay(n - 1 - i, from));
  const res = await kv(days.map(d => ["HGETALL", "st:" + d]));
  return days.map((day, i) => {
    const a = res[i] || [], o = { day, v: 0, c: {}, r: {}, t: {}, s: {}, d: 0, dn: 0 };
    for (let j = 0; j < a.length; j += 2) {
      const f = a[j], n = Number(a[j + 1]) || 0;
      if (f === "v") o.v = n; else if (f.startsWith("c:")) o.c[f.slice(2)] = n; else if (f.startsWith("r:")) o.r[f.slice(2)] = n; else if (f.startsWith("t:")) o.t[f.slice(2)] = n; else if (f.startsWith("s:")) o.s[f.slice(2)] = n; else if (f === "d") o.d = n; else if (f === "dn") o.dn = n;
    }
    return o;
  });
}
module.exports = { token, tokenLeft, kv, kvReady, kstDay, readDays, LOCAL, BRANCH, OWNER, REPO, isAuthed, makeSession, setSession, passwordOk, send, requireAuth,
  headSha, readFile, commitFiles, readBody, SESSION_HOURS, assetPathOk, uploadBlob, repoSizeMB };
