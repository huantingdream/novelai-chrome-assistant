import { blank, labels, type Preset, type Fields, type Key } from "./model.ts";
import { compose, type Last } from "./compose.ts";
const sleep = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const many = (s: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll<HTMLElement>(s));
const shown = (el: HTMLElement) =>
  !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) &&
  getComputedStyle(el).visibility !== "hidden";
const first = (s: string) => many(s).find(shown);
const value = (el?: HTMLElement | null) =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
    ? el.value
    : (el?.innerText?.trim() ?? el?.textContent?.trim() ?? "");
const editors = () =>
  many(".ProseMirror[contenteditable=true],textarea[placeholder]").filter(
    shown,
  );
const base = () =>
  first(
    '.prompt-input-box-base-prompt .ProseMirror,.prompt-input-box-prompt .ProseMirror,textarea[aria-label="Prompt"]',
  ) ?? editors()[0];
const negative = () =>
  first(
    '.prompt-input-box-undesired-content .ProseMirror,textarea[aria-label="Undesired Content"]',
  ) ?? editors()[1];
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
export const ready = () => Boolean(base() && negative());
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
  const match = label.match(/([\d,]+)\s*Anlas/i);
  return match ? Number(match[1].replace(/,/g, "")) : undefined;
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
    document.execCommand(s ? "insertText" : "delete", false, s);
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
  if (
    !parent ||
    !parent.querySelector("button") ||
    parent.querySelectorAll("button").length > 8
  )
    return false;
  parent.querySelector("button")!.click();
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
    for (const dot of nodes) {
      const pos = f.roles[Number(value(dot)) - 1];
      if (!pos) {
        ok = false;
        continue;
      }
      let box = dot.parentElement!;
      while (box.parentElement && box.clientWidth < 80) box = box.parentElement;
      const rect = box.getBoundingClientRect(),
        start = dot.getBoundingClientRect();
      const events = [
        "pointerdown",
        "mousedown",
        "pointermove",
        "mousemove",
        "pointerup",
        "mouseup",
      ];
      for (const t of events) {
        const down = t.endsWith("down"),
          up = t.endsWith("up");
        const EventClass = t.startsWith("pointer") ? PointerEvent : MouseEvent;
        dot.dispatchEvent(
          new EventClass(t, {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            pointerType: "mouse",
            buttons: up ? 0 : 1,
            clientX: down
              ? start.x + start.width / 2
              : rect.x + (pos.x * rect.width) / 100,
            clientY: down
              ? start.y + start.height / 2
              : rect.y + (pos.y * rect.height) / 100,
          }),
        );
      }
      await sleep();
      const current = marks().find((n) => value(n) === value(dot));
      if (
        !current ||
        Math.abs(parseFloat(current.style.left) - pos.x) > 1 ||
        Math.abs(parseFloat(current.style.top) - pos.y) > 1
      )
        ok = false;
    }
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
      [...numbers, "sampler", "negative", "prompt"] as const
    ).filter((k) => !has(k) && current[k] !== old[k]);
    if (
      drift.length ||
      (!has("roles") && current.roles.length !== old.roles.length)
    ) {
      await choose("model", old.model);
      for (const k of numbers) if (old[k]) write(numberBox(k), old[k]);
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
        const r = f.roles[i],
          box = many(".ProseMirror", root);
        if (has("roles")) {
          write(root.querySelector("input") ?? undefined, r.name);
          write(box[0], r.prompt);
        }
        if (has("roleUC")) write(box[1], r.negative);
      }
      if (has("positions") && entries.length && !(await setPositions(f)))
        errors.add(labels.positions);
    }
  }
  await sleep(100);
  const read = await capture(false);
  if (
    last &&
    (has("prompt") || has("style") || has("quality")) &&
    read.prompt.trim() !== last.output.trim()
  )
    errors.add("正向词");
  if (has("negative") && read.negative.trim() !== f.negative.trim())
    errors.add(labels.negative);
  for (const k of numbers)
    if (has(k) && f[k] !== read[k]) errors.add(labels[k]);
  for (const [i, r] of read.roles.entries()) {
    const expected = f.roles[i];
    if (expected && has("roles") && r.prompt.trim() !== expected.prompt.trim())
      errors.add(labels.roles);
    if (
      expected &&
      has("roleUC") &&
      r.negative.trim() !== expected.negative.trim()
    )
      errors.add(labels.roleUC);
  }
  if (errors.size && ask)
    alert("以下项目未能应用，请检查页面：" + [...errors].join("、"));
  return [...errors];
}
