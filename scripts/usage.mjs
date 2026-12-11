export function parseZhResetTime(text, now = Date.now()) {
  const s = String(text || "").replace(/\s+/g, "").replace(/：/g, ":");
  if (!s) return null;
  const rel = /^(?:(\d+)(?:小時|hr|h))?(?:(\d+)(?:分鐘|分|min|m))?後/i.exec(s);
  if (rel && (rel[1] || rel[2])) return Math.round(now / 1000) + Number(rel[1] || 0) * 3600 + Number(rel[2] || 0) * 60;
  const tm = /(上午|早上|凌晨|中午|下午|晚上|傍晚)?(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/i.exec(s);
  if (!tm) return null;
  let h = Number(tm[2]);
  const min = Number(tm[3]);
  const ap = tm[1] || "";
  if ((/下午|晚上|傍晚/.test(ap) || /pm/i.test(tm[4] || "")) && h < 12) h += 12;
  if (ap === "中午" && h < 11) h += 12;
  if ((/上午|早上|凌晨/.test(ap) || /am/i.test(tm[4] || "")) && h === 12) h = 0;
  const base = new Date(now);
  const dm = /(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日?/.exec(s) || /(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})/.exec(s);
  let d;
  if (dm) {
    const y = dm[1] ? Number(dm[1]) : base.getFullYear();
    d = new Date(y, Number(dm[2]) - 1, Number(dm[3]), h, min);
    if (!dm[1] && d.getTime() < now - 86400_000) d = new Date(y + 1, Number(dm[2]) - 1, Number(dm[3]), h, min);
  } else {
    let add = /後天/.test(s) ? 2 : /明天/.test(s) ? 1 : 0;
    const wd = /(?:週|周|星期|禮拜)([日天一二三四五六])/.exec(s);
    if (wd) add = ("日一二三四五六".indexOf(wd[1] === "天" ? "日" : wd[1]) - base.getDay() + 7) % 7;
    d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + add, h, min);
    if (d.getTime() < now - 60_000 && !/今天|明天|後天/.test(s)) d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + (wd ? 7 : 1), h, min);
  }
  return Math.round(d.getTime() / 1000);
}

const GEMINI_APP_SECTIONS = [["5 小時", /目前用量|current usage/i], ["每週", /每週上限|weekly limit/i]];
const PCT = /(?:已使用|used)\s*<?\s*(\d+(?:\.\d+)?)\s*%|<?\s*(\d+(?:\.\d+)?)\s*%\s*(?:已使用|used)/i;
const RESET = /(?:重設時間|重置時間|resets?(?:\s*at)?)\s*[：:]?\s*([^\n]+)/i;

export function parseGeminiAppUsage(texts, now = Date.now()) {
  const isHead = (t) => GEMINI_APP_SECTIONS.some(([, re]) => re.test(t));
  const windows = [];
  for (const [name, re] of GEMINI_APP_SECTIONS) {
    for (let i = 0; i < texts.length; i++) {
      if (!re.test(texts[i])) continue;
      let end = i + 1;
      while (end < texts.length && !isHead(texts[end])) end++;
      const chunk = texts.slice(i, end).join("\n");
      const p = PCT.exec(chunk);
      if (!p) continue;
      const r = RESET.exec(chunk);
      windows.push({ name, used: Math.min(100, Number(p[1] ?? p[2])), resets_at: r ? parseZhResetTime(r[1], now) : null });
      break;
    }
  }
  return windows;
}
