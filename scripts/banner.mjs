import { readFileSync, writeFileSync } from "node:fs";
const path = "dist/ChatGPT-Session-Export.user.js";
const meta = readFileSync("metadata.txt", "utf8").trimEnd();
const code = readFileSync(path, "utf8");
// Vite's transpilation strips block comments, including legal comments in its
// Rollup banner. Append the upstream icon license after the final build pass.
const license = readFileSync("src/ui/icons.ts", "utf8").match(
  /^\/\*![\s\S]*?\*\//,
)?.[0];
if (!license) throw new Error("Missing bundled icon license notice");
const body = code.startsWith(meta) ? code.slice(meta.length).trimStart() : code;
if (!body.startsWith(license)) writeFileSync(path, `${meta}\n${license}\n${body}`);
