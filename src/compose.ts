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
  let subject = cur.prompt.trim();
  if (last) {
    if (subject === last.output) subject = last.subject;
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
      (current === last.output || current.startsWith(last.prefix + ", "))
    )
      prefix = last.prefix;
    if (
      !has("quality") &&
      last.suffix &&
      (current === last.output || current.endsWith(", " + last.suffix))
    )
      suffix = last.suffix;
  }
  if (has("prompt") && p.mode !== "combine") subject = p.values.prompt.trim();
  if (p.mode === "combine" && has("prompt")) {
    const [before, after] = p.values.prompt.split("{subject}");
    if (!has("style")) prefix = "";
    if (!has("quality")) suffix = "";
    prefix = [prefix, before?.trim().replace(/,\s*$/, "")]
      .filter(Boolean)
      .join(", ");
    suffix = [after?.trim().replace(/^,\s*/, ""), suffix]
      .filter(Boolean)
      .join(", ");
  }
  if (prefix && subject.startsWith(prefix + ", "))
    subject = subject.slice(prefix.length + 2);
  if (suffix && subject.endsWith(", " + suffix))
    subject = subject.slice(0, -suffix.length - 2);
  if (subject === prefix || subject === suffix) subject = "";
  return {
    prefix,
    suffix,
    subject,
    output: [prefix, subject, suffix].filter(Boolean).join(", "),
  };
}
