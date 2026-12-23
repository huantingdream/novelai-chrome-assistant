import { encode as pack } from "@msgpack/msgpack";
import test from "node:test";
import assert from "node:assert/strict";
import { zipSync } from "fflate";
import {
  accountId,
  channel,
  images,
  subscription,
  as64,
  bytes64,
  seed,
} from "../src/wire.ts";
const png = bytes64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
);
const encode = (s: string) => new TextEncoder().encode(s);
test("only approved origins and response paths", () => {
  assert.equal(
    channel("https://image.novelai.net/ai/generate-image-stream"),
    "batch",
  );
  assert.equal(
    channel("https://image.novelai.net.example.com/ai/generate-image"),
    undefined,
  );
  assert.equal(
    channel("https://api.novelai.net/user/objects/stories"),
    undefined,
  );
});
test("ZIP, JSON, stream finals only, no thumbnails or text", () => {
  assert.equal(
    images(
      zipSync({
        "1.png": png,
        "2.png": png,
        "notes.txt": png,
        "preview.png": png,
        "thumbnail_1.png": png,
      }),
    ).length,
    2,
  );
  assert.equal(images(encode(JSON.stringify([as64(png)]))).length, 1);
  assert.deepEqual(
    images(
      encode(
        'event: intermediate\ndata: {"image":"' +
          as64(png) +
          '"}\n\nevent: final\ndata: {"image":"' +
          as64(png) +
          '"}\n\n',
      ),
    ),
    [png],
  );
  assert.equal(
    images(encode(JSON.stringify([{ type: "preview", image: as64(png) }])))
      .length,
    0,
  );
  assert.equal(seed(png), undefined);
});
test("isolate account identity and allowlist metering fields", async () => {
  const d = {
    information: { plainTextEmail: "test@example.invalid", trialImagesLeft: 7 },
    subscription: {
      tier: 3,
      trainingStepsLeft: {
        fixedTrainingStepsLeft: 4,
        purchasedTrainingSteps: 6,
      },
      usage: { percent: 43 },
    },
  };
  const m = subscription(d);
  assert.equal(m.total, 10);
  assert.equal(m.percent, 43);
  assert.equal(m.tier, "Opus");
  assert.equal(m.trial, 7);
  assert.equal(JSON.stringify(m).includes("@"), false);
  assert.equal((await accountId(d))?.length, 32);
  assert.equal(await accountId({}), undefined);
});

test("only archive final length-prefixed binary events, keeping image bytes intact", () => {
  function frame(event_type: string, image_index: number) {
    const msg = pack({ event_type, image_index, image: png }),
      data = new Uint8Array(4 + msg.length);
    new DataView(data.buffer).setUint32(0, msg.length);
    data.set(msg, 4);
    return data;
  }
  const response = new Uint8Array(
    Buffer.concat([
      frame("intermediate", 0),
      frame("final", 0),
      frame("final", 0),
      frame("final", 1),
    ]),
  );
  assert.deepEqual(images(response), [png, png]);
  assert.throws(() => images(response.subarray(0, -1)));
});
