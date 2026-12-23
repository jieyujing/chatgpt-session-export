import { route, timelineTurns, type TimelineTurn } from "../adapters/dom";
import {
  activeTimelineMarker,
  conversationIdFromPath,
  markerKeys,
  parseStarIds,
  starStorageKey,
  summarizeTimelineText,
  timelineLayout,
} from "../domain/timeline";
import { timelineSheet } from "./timelineStyles";

type Stop = () => void;
interface TimelineUI {
  root: ShadowRoot;
  timeline: HTMLDivElement;
  track: HTMLDivElement;
  content: HTMLDivElement;
  tooltip: HTMLDivElement;
  tooltipText: HTMLDivElement;
  live: HTMLDivElement;
}
interface Marker {
  key: string;
  text: string;
  summary: string;
  element: Element;
  y: number;
  dot?: HTMLButtonElement;
}
interface ScrollMetrics {
  top: number;
  height: number;
  scrollTop: number;
  scrollHeight: number;
}
interface PressState {
  dot: HTMLButtonElement;
  key: string;
  x: number;
  y: number;
}

const doc = document;
const PADDING = 18;
const MIN_GAP = 26;
const LONG_PRESS_MS = 550;
const PRESS_TOLERANCE = 6;
const CLICK_SUPPRESS_MS = 450;
const TOOLTIP_ID = "local-chat-export-timeline-tip";
const HELP_ID = "local-chat-export-timeline-help";
const CLEANUP_KEY = Symbol.for("local.chat-session-export.timeline.cleanup");

let ui: TimelineUI | null = null;
let markers: Marker[] = [];
let markersSignature = "";
let conversationId = "";
let starred = new Set<string>();
let suppressed = false;
let activeIndex = -1;
let contentHeight = 0;
let tooltipKey = "";
let frameId: number | null = null;
let pendingFrame: "scroll" | "geometry" | null = null;
let press: PressState | null = null;
let pressTimer: number | null = null;
let suppressClickUntil = 0;
let cleanupGlobal: Stop | null = null;

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const currentCleanupSlot = () => window as unknown as Record<symbol, unknown>;

function requestFrame(callback: () => void): number {
  if (typeof window.requestAnimationFrame === "function")
    return window.requestAnimationFrame(callback);
  return window.setTimeout(callback, 16);
}
function cancelScheduledFrame() {
  if (frameId === null) return;
  if (typeof window.cancelAnimationFrame === "function")
    window.cancelAnimationFrame(frameId);
  else window.clearTimeout(frameId);
  frameId = null;
  pendingFrame = null;
}
function scheduleUpdate(kind: "scroll" | "geometry") {
  if (!ui || ui.timeline.hidden || suppressed) return;
  if (pendingFrame === "geometry" || kind === "geometry")
    pendingFrame = "geometry";
  else if (!pendingFrame) pendingFrame = "scroll";
  if (frameId !== null) return;
  const ownUI = ui;
  frameId = requestFrame(() => {
    frameId = null;
    const work = pendingFrame;
    pendingFrame = null;
    if (!ui || ui !== ownUI || ui.timeline.hidden || suppressed) return;
    if (work === "geometry") updateGeometry();
    else positionTrackToConversation();
    updateActiveFromScroll();
    updateTooltipPosition();
  });
}

function closestDot(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element)) return null;
  const dot = target.closest(".timeline-dot");
  return dot instanceof HTMLButtonElement ? dot : null;
}
function markerForKey(key: string): Marker | undefined {
  return markers.find((marker) => marker.key === key);
}
function normalizeEventPoint(event: Event): { x: number; y: number } {
  const pointer = event as Partial<PointerEvent>;
  return {
    x: typeof pointer.clientX === "number" ? pointer.clientX : 0,
    y: typeof pointer.clientY === "number" ? pointer.clientY : 0,
  };
}

function isHostDark(): boolean {
  const html = doc.documentElement;
  const body = doc.body;
  if (html.classList.contains("dark") || body?.classList.contains("dark"))
    return true;
  if (html.classList.contains("light") || body?.classList.contains("light"))
    return false;
  const theme =
    html.getAttribute("data-theme") ?? body?.getAttribute("data-theme");
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

function refreshTheme() {
  if (!ui) return;
  ui.timeline.classList.toggle("dark", isHostDark());
  const rootWidth = doc.documentElement.clientWidth;
  const scrollbar =
    rootWidth > 0 ? Math.max(0, (window.innerWidth || 0) - rootWidth) : 0;
  const right =
    scrollbar > 0
      ? Math.round(clamp(scrollbar + 6, 8, 36))
      : window.innerWidth <= 700
        ? 6
        : 10;
  ui.timeline.style.setProperty("--tl-right", `${right}px`);
}

function readStars(): Set<string> {
  if (!conversationId) return new Set();
  try {
    return parseStarIds(
      window.localStorage.getItem(starStorageKey(conversationId)),
    );
  } catch {
    return new Set();
  }
}
function writeStars() {
  if (!conversationId) return;
  try {
    window.localStorage.setItem(
      starStorageKey(conversationId),
      JSON.stringify([...starred]),
    );
  } catch {
    // Storage can be disabled by privacy settings; the star still works in-memory.
  }
}

function markerAriaLabel(marker: Marker, index: number): string {
  return `${starred.has(marker.key) ? "已收藏，" : ""}第 ${index + 1} 条提问：${marker.summary}`;
}
function applyStarToDot(marker: Marker, index: number) {
  if (!marker.dot) return;
  const on = starred.has(marker.key);
  marker.dot.classList.toggle("starred", on);
  marker.dot.setAttribute("aria-pressed", on ? "true" : "false");
  marker.dot.setAttribute("aria-label", markerAriaLabel(marker, index));
  marker.dot.setAttribute("aria-keyshortcuts", "S");
}
function refreshStarUI() {
  markers.forEach((marker, index) => applyStarToDot(marker, index));
  if (tooltipKey) {
    const marker = markerForKey(tooltipKey);
    if (marker && ui)
      ui.tooltipText.textContent = `${starred.has(marker.key) ? "★ " : ""}${marker.summary}`;
  }
}

function announce(text: string) {
  if (!ui) return;
  ui.live.textContent = "";
  // A tiny delay guarantees repeated announcements are noticed by screen readers.
  window.setTimeout(() => {
    if (ui) ui.live.textContent = text;
  }, 30);
}
function toggleStar(key: string) {
  const index = markers.findIndex((marker) => marker.key === key);
  if (index < 0) return;
  const marker = markers[index];
  if (starred.has(key)) starred.delete(key);
  else starred.add(key);
  writeStars();
  applyStarToDot(marker, index);
  if (tooltipKey === key && ui)
    ui.tooltipText.textContent = `${starred.has(key) ? "★ " : ""}${marker.summary}`;
  announce(
    `${starred.has(key) ? "已收藏" : "已取消收藏"}第 ${index + 1} 条提问`,
  );
}

function showTooltipForDot(dot: HTMLButtonElement) {
  if (!ui) return;
  const key = dot.dataset.timelineKey || "";
  const marker = markerForKey(key);
  if (!marker) return;
  tooltipKey = key;
  ui.tooltipText.textContent = `${starred.has(key) ? "★ " : ""}${marker.summary}`;
  updateTooltipPosition();
  ui.tooltip.classList.add("visible");
  ui.tooltip.setAttribute("aria-hidden", "false");
}
function hideTooltip() {
  tooltipKey = "";
  if (!ui) return;
  ui.tooltip.classList.remove("visible");
  ui.tooltip.setAttribute("aria-hidden", "true");
  ui.tooltipText.textContent = "";
}
function updateTooltipPosition() {
  if (!ui || !tooltipKey) return;
  const marker = markerForKey(tooltipKey);
  if (!marker) return;
  const visibleTop = marker.y - ui.track.scrollTop;
  const trackHeight = ui.track.clientHeight || ui.timeline.clientHeight || 0;
  if (trackHeight > 0 && (visibleTop < -2 || visibleTop > trackHeight + 2)) {
    hideTooltip();
    return;
  }
  ui.tooltip.style.setProperty("--tl-tip-y", `${Math.round(visibleTop)}px`);
}

function scrollMetrics(element: Element): ScrollMetrics {
  const parent = scrollParent(element);
  if (parent) {
    const rect = parent.getBoundingClientRect();
    return {
      top: rect.top,
      height: rect.height,
      scrollTop: parent.scrollTop,
      scrollHeight: parent.scrollHeight,
    };
  }
  const scrolling = doc.scrollingElement || doc.documentElement;
  return {
    top: 0,
    height:
      window.innerHeight ||
      doc.documentElement.getBoundingClientRect().height ||
      768,
    scrollTop:
      window.scrollY ||
      scrolling.scrollTop ||
      doc.documentElement.scrollTop ||
      doc.body?.scrollTop ||
      0,
    scrollHeight:
      scrolling.scrollHeight ||
      doc.documentElement.scrollHeight ||
      doc.body?.scrollHeight ||
      0,
  };
}
function scrollParent(element: Element): Element | null {
  let parent = element.parentElement;
  while (parent && parent !== doc.documentElement) {
    const style = window.getComputedStyle(parent);
    if (
      /(auto|scroll|overlay)/i.test(style.overflowY) &&
      parent.scrollHeight > parent.clientHeight + 1
    ) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}
function positionTrackToConversation() {
  if (!ui || !markers.length) return;
  const trackHeight = ui.track.clientHeight || ui.timeline.clientHeight || 0;
  const maxScroll = Math.max(0, contentHeight - trackHeight);
  if (!maxScroll) {
    if (ui.track.scrollTop !== 0) ui.track.scrollTop = 0;
    return;
  }
  const metrics = scrollMetrics(markers[0].element);
  const conversationMaxScroll = Math.max(
    0,
    metrics.scrollHeight - metrics.height,
  );
  const ratio = conversationMaxScroll
    ? clamp(metrics.scrollTop / conversationMaxScroll, 0, 1)
    : 0;
  const target = Math.round(ratio * maxScroll);
  if (Math.abs(ui.track.scrollTop - target) > 1) ui.track.scrollTop = target;
}

function setActiveIndex(index: number) {
  if (index === activeIndex) return;
  activeIndex = index;
  markers.forEach((marker, i) => {
    if (!marker.dot) return;
    const active = i === activeIndex;
    marker.dot.classList.toggle("active", active);
    if (active) marker.dot.setAttribute("aria-current", "true");
    else marker.dot.removeAttribute("aria-current");
  });
}
function updateActiveFromScroll() {
  if (!markers.length) return;
  const metrics = scrollMetrics(markers[0].element);
  const scrollable = metrics.scrollHeight > metrics.height + 2;
  if (scrollable && metrics.scrollTop <= 1) {
    setActiveIndex(0);
    return;
  }
  if (
    scrollable &&
    metrics.scrollTop + metrics.height >= metrics.scrollHeight - 2
  ) {
    setActiveIndex(markers.length - 1);
    return;
  }
  const reference = metrics.top + metrics.height * 0.55;
  const tops = markers.map(
    (marker) => marker.element.getBoundingClientRect().top,
  );
  setActiveIndex(activeTimelineMarker(tops, reference));
}

function updateGeometry() {
  if (!ui || !markers.length) return;
  const railHeight =
    ui.timeline.clientHeight ||
    ui.track.clientHeight ||
    Math.max(160, (window.innerHeight || 768) - 232);
  const rects = markers.map((marker) => marker.element.getBoundingClientRect());
  const count = markers.length;
  const firstTop = rects[0]?.top ?? 0;
  const lastTop = rects[count - 1]?.top ?? 0;
  const span = lastTop - firstTop;
  const bases = markers.map((_, index) => {
    if (count === 1) return 0.5;
    if (!(span > 0)) return index / (count - 1);
    return clamp((rects[index].top - firstTop) / span, 0, 1);
  });
  const layout = timelineLayout(bases, railHeight, PADDING, MIN_GAP);
  contentHeight = layout.contentHeight;
  ui.content.style.height = `${contentHeight}px`;
  markers.forEach((marker, index) => {
    marker.y = layout.positions[index];
    if (marker.dot)
      marker.dot.style.top = `${Math.round(marker.y * 100) / 100}px`;
  });
  positionTrackToConversation();
  updateTooltipPosition();
}

function buildDots() {
  if (!ui) return;
  ui.content.replaceChildren();
  const fragment = doc.createDocumentFragment();
  markers.forEach((marker, index) => {
    const dot = doc.createElement("button");
    dot.type = "button";
    dot.className = "timeline-dot";
    dot.dataset.timelineKey = marker.key;
    dot.setAttribute("aria-describedby", `${TOOLTIP_ID} ${HELP_ID}`);
    applyStarToDot({ ...marker, dot }, index);
    marker.dot = dot;
    fragment.append(dot);
  });
  ui.content.append(fragment);
  activeIndex = -1;
}

function clearMarkers() {
  markers = [];
  markersSignature = "";
  conversationId = "";
  activeIndex = -1;
  contentHeight = 0;
  hideTooltip();
  if (ui) {
    ui.content.replaceChildren();
    ui.content.style.height = "";
  }
}

function applyVisibility(): boolean {
  if (!ui) return false;
  const wasHidden = ui.timeline.hidden;
  const show = !suppressed && route() && markers.length > 0;
  ui.timeline.hidden = !show;
  if (!show) hideTooltip();
  return wasHidden && show;
}

function scrollToMarker(element: Element) {
  const reduce =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (typeof element.scrollIntoView === "function") {
    element.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "center",
      inline: "nearest",
    });
  }
}

function cancelPress() {
  if (pressTimer !== null) {
    window.clearTimeout(pressTimer);
    pressTimer = null;
  }
  if (press) {
    press.dot.classList.remove("holding");
    press = null;
  }
}
function onPointerDown(event: Event) {
  const pointer = event as PointerEvent;
  const dot = closestDot(event.target);
  if (!dot || !ui) return;
  if (dot.closest(".timeline-track") === null) return;
  if (typeof pointer.button === "number" && pointer.button !== 0) return;
  const key = dot.dataset.timelineKey || "";
  if (!markerForKey(key)) return;
  cancelPress();
  const point = normalizeEventPoint(event);
  press = { dot, key, ...point };
  dot.classList.add("holding");
  pressTimer = window.setTimeout(() => {
    pressTimer = null;
    if (!press || press.dot !== dot) return;
    const own = press;
    press = null;
    dot.classList.remove("holding");
    suppressClickUntil = Date.now() + CLICK_SUPPRESS_MS;
    toggleStar(own.key);
  }, LONG_PRESS_MS);
}
function onPointerMove(event: Event) {
  if (!press) return;
  const point = normalizeEventPoint(event);
  const dx = point.x - press.x;
  const dy = point.y - press.y;
  if (dx * dx + dy * dy > PRESS_TOLERANCE * PRESS_TOLERANCE) cancelPress();
}

function bindTimelineEvents(
  timeline: HTMLDivElement,
  track: HTMLDivElement,
): Stop {
  const onClick = (event: Event) => {
    const dot = closestDot(event.target);
    if (!dot) return;
    if (Date.now() < suppressClickUntil) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const marker = markerForKey(dot.dataset.timelineKey || "");
    if (marker) scrollToMarker(marker.element);
  };
  const onKeyDown = (event: Event) => {
    const keyEvent = event as KeyboardEvent;
    const dot = closestDot(event.target);
    if (!dot) return;
    const marker = markerForKey(dot.dataset.timelineKey || "");
    if (!marker) return;
    const key = keyEvent.key || "";
    if (
      key.toLowerCase() === "s" &&
      !keyEvent.ctrlKey &&
      !keyEvent.metaKey &&
      !keyEvent.altKey
    ) {
      keyEvent.preventDefault();
      toggleStar(marker.key);
      return;
    }
    let nextIndex: number | null = null;
    const current = markers.indexOf(marker);
    if (key === "ArrowDown")
      nextIndex = Math.min(markers.length - 1, current + 1);
    else if (key === "ArrowUp") nextIndex = Math.max(0, current - 1);
    else if (key === "Home") nextIndex = 0;
    else if (key === "End") nextIndex = markers.length - 1;
    if (nextIndex === null) return;
    keyEvent.preventDefault();
    const next = markers[nextIndex];
    next.dot?.focus({ preventScroll: true });
    scrollToMarker(next.element);
  };
  const onContextMenu = (event: Event) => {
    if (closestDot(event.target)) event.preventDefault();
  };
  const onMouseOver = (event: Event) => {
    const dot = closestDot(event.target);
    if (dot) showTooltipForDot(dot);
  };
  const onMouseOut = (event: Event) => {
    const dot = closestDot(event.target);
    const to = closestDot((event as MouseEvent).relatedTarget);
    if (dot && dot !== to) hideTooltip();
  };
  const onFocusIn = (event: Event) => {
    const dot = closestDot(event.target);
    if (dot) showTooltipForDot(dot);
  };
  const onFocusOut = (event: Event) => {
    const dot = closestDot(event.target);
    if (dot) hideTooltip();
  };
  const onTrackScroll = () => {
    if (!ui) return;
    updateTooltipPosition();
  };
  timeline.addEventListener("click", onClick);
  timeline.addEventListener("keydown", onKeyDown);
  timeline.addEventListener("pointerdown", onPointerDown);
  timeline.addEventListener("contextmenu", onContextMenu);
  timeline.addEventListener("mouseover", onMouseOver);
  timeline.addEventListener("mouseout", onMouseOut);
  timeline.addEventListener("focusin", onFocusIn);
  timeline.addEventListener("focusout", onFocusOut);
  track.addEventListener("scroll", onTrackScroll, { passive: true });

  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("pointerup", cancelPress, { passive: true });
  window.addEventListener("pointercancel", cancelPress, { passive: true });

  const onScroll = (event: Event) => {
    if (!ui) return;
    if (event.target === ui.track) {
      updateTooltipPosition();
      return;
    }
    scheduleUpdate("scroll");
  };
  const onResize = () => scheduleUpdate("geometry");
  const onStorage = (event: StorageEvent) => {
    if (!ui || !conversationId) return;
    if (event.key === starStorageKey(conversationId)) {
      starred = parseStarIds(event.newValue);
      refreshStarUI();
    } else if (event.key === null) {
      starred = readStars();
      refreshStarUI();
    }
  };
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("storage", onStorage);
  window.visualViewport?.addEventListener("resize", onResize);

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver === "function") {
    try {
      resizeObserver = new ResizeObserver(() => scheduleUpdate("geometry"));
      resizeObserver.observe(timeline);
    } catch {
      resizeObserver = null;
    }
  }
  let themeObserver: MutationObserver | null = null;
  if (typeof MutationObserver === "function") {
    themeObserver = new MutationObserver(() => refreshTheme());
    themeObserver.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "style"],
    });
    if (doc.body)
      themeObserver.observe(doc.body, {
        attributes: true,
        attributeFilter: ["class", "data-theme", "style"],
      });
  }
  const colorScheme =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;
  const onColorScheme = () => refreshTheme();
  colorScheme?.addEventListener?.("change", onColorScheme);

  return () => {
    cancelPress();
    cancelScheduledFrame();
    timeline.removeEventListener("click", onClick);
    timeline.removeEventListener("keydown", onKeyDown);
    timeline.removeEventListener("pointerdown", onPointerDown);
    timeline.removeEventListener("contextmenu", onContextMenu);
    timeline.removeEventListener("mouseover", onMouseOver);
    timeline.removeEventListener("mouseout", onMouseOut);
    timeline.removeEventListener("focusin", onFocusIn);
    timeline.removeEventListener("focusout", onFocusOut);
    track.removeEventListener("scroll", onTrackScroll);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", cancelPress);
    window.removeEventListener("pointercancel", cancelPress);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("storage", onStorage);
    window.visualViewport?.removeEventListener("resize", onResize);
    resizeObserver?.disconnect();
    themeObserver?.disconnect();
    colorScheme?.removeEventListener?.("change", onColorScheme);
  };
}

function cleanupPreviousTimeline() {
  const slot = currentCleanupSlot();
  const previous = slot[CLEANUP_KEY];
  if (typeof previous === "function") {
    try {
      previous();
    } catch {
      // A stale module's cleanup must never prevent the new mount.
    }
  }
  slot[CLEANUP_KEY] = undefined;
}
function teardownTimeline() {
  cleanupGlobal?.();
  cleanupGlobal = null;
  currentCleanupSlot()[CLEANUP_KEY] = undefined;
  ui?.timeline.remove();
  ui = null;
  markers = [];
  markersSignature = "";
  conversationId = "";
  starred = new Set();
  activeIndex = -1;
  contentHeight = 0;
  hideTooltip();
  cancelPress();
  cancelScheduledFrame();
}

export function mountTimeline(root: ShadowRoot) {
  if (ui && ui.root === root) return;
  if (ui) teardownTimeline();
  cleanupPreviousTimeline();

  const style = doc.createElement("style");
  style.dataset.localChatTimeline = "";
  style.textContent = timelineSheet;
  root.append(style);

  const timeline = doc.createElement("div");
  timeline.className = "timeline-bar";
  timeline.dataset.localChatTimeline = "bar";
  timeline.setAttribute("role", "navigation");
  timeline.setAttribute("aria-label", "对话时间轴");
  timeline.hidden = true;

  const track = doc.createElement("div");
  track.className = "timeline-track";
  const content = doc.createElement("div");
  content.className = "timeline-track-content";
  track.append(content);

  const tooltip = doc.createElement("div");
  tooltip.className = "timeline-tooltip";
  tooltip.id = TOOLTIP_ID;
  tooltip.setAttribute("role", "tooltip");
  tooltip.setAttribute("aria-hidden", "true");
  const tooltipText = doc.createElement("div");
  tooltipText.className = "timeline-tooltip-text";
  tooltip.append(tooltipText);

  const help = doc.createElement("div");
  help.className = "timeline-sr";
  help.id = HELP_ID;
  help.textContent =
    "点击圆点跳转到对应的提问。长按圆点或按 S 键收藏，按方向键切换提问，Home 和 End 跳到首尾。";
  timeline.setAttribute("aria-describedby", HELP_ID);

  const live = doc.createElement("div");
  live.className = "timeline-sr";
  live.setAttribute("aria-live", "polite");
  live.setAttribute("aria-atomic", "true");

  timeline.append(track, tooltip, help, live);
  root.append(timeline);
  ui = { root, timeline, track, content, tooltip, tooltipText, live };
  cleanupGlobal = bindTimelineEvents(timeline, track);
  currentCleanupSlot()[CLEANUP_KEY] = cleanupGlobal;
  syncTimeline();
}

export function setTimelineSuppressed(value: boolean) {
  if (suppressed === value) return;
  suppressed = value;
  if (!ui) return;
  if (value) {
    cancelPress();
    cancelScheduledFrame();
    applyVisibility();
  } else {
    syncTimeline();
  }
}

export function syncTimeline() {
  if (!ui || !ui.timeline.isConnected) return;
  if (suppressed) return;
  if (!route()) {
    if (markers.length || markersSignature) clearMarkers();
    applyVisibility();
    return;
  }
  const turns = timelineTurns();
  if (!turns.length) {
    if (markers.length || markersSignature) clearMarkers();
    applyVisibility();
    return;
  }
  const keys = markerKeys(turns);
  const nextConversationId = conversationIdFromPath(location.pathname);
  const nextSignature =
    nextConversationId +
    "\u0001" +
    turns.map((turn, i) => `${keys[i]}\u0002${turn.text}`).join("\u0001");
  if (nextSignature !== markersSignature) {
    markersSignature = nextSignature;
    conversationId = nextConversationId;
    starred = readStars();
    markers = turns.map((turn, index) => ({
      key: keys[index],
      text: turn.text,
      summary: summarizeTimelineText(turn.text),
      element: turn.element,
      y: 0,
    }));
    buildDots();
    refreshTheme();
    applyVisibility();
    updateGeometry();
    updateActiveFromScroll();
    return;
  }

  let elementsChanged = false;
  markers.forEach((marker, index) => {
    const turn: TimelineTurn | undefined = turns[index];
    if (turn && marker.element !== turn.element) {
      marker.element = turn.element;
      elementsChanged = true;
    }
  });
  refreshTheme();
  const becameVisible = applyVisibility();
  if (becameVisible) {
    updateGeometry();
    updateActiveFromScroll();
  } else if (elementsChanged) {
    updateGeometry();
    updateActiveFromScroll();
  }
}
