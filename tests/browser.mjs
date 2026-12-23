import { loopback, verifyDav } from "./loopback.mjs";
import { chromium } from "playwright";
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
let root = resolve(process.env.EXT_DIR || "dist");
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
    args: [
      "--disable-extensions-except=" + root,
      "--load-extension=" + root,
      ...(fixture
        ? ["--ignore-certificate-errors-spki-list=" + fixture.hash]
        : []),
    ],
    viewport: { width: 1450, height: 1050 },
  });
let ctx, fixture;
try {
  if (!live && process.env.TEST_DAV === "1") {
    fixture = await loopback(profile, root);
    root = fixture.target;
  }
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

  if (!live) {
    await panel.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const op = indexedDB.open("novelai-studio");
        op.onsuccess = () => resolve(op.result);
      });
      const root = await navigator.storage.getDirectory();
      for (const t of ["local", "folder"]) {
        const handle = await root.getDirectoryHandle(t, { create: true });
        const tx = db.transaction("system", "readwrite");
        tx.objectStore("system").put({ handle, id: t }, "local/" + t);
        await new Promise((resolve) => (tx.oncomplete = resolve));
      }
      db.close();
    });
    await press("设置");
    await press("网盘同步目录");
    await press("保存偏好设置");
    await panel.waitForTimeout(400);
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    const path = "https://image.novelai.net/ai/generate-image";
    await page.route(path, (r) =>
      r.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: [png, png, png, png],
      }),
    );
    await page.evaluate((url) => fetch(url).then((r) => r.json()), path);
    await press("任务");
    await panel.waitForTimeout(1000);
    await press("刷新");
    await panel.waitForTimeout(450);
    console.log(
      "archive:",
      (await panel.locator("main").innerText()).slice(0, 180),
    );
    await snap(panel, "queue");
    const files = await panel.evaluate(async () => {
      async function list(dir) {
        let out = [];
        for await (const h of dir.values()) {
          if (h.kind === "file") out.push((await h.getFile()).size);
          else out.push(...(await list(h)));
        }
        return out;
      }
      const root = await navigator.storage.getDirectory();
      return Promise.all(
        ["local", "folder"].map(async (t) =>
          list(await root.getDirectoryHandle(t)),
        ),
      );
    });
    assert.deepEqual(files, [
      Array(4).fill(Buffer.from(png, "base64").length),
      Array(4).fill(Buffer.from(png, "base64").length),
    ]);
    console.log("archive all 4 images in both folders OK");
    const state = () =>
      panel.evaluate(
        async () => (await chrome.runtime.sendMessage({ op: "state" })).data,
      );
    assert.equal((await state()).stats.day.images, 4);
    assert.equal((await state()).stats.day.estimated, 12);
    const photos = await panel.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const op = indexedDB.open("novelai-studio");
        op.onsuccess = () => resolve(op.result);
      });
      const q = db.transaction("photos").objectStore("photos").count();
      return new Promise((resolve) => (q.onsuccess = () => resolve(q.result)));
    });
    assert.equal(photos, 0);
    const dataURL = "https://api.novelai.net/user/data";
    await page.route(dataURL, (r) =>
      r.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: {
          information: { accountCreatedAt: 1700000000 },
          subscription: {
            tier: 3,
            active: true,
            trainingStepsLeft: {
              fixedTrainingStepsLeft: 51,
              purchasedTrainingSteps: 8,
            },
            usage: { percent: 10, purchasedPercent: 4 },
          },
        },
      }),
    );
    await page.evaluate((url) => fetch(url).then((r) => r.json()), dataURL);
    await page.waitForTimeout(350);
    const u = await state();
    assert.equal(u.meter.total, 59);
    assert.equal(u.alerts.length, 2);
    assert.equal(u.stats.day.images, 0);
    assert.equal(u.items.length, 0);
    console.log(
      "temporary blobs cleared, subscription and account isolation OK",
    );
    await panel.reload();
    await press("用量");
    await snap(panel, "quota");
    if (fixture) await verifyDav(fixture, page, panel, u, png, path, dataURL);
  }
  assert.deepEqual(errors, []);
} finally {
  fixture?.close();
  await ctx?.close();
  await rm(profile, { recursive: true, force: true });
}
