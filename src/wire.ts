import { decode } from "@msgpack/msgpack";
import { unzipSync } from "fflate";
export const bus = "nai-studio-v2";
export { imagePage as isImagePage } from "./features.ts";
export function channel(url: string) {
  const u = new URL(url);
  if (
    u.protocol !== "https:" ||
    ![
      "api.novelai.net",
      "image.novelai.net",
      "novelai.net",
      "text.novelai.net",
    ].includes(u.hostname)
  )
    return;
  if (/^\/ai\/generate-image(?:-stream)?\/?$/.test(u.pathname)) return "batch";
  if (/^\/user\/(?:information|data|subscription)\/?$/.test(u.pathname))
    return "info";
  if (/^\/user\/(?:logout|login)\/?$/.test(u.pathname)) return "reset";
}
export interface Meter {
  tier?: string;
  active?: boolean;
  expires?: number;
  fixed?: number;
  paid?: number;
  total?: number;
  percent?: number;
  boost?: number;
  trial?: number;
  trialLimit?: number;
  trialAt?: number;
  at?: number;
}
export const numeric = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
export function subscription(d: any): Meter {
  const sub = d?.subscription ?? d;
  const steps = sub?.trainingStepsLeft;
  const fixed = numeric(steps?.fixedTrainingStepsLeft),
    paid = numeric(steps?.purchasedTrainingSteps);
  const expires = numeric(sub?.expiresAt);
  const info = d?.information ?? d;
  return {
    tier: ["Paper", "Tablet", "Scroll", "Opus"][numeric(sub?.tier) ?? -1],
    active: typeof sub?.active === "boolean" ? sub.active : undefined,
    expires: expires ? expires * (expires < 1e12 ? 1000 : 1) : undefined,
    fixed,
    paid,
    total: fixed !== undefined && paid !== undefined ? fixed + paid : undefined,
    percent: sub?.usage?.isNegative === true ? 0 : numeric(sub?.usage?.percent),
    boost: numeric(sub?.usage?.purchasedPercent),
    trial: numeric(info?.trialImagesLeft),
  };
}
export async function accountId(d: any) {
  const info = d?.information ?? d;
  const identity = info?.id || info?.plainTextEmail?.trim()?.toLowerCase();
  const created = numeric(info?.accountCreatedAt);
  if (!identity && !created) return;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      "nai-assistant/v1/" + (identity || "created:" + created),
    ),
  );
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export function format(bytes: Uint8Array) {
  if (bytes.length < 12) return;
  if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71)
    return "png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if (
    String.fromCharCode(...bytes.slice(0, 4), ...bytes.slice(8, 12)) ===
    "RIFFWEBP"
  )
    return "webp";
}
export const bytes64 = (raw: string) =>
  Uint8Array.from(atob(raw.replace(/^data:image\/[^;]+;base64,/, "")), (c) =>
    c.charCodeAt(0),
  );
export function as64(b: Uint8Array) {
  let s = "";
  for (let i = 0; i < b.length; i += 24576)
    s += btoa(String.fromCharCode(...b.subarray(i, i + 24576)));
  return s;
}
export function images(bytes: Uint8Array): Uint8Array[] {
  if (format(bytes)) return [bytes];
  if (bytes[0] === 80 && bytes[1] === 75) {
    let budget = 96 * 1024 * 1024;
    const zip = unzipSync(bytes, {
      filter: (f) => {
        if (
          !/\.(png|webp|jpe?g)$/i.test(f.name) ||
          /(^|[/_.-])(preview|thumb(nail)?|intermediate)([\d/_.-]|$)/i.test(
            f.name,
          )
        )
          return false;
        if ((budget -= f.originalSize) < 0) throw Error("原图超出暂存限制");
        return true;
      },
    });
    return Object.values(zip).filter((b) => format(b));
  }
  // Length-prefixed MessagePack events carry both previews and final images.
  if (bytes.length >= 5 && bytes[0] < 9) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const finals: Uint8Array[] = [];
    const indices = new Set<number>();
    let cursor = 0;
    while (cursor < bytes.length) {
      if (cursor + 4 > bytes.length) throw Error("数据流未完成");
      const length = view.getUint32(cursor);
      cursor += 4;
      if (!length || length > bytes.length - cursor)
        throw Error("图片帧长度异常");
      const d = decode(bytes.subarray(cursor, cursor + length), {
        maxMapLength: 2048,
        maxArrayLength: 100000,
      }) as any;
      cursor += length;
      if (
        !/^(final|StreamingEventTypeFinal)$/i.test(
          d?.event_type ?? d?.type ?? "",
        )
      )
        continue;
      const index = d.image_index ?? d.index;
      const raw = d.image ?? d.data?.image ?? d.data;
      const image = typeof raw === "string" ? bytes64(raw) : raw;
      if (!(image instanceof Uint8Array) || !format(image)) continue;
      if (Number.isSafeInteger(index)) {
        if (indices.has(index)) continue;
        indices.add(index);
      }
      finals.push(image);
    }
    return finals;
  }
  const raw = new TextDecoder().decode(bytes).trim();
  const out: Uint8Array[] = [];
  function add(x: any) {
    const value =
      typeof x === "string"
        ? x
        : (x?.image ?? x?.base64 ?? x?.data?.image ?? x?.data);
    if (
      /^(?:preview|intermediate|progress|thumbnail)$/i.test(
        x?.event_type ?? x?.type ?? "",
      )
    )
      return;
    if (typeof value === "string") {
      const b = bytes64(value);
      if (format(b)) out.push(b);
    }
  }
  if (/^[\[{]/.test(raw)) {
    const data = JSON.parse(raw);
    for (const x of Array.isArray(data) ? data : (data.images ?? [data]))
      add(x);
  } else {
    for (const event of raw.replace(/\r/g, "").split(/\n\n+/)) {
      const payload = event
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("");
      if (!payload || payload === "[DONE]") continue;
      try {
        const d = JSON.parse(payload);
        if (
          /^(?:final|StreamingEventTypeFinal)$/i.test(
            String(
              d?.event_type ?? d?.type ?? event.match(/event:\s*(\S+)/)?.[1],
            ),
          )
        )
          add(d);
      } catch {
        if (/^event:\s*final\b/im.test(event)) add(payload);
      }
    }
  }
  return out;
}
export function seed(b: Uint8Array) {
  if (format(b) !== "png") return;
  const view = new DataView(b.buffer, b.byteOffset, b.length);
  for (let i = 8; i + 12 <= b.length;) {
    const n = view.getUint32(i);
    if (n > b.length - i - 12) return;
    if (view.getUint32(i + 4) === 0x74455874 && n < 2e6) {
      const part = new TextDecoder().decode(b.subarray(i + 8, i + 8 + n));
      if (part.startsWith("Comment\0")) {
        try {
          return numeric(JSON.parse(part.slice(8)).seed);
        } catch {}
      }
    }
    i += 12 + n;
  }
}
