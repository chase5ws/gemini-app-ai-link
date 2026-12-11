#!/usr/bin/env node
import fs from "node:fs";

const req = JSON.parse(process.argv[2]);
if (process.env.FAKE_HELPER_LOG) fs.appendFileSync(process.env.FAKE_HELPER_LOG, `${req.op}\n`);
const screen = { x: 0, y: 0, w: 1920, h: 1080 };
const replies = {
  info: { front: "com.example.other", screens: [screen, { ...screen, x: 1920 }], windows: [{ title: "Gemini - 新對話", ...screen, x: 1920 }] },
  tree: { nodes: [{ d: 5, role: "AXTextArea", desc: "問問 Gemini" }] },
};
process.stdout.write(JSON.stringify(replies[req.op] || { error: "bad_request", message: "fake helper is read-only" }));
