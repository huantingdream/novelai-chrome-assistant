import test from "node:test";
import assert from "node:assert/strict";
import { combineMeter, parseTrial, trackTrial } from "../src/trial.ts";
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

test("returning to an old tab cannot undo a newer trial count, including after reattachment", () => {
  const older = trackTrial(100);
  const newer = trackTrial(200);
  const paper = (trial: number) => ({ tier: "Paper", trial, trialLimit: 30 });
  const a = combineMeter({}, older(paper(3)), 210);
  const b = combineMeter(a, newer(paper(2)), 230);
  assert.equal(combineMeter(b, older(paper(3), 240), 240).trial, 2);
  assert.equal(combineMeter(b, trackTrial(100)(paper(3), 250), 250).trial, 2);
  const spent = combineMeter(b, older(paper(1), 260), 260);
  assert.equal(spent.trial, 1);
  assert.equal(combineMeter(spent, newer(paper(5), 270), 270).trial, 5);
  assert.equal(combineMeter(spent, { tier: "Opus" }, 280).trialAt, undefined);
});
