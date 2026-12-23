/**
 * Pure timeline helpers. DOM access, storage and rendering live in ui/timeline.
 * Keeping the placement math pure makes overlap handling predictable for long
 * conversations and straightforward to test without layout.
 */

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

/** Stable fallback identity for pages that do not expose message IDs. */
export function hashTimelineText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export interface MarkerIdentityInput {
  id: string;
  stableId: boolean;
  text: string;
}

/**
 * Use the page's message ID whenever it is reliable; otherwise fall back to a
 * text fingerprint with an occurrence suffix so duplicate prompts stay separate.
 */
export function markerKeys(turns: MarkerIdentityInput[]): string[] {
  const seen = new Map<string, number>();
  return turns.map((turn) => {
    const base =
      turn.stableId && turn.id
        ? `id:${turn.id}`
        : `fp:${hashTimelineText(turn.text)}`;
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return occurrence ? `${base}:${occurrence}` : base;
  });
}

export function summarizeTimelineText(text: string, max = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "（无文字提问）";
  return clean.length > max ? `${clean.slice(0, max).trimEnd()}…` : clean;
}

export function parseStarIds(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const value: unknown = JSON.parse(raw);
    return new Set(
      Array.isArray(value)
        ? value.filter((item): item is string => typeof item === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

export const STAR_KEY_PREFIX = "local.chat-session-export.timeline-stars:";

export function starStorageKey(conversationId: string): string {
  return `${STAR_KEY_PREFIX}${conversationId}`;
}

export function conversationIdFromPath(pathname: string): string {
  return (
    /\/c\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(pathname)?.[1] ?? `path:${pathname}`
  );
}

/**
 * Place markers at the requested offsets, then walk forward/backward to keep a
 * minimum pixel gap. The result stays ordered and inside [minTop, maxTop].
 */
export function fitTimelinePositions(
  desired: number[],
  minTop: number,
  maxTop: number,
  minGap: number,
): number[] {
  const count = desired.length;
  if (!count) return [];
  if (maxTop < minTop) maxTop = minTop;
  const gap =
    count > 1
      ? Math.min(minGap, Math.max(0, (maxTop - minTop) / (count - 1)))
      : 0;
  const out = desired.slice();
  out[0] = clamp(out[0], minTop, maxTop);
  for (let i = 1; i < count; i++) {
    out[i] = Math.max(out[i], out[i - 1] + gap);
  }
  if (out[count - 1] > maxTop) {
    out[count - 1] = maxTop;
    for (let i = count - 2; i >= 0; i--) {
      out[i] = Math.min(out[i], out[i + 1] - gap);
    }
    if (out[0] < minTop) {
      out[0] = minTop;
      for (let i = 1; i < count; i++) {
        out[i] = Math.max(out[i], out[i - 1] + gap);
      }
    }
  }
  for (let i = 0; i < count; i++) {
    out[i] = clamp(out[i], minTop, maxTop);
  }
  return out;
}

export interface TimelineLayout {
  contentHeight: number;
  positions: number[];
}

/**
 * `bases` are normalized positions (first prompt 0, last prompt 1). When the
 * dots do not fit in the visible rail, the track grows and scrolls within the
 * rail; no markers are dropped or rendered on top of each other.
 */
export function timelineLayout(
  bases: number[],
  railHeight: number,
  padding: number,
  minGap: number,
): TimelineLayout {
  const count = bases.length;
  const height = Math.max(1, railHeight);
  if (!count) return { contentHeight: Math.ceil(height), positions: [] };
  const contentHeight = Math.max(
    Math.ceil(height),
    2 * padding + Math.max(0, count - 1) * minGap,
  );
  const usable = Math.max(1, contentHeight - 2 * padding);
  const minTop = padding;
  const maxTop = contentHeight - padding;
  const desired = bases.map((base) => minTop + clamp(base, 0, 1) * usable);
  return {
    contentHeight,
    positions: fitTimelinePositions(desired, minTop, maxTop, minGap),
  };
}

/** The last marker whose top has crossed the reading reference line. */
export function activeTimelineMarker(
  tops: number[],
  reference: number,
): number {
  if (!tops.length) return -1;
  let active = 0;
  for (let i = 0; i < tops.length; i++) {
    if (tops[i] <= reference) active = i;
    else break;
  }
  return active;
}
