import test from "node:test";
import assert from "node:assert/strict";
import { parseGeminiAppUsage } from "../scripts/usage.mjs";

test("用量頁解析 5 小時與每週", () => {
  const now = new Date(2026, 0, 5, 15, 30).getTime();
  const sec = (...a) => Math.round(new Date(...a).getTime() / 1000);
  assert.deepEqual(parseGeminiAppUsage(["目前用量", "已使用 37%", "重設時間：下午5:14", "每週上限", "12% 已使用", "重設時間：1月6日 下午5:14"], now), [
    { name: "5 小時", used: 37, resets_at: sec(2026, 0, 5, 17, 14) },
    { name: "每週", used: 12, resets_at: sec(2026, 0, 6, 17, 14) },
  ]);
  assert.deepEqual(parseGeminiAppUsage(["一般"], now), []);
});
