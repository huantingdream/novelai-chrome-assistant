// Keep recognition local. Match whole tags, never fragments of descriptions.
export const positive = ["style", "prompt", "quality"] as const;
export type Group = (typeof positive)[number];
export type Parts = Record<Group, string>;
const marker = { style: "S", prompt: "P", quality: "Q" };
const styles = new Set([
  "watercolor",
  "watercolor painting",
  "watercolor (medium)",
  "watercolour",
  "gouache",
  "oil painting",
  "oil painting (medium)",
  "acrylic painting",
  "acrylic paint (medium)",
  "pastel (medium)",
  "colored pencil (medium)",
  "pencil drawing",
  "pencil (medium)",
  "graphite (medium)",
  "ink painting",
  "ink wash painting",
  "ink (medium)",
  "traditional media",
  "digital media",
  "digital painting",
  "digital art",
  "anime style",
  "anime art",
  "anime coloring",
  "anime screencap",
  "manga style",
  "manga (medium)",
  "pixel art",
  "pixel art style",
  "illustration",
  "flat color",
  "flat colors",
  "cel shading",
  "cell shading",
  "soft shading",
  "painterly",
  "painterly style",
  "sketch",
  "sketch (art)",
  "lineart",
  "line art",
  "monochrome",
  "greyscale",
  "grayscale",
  "comic style",
  "comic book style",
  "retro artstyle",
  "retro style",
  "photorealistic",
  "realistic",
  "semi-realistic",
  "3d render",
  "3d (artwork)",
  "vector art",
  "ukiyo-e",
  "sumi-e",
  "impasto",
  "impressionism",
  "art nouveau",
  "art deco",
  "stained glass (style)",
  "水彩",
  "水彩画",
  "水彩风格",
  "油画",
  "油画风格",
  "水墨画",
  "水墨风",
  "日系插画",
  "动漫风",
  "动漫风格",
  "像素画",
  "像素风",
  "线稿",
  "厚涂",
  "平涂",
  "赛璐璐",
  "素描",
  "漫画风",
  "写实风格",
]);
const quality = new Set([
  "masterpiece",
  "best quality",
  "amazing quality",
  "great quality",
  "very high quality",
  "highest quality",
  "high quality",
  "ultra quality",
  "ultra high quality",
  "excellent quality",
  "exceptional quality",
  "absurdres",
  "incredibly absurdres",
  "highres",
  "high resolution",
  "very high resolution",
  "ultra high res",
  "ultra high resolution",
  "very aesthetic",
  "aesthetic",
  "extremely aesthetic",
  "beautiful color",
  "beautiful colors",
  "highly detailed",
  "ultra detailed",
  "ultra-detailed",
  "extremely detailed",
  "very detailed",
  "intricate details",
  "high detail",
  "super detailed",
  "finely detailed",
  "4k",
  "8k",
  "uhd",
  "no watermark",
  "no text",
  "杰作",
  "神作",
  "最佳质量",
  "最高质量",
  "高质量",
  "高画质",
  "超高质量",
  "高分辨率",
  "超高分辨率",
  "高清",
  "超清",
  "高细节",
  "极致细节",
  "细节丰富",
  "精细细节",
  "高审美",
]);
const pairs: Record<string, string> = {
  "{": "}",
  "(": ")",
  "[": "]",
  "（": "）",
  "【": "】",
  "「": "」",
  "“": "”",
};
const closing = new Set(Object.values(pairs));
type Tag = { text: string; start: number; end: number };
// Only commas and line breaks outside a balanced expression are separators.
// An incomplete expression is left intact until the user finishes editing it.
function scan(input: string): Tag[] | undefined {
  const stack: string[] = [],
    tags: Tag[] = [];
  let start = 0;
  function push(end: number) {
    const raw = input.slice(start, end),
      text = raw.trim();
    if (text)
      tags.push({
        text,
        start: start + raw.length - raw.trimStart().length,
        end: start + raw.trimEnd().length,
      });
    start = end + 1;
  }
  for (let i = 0; i < input.length; i++) {
    const c = input[i],
      top = stack.at(-1);
    if (c === "\\") {
      i++;
      continue;
    }
    if (top === '"') {
      if (c === top) stack.pop();
      continue;
    }
    if (c === '"') {
      stack.push(c);
      continue;
    }
    if (c === "|" && input[i + 1] === "|") {
      if (top === "||") stack.pop();
      else stack.push("||");
      i++;
      continue;
    }
    if (c === ":" && input[i + 1] === ":") {
      if (top === "::") stack.pop();
      else stack.push("::");
      i++;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (closing.has(c)) {
      if (stack.pop() !== c) return;
    } else if (!stack.length && ",，、\r\n".includes(c)) push(i);
  }
  if (stack.length) return;
  push(input.length);
  return tags;
}
export function tagsOf(s: string): string[] {
  return scan(s)?.map((t) => t.text) ?? (s.trim() ? [s.trim()] : []);
}
function classify(text: string, depth = 0): Group {
  if (depth > 10 || text.includes("|") || text.includes("\\,")) return "prompt";
  // Strip a wrapper for classification only. Preserve its original spelling,
  // weight and contents, including commas, when moving the tag.
  const weight = text.match(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)::([\s\S]+)::$/);
  const paren = text.match(/^\(([\s\S]+):[+-]?(?:\d+(?:\.\d*)?|\.\d+)\)$/);
  const inside =
    weight?.[1] ??
    paren?.[1] ??
    (pairs[text[0]] === text.at(-1) ? text.slice(1, -1) : undefined);
  if (inside !== undefined) {
    const parts = scan(inside);
    if (!parts?.length) return "prompt";
    const kinds = parts.map((t) => classify(t.text, depth + 1));
    return kinds.every((k) => k === kinds[0]) ? kinds[0] : "prompt";
  }
  const tag = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[_\s]+/g, " ")
    .trim();
  if (quality.has(tag)) return "quality";
  if (
    styles.has(tag) ||
    /^(?:artist|style|art style|画师|画风|風格|风格) *: *[^:,|{}[\]]/.test(
      tag,
    ) ||
    /^.+ \((?:style|medium)\)$/.test(tag)
  )
    return "style";
  return "prompt";
}
export function splitPrompt(original: string): Parts & { layout?: string } {
  const raw = { prompt: original, style: "", quality: "" };
  const tags = scan(original);
  if (!tags?.length) return raw;
  const groups: Record<Group, string[]> = {
    prompt: [],
    style: [],
    quality: [],
  };
  let layout = "",
    at = 0;
  for (const { text, start, end } of tags) {
    const key = classify(text);
    groups[key].push(text);
    layout += original.slice(at, start) + marker[key];
    at = end;
  }
  if (!groups.quality.length && !groups.style.length) return raw;
  const split = {
    style: groups.style.join(", "),
    prompt: groups.prompt.join(", "),
    quality: groups.quality.join(", "),
    layout: layout + original.slice(at),
  };
  if (positive.some((k) => split[k].length > 60000)) return raw;
  return split;
}
// Store punctuation and field markers only. No extra copy of unchecked text
// can enter preset storage or sync. Ignore stale or invalid layouts.
export function orderedPrompt(values: Parts, layout?: string) {
  if (!layout || /[^PSQ,，、\s]/u.test(layout)) return;
  const groups = {
    P: tagsOf(values.prompt),
    S: tagsOf(values.style),
    Q: tagsOf(values.quality),
  };
  const index = { P: 0, S: 0, Q: 0 };
  const output = layout.replace(/[PSQ]/g, (m) => {
    const k = m as keyof typeof groups;
    return groups[k][index[k]++] ?? "";
  });
  if (
    index.P === groups.P.length &&
    index.S === groups.S.length &&
    index.Q === groups.Q.length
  )
    return output;
}

export function moveTag(values: Parts, from: Group, index: number, to: Group) {
  const source = tagsOf(values[from]);
  const [tag] = source.splice(index, 1);
  if (!tag || from === to) return {};
  return {
    [from]: source.join(", "),
    [to]: [values[to].trim(), tag].filter(Boolean).join(", "),
  };
}
