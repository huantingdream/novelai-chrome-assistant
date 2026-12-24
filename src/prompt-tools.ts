import { normalizePromptLines } from "./snippets.ts";

export interface PromptLint {
  tags: number;
  chars: number;
  warnings: string[];
}

const WEIGHT_RE = /^(-?\d+(?:\.\d+)?)::([\s\S]+)::$/;

export function roundWeight(w: number): number {
  return Math.round(w * 20) / 20;
}

export function clampWeight(w: number): number {
  return Math.max(0.1, Math.min(3.0, roundWeight(w)));
}

export function formatWeightNumber(w: number): string {
  const rounded = roundWeight(w);
  return Number.isInteger(rounded) ? rounded.toFixed(1) : String(rounded);
}

/**
 * Wraps a prompt fragment with NovelAI V4/V4.5 weight syntax `w::text::`.
 * Weight 1 (within floating-point epsilon) unwraps any outer weight wrapper.
 */
export function applyWeight(text: string, weight: number): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const w = clampWeight(weight);
  const m = trimmed.match(WEIGHT_RE);
  const inner = m ? m[2].trim() : trimmed;
  if (Math.abs(w - 1) < 0.001) return inner;
  return `${formatWeightNumber(w)}::${inner}::`;
}

/**
 * Steps the numeric weight of a selected fragment up or down by `delta` (e.g. +0.1 / -0.1).
 */
export function stepSelectionWeight(text: string, delta: number): string {
  const trimmed = text.trim();
  if (!trimmed) return text;
  const m = trimmed.match(WEIGHT_RE);
  const current = m ? Number(m[1]) : 1;
  const base = Number.isFinite(current) && current > 0 ? current : 1;
  const next = clampWeight(base + delta);
  const lead = text.match(/^\s*/)?.[0] ?? "";
  const trail = text.match(/\s*$/)?.[0] ?? "";
  return lead + applyWeight(trimmed, next) + trail;
}

/**
 * Wraps selected text with NovelAI random-choice syntax `||a|b||`.
 */
export function wrapChoice(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "||option1|option2||";
  if (/^\|\|[\s\S]+\|\|$/.test(trimmed)) return text;
  const lead = text.match(/^\s*/)?.[0] ?? "";
  const trail = text.match(/\s*$/)?.[0] ?? "";
  const body = trimmed.includes("|")
    ? trimmed
    : trimmed
        .split(/[,，、]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .join("|");
  return `${lead}||${body || trimmed}||${trail}`;
}

/**
 * Splits a prompt string into top-level comma-separated tags, preserving nested
 * weight groups (`1.2::a, b::`), braces (`{...}`), brackets (`[...]`), and choices (`||a|b||`).
 */
export function splitTopLevelTags(text: string): string[] {
  const clean = normalizePromptLines(text);
  if (!clean) return [];
  const out: string[] = [];
  let buf = "";
  let brace = 0;
  let bracket = 0;
  let paren = 0;
  let inWeight = false;
  let inChoice = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (ch === "|" && next === "|") {
      inChoice = !inChoice;
      buf += "||";
      i++;
      continue;
    }
    if (ch === ":" && next === ":") {
      inWeight = !inWeight;
      buf += "::";
      i++;
      continue;
    }
    if (ch === "{") brace++;
    else if (ch === "}" && brace > 0) brace--;
    else if (ch === "[") bracket++;
    else if (ch === "]" && bracket > 0) bracket--;
    else if (ch === "(") paren++;
    else if (ch === ")" && paren > 0) paren--;
    if (
      (ch === "," || ch === "，" || ch === "\n") &&
      brace === 0 &&
      bracket === 0 &&
      paren === 0 &&
      !inWeight &&
      !inChoice
    ) {
      const item = buf.trim();
      if (item) out.push(item);
      buf = "";
      continue;
    }
    buf += ch;
  }
  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}

/**
 * Cleans redundant spaces/commas and removes exact duplicate tags (case-insensitive),
 * preserving the original order and line grouping where practical.
 */
export function cleanAndDedupePrompt(text: string): string {
  const clean = normalizePromptLines(text);
  if (!clean) return "";
  const seen = new Set<string>();
  const lines = clean.split("\n");
  const outLines: string[] = [];
  for (const line of lines) {
    const tags = splitTopLevelTags(line);
    const kept: string[] = [];
    for (const raw of tags) {
      const norm = raw.replace(/\s+/g, " ").trim();
      const key = norm.toLowerCase();
      if (!norm || seen.has(key)) continue;
      seen.add(key);
      kept.push(norm);
    }
    if (kept.length) outLines.push(kept.join(", "));
  }
  return outLines.join(",\n");
}

/**
 * Lightweight syntax linter for NovelAI prompts: checks unbalanced braces, brackets,
 * parentheses, `::` weight delimiters, and `||` choice delimiters.
 */
export function lintPrompt(text: string): PromptLint {
  const clean = normalizePromptLines(text);
  if (!clean) return { tags: 0, chars: 0, warnings: [] };
  const warnings: string[] = [];
  let brace = 0;
  let bracket = 0;
  let paren = 0;
  let weightMarks = 0;
  let choiceMarks = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (ch === ":" && next === ":") {
      weightMarks++;
      i++;
      continue;
    }
    if (ch === "|" && next === "|") {
      choiceMarks++;
      i++;
      continue;
    }
    if (ch === "{") brace++;
    else if (ch === "}") brace--;
    else if (ch === "[") bracket++;
    else if (ch === "]") bracket--;
    else if (ch === "(") paren++;
    else if (ch === ")") paren--;
  }
  if (brace !== 0) warnings.push(brace > 0 ? "缺少闭合 }" : "多出 }");
  if (bracket !== 0) warnings.push(bracket > 0 ? "缺少闭合 ]" : "多出 ]");
  if (paren !== 0) warnings.push(paren > 0 ? "缺少闭合 )" : "多出 )");
  if (weightMarks % 2 !== 0) warnings.push("权重 :: 未成对闭合");
  if (choiceMarks % 2 !== 0) warnings.push("随机 || 未成对闭合");
  const tags = splitTopLevelTags(clean).length;
  return { tags, chars: clean.length, warnings };
}
