import { capture } from "./adapters/api";
import { mount } from "./ui/dialog";
// Avoid duplicate installation when a userscript manager re-injects the bundle.
const marker = Symbol.for("local.chat-session-export.installed");
const runtime = window as unknown as Window & { [key: symbol]: unknown };
if (!runtime[marker]) {
  runtime[marker] = true;
  capture?.install();
  mount();
  setInterval(mount, 800);
}
