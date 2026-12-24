import test from "node:test";
import assert from "node:assert/strict";
import { encodePNG } from "../src/export.ts";
import { parseNovelAIMetadata, presetFromImageMeta } from "../src/png-meta.ts";

test("parseNovelAIMetadata extracts NovelAI V4.5 multi-character PNG metadata and converts to preset", async () => {
  const comment = {
    prompt: "watercolor, lighthouse, best quality",
    uc: "lowres, bad hands",
    steps: 28,
    width: 832,
    height: 1216,
    scale: 5.5,
    seed: 987654321,
    sampler: "k_euler_ancestral",
    v4_prompt: {
      use_coords: true,
      caption: {
        base_caption: "watercolor, lighthouse, best quality",
        char_captions: [
          {
            char_caption: "1girl, silver hair",
            centers: [{ x: 0.3, y: 0.5 }],
          },
          {
            char_caption: "1boy, dark coat",
            centers: [{ x: 0.7, y: 0.5 }],
          },
        ],
      },
    },
    v4_negative_prompt: {
      caption: {
        base_caption: "lowres, bad hands",
        char_captions: [
          { char_caption: "extra fingers", centers: [{ x: 0.3, y: 0.5 }] },
          { char_caption: "blurry", centers: [{ x: 0.7, y: 0.5 }] },
        ],
      },
    },
  };

  const png = await encodePNG(1, 1, new Uint8Array([10, 20, 30, 255]), {
    Title: "AI generated image",
    Software: "NovelAI",
    Source: "NovelAI Diffusion V4.5 Full",
    Description: "watercolor, lighthouse, best quality",
    Comment: JSON.stringify(comment),
  });

  const parsed = parseNovelAIMetadata(png);
  assert.equal(parsed.fields.model, "NAI Diffusion V4.5 Full");
  assert.equal(parsed.fields.sampler, "Euler Ancestral");
  assert.equal(parsed.fields.width, "832");
  assert.equal(parsed.fields.height, "1216");
  assert.equal(parsed.fields.steps, "28");
  assert.equal(parsed.fields.guidance, "5.5");
  assert.equal(parsed.fields.seed, "987654321");
  assert.equal(parsed.fields.custom, true);
  assert.equal(parsed.fields.roles.length, 2);
  assert.equal(parsed.fields.roles[0].prompt, "1girl, silver hair");
  assert.equal(parsed.fields.roles[0].negative, "extra fingers");
  assert.equal(parsed.fields.roles[0].x, 30);
  assert.equal(parsed.fields.roles[1].x, 70);

  const preset = presetFromImageMeta(parsed, "coast_sketch_01.png");
  assert.equal(preset.name, "coast sketch 01");
  assert.equal(preset.values.style, "watercolor");
  assert.equal(preset.values.prompt, "lighthouse");
  assert.equal(preset.values.quality, "best quality");
  assert.equal(preset.values.roles.length, 2);
});

test("parseNovelAIMetadata rejects non-NovelAI PNGs cleanly", async () => {
  const bare = await encodePNG(1, 1, new Uint8Array([0, 0, 0, 255]), {});
  assert.throws(() => parseNovelAIMetadata(bare), /未在这张图片中检测到/);
  assert.throws(
    () =>
      parseNovelAIMetadata(
        new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
      ),
    /原始 PNG 或无损 WebP/,
  );
});
