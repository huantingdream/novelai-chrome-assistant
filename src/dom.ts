import { parseTrial } from "./trial.ts";
import { blank, labels, type Preset, type Fields, type Key } from "./model.ts";
import { compose, type Last } from "./compose.ts";
import { mergePromptText, normalizePromptLines } from "./snippets.ts";
const sleep = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const many = (s: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll<HTMLElement>(s));
const shown = (el: HTMLElement) => {
  if (!el.isConnected) return false;
  if (el.closest('[data-nai-raw-masked="1"]')) return true;
  return (
    !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) &&
    getComputedStyle(el).visibility !== "hidden"
  );
};
const first = (s: string) => many(s).find(shown);
const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "LI",
  "BLOCKQUOTE",
  "PRE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
]);
function readEditableNode(el: HTMLElement): string {
  const lines: string[] = [];
  let inline = "";
  let hasInline = false;
  const flushInline = () => {
    if (hasInline) {
      lines.push(inline);
      inline = "";
      hasInline = false;
    }
  };
  const walkInline = (node: Node, container: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.nodeValue || "")
        .replace(/\u00a0/g, " ")
        .replace(/[\u200b\ufeff]/g, "");
      inline += txt;
      hasInline = true;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const elem = node as HTMLElement;
    if (elem.tagName === "BR") {
      if (elem.classList.contains("ProseMirror-trailingBreak")) return;
      // Ignore a trailing placeholder <br> at the end of a block or container.
      const isTrailing = !elem.nextSibling && elem.parentNode === container;
      if (isTrailing) return;
      inline += "\n";
      hasInline = true;
      return;
    }
    if (BLOCK_TAGS.has(elem.tagName)) {
      flushInline();
      lines.push(readEditableNode(elem));
      return;
    }
    for (const child of Array.from(elem.childNodes))
      walkInline(child, container);
  };
  for (const child of Array.from(el.childNodes)) walkInline(child, el);
  flushInline();
  return lines.join("\n").replace(/\r\n?/g, "\n");
}
const isEditablePrompt = (el?: HTMLElement | null) =>
  Boolean(el && (el.isContentEditable || el.classList.contains("ProseMirror")));
const value = (el?: HTMLElement | null) => {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
    return el.value;
  if (isEditablePrompt(el)) return readEditableNode(el!).trim();
  return el?.innerText?.trim() || el?.textContent?.trim() || "";
};
const samePrompt = (a: string, b: string) =>
  normalizePromptLines(a) === normalizePromptLines(b);
const base = () =>
  first(
    '.prompt-input-box-base-prompt .ProseMirror,.prompt-input-box-prompt .ProseMirror,textarea[aria-label="Prompt"]',
  );
const negative = () =>
  first(
    '.prompt-input-box-undesired-content .ProseMirror,textarea[aria-label="Undesired Content"]',
  );
const roles = () => many(".character-prompt-input").filter(shown);
const exact = (s: string, re: RegExp) =>
  many(s).find((e) => re.test(e.textContent?.trim() || "") && shown(e));
const custom = () => exact("button", /^(Custom|自定义|カスタム)$/i);
const map = {
  model: "Select the Model",
  sampler: "Select a sampler",
  qualityMode: "Quality Preset",
  ucMode: "Undesired Content Preset",
};
const combos = Object.keys(map) as (keyof typeof map)[];
const numbers = ["width", "height", "steps", "guidance", "seed"] as const;
function combo(k: keyof typeof map) {
  return first('[role=combobox][aria-label="' + map[k] + '" i]');
}
function readSelect(k: keyof typeof map) {
  const el = combo(k);
  if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.text || "";
  return value(el?.previousElementSibling as HTMLElement).replace(
    /^(Quality Tags|UC Preset):\s*/i,
    "",
  );
}
function numberBox(k: (typeof numbers)[number]) {
  const names = {
    width: /^(Width|W|宽度)$/i,
    height: /^(Height|H|高度)$/i,
    steps: /^(Steps|步数|ステップ数)$/i,
    guidance: /^(Prompt Guidance|Guidance|引导系数|ガイダンス)$/i,
    seed: /^(Seed|种子|シード)$/i,
  };
  return many(
    "input[type=number],input[placeholder],input[inputmode=numeric],input[aria-label]",
  ).find(
    (e) =>
      shown(e) &&
      [
        e.getAttribute("aria-label"),
        e.getAttribute("placeholder"),
        e.closest("label")?.textContent,
        e.parentElement?.querySelector("span")?.textContent,
      ].some((t) => t && names[k].test(t.trim())),
  );
}
export const ready = () => Boolean(base());
export const generate = () =>
  many("button").find(
    (b) =>
      /^(generate(?:\s+\d+)?\s*images?|generate\b|生成|画像生成)/i.test(
        value(b),
      ) && shown(b),
  );
export function quote() {
  const b = generate(),
    label = value(b);
  if (/\bFree\b|免费|免費|無料/i.test(label)) return 0;
  const price = b?.matches(".image-gen-generate-button")
    ? many("span", b)
        .map(value)
        .find((x) => /^[\d,]+$/.test(x.trim()))
    : undefined;
  if (price) return Number(price.replace(/,/g, ""));
  const match = label.match(/([\d,]+)\s*Anlas/i);
  return match ? Number(match[1].replace(/,/g, "")) : undefined;
}
export function readPageRoles(): { count: number; names: string[] } {
  const list = roles();
  return {
    count: list.length,
    names: list.map((r) => value(r.querySelector("input")).trim()),
  };
}
export function readPageQuote(): { cost?: number; batchSize: number } {
  const b = generate();
  const label = value(b);
  const batchMatch = label.match(/generate\s+(\d+)\s+images?/i);
  const batchSize = Math.max(1, Number(batchMatch?.[1] || 1));
  return { cost: quote(), batchSize };
}
export function visibleMeter() {
  const total = balance();
  for (const b of many('button,[role="button"]')) {
    if (!shown(b) || !b.textContent?.includes("/")) continue;
    const trial = parseTrial(b.innerText || b.textContent);
    if (trial) return { ...trial, ...(total !== undefined ? { total } : {}) };
  }
  return total !== undefined ? { total } : {};
}
export function balance() {
  const el = exact("span", /^Anlas\s*[:：]?$/i);
  const n = el?.parentElement?.nextElementSibling
    ?.querySelector("span")
    ?.textContent?.replace(/[,\s]/g, "");
  return n && /^\d+$/.test(n) ? Number(n) : undefined;
}
function write(el: HTMLElement | undefined, s: string) {
  if (!el || !el.isConnected) return false;
  if (value(el).trim() === s.trim()) return true;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const proto =
      el instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : HTMLTextAreaElement.prototype;
    if (el.disabled || el.readOnly) return false;
    el.focus();
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, s);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur();
  } else {
    el.focus({ preventScroll: true });
    const r = document.createRange();
    r.selectNodeContents(el);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    if (!s) {
      document.execCommand("delete", false);
    } else if (s.includes("\n")) {
      const lines = s.split("\n");
      if (lines[0]) document.execCommand("insertText", false, lines[0]);
      else document.execCommand("delete", false);
      for (let i = 1; i < lines.length; i++) {
        document.execCommand("insertParagraph", false);
        if (lines[i]) document.execCommand("insertText", false, lines[i]);
      }
    } else {
      document.execCommand("insertText", false, s);
    }
    el.blur();
  }
  return true;
}
async function choose(k: keyof typeof map, choice: string) {
  const el = combo(k);
  if (!el || !choice) return false;
  if (readSelect(k) === choice) return true;
  if (el instanceof HTMLSelectElement) {
    const opt = Array.from(el.options).find((o) => o.text === choice);
    if (opt) {
      el.value = opt.value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  } else {
    el.focus();
    el.parentElement?.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
      }),
    );
    await sleep();
    const option = many('[role=option],[id*="-option-"]').find(
      (n) =>
        shown(n) &&
        [value(n), value(n).split("\n")[0]].some(
          (v) => v.toLowerCase() === choice.toLowerCase(),
        ),
    );
    if (!option) {
      el.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
      el.blur();
      return false;
    }
    option.click();
  }
  await sleep(k === "model" ? 350 : 90);
  return readSelect(k).toLowerCase() === choice.toLowerCase();
}
const marks = () =>
  many('.display-grid-images [style*="left:"][style*="top:"]').filter(
    (e) => /^\d+$/.test(value(e)) && e.style.left.endsWith("%") && shown(e),
  );
async function withMarks(fn: (nodes: HTMLElement[]) => Promise<void>) {
  const toggle = custom()?.nextElementSibling as HTMLElement | null;
  const opened = marks().length > 0;
  if (!opened) {
    toggle?.click();
    await sleep(180);
  }
  try {
    await fn(marks());
  } finally {
    if (!opened && marks().length) toggle?.click();
  }
}
function customOn() {
  const b = custom();
  if (!b) return false;
  const parent = b.parentElement!,
    alt = parent.previousElementSibling as HTMLElement | null;
  return (
    !!marks().length ||
    b.getAttribute("aria-pressed") === "true" ||
    (!!alt &&
      getComputedStyle(parent).backgroundColor !== "rgba(0, 0, 0, 0)" &&
      getComputedStyle(parent).backgroundColor !==
        getComputedStyle(alt).backgroundColor)
  );
}
export async function capture(full = true) {
  if (!ready()) throw Error("打开 NovelAI 英文生图页并等待加载");
  const f = blank();
  f.prompt = value(base());
  f.negative = value(negative());
  for (const k of numbers) f[k] = value(numberBox(k));
  for (const k of combos) f[k] = readSelect(k);
  f.custom = customOn();
  f.roles = roles().map((root) => {
    const [p, u] = many(".ProseMirror", root);
    return {
      name: value(root.querySelector("input")),
      prompt: value(p),
      negative: value(u),
      x: 50,
      y: 50,
    };
  });
  if (full && f.custom)
    await withMarks(async (nodes) => {
      for (const n of nodes) {
        const r = f.roles[Number(value(n)) - 1];
        if (r) {
          r.x = parseFloat(n.style.left);
          r.y = parseFloat(n.style.top);
        }
      }
    });
  return f;
}
async function addRole(prompt: string) {
  let parent = exact(
    "div,span",
    /^(Character Prompts|角色提示词|キャラクタープロンプト)$/i,
  );
  const before = roles().length;
  for (let i = 0; i < 5 && parent && !parent.querySelector("button"); i++)
    parent = parent.parentElement ?? undefined;
  const triggerBtn =
    parent &&
    parent.querySelector("button") &&
    parent.querySelectorAll("button").length <= 8
      ? parent.querySelector("button")!
      : exact(
          "button",
          /^\+?\s*(Add Character|添加角色|新增角色|キャラクターを追加)$/i,
        );
  if (!triggerBtn) return false;
  triggerBtn.click();
  await sleep();
  const re = /^\s*(1?girl|female)\b/i.test(prompt)
    ? /^Female$/i
    : /^\s*(1?boy|male)\b/i.test(prompt)
      ? /^Male$/i
      : /^Other$/i;
  many("[data-popper-placement] button, [role=menu] button")
    .find((e) => re.test(value(e)) && shown(e))
    ?.click();
  await sleep(130);
  return roles().length > before;
}
async function fillRole(root: HTMLElement, p: Preset, i: number) {
  const r = p.values.roles[i];
  const boxes = () => many(".ProseMirror", root);
  if (boxes().every((e) => !e.getBoundingClientRect().width)) {
    const buttons = many("button", root.firstElementChild ?? root);
    if (buttons.length === 5) buttons[4].click();
    await sleep(220);
  }
  const selected = boxes().findIndex(shown);
  const activate = async (index: number) => {
    const el = boxes()[index];
    if (el && !shown(el)) {
      const button = many("button", root).find((b) =>
        (index === 0 ? /^Prompt$/i : /^Undesired Content$/i).test(value(b)),
      );
      button?.click();
      await sleep();
    }
    return boxes()[index];
  };
  if (p.apply.includes("roles")) {
    write(root.querySelector("input") ?? undefined, r.name);
    write(await activate(0), r.prompt);
  }
  if (p.apply.includes("roleUC")) write(await activate(1), r.negative);
  if (selected >= 0) await activate(selected);
}
async function setPositions(f: Fields) {
  if (!f.custom) {
    const auto = exact("button", /^AI.s Choice$/i);
    auto?.click();
    return !!auto;
  }
  const b = custom();
  if (!b) return false;
  b.click();
  await sleep();
  let ok = true;
  await withMarks(async (nodes) => {
    if (nodes.length !== f.roles.length) {
      ok = false;
      return;
    }
    const matched = (n: HTMLElement) => {
      const pos = f.roles[Number(value(n)) - 1];
      return (
        pos &&
        Math.abs(parseFloat(n.style.left) - pos.x) <= 1 &&
        Math.abs(parseFloat(n.style.top) - pos.y) <= 1
      );
    };
    // A click on another character's occupied cell can select it. Revisit after the other markers have moved.
    for (const dot of [...nodes].reverse().concat(nodes)) {
      const original = marks().find((n) => value(n) === value(dot));
      if (original && matched(original)) continue;
      const pos = f.roles[Number(value(dot)) - 1];
      if (!pos) {
        ok = false;
        continue;
      }
      const selector = many(".display-grid-top button").find(
        (b) => shown(b) && value(b.querySelector("span")) === value(dot),
      );
      if (!selector) {
        ok = false;
        continue;
      }
      selector.click();
      await sleep(60);
      const currentDot = marks().find((m) => value(m) === value(dot));
      if (!currentDot) {
        ok = false;
        continue;
      }
      const rect = currentDot.parentElement!.getBoundingClientRect();
      const clientX =
        rect.x +
        Math.max(1, Math.min(rect.width - 1, (pos.x * rect.width) / 100));
      const clientY =
        rect.y +
        Math.max(1, Math.min(rect.height - 1, (pos.y * rect.height) / 100));
      const canvas = document.elementFromPoint(clientX, clientY);
      if (
        !canvas?.closest(".display-grid-images") ||
        canvas.closest("button")
      ) {
        ok = false;
        continue;
      }
      for (const t of [
        "pointermove",
        "mousemove",
        "pointerdown",
        "mousedown",
        "pointerup",
        "mouseup",
        "click",
      ]) {
        const E = t.startsWith("pointer") ? PointerEvent : MouseEvent;
        canvas.dispatchEvent(
          new E(t, {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
            pointerType: "mouse",
            isPrimary: true,
            pointerId: 1,
            clientX,
            clientY,
            buttons: t.endsWith("down") ? 1 : 0,
          }),
        );
        if (t === "mousemove" || t === "mousedown") await sleep(40);
      }
      await sleep();
    }
    const final = marks();
    ok = final.length === f.roles.length && final.every(matched);
  });
  return ok;
}
let last: Last | undefined;
export function clearComposition() {
  last = undefined;
}
export async function apply(p: Preset, ask = false) {
  const old = await capture(false),
    f = p.values,
    errors = new Set<string>();
  const has = (k: Key) => p.apply.includes(k) && p.saved.includes(k);
  if (has("model") && old.model !== f.model) {
    if (ask && !confirm("切换模型可能影响参数。继续应用？")) return ["已取消"];
    if (!(await choose("model", f.model))) return ["模型未切换，已暂停"];
    const current = await capture(false);
    const drift = (
      [
        ...numbers,
        "sampler",
        "qualityMode",
        "ucMode",
        "negative",
        "prompt",
      ] as const
    ).filter((k) => !has(k) && current[k] !== old[k]);
    if (
      drift.length ||
      (!has("roles") &&
        JSON.stringify(current.roles) !== JSON.stringify(old.roles))
    ) {
      await choose("model", old.model);
      for (const k of combos)
        if (k !== "model" && old[k]) await choose(k, old[k]);
      for (const k of numbers)
        if (old[k] || k === "seed") write(numberBox(k), old[k]);
      write(base(), old.prompt);
      write(negative(), old.negative);
      return ["切换模型影响未选字段，已尝试恢复原模型，请核对页面"];
    }
  }
  for (const k of combos)
    if (k !== "model" && has(k) && !(await choose(k, f[k])))
      errors.add(labels[k]);
  for (const k of numbers)
    if (has(k)) {
      if ((k !== "seed" && !f[k]) || !write(numberBox(k), f[k]))
        errors.add(labels[k]);
    }
  if (has("style") || has("quality") || has("prompt")) {
    const composed = compose(p, old, last);
    if (write(base(), composed.output)) last = composed;
    else errors.add("正向词");
  }
  if (has("negative") && !write(negative(), f.negative))
    errors.add(labels.negative);
  if (has("roles"))
    while (roles().length < f.roles.length) {
      if (!(await addRole(f.roles[roles().length].prompt))) break;
    }
  if (has("roles") || has("positions") || has("roleUC")) {
    const entries = roles();
    if (entries.length !== f.roles.length)
      errors.add("角色数量不符，保留现有角色");
    else {
      for (const [i, root] of entries.entries()) {
        await fillRole(root, p, i);
      }
      if (has("positions") && entries.length && !(await setPositions(f)))
        errors.add(labels.positions);
    }
  }
  await sleep(has("roles") || has("roleUC") ? 350 : 100);
  const read = await capture(false);
  if (
    last &&
    (has("prompt") || has("style") || has("quality")) &&
    !samePrompt(read.prompt, last.output)
  )
    errors.add("正向词");
  if (has("negative") && !samePrompt(read.negative, f.negative))
    errors.add(labels.negative);
  for (const k of numbers)
    if (has(k) && f[k] !== read[k]) errors.add(labels[k]);
  for (const [i, r] of read.roles.entries()) {
    const expected = f.roles[i];
    if (expected && has("roles") && !samePrompt(r.prompt, expected.prompt))
      errors.add(labels.roles);
    if (expected && has("roleUC") && !samePrompt(r.negative, expected.negative))
      errors.add(labels.roleUC);
  }
  if (errors.size && ask)
    alert("以下项目未能应用，请检查页面：" + [...errors].join("、"));
  return [...errors];
}

export async function applyPromptParts(parts: {
  positive?: string;
  negative?: string;
  character?: string;
  characterNegative?: string;
  roleIndex?: number;
  roles?: { name?: string; prompt?: string; negative?: string }[];
  mode: "replace" | "append";
}) {
  const old = await capture(false);
  const errors = new Set<string>();
  const wantPos = parts.positive?.trim()
    ? mergePromptText(old.prompt, parts.positive, parts.mode)
    : undefined;
  const wantNeg = parts.negative?.trim()
    ? mergePromptText(old.negative, parts.negative, parts.mode)
    : undefined;
  const multiRoles = (parts.roles ?? []).filter(
    (r) => r.prompt?.trim() || r.negative?.trim(),
  );
  const hasChar = Boolean(
    parts.character?.trim() || parts.characterNegative?.trim(),
  );
  if (wantPos !== undefined) {
    if (write(base(), wantPos)) clearComposition();
    else errors.add("正向词");
  }
  if (wantNeg !== undefined) {
    if (!write(negative(), wantNeg)) errors.add(labels.negative);
  }
  const writeRoleAt = async (
    idx: number,
    charPos: string,
    charNeg: string,
  ): Promise<{ pos?: string; neg?: string }> => {
    const root = roles()[idx];
    if (!root) {
      errors.add(`角色 #${idx + 1}`);
      return {};
    }
    const boxes = () => many(".ProseMirror", root);
    if (boxes().every((e) => !e.getBoundingClientRect().width)) {
      const buttons = many("button", root.firstElementChild ?? root);
      if (buttons.length === 5) buttons[4].click();
      await sleep(220);
    }
    const selected = boxes().findIndex(shown);
    const activate = async (index: number) => {
      const el = boxes()[index];
      if (el && !shown(el)) {
        const button = many("button", root).find((b) =>
          (index === 0 ? /^Prompt$/i : /^Undesired Content$/i).test(value(b)),
        );
        button?.click();
        await sleep();
      }
      return boxes()[index];
    };
    let wantP: string | undefined;
    let wantN: string | undefined;
    if (charPos.trim()) {
      const el = await activate(0);
      wantP = mergePromptText(value(el), charPos, parts.mode);
      if (!write(el, wantP)) errors.add("人物正向词");
    }
    if (charNeg.trim()) {
      const el = await activate(1);
      wantN = mergePromptText(value(el), charNeg, parts.mode);
      if (!write(el, wantN)) errors.add("人物反向词");
    }
    if (selected >= 0) await activate(selected);
    return { pos: wantP, neg: wantN };
  };

  const writtenRoles: { idx: number; pos?: string; neg?: string }[] = [];
  if (multiRoles.length > 0) {
    const limit = Math.min(multiRoles.length, 22);
    for (let i = 0; i < limit; i++) {
      const item = multiRoles[i];
      while (roles().length <= i) {
        if (!(await addRole(item.prompt || ""))) break;
      }
      if (roles().length <= i) {
        errors.add(`角色 #${i + 1}`);
        continue;
      }
      const res = await writeRoleAt(i, item.prompt || "", item.negative || "");
      writtenRoles.push({ idx: i, ...res });
    }
  } else if (hasChar) {
    const requested =
      typeof parts.roleIndex === "number" && Number.isInteger(parts.roleIndex)
        ? parts.roleIndex
        : 0;
    let targetIdx = -1;
    if (requested < 0) {
      if (roles().length >= 22 || !(await addRole(parts.character || "")))
        errors.add("新增角色");
      else targetIdx = roles().length - 1;
    } else {
      const clamped = Math.min(requested, 21);
      while (roles().length <= clamped) {
        if (!(await addRole(parts.character || ""))) break;
      }
      if (roles().length <= clamped) errors.add(`角色 #${clamped + 1}`);
      else targetIdx = clamped;
    }
    if (targetIdx >= 0) {
      const res = await writeRoleAt(
        targetIdx,
        parts.character || "",
        parts.characterNegative || "",
      );
      writtenRoles.push({ idx: targetIdx, ...res });
    }
  }
  if (wantPos !== undefined || wantNeg !== undefined || writtenRoles.length) {
    await sleep(writtenRoles.length ? 280 : 100);
    const read = await capture(false);
    if (wantPos !== undefined && !samePrompt(read.prompt, wantPos))
      errors.add("正向词");
    if (wantNeg !== undefined && !samePrompt(read.negative, wantNeg))
      errors.add(labels.negative);
    for (const w of writtenRoles) {
      const r = read.roles[w.idx];
      if (w.pos !== undefined && !samePrompt(r?.prompt ?? "", w.pos))
        errors.add("人物正向词");
      if (w.neg !== undefined && !samePrompt(r?.negative ?? "", w.neg))
        errors.add("人物反向词");
    }
  }
  return [...errors];
}

export async function restoreSnapshot(snap: Fields) {
  const errors = new Set<string>();
  const current = await capture(false);
  if (snap.model && current.model !== snap.model) {
    if (!(await choose("model", snap.model))) errors.add(labels.model);
  }
  for (const k of combos) {
    if (k === "model") continue;
    if (snap[k] && current[k] !== snap[k]) {
      if (!(await choose(k, snap[k]))) errors.add(labels[k]);
    }
  }
  for (const k of numbers) {
    if (current[k] !== snap[k]) {
      if (!write(numberBox(k), snap[k])) errors.add(labels[k]);
    }
  }
  if (!samePrompt(current.prompt, snap.prompt)) {
    if (write(base(), snap.prompt)) clearComposition();
    else errors.add("正向词");
  }
  if (!samePrompt(current.negative, snap.negative)) {
    if (!write(negative(), snap.negative)) errors.add(labels.negative);
  }
  const roleNodes = roles();
  for (let i = 0; i < Math.min(roleNodes.length, snap.roles.length); i++) {
    const root = roleNodes[i];
    const target = snap.roles[i];
    const boxes = () => many(".ProseMirror", root);
    if (boxes().every((e) => !e.getBoundingClientRect().width)) {
      const buttons = many("button", root.firstElementChild ?? root);
      if (buttons.length === 5) buttons[4].click();
      await sleep(200);
    }
    const selected = boxes().findIndex(shown);
    const activate = async (index: number) => {
      const el = boxes()[index];
      if (el && !shown(el)) {
        const button = many("button", root).find((b) =>
          (index === 0 ? /^Prompt$/i : /^Undesired Content$/i).test(value(b)),
        );
        button?.click();
        await sleep();
      }
      return boxes()[index];
    };
    write(root.querySelector("input") ?? undefined, target.name);
    if (!write(await activate(0), target.prompt)) errors.add(labels.roles);
    if (!write(await activate(1), target.negative)) errors.add(labels.roleUC);
    if (selected >= 0) await activate(selected);
  }
  await sleep(120);
  return [...errors];
}

export interface VisibleSlot {
  key:
    | "positive"
    | "negative"
    | `character:${number}`
    | `characterNegative:${number}`;
  editor: HTMLElement;
  anchor: HTMLElement;
  title: string;
}

export function listVisibleSlots(): VisibleSlot[] {
  const out: VisibleSlot[] = [];
  const posEl = base();
  if (posEl) {
    const anchor =
      posEl.closest<HTMLElement>(
        ".prompt-input-box-base-prompt,.prompt-input-box-prompt",
      ) || posEl;
    out.push({ key: "positive", editor: posEl, anchor, title: "正向积木" });
  }
  const negEl = negative();
  if (negEl) {
    const anchor =
      negEl.closest<HTMLElement>(".prompt-input-box-undesired-content") ||
      negEl;
    out.push({ key: "negative", editor: negEl, anchor, title: "负面积木" });
  }
  const roleRoots = roles();
  for (let i = 0; i < roleRoots.length; i++) {
    const root = roleRoots[i];
    const boxes = many(".ProseMirror", root);
    const posBox = boxes[0];
    const negBox = boxes[1];
    if (posBox && shown(posBox)) {
      const anchor = posBox.parentElement || root;
      out.push({
        key: `character:${i}`,
        editor: posBox,
        anchor,
        title: `角色 #${i + 1} 积木`,
      });
    } else if (negBox && shown(negBox)) {
      const anchor = negBox.parentElement || root;
      out.push({
        key: `characterNegative:${i}`,
        editor: negBox,
        anchor,
        title: `角色 #${i + 1} 负面积木`,
      });
    }
  }
  return out;
}

export function readSlotText(slot: VisibleSlot): string {
  return value(slot.editor);
}

export function writeSlotText(slot: VisibleSlot, text: string): boolean {
  // Preserve active focus (piercing Shadow DOM) and scroll positions so
  // background writes to a masked ProseMirror never steal focus from another
  // block's title/textarea or cause viewport jitter.
  let prevFocus: HTMLElement | null =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  while (prevFocus?.shadowRoot?.activeElement instanceof HTMLElement) {
    prevFocus = prevFocus.shadowRoot.activeElement;
  }
  const winX = window.scrollX;
  const winY = window.scrollY;
  const scrollers: { el: HTMLElement; top: number; left: number }[] = [];
  let p = slot.editor.parentElement;
  while (p) {
    if (p.scrollHeight > p.clientHeight || p.scrollWidth > p.clientWidth) {
      scrollers.push({ el: p, top: p.scrollTop, left: p.scrollLeft });
    }
    p = p.parentElement;
  }
  const ok = write(slot.editor, text);
  if (prevFocus && prevFocus.isConnected && prevFocus !== slot.editor) {
    prevFocus.focus({ preventScroll: true });
  }
  for (const s of scrollers) {
    if (s.el.scrollTop !== s.top) s.el.scrollTop = s.top;
    if (s.el.scrollLeft !== s.left) s.el.scrollLeft = s.left;
  }
  if (window.scrollX !== winX || window.scrollY !== winY) {
    window.scrollTo(winX, winY);
  }
  if (ok && slot.key === "positive") clearComposition();
  return ok;
}

export function highlightInSlot(slot: VisibleSlot, needle: string): boolean {
  const target = needle.trim();
  if (!target || !slot.editor.isConnected) return false;
  if (
    slot.editor instanceof HTMLTextAreaElement ||
    slot.editor instanceof HTMLInputElement
  ) {
    const idx = slot.editor.value.toLowerCase().indexOf(target.toLowerCase());
    if (idx < 0) return false;
    slot.editor.focus();
    slot.editor.setSelectionRange(idx, idx + target.length);
    return true;
  }
  const lower = target.toLowerCase();
  const walker = document.createTreeWalker(slot.editor, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const raw = node.nodeValue || "";
    const idx = raw.toLowerCase().indexOf(lower);
    if (idx >= 0) {
      slot.editor.focus({ preventScroll: false });
      const range = document.createRange();
      range.setStart(node, idx);
      range.setEnd(node, Math.min(raw.length, idx + target.length));
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
      return true;
    }
  }
  return false;
}
