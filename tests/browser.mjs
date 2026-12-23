import { chromium } from "playwright";
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
const root = resolve(process.env.EXT_DIR || "dist");
const profile = await mkdtemp(tmpdir() + "/nai-studio-");
const live = process.env.LIVE_NAI === "1";
const snap = async (p, name) => {
  if (process.env.CHECK_DIR)
    await p.screenshot({ path: resolve(process.env.CHECK_DIR, name + ".png") });
};
const launch = () =>
  chromium.launchPersistentContext(profile, {
    headless: true,
    channel: "chromium",
    executablePath: process.env.CHROME_BIN || undefined,
    args: ["--disable-extensions-except=" + root, "--load-extension=" + root],
    viewport: { width: 1450, height: 1050 },
  });
let ctx;
try {
  ctx = await launch();
  const sw =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  const ext = "chrome-extension://" + new URL(sw.url()).host + "/index.html";
  const page = ctx.pages()[0] || (await ctx.newPage());
  const panel = await ctx.newPage();
  panel.setDefaultTimeout(6000);
  await panel.setViewportSize({ width: 398, height: 860 });
  const errors = [];
  for (const p of [page, panel])
    p.on("pageerror", (e) => {
      if (p === panel || !live) errors.push(e.message);
    });
  if (!live)
    await page.route("https://novelai.net/image", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<div class="prompt-input-box-base-prompt"><div contenteditable="true" class="ProseMirror"></div></div><div class="prompt-input-box-undesired-content"><div contenteditable="true" class="ProseMirror"></div></div><input type=number aria-label=W value="832"><input type=number aria-label=H value="1216"><label>Steps<input type=number value=23></label><label>Guidance<input type=number value=6></label><input type=number aria-label=Seed value="17"><button>Generate 1 Image 12 Anlas</button>',
      }),
    );
  await page.bringToFront();
  await page.goto("https://novelai.net/image", {
    waitUntil: "domcontentloaded",
    timeout: 50000,
  });
  const prompt = page
    .locator(
      ".prompt-input-box-base-prompt .ProseMirror:visible,.prompt-input-box-prompt .ProseMirror:visible",
    )
    .first();
  await prompt.waitFor({ timeout: 25000 }).catch(async (e) => {
    console.log((await page.locator("body").innerText()).slice(0, 200));
    await snap(page, "publicfail");
    throw e;
  });
  if (live) {
    await page.waitForTimeout(2500);
    await page
      .locator("[role=dialog][aria-modal=true]:visible button")
      .first()
      .click({ timeout: 2000 })
      .catch(() => {});
  }
  await prompt.click();
  await page.keyboard.type("lighthouse");
  await page.waitForTimeout(300);
  await panel.bringToFront();
  await panel.goto(ext);
  await panel.getByText("从页面保存", { exact: true }).first().waitFor();
  await snap(panel, "empty");
  const press = (s) =>
    panel.getByRole("button", { name: s, exact: true }).first().click();
  const status = async () => {
    await panel.waitForTimeout(350);
    console.log("status", await panel.getByRole("status").allTextContents());
  };
  await press("从页面保存");
  await status();
  await panel.getByPlaceholder("如 海岸水彩").fill("海岸水彩");
  assert.equal(
    await panel.getByLabel("主体提示词", { exact: true }).inputValue(),
    "lighthouse",
  );
  await panel.getByLabel("保存画风", { exact: true }).check();
  await panel.getByLabel("画风", { exact: true }).fill("watercolor");
  await panel.getByLabel("负面词", { exact: true }).fill("blur");
  await panel.getByLabel("步数", { exact: true }).fill("20");
  await snap(panel, "editor");
  await press("保存预设");
  await prompt.click();
  await page.keyboard.type(" test");
  await press("应用");
  await status();
  await page.waitForTimeout(600);
  const result = await prompt.innerText();
  console.log("round trip:", result);
  assert.equal(result.trim(), "watercolor, lighthouse");
  assert.equal(
    (
      await page
        .locator(".prompt-input-box-undesired-content .ProseMirror:visible")
        .first()
        .innerText()
    ).trim(),
    "blur",
  );
  assert.equal(
    await page
      .locator('label:has-text("Steps") input[type=number]:visible')
      .first()
      .inputValue(),
    "20",
  );
  await panel.reload();
  await panel.getByText("海岸水彩", { exact: true }).waitFor();
  await snap(panel, "presets");
  console.log("preset read / apply / reload OK");
  assert.deepEqual(errors, []);
} finally {
  await ctx?.close();
  await rm(profile, { recursive: true, force: true });
}
