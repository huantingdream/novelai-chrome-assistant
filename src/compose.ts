import { orderedPrompt, positive } from "./prompt.ts";
import { cleanFragment, normalizePromptLines } from "./snippets.ts";
import type { Preset, Fields } from "./model.ts";
export type Last = {
  output: string;
  prefix: string;
  suffix: string;
  subject: string;
};

function stripLeadingSegment(text: string, prefix: string): string | null {
  const cleanPrefix = cleanFragment(prefix);
  if (!cleanPrefix || !text.startsWith(cleanPrefix)) return null;
  const rest = text.slice(cleanPrefix.length);
  if (!rest) return "";
  if (/^[,，、\s]+/.test(rest)) return rest.replace(/^[,，、\s]+/, "");
  return null;
}

function stripTrailingSegment(text: string, suffix: string): string | null {
  const cleanSuffix = cleanFragment(suffix);
  if (!cleanSuffix || !text.endsWith(cleanSuffix)) return null;
  const head = text.slice(0, -cleanSuffix.length);
  if (!head) return "";
  if (/[,，、\s]+$/.test(head)) return head.replace(/[,，、\s]+$/, "");
  return null;
}

function joinLines(parts: string[]): string {
  return parts.map(cleanFragment).filter(Boolean).join(",\n");
}

export function compose(p: Preset, cur: Fields, last?: Last) {
  const has = (k: Preset["apply"][number]) =>
    p.saved.includes(k) && p.apply.includes(k);
  const original = orderedPrompt(p.values, p.layout);
  if (
    original !== undefined &&
    p.mode !== "combine" &&
    has("prompt") &&
    positive.every((k) => !p.values[k] || has(k))
  ) {
    return {
      output: original,
      prefix: p.values.style,
      subject: p.values.prompt,
      suffix: p.values.quality,
    };
  }
  const normalizedCurrent = normalizePromptLines(cur.prompt);
  let subject = normalizedCurrent;
  if (
    original !== undefined &&
    normalizePromptLines(original) === normalizedCurrent
  )
    last = {
      output: normalizedCurrent,
      subject: p.values.prompt,
      prefix: p.values.style,
      suffix: p.values.quality,
    };
  if (last) {
    const lastOut = normalizePromptLines(last.output);
    if (subject === lastOut) subject = normalizePromptLines(last.subject);
    else {
      const noPre = last.prefix
        ? stripLeadingSegment(subject, last.prefix)
        : null;
      if (noPre !== null) subject = noPre;
      const noSuf = last.suffix
        ? stripTrailingSegment(subject, last.suffix)
        : null;
      if (noSuf !== null) subject = noSuf;
    }
  }
  let prefix = has("style") ? cleanFragment(p.values.style) : "",
    suffix = has("quality") ? cleanFragment(p.values.quality) : "";
  if (last) {
    const lastOut = normalizePromptLines(last.output);
    if (
      !has("style") &&
      last.prefix &&
      (normalizedCurrent === lastOut ||
        stripLeadingSegment(normalizedCurrent, last.prefix) !== null)
    )
      prefix = cleanFragment(last.prefix);
    if (
      !has("quality") &&
      last.suffix &&
      (normalizedCurrent === lastOut ||
        stripTrailingSegment(normalizedCurrent, last.suffix) !== null)
    )
      suffix = cleanFragment(last.suffix);
  }
  if (has("prompt") && p.mode !== "combine")
    subject = cleanFragment(p.values.prompt);
  if (p.mode === "combine" && has("prompt")) {
    const [before, after] = p.values.prompt.split("{subject}");
    if (
      !after &&
      !p.values.prompt.includes("{subject}") &&
      subject === cleanFragment(before)
    )
      subject = "";
    if (!has("style")) prefix = "";
    if (!has("quality")) suffix = "";
    prefix = joinLines([prefix, before ?? ""]);
    suffix = joinLines([after ?? "", suffix]);
  }
  // A manually split preset can intentionally repeat a weighted tag. Only
  // dedupe when wrapping the current page's text.
  if (!has("prompt") || p.mode === "combine") {
    const noPre = prefix ? stripLeadingSegment(subject, prefix) : null;
    if (noPre !== null) subject = noPre;
    const noSuf = suffix ? stripTrailingSegment(subject, suffix) : null;
    if (noSuf !== null) subject = noSuf;
    const cleanSub = cleanFragment(subject);
    if (cleanSub === prefix || cleanSub === suffix) subject = "";
    else subject = cleanSub;
  }
  return {
    prefix,
    suffix,
    subject,
    output: joinLines([prefix, subject, suffix]),
  };
}
