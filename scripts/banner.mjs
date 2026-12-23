import { readFileSync, writeFileSync } from "node:fs";
const path = "dist/ChatGPT-Session-Export.user.js";
const meta = readFileSync("metadata.txt", "utf8").trimEnd();
const code = readFileSync(path, "utf8");
if (!code.startsWith("// ==UserScript=="))
  writeFileSync(path, meta + "\n" + code);
