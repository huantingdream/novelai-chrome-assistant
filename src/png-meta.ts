import { inflateSync } from "fflate";
import { metadata as readWebpMetadata } from "./export.ts";
import { blank, fromPage, type Fields, type Preset } from "./model.ts";
import { format } from "./wire.ts";

export interface ParsedImageMeta {
  title: string;
  source: string;
  software: string;
  generationTime: string;
  fields: Fields;
  rawComment: Record<string, any>;
}

const decodeUtf8 = (b: Uint8Array) => new TextDecoder("utf-8").decode(b);
const decodeLatin1 = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

function readPngTextChunks(bytes: Uint8Array): Record<string, string> {
  if (format(bytes) !== "png") throw Error("仅支持 PNG 或无损 WebP 图片");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Record<string, string> = {};
  for (let i = 8; i + 12 <= bytes.length;) {
    const len = view.getUint32(i);
    if (len > bytes.length - i - 12) break;
    const type = decodeLatin1(bytes.subarray(i + 4, i + 8));
    const data = bytes.subarray(i + 8, i + 8 + len);
    if (type === "tEXt" && len < 4e6) {
      const zero = data.indexOf(0);
      if (zero > 0) {
        const key = decodeLatin1(data.subarray(0, zero));
        const val = decodeUtf8(data.subarray(zero + 1));
        out[key] = val;
      }
    } else if (type === "iTXt" && len < 4e6) {
      const zero = data.indexOf(0);
      if (zero > 0 && zero + 3 < data.length) {
        const key = decodeLatin1(data.subarray(0, zero));
        const compFlag = data[zero + 1];
        let cursor = zero + 3;
        const langEnd = data.indexOf(0, cursor);
        if (langEnd >= 0) {
          cursor = langEnd + 1;
          const transEnd = data.indexOf(0, cursor);
          if (transEnd >= 0) {
            cursor = transEnd + 1;
            const body = data.subarray(cursor);
            try {
              const raw = compFlag === 1 ? inflateSync(body) : body;
              out[key] = decodeUtf8(raw);
            } catch {}
          }
        }
      }
    } else if (type === "zTXt" && len < 4e6) {
      const zero = data.indexOf(0);
      if (zero > 0 && zero + 2 < data.length) {
        const key = decodeLatin1(data.subarray(0, zero));
        try {
          out[key] = decodeUtf8(inflateSync(data.subarray(zero + 2)));
        } catch {}
      }
    }
    if (type === "IEND") break;
    i += 12 + len;
  }
  return out;
}

const SAMPLER_LABELS: Record<string, string> = {
  k_euler: "Euler",
  k_euler_ancestral: "Euler Ancestral",
  k_dpmpp_2s_ancestral: "DPM++ 2S Ancestral",
  k_dpmpp_2m: "DPM++ 2M",
  k_dpmpp_2m_sde: "DPM++ 2M SDE",
  k_dpmpp_sde: "DPM++ SDE",
  ddim_v3: "DDIM",
};

function mapModelName(source: string): string {
  const s = source.trim();
  if (!s) return "";
  if (/4\.5.*full/i.test(s)) return "NAI Diffusion V4.5 Full";
  if (/4\.5.*curated/i.test(s)) return "NAI Diffusion V4.5 Curated";
  if (/4.*full/i.test(s)) return "NAI Diffusion V4 Full";
  if (/4.*curated/i.test(s)) return "NAI Diffusion V4 Curated";
  if (/furry.*v?3/i.test(s)) return "NAI Diffusion Furry V3";
  if (/v?3/i.test(s)) return "NAI Diffusion Anime V3";
  return s;
}

function mapSampler(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const clean = raw.trim();
  return SAMPLER_LABELS[clean.toLowerCase()] ?? clean;
}

function toCoordPercent(n: unknown): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return 50;
  const pct = n <= 1 && n >= 0 ? Math.round(n * 100) : Math.round(n);
  return Math.max(0, Math.min(100, pct));
}

function parseMetaFields(chunks: Record<string, string>): ParsedImageMeta {
  const commentRaw = chunks.Comment;
  let comment: Record<string, any> = {};
  if (commentRaw) {
    try {
      const parsed = JSON.parse(commentRaw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        comment = parsed;
    } catch {
      throw Error("图片中的 NovelAI 参数 JSON 格式无效");
    }
  }
  const hasAny =
    Boolean(commentRaw) ||
    Boolean(chunks.Description) ||
    Boolean(chunks.Source);
  if (!hasAny)
    throw Error(
      "未在这张图片中检测到 NovelAI 生成参数（可能已被压缩或非原图）",
    );

  const f = blank();
  const v4Pos = comment.v4_prompt?.caption;
  const v4Neg = comment.v4_negative_prompt?.caption;

  f.prompt =
    (typeof v4Pos?.base_caption === "string" && v4Pos.base_caption) ||
    (typeof comment.prompt === "string" && comment.prompt) ||
    chunks.Description ||
    "";

  f.negative =
    (typeof v4Neg?.base_caption === "string" && v4Neg.base_caption) ||
    (typeof comment.uc === "string" && comment.uc) ||
    "";

  if (typeof comment.width === "number" && comment.width > 0)
    f.width = String(comment.width);
  if (typeof comment.height === "number" && comment.height > 0)
    f.height = String(comment.height);
  if (typeof comment.steps === "number" && comment.steps > 0)
    f.steps = String(comment.steps);
  if (typeof comment.scale === "number" && comment.scale >= 0)
    f.guidance = String(comment.scale);
  if (typeof comment.seed === "number" && Number.isFinite(comment.seed))
    f.seed = String(comment.seed);
  f.sampler = mapSampler(comment.sampler);
  f.model = mapModelName(chunks.Source || "");

  const posChars: any[] = Array.isArray(v4Pos?.char_captions)
    ? v4Pos.char_captions
    : [];
  const negChars: any[] = Array.isArray(v4Neg?.char_captions)
    ? v4Neg.char_captions
    : [];
  const roleCount = Math.min(22, Math.max(posChars.length, negChars.length));
  if (roleCount > 0) {
    let hasCustom = false;
    for (let i = 0; i < roleCount; i++) {
      const pc = posChars[i];
      const nc = negChars[i];
      const center = Array.isArray(pc?.centers) ? pc.centers[0] : undefined;
      const x = center ? toCoordPercent(center.x) : 50;
      const y = center ? toCoordPercent(center.y) : 50;
      if (center && (x !== 50 || y !== 50)) hasCustom = true;
      f.roles.push({
        name: "",
        prompt: typeof pc?.char_caption === "string" ? pc.char_caption : "",
        negative: typeof nc?.char_caption === "string" ? nc.char_caption : "",
        x,
        y,
      });
    }
    f.custom =
      typeof comment.v4_prompt?.use_coords === "boolean"
        ? comment.v4_prompt.use_coords
        : hasCustom;
  }

  return {
    title: chunks.Title || "",
    source: chunks.Source || "",
    software: chunks.Software || "",
    generationTime: chunks["Generation time"] || "",
    fields: f,
    rawComment: comment,
  };
}

/**
 * Parses NovelAI metadata from a raw PNG or lossless WebP byte array.
 */
export function parseNovelAIMetadata(bytes: Uint8Array): ParsedImageMeta {
  const fmt = format(bytes);
  if (fmt === "png") return parseMetaFields(readPngTextChunks(bytes));
  if (fmt === "webp") return parseMetaFields(readWebpMetadata(bytes));
  throw Error("请选择 NovelAI 生成的原始 PNG 或无损 WebP 图片");
}

/**
 * Converts parsed image metadata into an editable Preset draft (with style/subject/quality split).
 */
export function presetFromImageMeta(
  meta: ParsedImageMeta,
  fallbackName = "",
): Preset {
  const draft = fromPage(meta.fields);
  const cleanName = fallbackName
    .replace(/\.(png|webp)$/i, "")
    .replace(/[_-]+/g, " ")
    .trim();
  draft.name = (
    cleanName ||
    (meta.fields.seed ? `Seed ${meta.fields.seed}` : "导入图片预设")
  ).slice(0, 120);
  return draft;
}
