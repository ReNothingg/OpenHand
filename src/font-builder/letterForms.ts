import type { FontStroke } from "./penInput";
import { orderedStrokeSamples } from "./strokeSamples";

export type JoinAnchor = { stroke: number; end: "start" | "end"; point?: number };
export type LetterForm = {
  strokes: FontStroke[];
  /** Step from originX, or the left ink bound for legacy forms. */
  advance?: number;
  /** Baseline origin in source coordinates; ink may overhang either side. */
  originX?: number;
  /** Forms photographed in the same writing session share a consistent style. */
  style?: string;
  /** Recorded absences are pen lifts; do not invent anchors for these forms. */
  joins?: "recorded";
  context?: { before: string; after: string };
  entry?: JoinAnchor;
  exit?: JoinAnchor;
  position?: "any" | "initial" | "medial" | "final";
  /** Written word and letter index ("word:letter"); neighbours from one word
   * keep their real connection when they meet again. */
  source?: string;
  /** Points of the first stroke that only lead in from the previous letter. */
  leadIn?: number;
  /** How often the author lifts the pen after this letter inside a word. */
  lift?: number;
};
export type LetterForms = Record<string, LetterForm[]>;

/** Punctuation ends a word too: the е in «море,» needs its final form. */
export function letterPosition(characters: string[], index: number) {
  const isLetter = (value: string | undefined) => Boolean(value && /^\p{L}$/u.test(value));
  if (!isLetter(characters[index])) return "any";
  if (!isLetter(characters[index - 1])) return "initial";
  return isLetter(characters[index + 1]) ? "medial" : "final";
}

/** Photographed fonts keep more real alternatives than hand-drawn studio sets. */
export const MAX_LETTER_FORMS = 1024;

export function validForms(value: unknown): LetterForm[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_LETTER_FORMS).flatMap((form): LetterForm[] => {
    if (!form || !Array.isArray(form.strokes) || form.strokes.length > 512)
      return [];
    let count = 0;
    const strokes: FontStroke[] = [];
    for (const stroke of form.strokes) {
      if (
        !Array.isArray(stroke) ||
        stroke.length < 2 ||
        (count += stroke.length) > 100000
      )
        return [];
      if (
        stroke.some(
          (p) =>
            !p ||
            !Number.isFinite(p.x) ||
            !Number.isFinite(p.y) ||
            Math.abs(p.x) > 100000 ||
            Math.abs(p.y) > 100000,
        )
      )
        return [];
      strokes.push(
        orderedStrokeSamples(stroke.map((p) => {
          const point: FontStroke[number] = { x: p.x, y: p.y };
          for (const [key, min, max] of [
            ["pressure", 0, 1],
            ["tiltX", -90, 90],
            ["tiltY", -90, 90],
            ["time", 0, 86400000],
          ] as const) {
            if (Number.isFinite(p[key]) && p[key] >= min && p[key] <= max)
              point[key] = p[key];
          }
          return point;
        })),
      );
    }
    const anchor = (a: JoinAnchor | undefined) =>
      a &&
      Number.isInteger(a.stroke) &&
      a.stroke >= 0 &&
      a.stroke < strokes.length &&
      ["start", "end"].includes(a.end)
        ? { ...a, point: Number.isInteger(a.point) && a.point! >= 0 && a.point! < strokes[a.stroke]!.length ? a.point : undefined }
        : undefined;
    return [
      {
        strokes,
        ...(form.joins === "recorded" ? { joins: "recorded" as const } : {}),
        ...(typeof form.style === "string" && /^[a-z0-9-]{1,32}$/.test(form.style)
          ? { style: form.style } : {}),
        ...(form.context && typeof form.context.before === "string" &&
          typeof form.context.after === "string" &&
          /^[\p{L}\p{N}]?$/u.test(form.context.before) && /^[\p{L}\p{N}]?$/u.test(form.context.after)
          ? { context: { before: form.context.before, after: form.context.after } } : {}),
        ...(typeof form.advance === "number" && Number.isFinite(form.advance) &&
          form.advance > 0 && form.advance <= 100000 ? { advance: form.advance } : {}),
        ...(typeof form.originX === "number" && Number.isFinite(form.originX) &&
          Math.abs(form.originX) <= 100000 ? { originX: form.originX } : {}),
        ...(typeof form.source === "string" && /^[\w.:-]{1,48}$/.test(form.source)
          ? { source: form.source } : {}),
        ...(Number.isInteger(form.leadIn) && form.leadIn > 0 && form.leadIn < strokes[0]!.length - 1
          ? { leadIn: form.leadIn } : {}),
        ...(typeof form.lift === "number" && form.lift >= 0 && form.lift <= 1 ? { lift: form.lift } : {}),
        entry: anchor(form.entry),
        exit: anchor(form.exit),
        position: ["initial", "medial", "final"].includes(form.position)
          ? form.position
          : "any",
      },
    ];
  });
}

export function chooseForm(
  forms: LetterForm[],
  seed: number,
  occurrence: number,
  position: string,
  previous = -1,
  coherence = 0,
  context?: { before: string; after: string },
) {
  let eligible = forms
    .map((form, index) => ({ form, index }))
    .filter(
      ({ form }) =>
        form.strokes.length &&
        (!form.position ||
          form.position === "any" ||
          form.position === position),
    );
  if (!eligible.length) return 0;
  let hash = Math.imul((Number(seed) || 0) ^ occurrence, 0x45d9f3b);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  const style = forms[0]?.style;
  const consistent = style ? eligible.filter(item => item.form.style === style) : [];
  if (consistent.length && ((hash >>> 0) % 100) < Math.max(0, Math.min(100, coherence)))
    eligible = consistent;
  if (context) {
    const score = (form: LetterForm) => form.context
      ? Number(form.context.before === context.before) + Number(form.context.after === context.after) : 0;
    const best = Math.max(...eligible.map(item => score(item.form)));
    // Prefer an observed connection, while leaving occasional alternatives.
    if (best && (style?.startsWith("raster-") || ((hash >>> 8) % 10) < 8))
      eligible = eligible.filter(item => score(item.form) === best);
  }
  // Handwriting can repeat a shape. Prefer a different form, but avoid a rigid
  // A-B-A-B alternation when only two forms are available.
  const alternatives = eligible.filter((item) => item.index !== previous);
  const pool = alternatives.length && (hash & 3) < 2 ? alternatives : eligible;
  return pool[(hash >>> 3) % pool.length]!.index;
}

function anchorPoint(form: LetterForm, anchor: JoinAnchor | undefined) {
  const stroke = anchor && form.strokes[anchor.stroke];
  if (!stroke?.length) return null;
  return stroke[anchor!.point ?? (anchor!.end === "start" ? 0 : stroke.length - 1)] ?? null;
}

const nextSourceKeys = new WeakMap<LetterForm, string | undefined>();
function sourceKey(form: LetterForm, offset = 0) {
  if (offset === 1) {
    if (nextSourceKeys.has(form)) return nextSourceKeys.get(form);
    const key = sourceKeyOf(form, 1);
    nextSourceKeys.set(form, key);
    return key;
  }
  return sourceKeyOf(form, offset);
}

function sourceKeyOf(form: LetterForm, offset: number) {
  const parts = form.source?.split(":");
  return parts?.length === 2 ? `${parts[0]}:${Number(parts[1]) + offset}` : undefined;
}

function unit(seed: number, ...keys: number[]) {
  let hash = Math.imul((Number(seed) || 0) ^ 0x9e3779b9, 0x45d9f3b);
  for (const key of keys) {
    hash = Math.imul(hash ^ Math.imul(key + 1, 0x27d4eb2d), 0x45d9f3b);
    hash ^= hash >>> 15;
  }
  return (hash >>> 0) / 4294967296;
}

function direction(form: LetterForm, anchor: JoinAnchor, outward: boolean) {
  const stroke = form.strokes[anchor.stroke];
  if (!stroke || stroke.length < 2) return null;
  const i = anchor.point ?? (anchor.end === "start" ? 0 : stroke.length - 1);
  const j = Math.max(0, Math.min(stroke.length - 1, i + (anchor.end === "start" ? 3 : -3)));
  const a = stroke[i]!, b = stroke[j]!;
  const dx = outward ? a.x - b.x : b.x - a.x, dy = outward ? a.y - b.y : b.y - a.y;
  const length = Math.hypot(dx, dy);
  return length ? { x: dx / length, y: dy / length } : null;
}

/**
 * The ink of a letter without its join pieces: points every `step` font units
 * along the strokes, relative to the origin. Where the letter is joined, ink
 * within JOIN_PIECE of the join point is left out, since joined letters meet
 * there; loops elsewhere on the same stroke still count.
 */
export const JOIN_PIECE = 60;
/** Closest approach of neighbouring letters (font units, body height 200):
 * in the author's own words fewer than 4% of pairs come closer. */
export const CORE_CLEARANCE = 22;
const coreCache = new WeakMap<LetterForm, Map<string, Float64Array>>();
export function letterCore(form: LetterForm, cutEntry: boolean, cutExit: boolean, step = 6): Float64Array {
  const key = `${+cutEntry}${+cutExit}${step}`;
  let byKey = coreCache.get(form);
  if (!byKey) coreCache.set(form, byKey = new Map());
  const cached = byKey.get(key);
  if (cached) return cached;
  const origin = form.originX ?? 0;
  const exitStroke = form.exit?.stroke ?? form.strokes.length - 1;
  const out: number[] = [];
  for (const stroke of form.strokes)
    stroke.forEach((point, k) => {
      if (!k) { out.push(point.x, point.y); return; }
      const a = stroke[k - 1]!;
      const n = Math.max(1, Math.ceil(Math.hypot(point.x - a.x, point.y - a.y) / step));
      for (let i = 1; i <= n; i++) out.push(a.x + (point.x - a.x) * i / n, a.y + (point.y - a.y) * i / n);
    });
  // Joined letters meet at the join point: ink near the start of the entry
  // and the end of the exit stroke is the join, everything else the letter.
  const near: { x: number; y: number }[] = [];
  const entryStroke = form.strokes[0], exitPoints = form.strokes[exitStroke];
  if (cutEntry && form.entry && entryStroke?.length) near.push(entryStroke[0]!);
  if (cutExit && form.exit && exitPoints?.length) near.push(exitPoints.at(-1)!);
  const kept: number[] = [];
  for (let i = 0; i < out.length; i += 2) {
    if (near.some(p => Math.hypot(out[i]! - p.x, out[i + 1]! - p.y) < JOIN_PIECE)) continue;
    kept.push(out[i]! - origin, out[i + 1]!);
  }
  out.length = 0;
  out.push(...kept);
  const result = Float64Array.from(out);
  byKey.set(key, result);
  return result;
}

function closest(a: Float64Array, b: Float64Array, offset: number, limit: number) {
  let best = Infinity;
  const limit2 = limit * limit;
  for (let i = 0; i < b.length; i += 2) {
    const x = b[i]! + offset, y = b[i + 1]!;
    for (let j = 0; j < a.length; j += 2) {
      const dx = x - a[j]!, dy = y - a[j + 1]!;
      const d2 = dx * dx + dy * dy;
      if (d2 < best) { best = d2; if (best < limit2 * 0.01) return Math.sqrt(best); }
    }
  }
  return Math.sqrt(best);
}

/** Closest approach of two neighbouring letters placed `offset` font units apart. */
export function letterGap(previous: LetterForm, next: LetterForm, offset: number, joined: boolean, step = 6) {
  return closest(letterCore(previous, false, joined, step), letterCore(next, joined, false, step), offset, CORE_CLEARANCE);
}

/**
 * A quick estimate of letterGap for choosing forms: the letter's core reduced
 * to its leftmost and rightmost ink in rows of PROFILE_ROW units, compared
 * row by row and with the neighbouring rows.
 */
const PROFILE_ROW = 16, PROFILE_TOP = -560, PROFILE_ROWS = 60;
const profileCache = new WeakMap<Float64Array, { left: Float64Array; right: Float64Array }>();
function profile(core: Float64Array) {
  let cached = profileCache.get(core);
  if (cached) return cached;
  const left = new Float64Array(PROFILE_ROWS).fill(Infinity), right = new Float64Array(PROFILE_ROWS).fill(-Infinity);
  for (let i = 0; i < core.length; i += 2) {
    const row = Math.floor((core[i + 1]! - PROFILE_TOP) / PROFILE_ROW);
    if (row < 0 || row >= PROFILE_ROWS) continue;
    left[row] = Math.min(left[row]!, core[i]!);
    right[row] = Math.max(right[row]!, core[i]!);
  }
  profileCache.set(core, cached = { left, right });
  return cached;
}
const pairGaps = new WeakMap<LetterForm, Map<LetterForm, number>>();
/** Estimated closest approach of `next` placed `offset` units after `previous`; cached per pair,
 * since the planner always passes the previous letter's advance and the pair's own join. */
export function estimatedGap(previous: LetterForm, next: LetterForm, offset: number, joined: boolean) {
  let byNext = pairGaps.get(previous);
  if (!byNext) pairGaps.set(previous, byNext = new Map());
  const cached = byNext.get(next);
  if (cached !== undefined) return cached;
  const a = profile(letterCore(previous, false, joined, 8)), b = profile(letterCore(next, joined, false, 8));
  let best = Infinity;
  for (let row = 0; row < PROFILE_ROWS; row++) {
    if (a.right[row] === -Infinity) continue;
    for (let near = Math.max(0, row - 1); near <= Math.min(PROFILE_ROWS - 1, row + 1); near++) {
      if (b.left[near] === Infinity) continue;
      const dx = Math.max(0, offset + b.left[near]! - a.right[row]!);
      const dy = Math.max(0, Math.abs(near - row) * PROFILE_ROW - PROFILE_ROW);
      best = Math.min(best, Math.hypot(dx, dy));
    }
  }
  byNext.set(next, best);
  return best;
}

/** How far (font units) `next` must move right so that it keeps CORE_CLEARANCE from `previous`. */
export function clearanceShift(previous: LetterForm, next: LetterForm, offset: number, joined: boolean, maximum = 100) {
  for (let shift = 0; shift <= maximum; shift += 4)
    if (letterGap(previous, next, offset + shift, joined) >= CORE_CLEARANCE) return shift;
  return maximum;
}

export type PlannedLetter = {
  char: string;
  forms: LetterForm[];
  /** initial | medial | final | any (letterPosition). */
  position: string;
  /** Form used the last time this character was written. */
  previous?: number;
  /** A form that must not be chosen here (the same letter earlier in the word). */
  avoid?: number;
  afterLift?: boolean;
};

/**
 * Chooses the written forms of one word together (Viterbi over the letters).
 * Letters that followed each other in a photographed word are kept together,
 * so common words and syllables reuse real joins; other neighbours need
 * joins at the same height and direction. A seeded preference per letter
 * keeps every occurrence of a word different. Units: body height 200.
 */
export function planConnectedForms(letters: PlannedLetter[], seed: number, occurrence: number, maxCandidates = 40): number[] {
  const plan = viterbiForms(letters, seed, occurrence, maxCandidates);
  // A letter repeated inside one word is written again, not copied: replan
  // with the earlier choice as the "previous" form of the later occurrence.
  for (let pass = 0; pass < 2; pass++) {
    const seen = new Map<string, number>();
    let repeat = -1;
    plan.forEach((index, i) => {
      if (index < 0 || repeat >= 0) return;
      if (seen.get(letters[i]!.char) === index) repeat = i;
      else seen.set(letters[i]!.char, index);
    });
    if (repeat < 0) break;
    letters = letters.map((letter, i) => i === repeat ? { ...letter, previous: plan[repeat], avoid: plan[repeat] } : letter);
    plan.splice(0, plan.length, ...viterbiForms(letters, seed, occurrence, maxCandidates));
  }
  return plan;
}

type PairTerms = { syllable: boolean; joined: boolean; base: number; crowding?: number };
const pairCache = new WeakMap<LetterForm, Map<LetterForm, PairTerms>>();
function pairTerms(a: LetterForm, b: LetterForm): PairTerms {
  let byNext = pairCache.get(a);
  if (!byNext) pairCache.set(a, byNext = new Map());
  const cached = byNext.get(b);
  if (cached) return cached;
  const joined = Boolean(a.exit && b.entry);
  const terms: PairTerms = { syllable: Boolean(a.source && sourceKey(a, 1) === b.source), joined, base: 0 };
  if (!terms.syllable) {
    // One word is written in one sitting: letters from the same notebook page
    // share their width, roundness and pressure.
    let cost = a.style && b.style && a.style !== b.style ? 0.6 : 0;
    if (joined) {
      const pa = anchorPoint(a, a.exit), pb = anchorPoint(b, b.entry);
      const dy = pa && pb ? Math.abs(pa.y - pb.y) / 200 : 1;
      cost += 3 * dy * dy + 1.2 * dy;
      const da = direction(a, a.exit!, true), db = direction(b, b.entry!, false);
      if (da && db) cost += 0.6 * (1 - (da.x * db.x + da.y * db.y)) / 2;
    } else {
      // A pen lift recorded on both sides (a letter that ended, a letter
      // that started afresh) is part of the handwriting; a lift with a
      // dangling exit or lead-in is less natural. A lead-in that can be cut
      // back to its hook (as at the start of a word) hangs less.
      if (b.entry && !startsCleanly(b)) cost += 1.4;
      else if (a.exit) cost += 0.5;
      else if (b.entry) cost += 0.25;
    }
    terms.base = cost;
    // Letters from different words must not run into each other: the
    // author keeps clear paper between neighbours outside their joins.
    if (a.advance !== undefined) {
      const gap = estimatedGap(a, b, a.advance, joined);
      if (gap < 2 * CORE_CLEARANCE) terms.crowding = 1.5 * ((2 * CORE_CLEARANCE - gap) / (2 * CORE_CLEARANCE)) ** 2;
    }
  }
  byNext.set(b, terms);
  return terms;
}

function viterbiForms(letters: PlannedLetter[], seed: number, occurrence: number, maxCandidates: number) {
  const candidates = letters.map((letter, i) => {
    const usable = letter.forms.map((form, index) => ({ form, index })).filter(({ form }) => form.strokes.length);
    // Inside a word a pen lift is written as a word ending followed by a
    // fresh beginning, so every form can stand there; the ends of the word
    // keep forms recorded at a word's start or end.
    const placed = usable.filter(({ form, index }) => index !== letter.avoid &&
      (letter.position === "medial" || !form.position || form.position === "any" || form.position === letter.position));
    const pool = placed.length ? placed : usable;
    if (pool.length <= maxCandidates) return pool;
    const before = letters[i - 1]?.char ?? "", after = letters[i + 1]?.char ?? "";
    const fits = (form: LetterForm) => form.context
      ? Number(form.context.before === before) + Number(form.context.after === after) : 0;
    return [...pool].sort((a, b) => fits(b.form) - fits(a.form) ||
      unit(seed, occurrence, i, a.index) - unit(seed, occurrence, i, b.index)).slice(0, maxCandidates);
  });
  // Real continuations of the previous letter's candidates are always offered.
  for (let i = 1; i < letters.length; i++) {
    const offered = new Set(candidates[i]!.map(c => c.index));
    const bySource = new Map(letters[i]!.forms.map((form, index) => [form.source, index]));
    for (const { form } of candidates[i - 1]!) {
      const next = bySource.get(sourceKey(form, 1));
      if (next !== undefined && !offered.has(next) && next !== letters[i]!.avoid && letters[i]!.forms[next]!.strokes.length) {
        offered.add(next);
        candidates[i]!.push({ form: letters[i]!.forms[next]!, index: next });
      }
    }
  }
  const unary = (i: number, form: LetterForm, index: number) => {
    const letter = letters[i]!;
    let cost = unit(seed, occurrence, i, index, 7) * 1.1;
    if (index === letter.previous) cost += 0.8;
    // A word starts without a join and ends without one, as it was written.
    // A joined body at the start of a word keeps its shallow join as a leg,
    // so real word beginnings win even over a recorded syllable; a join too
    // short to cut back would stand before the word like a stroke (о as э).
    if ((letter.position === "initial" || letter.afterLift) && form.entry) cost += startsCleanly(form) ? 2.6 : 3.8;
    // A join left at the end of a word points into the space and seems to
    // link the next word.
    if (letter.position === "final" && form.exit) cost += 1.2;
    if (letter.position === "medial" && form.position && form.position !== "medial" && form.position !== "any") cost += 0.3;
    return cost;
  };
  // How often the author lifts the pen after each letter, from the letters
  // written inside words: a medial form without an exit was followed by a
  // lift. Each pair draws its own decision so lifts appear as often as in
  // the notes and in the same places (after р, д, з, т…).
  const liftRate = letters.map(letter => {
    const recorded = letter.forms.find(form => typeof form.lift === "number")?.lift;
    if (recorded !== undefined) return recorded;
    const inside = letter.forms.filter(form => form.position === "medial");
    return inside.length >= 3 ? inside.filter(form => !form.exit).length / inside.length : 0.2;
  });
  const wantsLift = letters.map((_, i) => i > 0 && unit(seed, occurrence, i, 13) < liftRate[i - 1]!);
  const pair = (a: LetterForm, aChar: string, b: LetterForm, bChar: string, i: number) => {
    const terms = pairTerms(a, b);
    // A recorded syllable is kept, but not a word cut out of a longer one.
    if (terms.syllable) return letters[i]!.position === "final" && b.exit ? -0.6 : -2.2;
    let cost = terms.base;
    if (terms.joined) {
      if (wantsLift[i]) cost += 1.8;
    } else if (!wantsLift[i]) cost += 1.2;
    if (b.context?.before === aChar) cost -= 0.35;
    if (a.context?.after === bChar) cost -= 0.35;
    if (terms.crowding !== undefined) cost += terms.crowding;
    return cost;
  };
  const best: number[][] = [], back: number[][] = [];
  candidates.forEach((list, i) => {
    best[i] = [];
    back[i] = [];
    list.forEach(({ form, index }, c) => {
      const own = unary(i, form, index);
      if (!i || !candidates[i - 1]!.length) {
        best[i]![c] = own;
        back[i]![c] = -1;
        return;
      }
      let value = Infinity, from = 0;
      candidates[i - 1]!.forEach((previous, p) => {
        const total = best[i - 1]![p]! + pair(previous.form, letters[i - 1]!.char, form, letters[i]!.char, i);
        if (total < value) { value = total; from = p; }
      });
      best[i]![c] = own + value;
      back[i]![c] = from;
    });
  });
  const plan = letters.map(() => -1);
  let last = letters.length - 1;
  while (last >= 0 && !candidates[last]!.length) last--;
  if (last < 0) return plan;
  let c = best[last]!.indexOf(Math.min(...best[last]!));
  for (let i = last; i >= 0; i--) {
    if (!candidates[i]!.length) { c = -1; continue; }
    if (c < 0) c = best[i]!.indexOf(Math.min(...best[i]!));
    plan[i] = candidates[i]![c]!.index;
    c = back[i]![c]!;
  }
  return plan;
}

/** Whether the incoming join can be cut back to a short hook (withoutLeadIn). */
const cleanStarts = new WeakMap<LetterForm, boolean>();
function startsCleanly(form: LetterForm) {
  let clean = cleanStarts.get(form);
  if (clean === undefined) cleanStarts.set(form, clean = withoutLeadIn(form) !== form);
  return clean;
}

/** The same letter without its incoming join, for the start of a word. */
export function withoutLeadIn(form: LetterForm): LetterForm {
  const first = form.strokes[0];
  if ((!form.entry && !form.leadIn) || !first) return form;
  const length = first.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - first[i]!.x, p.y - first[i]!.y), 0);
  // A short separate join piece would be left hanging before the word. It
  // lies low and before the letter; a short piece over the letter is a part
  // of it that the trace split off (the first arm of у, the first stem of т).
  const others = form.strokes.slice(1).flat();
  const detached = Boolean(form.entry) && form.strokes.length > 1 && length < 70 && form.exit?.stroke !== 0 &&
    Math.max(...first.map(p => p.x)) <= Math.min(...others.map(p => p.x)) + 15 &&
    Math.min(...first.map(p => p.y)) > -110;
  if (!detached && (!form.leadIn || form.leadIn >= first.length - 1)) return form;
  const strokes = detached ? form.strokes.slice(1) : [first.slice(form.leadIn), ...form.strokes.slice(1)];
  // The letter starts at its x-height body; a loop below the line may reach
  // further left.
  const points = strokes.flat(), body = points.filter(p => p.y > -210 && p.y < 50);
  const left = Math.min(...(body.length ? body : points).map(p => p.x));
  const shift = !form.exit ? undefined : detached ? { ...form.exit, stroke: form.exit.stroke - 1 }
    : form.exit.stroke === 0 && form.exit.point !== undefined
      ? { ...form.exit, point: form.exit.point - form.leadIn! } : form.exit;
  const { entry: _entry, leadIn: _leadIn, ...rest } = form;
  return { ...rest, strokes, exit: shift, originX: left,
    ...(form.advance !== undefined ? { advance: Math.max(20, form.advance - left) } : {}) };
}

export function formGlyph(form: LetterForm, codePoint: number) {
  const points = form.strokes.flat();
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  points.forEach((p) => {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  });
  return {
    codePoint,
    ...(form.originX !== undefined ? { originX: form.originX } : {}),
    points,
    flags: form.strokes.flatMap((s) => s.map((_, i) => (i ? 1 : 0))),
    bounds: points.length
      ? { minX, maxX, minY, maxY }
      : { minX: 0, maxX: 0, minY: 0, maxY: 0 },
  };
}

// Translation-invariant fingerprint, retaining stroke order and normalized shape.
export function trajectoryFingerprint(strokes: FontStroke[]) {
  const points = strokes.flat();
  if (!points.length) return "";
  const origin = points[0]!;
  return strokes
    .map((s) =>
      s
        .map(
          (p) =>
            `${Math.round((p.x - origin.x) * 10)},${Math.round((p.y - origin.y) * 10)}`,
        )
        .join(";"),
    )
    .join("|");
}

export function repeatedForms(forms: LetterForms) {
  return Object.entries(forms)
    .flatMap(([character, variants]) => {
      const keys = variants
        .filter((f) => f.strokes.length)
        .map((f) => trajectoryFingerprint(f.strokes));
      const distinct = new Set(keys).size;
      return keys.length ? [{ character, count: keys.length, distinct }] : [];
    })
    .sort((a, b) => a.distinct - b.distinct);
}

export type TrajectoryReport = {
  character: string;
  count: number;
  distinct: number;
  shapes: string[];
};
export function mergeTrajectoryReports(
  reports: TrajectoryReport[],
): TrajectoryReport[] {
  const merged = new Map<string, TrajectoryReport>();
  reports.forEach((r) => {
    const previous = merged.get(r.character);
    const shapes = [...new Set([...(previous?.shapes || []), ...r.shapes])];
    merged.set(r.character, {
      character: r.character,
      count: r.count + (previous?.count || 0),
      shapes,
      distinct: shapes.length,
    });
  });
  return [...merged.values()].sort(
    (a, b) => b.count / b.distinct - a.count / a.distinct,
  );
}
