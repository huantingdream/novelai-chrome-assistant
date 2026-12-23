import test from "node:test";
import assert from "node:assert/strict";
import { combineMeter, parseTrial } from "../src/trial.ts";
import { alerts } from "../src/usage.ts";
import { defaults } from "../src/model.ts";
test("site trial counter takes priority over zero in account API and zero Anlas", () => {
  const visible = parseTrial("Free Trial\n3/30 image generations remaining.")!;
  assert.deepEqual(visible, { tier: "Paper", trial: 3, trialLimit: 30 });
  const m = combineMeter(visible, { tier: "Paper", trial: 0, total: 0 });
  const fresh = combineMeter(m, visible);
  const retry = combineMeter(fresh, { trial: 0 });
  assert.equal(retry.trial, 3);
  assert.deepEqual(alerts(retry, defaults()), []);
  assert.deepEqual(
    alerts(
      combineMeter(retry, { tier: "Paper", trial: 1, trialLimit: 30 }),
      defaults(),
    ),
    ["试用图片次数不足"],
  );
  assert.equal(combineMeter(retry, { tier: "Opus" }).trial, undefined);
  assert.equal(alerts(m, defaults()).length, 0);
});
test("reject ambiguous usage and parse real zero", () => {
  assert.equal(
    parseTrial("Free Trial0/30 image generations remaining.")?.trial,
    0,
  );
  assert.equal(parseTrial("免费试用 3 ／ 30")?.trial, 3);
  assert.equal(parseTrial("Anlas 3/30"), undefined);
  assert.equal(parseTrial("Free Trial 31/30"), undefined);
  assert.equal(parseTrial("Free Trial 3/0"), undefined);
});
