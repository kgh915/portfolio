// 매주 월요일 아침 8시(한국) 지난주(월~일) 통계 요약 메일 — Vercel 크론이 부름(vercel.json).
// 관리자 화면 '시험 메일 보내기'로도 부를 수 있음(로그인 필요). 시험일 때는 토큰 알림도 항상 넣어 모양을 볼 수 있게 함.
// 토큰 만료가 37일 안으로 남았거나 토큰이 망가졌으면 메일 맨 위에 알림과 바꾸는 순서가 붙음(2호와 같은 방식).
// 필요한 비밀값(Vercel): RESEND_API_KEY(메일 보내기 열쇠), STATS_EMAIL(받을 주소 = Resend 가입 주소), CRON_SECRET(크론 확인용 아무 글자)
const L = require("./_lib");
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function namer(site, details) {
  const dp = Object.fromEntries(details.map(d => [d.id, d.title]));
  const prod = Object.fromEntries(site.products.map(p => [p.img, p.title]));
  const ai = Object.fromEntries(site.ai_works.map(w => [(w.still || "").replace(/-still.*$/, ""), w.title]));
  return k => {
    if (k === "mail") return "✉️ 이메일 클릭"; if (k === "tel") return "📞 전화번호 클릭"; if (k === "more") return "더보기 버튼";
    if (k.startsWith("link-")) return "제품 판매 페이지 이동: " + (prod[k.slice(5)] || k.slice(5));
    if (dp[k]) return "상세페이지 · " + dp[k];
    if (prod[k]) return "제품 · " + prod[k];
    const base = k.split("-")[0];
    if (/^pk\d+/.test(k)) return "패키지 · " + (site.package_notes[base]?.title || k);
    if (/^ed\d+/.test(k)) return "편집디자인 · " + k;
    if (/^ph\d+/.test(k)) return "사진 · " + k;
    if (ai[base]) return "AI 작업물 · " + ai[base];
    return k;
  };
}
const sum = (days, f) => days.reduce((a, d) => a + f(d), 0);
function merge(days, key) { const o = {}; for (const d of days) for (const [k, n] of Object.entries(d[key])) o[k] = (o[k] || 0) + n; return o; }
const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);

const WARN = 37; // 일주일에 한 번 보내므로, 늦어도 만료 30일 전에는 첫 알림이 가도록 37일부터
async function tokenNote(test) {
  let err = ""; if (!L.LOCAL) try { await L.headSha(); } catch (e) { err = e.message; }
  const x = L.tokenLeft(), bad = L.token.bad || !L.LOCAL && !process.env.GITHUB_TOKEN;
  if (err && !bad) return null; // GitHub이 잠깐 안 될 때는 알리지 않고 다음 주에 다시 본다
  if (!bad && !test && !(x && x.left <= WARN)) return null;
  const head = bad ? "토큰이 만료되었거나 맞지 않아요. 지금은 관리자에서 저장할 수 없어요." : x ? `토큰이 ${x.day}에 만료돼요(${x.left}일 남음).` : "토큰에 만료일이 없어요. 지금처럼 그대로 두면 돼요.";
  const a = (u, t) => `<a href="${u}" style="color:#C2410C;font-weight:700">${t}</a>`;
  return { urgent: bad || !!(x && x.left <= WARN), bad, x, html: `<div style="border:2px solid #C2410C;border-radius:12px;padding:16px 18px;margin:0 0 18px"><div style="font-size:16px;font-weight:800;color:#C2410C">🔑 포트폴리오 1호 ${esc(head)}</div>
<ol style="padding-left:20px;margin:10px 0;font-size:14px;line-height:1.7"><li>${a("https://github.com/settings/personal-access-tokens", "GitHub 토큰 목록")}에서 1호 토큰(kgh915/portfolio 저장소용)을 눌러요. 2호 토큰 portfolio2-admin은 누르지 마세요.</li><li>Regenerate token을 누르고 만료일을 1년 뒤로 정해요.</li><li>새로 나온 긴 글자를 복사해요.</li><li>${a("https://vercel.com/dashboard", "Vercel")}의 1호 프로젝트 → Settings → Environment Variables → GITHUB_TOKEN을 새 글자로 바꿔요.</li><li>Deployments 맨 위 배포의 ⋯ → Redeploy를 눌러요.</li></ol>
<div style="font-size:13px;color:#4F635F">만료되어도 사이트는 그대로 잘 보여요. 관리자에서 고치고 저장하는 것만 멈춰요. 토큰 글자는 메일이나 채팅에 적지 마세요.</div></div>` };
}

module.exports = async (req, res) => {
  const cronOk = process.env.CRON_SECRET && req.headers.authorization === "Bearer " + process.env.CRON_SECRET;
  if (!cronOk && !L.isAuthed(req)) return L.send(res, 401, { error: "권한이 없어요." });
  if (!process.env.RESEND_API_KEY || !process.env.STATS_EMAIL) return L.send(res, 400, { error: "메일 설정(RESEND_API_KEY, STATS_EMAIL)이 아직 없어요." });
  try {
    const t = await tokenNote(!cronOk); let body = "", v = 0, contact = 0;
    const row = (a, b) => `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(a)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right;font-weight:700">${b}</td></tr>`;
    const table = (title, rows) => `<h3 style="margin:22px 0 6px;font-size:15px;color:#159489">${title}</h3><table style="border-collapse:collapse;width:100%;font-size:14px">${rows || row("아직 없어요", "")}</table>`;
    if (!L.kvReady()) body = `<p>통계 저장소가 아직 연결되지 않았어요.</p>`;
    else try { // 통계를 못 읽어도(토큰이 망가져 작품 이름을 못 읽을 때 등) 토큰 알림은 보낸다
      const yesterday = Date.now() - 86400e3;
      const all = await L.readDays(14, yesterday), prev = all.slice(0, 7), week = all.slice(7);
      const ref = L.LOCAL ? "local" : L.BRANCH;
      const [site, details] = (await Promise.all([L.readFile("data/site.json", ref), L.readFile("assets/detail/details.json", ref)])).map(JSON.parse);
      const name = namer(site, details);
      v = sum(week, d => d.v); const pv = sum(prev, d => d.v), clicks = merge(week, "c"), refs = merge(week, "r");
      const diff = v - pv, diffTxt = pv ? (diff >= 0 ? `▲ ${diff}` : `▼ ${-diff}`) + " (지지난주 " + pv + ")" : "";
      contact = (clicks.mail || 0) + (clicks.tel || 0);
      const daily = week.map(d => row(d.day.slice(5).replace("-", "/") + " (" + "일월화수목금토"[new Date(d.day + "T00:00:00Z").getUTCDay()] + ")", d.v)).join("");
      body = `<p style="color:#4F635F;margin:0 0 16px">${week[0].day} ~ ${week[6].day}</p>
<div style="background:#E7F6F4;border-radius:12px;padding:16px 18px"><div style="font-size:13px;color:#4F635F">방문</div><div style="font-size:28px;font-weight:800">${v}회 <span style="font-size:14px;font-weight:600;color:#4F635F">${diffTxt}</span></div>
<div style="font-size:13px;color:#4F635F;margin-top:6px">연락처(이메일·전화) 클릭 ${contact}회</div></div>
${table("가장 많이 눌러 본 작업", top(Object.fromEntries(Object.entries(clicks).filter(([k]) => !["mail", "tel", "more"].includes(k))), 10).map(([k, n]) => row(name(k), n)).join(""))}
${table("어디서 들어왔나요", top(refs, 8).map(([k, n]) => row(k, n)).join(""))}
${table("요일별 방문", daily)}`;
    } catch (e) { body = `<p>이번 주 통계를 읽지 못했어요. ${esc(e.message)}</p>`; }
    const html = `<div style="font-family:-apple-system,'Apple SD Gothic Neo',sans-serif;max-width:560px;color:#17302E">
<h2 style="font-size:19px;margin:0 0 12px">포트폴리오 주간 통계</h2>${t ? t.html : ""}${body}
<p style="color:#8a9a97;font-size:12px;margin-top:20px">관리자 화면 '통계' 메뉴에서 더 자세히 볼 수 있어요. 직접 접속한 기록은 '이 브라우저는 통계에서 제외'를 켠 브라우저에서는 세지 않아요.</p></div>`;
    const subject = (t && t.urgent ? t.bad ? "🔑 토큰을 바꿔 주세요 · " : `🔑 토큰 만료 ${t.x.left}일 전 · ` : "") + `[포트폴리오] 지난주 방문 ${v}회 · 연락처 클릭 ${contact}회`;
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "포트폴리오 통계 <onboarding@resend.dev>", to: [process.env.STATS_EMAIL], subject, html }) });
    if (!r.ok) throw new Error("메일 " + r.status + " " + (await r.text()).slice(0, 150));
    L.send(res, 200, { ok: true });
  } catch (e) { L.send(res, 500, { error: "메일을 보내지 못했어요. " + e.message }); }
};
