// 방문·클릭 숫자 세기 — 사이트가 화면을 다 띄운 뒤 아주 작은 신호를 보냄(쿠키·IP 등 개인정보는 저장하지 않음)
// {t:"v", r:"들어온 사이트"} = 방문 1회 / {t:"c", k:"dp07"} = 그 작업 클릭 1회(+그날 처음 누른 시각)
// {t:"s", k:"package"} = 그 섹션까지 봤음 / {t:"d", s:초, n:첫번째면1} = 머문 시간
const L = require("./_lib");
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|kakaotalk-scrap|yeti|daum/i;
module.exports = async (req, res) => {
  res.statusCode = 204; res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "POST" || !L.kvReady() || BOT.test(req.headers["user-agent"] || "")) return res.end();
    // 테스트 사이트(Vercel 미리보기)에서 본 건 세지 않음 — 실제 사이트 방문만 기록
    if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production") return res.end();
    let b = await L.readBody(req); if (typeof b === "string") b = JSON.parse(b);
    const key = "st:" + L.kstDay(), cmds = [];
    if (b.t === "v") {
      cmds.push(["HINCRBY", key, "v", 1]);
      const r = String(b.r || "").toLowerCase().replace(/^www\./, "");
      if (/^[a-z0-9.\-]{3,60}$/.test(r)) cmds.push(["HINCRBY", key, "r:" + r, 1]);
    } else if (b.t === "s" && /^[a-z0-9_\-]{1,20}$/.test(String(b.k || ""))) {
      cmds.push(["HINCRBY", key, "s:" + b.k, 1]);           // 그 섹션까지 내려 봤음
    } else if (b.t === "d" && Number.isFinite(+b.s) && +b.s >= 1) {
      cmds.push(["HINCRBY", key, "d", Math.min(3600, Math.round(+b.s))]);  // 머문 시간(초) 합계
      if (b.n) cmds.push(["HINCRBY", key, "dn", 1]);         // 머문 시간을 잰 방문 수 → 평균 = d/dn
    } else if (b.t === "c" && /^[A-Za-z0-9_\-]{1,40}$/.test(String(b.k || ""))) {
      cmds.push(["HINCRBY", key, "c:" + b.k, 1]);
      cmds.push(["HSETNX", key, "t:" + b.k, String(Date.now())]);  // 그날 처음 누른 시각(이미 있으면 그대로) → 누른 순서를 정확히 보여 주는 데 씀
    }
    if (cmds.length) { cmds.push(["EXPIRE", key, 400 * 86400]); await L.kv(cmds); }
  } catch (e) { /* 통계 실패는 방문자에게 영향 없게 조용히 무시 */ }
  res.end();
};
