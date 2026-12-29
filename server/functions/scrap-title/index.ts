// 스크랩 링크의 제목 가져오기 — 브라우저는 다른 사이트 글을 직접 읽을 수 없어 서버가 대신 읽음.
// 요청 {url} → {ok, title, site}. 앱 키 필요. 제목을 못 읽는 사이트(로그인 필요 등)는 title이 빈 값.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const MAX = 700_000;

// 바깥 웹사이트 주소만 허용 — 내부 주소·IP 직접 입력·다른 포트는 막음
function safe(u: string): URL | null {
  try {
    const x = new URL(u), h = x.hostname.toLowerCase();
    if (!/^https?:$/.test(x.protocol) || x.username || x.password || (x.port && x.port !== "80" && x.port !== "443")) return null;
    if (!h.includes(".") || h.includes(":") || /^[\d.]+$/.test(h) || /(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(h)) return null;
    return x;
  } catch { return null; }
}
const decode = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return ""; } })
  .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch { return ""; } })
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  .trim();
const flat = (s: string) => decode(s).replace(/\s+/g, " ");

export function titleOf(html: string, insta = false): string {
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)];
  for (const k of ["og", "twitter"]) for (const m of metas) {
    if (!new RegExp(`(?:property|name)\\s*=\\s*["']?${k}:title["'\\s/>]`, "i").test(m[0])) continue;
    const c = m[0].match(/content\s*=\s*"([^"]*)"/i) || m[0].match(/content\s*=\s*'([^']*)'/i);
    if (c && decode(c[1])) return insta ? tidyInsta(decode(c[1])) : flat(c[1]);
  }
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return t ? (insta ? tidyInsta(decode(t[1])) : flat(t[1])) : "";
}
// 인스타그램 제목은 "Instagram의 이름님 : "본문 전체""라서 "이름 · 본문 첫 줄"로 짧게. 첫 줄이 없으면 "이름님의 인스타그램"
export function tidyInsta(t: string): string {
  const m = t.match(/^Instagram의\s*(.+?)님\s*[:：]\s*["“]?([\s\S]*)$/) || t.match(/^(.+?)\s+on Instagram\s*[:：]\s*["“]?([\s\S]*)$/);
  if (!m) return /^instagram$/i.test(t.trim()) ? "" : t;
  const name = m[1].trim();
  const line = m[2].replace(/["”]\s*$/, "").split("\n").map((l) => l.replace(/#[^\s#]+/g, " ").replace(/[\p{Extended_Pictographic}\u200d\ufe0f\u20e3]/gu, "").replace(/\s+/g, " ").trim()).find((l) => /[\p{L}\p{N}]{2}/u.test(l)) || "";
  const c = [...line];
  return line ? name + " · " + (c.length > 60 ? c.slice(0, 60).join("").trim() + "…" : line) : name + "님의 인스타그램";
}
// 제목 줄(og:title)까지만 읽으면 멈춤 — 큰 페이지도 빨리 끝나게
async function readSome(res: Response): Promise<Uint8Array> {
  const out: Uint8Array[] = []; let n = 0, tail = ""; const r = res.body!.getReader(), d = new TextDecoder("latin1");
  while (n < MAX) {
    const { done, value } = await r.read(); if (done) break; out.push(value); n += value.length;
    tail = (tail + d.decode(value)).slice(-40_000 - value.length);
    if (/<meta\b[^>]*og:title[^>]*>/i.test(tail)) break;
  }
  r.cancel().catch(() => {});
  const b = new Uint8Array(n); let o = 0; for (const c of out) { b.set(c, o); o += c.length; }
  return b;
}
async function fetchTitle(start: URL): Promise<string> {
  const signal = AbortSignal.timeout(9000);
  const host = start.hostname.replace(/^(www|m)\./, "");
  if (host === "youtube.com" || host === "youtu.be") {
    const r = await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(start.href), { signal });
    return r.ok ? flat(String((await r.json()).title || "")) : "";
  }
  // 네이버 블로그 PC 주소는 겉틀만 있어서 모바일 주소로 읽음
  if (start.hostname === "blog.naver.com") start.hostname = "m.blog.naver.com";
  let u = start;
  for (let i = 0; i < 6; i++) {
    const res = await fetch(u.href, { redirect: "manual", signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; iikoto-scrap/1.0)", Accept: "text/html,*/*;q=0.5", "Accept-Language": "ko,en;q=0.8" } });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      res.body?.cancel().catch(() => {});
      const nx = safe(new URL(loc, u).href); if (!nx) return "";
      u = nx; continue;
    }
    const type = res.headers.get("content-type") || "";
    if (!res.ok || !/html/i.test(type) || !res.body) { res.body?.cancel().catch(() => {}); return ""; }
    const b = await readSome(res);
    const head = new TextDecoder("latin1").decode(b.slice(0, 4096));
    const cs = (type.match(/charset=["']?([\w-]+)/i) || head.match(/charset\s*=\s*["']?([\w-]+)/i) || [])[1] || "utf-8";
    let html: string;
    try { html = new TextDecoder(cs).decode(b); } catch { html = new TextDecoder().decode(b); }
    return titleOf(html, /(^|\.)instagram\.com$/.test(host));
  }
  return "";
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const ci = req.headers.get("x-client-info") || "", key = ci.includes("|") ? ci.slice(ci.lastIndexOf("|") + 1) : "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data } = key ? await sb.rpc("check_app_key", { k: key }) : { data: false };
  if (data !== true) return json({ ok: false, error: "unauthorized" }, 401);
  let url = ""; try { url = String((await req.json()).url || ""); } catch { /* 빈 요청 */ }
  const u = safe(url);
  if (!u) return json({ ok: false, error: "bad url" }, 400);
  const site = u.hostname.replace(/^(www|m)\./, "");
  try { return json({ ok: true, site, title: (await fetchTitle(u)).slice(0, 300) }); }
  catch { return json({ ok: true, site, title: "" }); }
});
