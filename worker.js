// サウンド・オブ・シューティング ランキングAPI
// Cloudflare Workers + KV（無料枠: Workers 10万req/日、KV 読取10万/日・書込1000/日）
// 静的アセットは assets バインディング経由で従来通り配信する。
const TRACKS = ["canon", "ode", "fate", "elise", "turk", "spring"];
const DIFFS = ["easy", "normal", "hard"];
// 曲ごとのノーツ数上限（難易度で増えるため余裕を持たせた上限）
const MAX_NOTES = 400;
// 理論値上限: 1ノーツ最大 1000(perfect)*2(combo倍率上限2)*2(fever)*1.5(gold)=6000
// 敵機・迎撃ボーナス分として +20% を許容
const MAX_PER_NOTE = 7200;
const KEEP = 100; // 保持件数
const SHOW = 50;  // 表示件数

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
const keyOf = (track, diff) => `rank:${track}:${diff}`;

async function load(env, track, diff) {
  const raw = await env.RANK.get(keyOf(track, diff));
  if (!raw) return [];
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a : []; } catch { return []; }
}

function validate(b) {
  if (!b || typeof b !== "object") return "bad body";
  if (!TRACKS.includes(b.track)) return "bad track";
  if (!DIFFS.includes(b.diff)) return "bad diff";
  const ints = ["score", "combo", "perfect", "great", "good", "miss", "total"];
  for (const k of ints) if (!Number.isInteger(b[k]) || b[k] < 0) return "bad " + k;
  if (b.total === 0 || b.total > MAX_NOTES) return "bad total";
  // 判定数の整合: 判定合計が総ノーツ数を超えない
  if (b.perfect + b.great + b.good + b.miss > b.total) return "judge sum";
  if (b.combo > b.total) return "combo";
  // スコア妥当性: 理論値上限
  if (b.score > b.total * MAX_PER_NOTE) return "score too high";
  // 判定ゼロでスコアだけあるのは不正
  if (b.perfect + b.great + b.good === 0 && b.score > 0) return "no hits";
  if (typeof b.name !== "undefined" && typeof b.name !== "string") return "bad name";
  return null;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/api/ranking" && req.method === "GET") {
      const track = url.searchParams.get("track");
      const diff = url.searchParams.get("diff");
      if (!TRACKS.includes(track) || !DIFFS.includes(diff)) return json({ error: "bad params" }, 400);
      const list = await load(env, track, diff);
      return json({ track, diff, entries: list.slice(0, SHOW) });
    }
    if (url.pathname === "/api/ranking" && req.method === "POST") {
      let b;
      try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
      const err = validate(b);
      if (err) return json({ error: err }, 400);
      const name = (b.name || "").trim().slice(0, 12) || "名無し";
      const acc = b.total ? Math.round(((b.perfect + b.great * 0.6 + b.good * 0.25) / b.total) * 1000) / 10 : 0;
      const entry = {
        name, score: b.score, combo: b.combo, acc,
        perfect: b.perfect, great: b.great, good: b.good, miss: b.miss,
        at: new Date().toISOString().slice(0, 10),
      };
      const list = await load(env, b.track, b.diff);
      list.push(entry);
      list.sort((a, c) => c.score - a.score || c.combo - a.combo);
      const kept = list.slice(0, KEEP);
      await env.RANK.put(keyOf(b.track, b.diff), JSON.stringify(kept));
      const rank = kept.indexOf(entry) + 1;
      return json({ ok: true, rank: rank || null, entries: kept.slice(0, SHOW) });
    }
    if (url.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    return env.ASSETS.fetch(req);
  },
};
