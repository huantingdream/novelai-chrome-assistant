import { orderedPrompt, positive } from "./prompt.ts";
import type { Preset, Fields } from "./model.ts";
export type Last = {
  output: string;
  prefix: string;
  suffix: string;
  subject: string;
};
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
  let subject = cur.prompt.trim();
  if (original !== undefined && original.trim() === subject)
    last = {
      output: subject,
      subject: p.values.prompt,
      prefix: p.values.style,
      suffix: p.values.quality,
    };
  if (last) {
    if (subject === last.output.trim()) subject = last.subject;
    else {
      if (last.prefix && subject.startsWith(last.prefix + ", "))
        subject = subject.slice(last.prefix.length + 2);
      if (last.suffix && subject.endsWith(", " + last.suffix))
        subject = subject.slice(0, -last.suffix.length - 2);
    }
  }
  let prefix = has("style") ? p.values.style.trim() : "",
    suffix = has("quality") ? p.values.quality.trim() : "";
  if (last) {
    const current = cur.prompt.trim();
    if (
      !has("style") &&
      last.prefix &&
      (current === last.output.trim() || current.startsWith(last.prefix + ", "))
    )
      prefix = last.prefix;
    if (
      !has("quality") &&
      last.suffix &&
      (current === last.output.trim() || current.endsWith(", " + last.suffix))
    )
      suffix = last.suffix;
  }
  if (has("prompt") && p.mode !== "combine") subject = p.values.prompt.trim();
  if (p.mode === "combine" && has("prompt")) {
    const [before, after] = p.values.prompt.split("{subject}");
    if (
      !after &&
      !p.values.prompt.includes("{subject}") &&
      subject === before.trim()
    )
      subject = "";
    if (!has("style")) prefix = "";
    if (!has("quality")) suffix = "";
    prefix = [prefix, before?.trim().replace(/,\s*$/, "")]
      .filter(Boolean)
      .join(", ");
    suffix = [after?.trim().replace(/^,\s*/, ""), suffix]
      .filter(Boolean)
      .join(", ");
  }
  // A manually split preset can intentionally repeat a weighted tag. Only
  // dedupe when wrapping the current page's text.
  if (!has("prompt") || p.mode === "combine") {
    if (prefix && subject.startsWith(prefix + ", "))
      subject = subject.slice(prefix.length + 2);
    if (suffix && subject.endsWith(", " + suffix))
      subject = subject.slice(0, -suffix.length - 2);
    if (subject === prefix || subject === suffix) subject = "";
  }
  return {
    prefix,
    suffix,
    subject,
    output: [prefix, subject, suffix].filter(Boolean).join(", "),
  };
}
