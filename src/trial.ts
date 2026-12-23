import type { Meter } from "./wire.ts";
export function parseTrial(input: string): Meter | undefined {
  const text = input.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (text.length > 190) return;
  if (
    !/(free trial|image generations? remaining|trial images?|免费试用|免費試用|生图次数|圖片生成|画像生成|無料トライアル)/i.test(
      text,
    )
  )
    return;
  const pair = text.match(/(?:^|[^\d.-])(\d{1,6})\s*\/\s*(\d{1,6})(?!\d)/);
  if (!pair) return;
  const trial = Number(pair[1]),
    trialLimit = Number(pair[2]);
  if (trial > trialLimit || trialLimit === 0) return;
  return { tier: "Paper", trial, trialLimit };
}
export function combineMeter(
  prior: Meter,
  update: Meter,
  now = Date.now(),
): Meter {
  const current =
    prior.at &&
    now - prior.at < 12 * 3600e3 &&
    (!prior.tier || !update.tier || update.tier === prior.tier)
      ? prior
      : {};
  const out = { ...current, ...update, at: now };
  if (out.tier && out.tier !== "Paper") {
    delete out.trial;
    delete out.trialLimit;
  } else if (
    current.trialLimit !== undefined &&
    update.trialLimit === undefined
  ) {
    out.trial = current.trial;
    out.trialLimit = current.trialLimit;
  }
  return out;
}
