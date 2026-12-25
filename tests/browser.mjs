import { crc32, deflateSync, inflateSync } from "node:zlib";
import { createHash } from "node:crypto";
// Valid PNG with a synthetic tEXt block large enough for two extension messages.
function sample() {
  const word = (v) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(v);
    return b;
  };
  const chunk = (type, body) => {
    const data = Buffer.concat([Buffer.from(type), body]);
    return Buffer.concat([word(body.length), data, word(crc32(data))]);
  };
  const meta = JSON.stringify({
    seed: 101,
    description: "test".repeat(110000),
  });
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk(
      "IHDR",
      Buffer.concat([word(1), word(1), Buffer.from([8, 6, 0, 0, 0])]),
    ),
    chunk("tEXt", Buffer.from("Comment\0" + meta)),
    chunk("IDAT", deflateSync(Buffer.from([0, 0, 200, 130, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}
import { loopback, verifyDav } from "./loopback.mjs";
import { chromium } from "playwright";
import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
let root = resolve(process.env.EXT_DIR || "dist");
const profile = await mkdtemp(tmpdir() + "/nai-studio-");
const live = process.env.LIVE_NAI === "1";
const snap = async (p, name) => {
  if (process.env.CHECK_DIR)
    await p.screenshot({ path: resolve(process.env.CHECK_DIR, name + ".png") });
};
const launch = (dir = profile) =>
  chromium.launchPersistentContext(dir, {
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
  if (process.env.EXPECT_EXT_ID)
    assert.equal(new URL(sw.url()).host, process.env.EXPECT_EXT_ID);
  const ext = "chrome-extension://" + new URL(sw.url()).host + "/index.html";
  const page = ctx.pages()[0] || (await ctx.newPage());
  const panel = await ctx.newPage();
  panel.setDefaultTimeout(16000);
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
  const ensureRawPrompt = async () => {
    const rawBtn = page
      .locator('[data-nai-blocks-slot="positive"]')
      .getByRole("button", { name: "原版框", exact: true });
    if (await rawBtn.isVisible().catch(() => false)) {
      await rawBtn.click();
    }
  };
  const fillRawPrompt = async (text) => {
    await ensureRawPrompt();
    await prompt.fill(text);
  };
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
  await page.keyboard.type(
    live ? "masterpiece, watercolor, lighthouse, very aesthetic" : "lighthouse",
  );
  await page.waitForTimeout(300);
  await panel.bringToFront();
  await panel.goto(ext);
  // v1.14.0: Snippet workbench is first and default; full presets tab is placed last
  await panel.getByRole("tablist", { name: "预设模式" }).waitFor();
  const subTabs = await panel
    .getByRole("tablist", { name: "预设模式" })
    .getByRole("button")
    .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  assert.deepEqual(subTabs, ["词块拼装", "AI 转换", "整套预设"]);
  assert.equal(
    await panel
      .getByRole("button", { name: "词块拼装" })
      .getAttribute("aria-pressed"),
    "true",
  );
  await panel.getByRole("button", { name: "整套预设", exact: true }).click();
  await panel.getByText("从页面保存", { exact: true }).first().waitFor();
  await snap(panel, "empty");
  const press = (s) =>
    panel.getByRole("button", { name: s, exact: true }).first().click();
  const status = async () => {
    await panel.waitForTimeout(350);
    console.log("status", await panel.getByRole("status").allTextContents());
  };
  if (!live) {
    const imported =
      "masterpiece, watercolor, lighthouse, 1.2::artist: Example::, very aesthetic, custom ink";
    const field = (name) => panel.getByLabel(name, { exact: true });
    await prompt.fill(imported);
    await panel.bringToFront();
    await press("从页面保存");
    await field("画风").waitFor();
    assert.equal(
      await field("画风").inputValue(),
      "watercolor, 1.2::artist: Example::",
    );
    assert.equal(
      await field("主体提示词").inputValue(),
      "lighthouse, custom ink",
    );
    assert.equal(
      await field("质量词").inputValue(),
      "masterpiece, very aesthetic",
    );
    assert.equal(await panel.locator(".split-preview").innerText(), imported);
    await snap(panel, "split");
    await press("还原原文");
    assert.equal(await field("主体提示词").inputValue(), imported);
    assert.equal(await field("保存画风").isChecked(), false);
    await press("自动拆分");
    await panel.locator(".split-list summary").click();
    await field("分类 custom ink").selectOption("style");
    assert.equal(await field("主体提示词").inputValue(), "lighthouse");
    assert.equal(
      await field("画风").inputValue(),
      "watercolor, 1.2::artist: Example::, custom ink",
    );
    await field("质量词").fill("best quality");
    const revised =
      "watercolor, 1.2::artist: Example::, custom ink,\nlighthouse,\nbest quality";
    assert.equal(await panel.locator(".split-preview").innerText(), revised);
    await press("页面原文");
    assert.equal(await panel.locator(".split-preview").innerText(), imported);
    assert.equal((await prompt.innerText()).trim(), imported);
    await press("拼接预览");
    await panel.setViewportSize({ width: 320, height: 850 });
    assert.equal(
      await panel.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      true,
    );
    await panel.evaluate(() => window.scrollTo(0, 175));
    await snap(panel, "split-narrow");
    await panel.setViewportSize({ width: 398, height: 860 });
    await press("取消编辑");
    await prompt.fill("lighthouse");
    await panel.bringToFront();
    console.log(
      "page split, per-tag move, preview, reset and cancel without changing draft OK",
    );
  }
  await press("从页面保存");
  await status();
  await panel.getByPlaceholder("如 海岸水彩").fill("海岸水彩");
  assert.equal(
    await panel.getByLabel("主体提示词", { exact: true }).inputValue(),
    "lighthouse",
  );
  if (live) {
    assert.equal(
      await panel.getByLabel("画风", { exact: true }).inputValue(),
      "watercolor",
    );
    assert.equal(
      await panel.getByLabel("质量词", { exact: true }).inputValue(),
      "masterpiece, very aesthetic",
    );
    assert.equal(
      await panel.locator(".split-preview").innerText(),
      "masterpiece, watercolor, lighthouse, very aesthetic",
    );
    await panel.getByLabel("保存质量词", { exact: true }).uncheck();
    console.log(
      "public page automatic style and quality split, original sequence preview and selective saving OK",
    );
  }
  await panel.getByLabel("保存画风", { exact: true }).check();
  await panel.getByLabel("画风", { exact: true }).fill("watercolor");
  await panel.getByLabel("负面词", { exact: true }).fill("blur");
  await panel.getByLabel("步数", { exact: true }).fill("20");
  await snap(panel, "editor");
  await press("保存预设");
  await prompt.click();
  await page.keyboard.type(" test");
  await press("应用").catch(async (e) => {
    console.log(
      errors,
      (await panel.locator("body").innerText()).slice(0, 160),
    );
    throw e;
  });
  await status();
  await page.bringToFront();
  await page.waitForFunction(() =>
    document
      .querySelector(
        ".prompt-input-box-base-prompt .ProseMirror, .prompt-input-box-prompt .ProseMirror",
      )
      ?.textContent?.includes("watercolor"),
  );
  await panel
    .locator("fieldset:enabled")
    .waitFor({ state: "attached", timeout: 30000 });
  await panel.bringToFront();
  const result = await prompt.innerText();
  console.log("round trip:", result);
  assert.equal(result.replace(/\n+/g, "\n").trim(), "watercolor,\nlighthouse");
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
  await panel.getByRole("button", { name: "整套预设", exact: true }).click();
  await panel.getByText("海岸水彩", { exact: true }).waitFor();
  await snap(panel, "presets");
  console.log("preset read / apply / reload OK");
  const send = async (op, x = {}) =>
    panel.evaluate(
      async (msg) => {
        const r = await chrome.runtime.sendMessage(msg);
        if (r.error) throw Error(r.error);
        return r.data;
      },
      { op, ...x },
    );
  const pollState = async (test) => {
    const until = Date.now() + 30000;
    while (Date.now() < until) {
      const d = await send("state");
      if (test(d)) return d;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw Error("State timeout: " + String(test));
  };
  const [saved] = (await send("state")).items;
  assert.ok(saved.createdAt && saved.updatedAt);
  assert.match(
    await panel.locator(".preset-meta .tag-pill").last().innerText(),
    /^(\d{4}\/)?\d{2}\/\d{2} \d{2}:\d{2}$/,
  );
  if (live) {
    const p = {
      ...saved,
      values: {
        ...saved.values,
        roles: [
          {
            name: "Pilot",
            prompt: "pilot, silver hat",
            negative: "scarf",
            x: 50,
            y: 50,
          },
        ],
      },
      saved: ["roles", "roleUC", "positions"],
      apply: ["roles", "roleUC", "positions"],
    };
    p.values.custom = true;
    p.values.roles[0].x = 30;
    p.values.roles.push({
      name: "Runner",
      prompt: "runner, blue shirt",
      negative: "hat",
      x: 70,
      y: 50,
    });
    await send("save", { p });
    await panel.reload();
    await panel.getByRole("button", { name: "整套预设", exact: true }).click();
    await press("重新应用");
    await status();
    await page.bringToFront();
    await panel
      .locator("fieldset:enabled")
      .waitFor({ state: "attached", timeout: 30000 });
    await panel.bringToFront();
    await page.waitForTimeout(400);
    const fields = await page
      .locator(".character-prompt-input:visible .ProseMirror")
      .allTextContents();
    console.log(
      "role fields:",
      fields,
      "panel",
      await panel.getByRole("status").allTextContents(),
    );
    const ui = await panel.getByRole("status").allTextContents();
    await press("从页面保存");
    await panel.getByPlaceholder("角色名").first().waitFor();
    const coords = await panel
      .getByLabel("X", { exact: true })
      .evaluateAll((ns) => ns.map((el) => el.value));
    console.log("custom positions", coords);
    assert.deepEqual(coords, ["30", "70"]);
    assert.ok(!ui.some((t) => t.includes("未应用")));
    await snap(page, "roles");
    assert.deepEqual(
      fields.map((x) => x.trim()),
      ["pilot, silver hat", "scarf", "runner, blue shirt", "hat"],
    );
  } else {
    await panel.locator("summary").first().click();
    await press("清除勾选");
    await press("画风");
    await fillRawPrompt("cliffside");
    await press("套用所选 1 项");
    await page.bringToFront();
    await page.waitForFunction(
      () =>
        document
          .querySelector(".ProseMirror")
          .innerText.replace(/\n+/g, "\n")
          .trim() === "watercolor,\ncliffside",
    );
    await panel
      .locator("fieldset:enabled")
      .waitFor({ state: "attached", timeout: 30000 });
    await panel.bringToFront();
    await send("save", { p: { ...saved, mode: "lock" } });
    await panel.reload();
    await panel.getByRole("button", { name: "整套预设", exact: true }).click();
    await press("重新应用");
    await page.bringToFront();
    await panel
      .locator("fieldset:enabled")
      .waitFor({ state: "attached", timeout: 30000 });
    console.log(
      "locked",
      (await panel.getByRole("status").allTextContents()).join(" "),
      await prompt.innerText(),
    );
    await page.evaluate(() => {
      window.actions = [];
      document
        .querySelector("button")
        .addEventListener("click", () =>
          window.actions.push(
            document.querySelector(".ProseMirror").innerText.trim(),
          ),
        );
    });
    await fillRawPrompt("replaced");
    await page.getByRole("button", { name: /Generate/ }).click();
    await page.waitForFunction(() => window.actions.length === 1);
    await fillRawPrompt("replaced");
    await prompt.press("Control+Enter");
    await page.waitForFunction(() => window.actions.length === 2);
    assert.deepEqual(
      await page.evaluate(() =>
        window.actions.map((s) => s.replace(/\n+/g, "\n")),
      ),
      ["watercolor,\nlighthouse", "watercolor,\nlighthouse"],
    );
    console.log(
      "style-only mask, generation button and shortcut with single activation OK",
    );
    await panel.bringToFront();
  }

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
    await panel
      .getByRole("status")
      .filter({ hasText: "设置已保存" })
      .waitFor({ timeout: 12000 });
    await page.bringToFront();
    const png = sample();
    const path = "https://image.novelai.net/ai/generate-image";
    await page.route(path, (r) =>
      r.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: [png, png, png, png],
      }),
    );
    await page.evaluate((url) => fetch(url).then((r) => r.json()), path);
    const savedBatch = await pollState(
      (d) => d.jobs.filter((j) => j.state === "done").length === 8,
    );
    assert.equal(savedBatch.jobs.length, 8);
    await panel.bringToFront();
    assert.ok(
      (await send("state")).jobs.every((j) => j.path.includes("seed101")),
    );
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
          if (h.kind === "file")
            out.push(
              Array.from(
                new Uint8Array(
                  await crypto.subtle.digest(
                    "SHA-256",
                    await (await h.getFile()).arrayBuffer(),
                  ),
                ),
              ).join("-"),
            );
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
      Array(4).fill(
        Array.from(
          createHash("sha256").update(Buffer.from(png, "base64")).digest(),
        ).join("-"),
      ),
      Array(4).fill(
        Array.from(
          createHash("sha256").update(Buffer.from(png, "base64")).digest(),
        ).join("-"),
      ),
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
    await press("设置");
    await press("备份");
    const [download] = await Promise.all([
      panel.waitForEvent("download"),
      press("导出全部"),
    ]);
    const raw = await readFile(await download.path(), "utf8");
    const archive = JSON.parse(raw);
    assert.deepEqual(archive.items, (await state()).items);
    assert.deepEqual(archive.settings.archive.dest, ["local", "folder"]);
    assert.deepEqual(
      archive.events.map((e) => e.count),
      [4],
    );
    assert.deepEqual(
      Object.keys(archive).sort(),
      [
        "kind",
        "version",
        "createdAt",
        "owner",
        "items",
        "events",
        "settings",
        "selected",
      ].sort(),
    );
    const preview = async (p, text = raw) => {
      await p.getByLabel("选择备份文件").setInputFiles({
        name: "backup.json",
        mimeType: "application/json",
        buffer: Buffer.from(text),
      });
    };
    await preview(panel);
    await panel.getByText("导入预览", { exact: true }).waitFor();
    await snap(panel, "transfer");
    await press("取消导入");
    await preview(panel);
    await press("确认导入");
    await panel
      .getByRole("status")
      .filter({ hasText: "跳过 1 套，合入 0 批" })
      .waitFor();
    assert.equal((await state()).stats.day.images, 4);
    assert.equal((await state()).items.length, 1);
    const dest = await launch(resolve(profile, "second-profile"));
    try {
      const clean = await dest.newPage();
      clean.setDefaultTimeout(10000);
      await clean.setViewportSize({ width: 350, height: 800 });
      await clean.goto(ext + "#settings");
      const checkDest = () =>
        clean.evaluate(
          async () => (await chrome.runtime.sendMessage({ op: "state" })).data,
        );
      await clean.getByRole("button", { name: "备份", exact: true }).click();
      await clean.getByText("导出全部", { exact: true }).waitFor();
      assert.equal((await checkDest()).items.length, 0);
      await preview(clean, "{}");
      await clean
        .getByRole("status")
        .filter({ hasText: "无法读取备份" })
        .waitFor();
      await preview(
        clean,
        JSON.stringify({ ...archive, owner: "f".repeat(32) }),
      );
      await clean.getByText("来源与当前账号不同", { exact: false }).waitFor();
      assert.equal(
        await clean.getByRole("button", { name: "确认导入" }).isDisabled(),
        true,
      );
      await clean.getByRole("button", { name: "取消导入" }).click();
      await preview(clean);
      await clean.getByRole("button", { name: "确认导入" }).click();
      await clean
        .getByRole("status")
        .filter({ hasText: "新增 1 套" })
        .waitFor();
      await clean.reload();
      await clean.getByRole("button", { name: "备份", exact: true }).click();
      await clean.getByText("导出全部", { exact: true }).waitFor();
      const restored = await checkDest();
      assert.deepEqual(restored.items, archive.items);
      assert.deepEqual(restored.settings, archive.settings);
      assert.equal(restored.selected, "");
      assert.equal(restored.jobs.length, 0);
      assert.equal(restored.stats.day.images, 4);
      assert.ok(!restored.dirs.local && !restored.drive && !restored.link);
      console.log(
        "backup download, preview, cancel, invalid file, account mismatch, dedup and restore into clean profile OK",
      );
    } finally {
      await dest.close();
    }
    await panel.bringToFront();
    // Optional local regression pair. The intercepted response stays in this
    // isolated browser, and the PNG is compared in memory then discarded.
    if (process.env.SAMPLE_WEBP && process.env.SAMPLE_PNG) {
      const response = await readFile(process.env.SAMPLE_WEBP);
      const native = await readFile(process.env.SAMPLE_PNG);
      await page.route(
        path,
        (r) =>
          r.fulfill({
            headers: { "access-control-allow-origin": "*" },
            contentType: "image/webp",
            body: response,
          }),
        { times: 1 },
      );
      await page.evaluate(
        (url) =>
          fetch(url)
            .then((r) => r.arrayBuffer())
            .then((b) => b.byteLength),
        path,
      );
      const completed = await pollState(
        (d) => d.jobs.filter((j) => j.state === "done").length === 10,
      );
      const pair = completed.jobs.filter(
        (j) => !savedBatch.jobs.some((old) => old.id === j.id),
      );
      assert.equal(pair.length, 2);
      function uncompressed(png) {
        const header = png.subarray(0, 8);
        assert.equal(header.toString("hex"), "89504e470d0a1a0a");
        let fields = [],
          idat = [],
          seed;
        for (let i = 8; i + 12 <= png.length;) {
          const n = png.readUInt32BE(i);
          const type = png.toString("ascii", i + 4, i + 8);
          const body = png.subarray(i + 8, i + 8 + n);
          assert.equal(
            crc32(png.subarray(i + 4, i + 8 + n)),
            png.readUInt32BE(i + 8 + n),
          );
          if (type === "IDAT") idat.push(body);
          else if (type === "tEXt" || type === "IHDR") {
            fields.push(createHash("sha256").update(body).digest("hex"));
            if (body.subarray(0, 8).toString() === "Comment\0")
              seed = JSON.parse(body.subarray(8)).seed;
          }
          i += 12 + n;
        }
        assert.ok(Number.isSafeInteger(seed));
        return {
          seed,
          fields,
          raw: createHash("sha256")
            .update(inflateSync(Buffer.concat(idat)))
            .digest("hex"),
        };
      }
      const ref = uncompressed(native);
      for (const j of pair) {
        assert.ok(j.path.endsWith("seed" + ref.seed + "_01.png"));
        const data = await panel.evaluate(async (j) => {
          let d = await (
            await navigator.storage.getDirectory()
          ).getDirectoryHandle(j.target);
          const parts = j.path.split("/"),
            file = parts.pop();
          for (const part of parts) d = await d.getDirectoryHandle(part);
          const f = await (await d.getFileHandle(file)).getFile();
          const reader = new FileReader();
          return new Promise((resolve, reject) => {
            reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.onerror = reject;
            reader.readAsDataURL(f);
          });
        }, j);
        assert.deepEqual(uncompressed(Buffer.from(data, "base64")), ref);
      }
      assert.equal(completed.stats.day.images, 5);
      console.log(
        "PNG matches native export: complete filtered RGBA scanlines, header, metadata and seed; both destinations, counted once",
      );
    }
    const second = {
      ...saved,
      id: crypto.randomUUID(),
      rev: crypto.randomUUID(),
      history: [],
      name: "山景",
      mode: "restore",
      saved: ["prompt"],
      apply: ["prompt"],
      values: { ...saved.values, prompt: "mountain" },
    };
    await send("save", { p: second });
    await send("select", { id: second.id });
    assert.equal((await state()).items.length, 2);
    await page.bringToFront();
    await page.reload();
    await page.waitForFunction(
      () =>
        document.querySelector(".ProseMirror").innerText.trim() === "mountain",
      undefined,
      { timeout: 4500 },
    );
    await page.reload();
    await prompt.fill("keep this draft");
    await page.waitForTimeout(1800);
    assert.equal((await prompt.innerText()).trim(), "keep this draft");
    console.log("two presets, auto restore and draft preservation OK");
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
    await page.bringToFront();
    await page.evaluate((url) => fetch(url).then((r) => r.json()), dataURL);
    const u = await pollState((d) => d.meter.total === 59);
    await panel.bringToFront();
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
    // Verify image capacity estimation card reflects page quote (12 Anlas -> floor(59/12) = 4 images)
    await panel
      .getByLabel("可生成张数预测")
      .filter({ hasText: "按当前生图页报价" })
      .waitFor();
    assert.match(
      await panel.getByLabel("可生成张数预测").innerText(),
      /约\s*4\s*张/,
    );
    await panel.getByLabel("单张预估 Anlas").fill("10");
    assert.match(
      await panel.getByLabel("可生成张数预测").innerText(),
      /约\s*5\s*张/,
    );
    await panel.getByLabel("单张预估 Anlas").fill("");
    console.log("usage image capacity estimator (page quote + custom cost) OK");
    const trialURL = "https://api.novelai.net/user/subscription";
    await page.route(trialURL, (r) =>
      r.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: { tier: 0, trialImagesLeft: 0 },
      }),
    );
    await page.bringToFront();
    await page.evaluate((url) => {
      const b = document.createElement("button");
      b.id = "trial";
      b.textContent = "Free Trial 3/30 image generations remaining.";
      document.body.append(b);
      return fetch(url).then((r) => r.json());
    }, trialURL);
    await pollState(
      (d) =>
        d.meter.trial === 3 && d.meter.trialLimit === 30 && !d.alerts.length,
    );
    await send("attach");
    await send("attach");
    await page.evaluate(() => {
      document.getElementById("trial").textContent =
        "Free Trial 2/30 image generations remaining.";
    });
    await pollState((d) => d.meter.trial === 2);
    assert.equal((await prompt.innerText()).trim(), "keep this draft");
    // Drop trial to 1/30 so alert fires, then permanently mute for this account
    await page.evaluate(() => {
      document.getElementById("trial").textContent =
        "Free Trial 1/30 image generations remaining.";
    });
    await pollState(
      (d) => d.meter.trial === 1 && d.alerts.includes("试用图片次数不足"),
    );
    await panel.bringToFront();
    await panel.getByRole("button", { name: "不再提醒" }).click();
    await pollState(
      (d) => d.settings.muteTrialAlert === true && !d.alerts.length,
    );
    await page.bringToFront();
    await page.evaluate(() => {
      document.getElementById("trial").textContent =
        "Free Trial 0/30 image generations remaining.";
    });
    await pollState((d) => d.meter.trial === 0);
    assert.deepEqual((await state()).alerts, []);
    console.log(
      "visible trial 3/30 -> 2/30 -> 1/30 -> 0/30, per-account trial alert mute OK",
    );
    // Modular prompt snippet library with user-defined tags & newline-separated assembly E2E
    await panel.bringToFront();
    await press("预设");
    await panel.getByRole("button", { name: "词块拼装" }).click();
    // Fresh snippet library has no hardcoded duplicate tag bar
    assert.equal(
      await panel.getByRole("tablist", { name: "词块标签筛选" }).count(),
      0,
    );
    const createSnippet = async (
      name,
      category,
      content,
      targetBtn,
      subgroup = "",
    ) => {
      await press("新建词块");
      await panel.getByLabel("词块名称").fill(name);
      const selectLoc = panel.getByLabel("所属标签");
      if ((await selectLoc.count()) > 0) {
        const hasOption =
          (await selectLoc.locator(`option[value="${category}"]`).count()) > 0;
        if (hasOption) {
          await selectLoc.selectOption(category);
        } else {
          await selectLoc.selectOption("__new_category__");
          await panel.getByLabel("新标签名称").fill(category);
        }
      } else {
        await panel.getByLabel("自定义标签").fill(category);
      }
      if (subgroup) {
        const subSelect = panel.getByLabel("所属小分组");
        if ((await subSelect.count()) > 0) {
          const hasSub =
            (await subSelect.locator(`option[value="${subgroup}"]`).count()) >
            0;
          if (hasSub) {
            await subSelect.selectOption(subgroup);
          } else {
            await subSelect.selectOption("__new_subgroup__");
            await panel.getByLabel("新小分组名称").fill(subgroup);
          }
        } else {
          await panel.getByLabel("小分组（可选）").fill(subgroup);
        }
      }
      if (targetBtn)
        await panel
          .getByRole("button", { name: targetBtn, exact: true })
          .click();
      await panel.getByLabel("词块提示词内容").fill(content);
      await press("保存词块");
      await panel
        .getByRole("status")
        .filter({ hasText: "词块已保存" })
        .waitFor();
    };
    await createSnippet("淡彩水彩", "画风", "watercolor, soft lighting");
    await createSnippet("俯视镜头", "视角", "from above, dynamic angle");
    await createSnippet("银发", "外貌", "silver hair", undefined, "发型");
    await createSnippet("红瞳", "外貌", "red eyes", undefined, "瞳色");
    await createSnippet(
      "基础去畸形",
      "反向词",
      "lowres, bad hands",
      "基础反向",
    );
    await createSnippet(
      "少女主体",
      "人物词",
      "1girl, school uniform",
      "人物正向",
    );
    await createSnippet("角色负面", "人物反向", "extra fingers", "人物反向");
    assert.equal((await state()).snippets.length, 7);
    // Tag bar only shows tags actually created/used by user (no unused builtin clutter)
    const tagTabsText = await panel
      .getByRole("tablist", { name: "词块标签筛选" })
      .innerText();
    assert.doesNotMatch(tagTabsText, /服装|姿势|场景|质量词/);
    // Verify second-level subgroup bar under "外貌" and subgroup filtering + search
    await panel
      .getByRole("tablist", { name: "词块标签筛选" })
      .getByRole("button", { name: /外貌/ })
      .click();
    const subBar = panel.getByRole("tablist", { name: "词块小分组筛选" });
    await subBar.waitFor();
    assert.match(await subBar.innerText(), /发型[\s\S]*瞳色/);
    assert.equal(await panel.locator(".subgroup-heading").count(), 2);
    await subBar.getByRole("button", { name: /发型/ }).click();
    assert.equal(await panel.locator(".snippet-card").count(), 1);
    assert.match(
      await panel.locator(".snippet-card").first().innerText(),
      /银发/,
    );
    // Verify search matches subgroup name & search box icon never overlaps input text
    await panel
      .getByRole("tablist", { name: "词块标签筛选" })
      .getByRole("button", { name: /全部/ })
      .click();
    await panel.setViewportSize({ width: 360, height: 820 });
    const snippetSearch = panel.getByLabel("搜索词块");
    await snippetSearch.fill("瞳色");
    assert.equal(await panel.locator(".snippet-card").count(), 1);
    assert.match(
      await panel.locator(".snippet-card").first().innerText(),
      /红瞳/,
    );
    const searchGeom = await panel.locator(".search-box").evaluate((box) => {
      const svg = box.querySelector("svg")?.getBoundingClientRect();
      const input = box.querySelector("input");
      const inputRect = input.getBoundingClientRect();
      const style = getComputedStyle(input);
      const clearBtn = box.querySelector("button")?.getBoundingClientRect();
      return {
        svgRight: svg.right,
        textLeft: inputRect.left + parseFloat(style.paddingLeft),
        textRight: inputRect.right - parseFloat(style.paddingRight),
        clearLeft: clearBtn.left,
        svgCenterY: svg.top + svg.height / 2,
        inputCenterY: inputRect.top + inputRect.height / 2,
        overflowX:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      };
    });
    assert.ok(
      searchGeom.textLeft >= searchGeom.svgRight + 4,
      `search icon overlaps text: ${JSON.stringify(searchGeom)}`,
    );
    assert.ok(
      searchGeom.clearLeft >= searchGeom.textRight,
      `clear button overlaps text: ${JSON.stringify(searchGeom)}`,
    );
    assert.ok(
      Math.abs(searchGeom.svgCenterY - searchGeom.inputCenterY) <= 2,
      `search icon misaligned vertically: ${JSON.stringify(searchGeom)}`,
    );
    assert.equal(searchGeom.overflowX, false);
    await panel.getByRole("button", { name: "清空词块搜索" }).click();
    // Verify subgroup management inside Tag Manager (add + rename)
    await panel.getByRole("button", { name: "标签", exact: true }).click();
    await panel.getByRole("button", { name: "管理 外貌 的小分组" }).click();
    await panel.getByLabel("在 外貌 下新建小分组").fill("表情");
    await panel
      .locator(".cat-sub-add")
      .getByRole("button", { name: "添加" })
      .click();
    await panel
      .getByRole("status")
      .filter({ hasText: "已在外貌下添加小分组" })
      .or(panel.getByRole("status").filter({ hasText: "「表情」" }))
      .waitFor();
    await panel.getByRole("button", { name: "重命名小分组 表情" }).click();
    await panel.getByLabel("重命名小分组", { exact: true }).fill("神态");
    await panel
      .locator(".cat-sub-item")
      .getByRole("button", { name: "确定" })
      .click();
    await panel
      .getByRole("status")
      .filter({ hasText: "更新为「神态」" })
      .waitFor();
    await panel.getByRole("button", { name: "收起标签管理" }).click();
    await panel.setViewportSize({ width: 960, height: 820 });
    // Inject a synthetic character prompt box and use realistic ProseMirror <p> blocks on base prompt
    await page.evaluate(() => {
      const baseEl = document.querySelector(
        ".prompt-input-box-base-prompt .ProseMirror",
      );
      baseEl.innerHTML = "<p>keep this draft</p>";
      const box = document.createElement("div");
      box.id = "test-char-box";
      box.className = "character-prompt-input";
      box.innerHTML =
        '<input value="Alice"><div contenteditable="true" class="ProseMirror"><p>standing</p></div><div contenteditable="true" class="ProseMirror"><p><br class="ProseMirror-trailingBreak"></p></div>';
      document.body.append(box);
    });
    // Pick multiple snippets across base positive/negative and character positive/negative
    for (const label of [
      "淡彩水彩",
      "俯视镜头",
      "银发",
      "红瞳",
      "基础去畸形",
      "少女主体",
      "角色负面",
    ]) {
      await panel.getByRole("button", { name: "加入拼装 " + label }).click();
    }
    assert.equal(
      (
        await panel.getByLabel("正向拼接预览", { exact: true }).innerText()
      ).trim(),
      "watercolor, soft lighting,\nfrom above, dynamic angle,\nsilver hair,\nred eyes",
    );
    assert.equal(
      (
        await panel.getByLabel("反向拼接预览", { exact: true }).innerText()
      ).trim(),
      "lowres, bad hands",
    );
    assert.equal(
      (
        await panel.getByLabel("人物正向拼接预览", { exact: true }).innerText()
      ).trim(),
      "1girl, school uniform",
    );
    assert.equal(
      (
        await panel.getByLabel("人物反向拼接预览", { exact: true }).innerText()
      ).trim(),
      "extra fingers",
    );
    // Helper to extract logical lines from ProseMirror <p>/<div> blocks (without innerText <p> double-newline inflation)
    const readBlockLines = (loc) =>
      loc.evaluate((el) => {
        const blocks = el.querySelectorAll("p, div");
        if (blocks.length)
          return Array.from(blocks)
            .map((b) => b.textContent.replace(/\u00a0/g, " ").trim())
            .join("\n");
        return el.innerText.replace(/\u00a0/g, " ").trim();
      });
    // Append preserves existing draft on page and puts each new snippet on its own line
    await press("追加到页面");
    await panel
      .getByRole("status")
      .filter({ hasText: "已追加拼装结果到生图页" })
      .waitFor();
    assert.equal(
      await readBlockLines(prompt),
      "keep this draft,\nwatercolor, soft lighting,\nfrom above, dynamic angle,\nsilver hair,\nred eyes",
    );
    // Repeated append on ProseMirror <p> blocks must NEVER create empty spacer paragraphs or growing gaps
    await panel
      .locator(".snippet-card")
      .filter({ hasText: "银发" })
      .getByRole("button", { name: "+ 追加到页面" })
      .click();
    await panel
      .getByRole("status")
      .filter({ hasText: "已追加「银发」到生图页" })
      .waitFor();
    assert.equal(
      await readBlockLines(prompt),
      "keep this draft,\nwatercolor, soft lighting,\nfrom above, dynamic angle,\nsilver hair,\nred eyes,\nsilver hair",
    );
    const neg = page
      .locator(".prompt-input-box-undesired-content .ProseMirror:visible")
      .first();
    assert.match((await neg.innerText()).trim(), /lowres, bad hands$/);
    const charBoxes = page.locator("#test-char-box .ProseMirror");
    assert.equal(
      await readBlockLines(charBoxes.nth(0)),
      "standing,\n1girl, school uniform",
    );
    assert.equal(await readBlockLines(charBoxes.nth(1)), "extra fingers");
    // Replace only positive + character when negative is deselected, keeping page negative intact
    await panel.getByRole("button", { name: "移出 基础去畸形" }).click();
    await press("覆盖填入");
    await panel
      .getByRole("status")
      .filter({ hasText: "已覆盖填入生图页对应栏位" })
      .waitFor();
    assert.equal(
      await readBlockLines(prompt),
      "watercolor, soft lighting,\nfrom above, dynamic angle,\nsilver hair,\nred eyes",
    );
    assert.match((await neg.innerText()).trim(), /lowres, bad hands$/);
    assert.equal(
      await readBlockLines(charBoxes.nth(0)),
      "1girl, school uniform",
    );
    // Clean up injected synthetic character box and restore draft before subsequent reconnect check
    await page.bringToFront();
    await page.evaluate(() =>
      document.getElementById("test-char-box")?.remove(),
    );
    await fillRawPrompt("keep this draft");
    await panel.bringToFront();
    // Save assembly as a full preset (includes character prompt & negative)
    await press("存为整套预设");
    assert.equal(
      await panel.getByLabel("画风", { exact: true }).inputValue(),
      "watercolor, soft lighting",
    );
    assert.equal(
      await panel.getByLabel("主体提示词", { exact: true }).inputValue(),
      "from above, dynamic angle,\nsilver hair,\nred eyes",
    );
    assert.equal(
      await panel.getByPlaceholder("角色提示词").first().inputValue(),
      "1girl, school uniform",
    );
    assert.equal(
      await panel.getByPlaceholder("角色负面词").first().inputValue(),
      "extra fingers",
    );
    await press("取消编辑");
    // Verify preset list compact view, pinning, and group filtering with many presets
    await panel.getByRole("button", { name: "整套预设", exact: true }).click();
    for (let idx = 1; idx <= 6; idx++) {
      await send("save", {
        owner: u.owner,
        p: {
          ...second,
          id: crypto.randomUUID(),
          rev: crypto.randomUUID(),
          history: [],
          name: `批量预设 ${idx}`,
          group: idx <= 2 ? "常用组" : "实验组",
          pinned: idx === 5,
        },
      });
    }
    await panel.reload();
    await panel.getByRole("button", { name: "整套预设", exact: true }).click();
    await panel.locator(".preset-compact-list").waitFor();
    const compactTitles = await panel
      .locator(".preset-row-title")
      .allTextContents();
    assert.equal(compactTitles[0], "批量预设 5"); // pinned item stays on top
    const groupBar = panel.getByRole("tablist", { name: "预设分组筛选" });
    await groupBar.getByRole("button", { name: /常用组/ }).click();
    assert.equal(await panel.locator(".preset-row-card").count(), 2);
    await groupBar.getByRole("button", { name: /全部/ }).click();

    // v1.8.0 E2E: theme switching, undo page write, undoable preset deletion,
    // PNG metadata import -> 5x5 position grid, snippet compact chips + weight + sticky dock
    assert.equal(
      await panel.evaluate(() => document.documentElement.dataset.theme),
      "nai",
    );
    await panel.getByRole("button", { name: "切换外观主题" }).click();
    assert.equal(
      await panel.evaluate(() => document.documentElement.dataset.theme),
      "dark",
    );
    await panel.getByRole("button", { name: "切换外观主题" }).click();
    assert.equal(
      await panel.evaluate(() => document.documentElement.dataset.theme),
      "light",
    );
    await panel.getByRole("button", { name: "切换外观主题" }).click();
    assert.equal(
      await panel.evaluate(() => document.documentElement.dataset.theme),
      "nai",
    );

    // Apply a preset over existing draft, then click "撤回" in toast to restore original draft cleanly
    await fillRawPrompt("keep this draft");
    await panel.bringToFront();
    const firstRow = panel.locator(".preset-row-card").first();
    await firstRow.getByRole("button", { name: /应用|重用/ }).click();
    await panel
      .getByRole("status")
      .getByRole("button", { name: "撤回" })
      .waitFor();
    await panel
      .getByRole("status")
      .getByRole("button", { name: "撤回" })
      .click();
    await panel
      .getByRole("status")
      .filter({ hasText: "已撤回刚才的页面写入" })
      .waitFor();
    assert.equal((await prompt.innerText()).trim(), "keep this draft");

    // Delete a preset without native confirm() and restore via toast "撤销"
    const presetCardLoc = panel.locator(".preset-row-card, section.preset");
    const beforeDeleteCount = await presetCardLoc.count();
    await firstRow.locator(".preset-row-trigger").click();
    await firstRow.getByRole("button", { name: "删除（支持撤销）" }).click();
    await panel
      .getByRole("status")
      .getByRole("button", { name: "撤销" })
      .waitFor();
    assert.equal(await presetCardLoc.count(), beforeDeleteCount - 1);
    await panel
      .getByRole("status")
      .getByRole("button", { name: "撤销" })
      .click();
    await panel
      .getByRole("status")
      .filter({ hasText: /已恢复预设/ })
      .waitFor();
    assert.equal(await presetCardLoc.count(), beforeDeleteCount);

    // PNG metadata import panel + 5x5 character position grid in editor
    await panel.getByRole("button", { name: "读图导参" }).click();
    const pngMetaComment = JSON.stringify({
      prompt: "watercolor, cliff castle, best quality",
      uc: "lowres",
      width: 832,
      height: 1216,
      steps: 28,
      scale: 5,
      seed: 424242,
      sampler: "k_euler_ancestral",
      v4_prompt: {
        use_coords: true,
        caption: {
          base_caption: "watercolor, cliff castle, best quality",
          char_captions: [
            { char_caption: "1girl, knight", centers: [{ x: 0.5, y: 0.5 }] },
          ],
        },
      },
      v4_negative_prompt: {
        caption: {
          base_caption: "lowres",
          char_captions: [
            { char_caption: "bad hands", centers: [{ x: 0.5, y: 0.5 }] },
          ],
        },
      },
    });
    const word = (v) => {
      const b = Buffer.alloc(4);
      b.writeUInt32BE(v);
      return b;
    };
    const mkChunk = (type, body) => {
      const data = Buffer.concat([Buffer.from(type), body]);
      return Buffer.concat([word(body.length), data, word(crc32(data))]);
    };
    const metaPngBuf = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      mkChunk(
        "IHDR",
        Buffer.concat([word(1), word(1), Buffer.from([8, 6, 0, 0, 0])]),
      ),
      mkChunk("tEXt", Buffer.from("Source\0NovelAI Diffusion V4.5 Full")),
      mkChunk("tEXt", Buffer.from("Comment\0" + pngMetaComment)),
      mkChunk("IDAT", deflateSync(Buffer.from([0, 0, 12, 34, 56, 255]))),
      mkChunk("IEND", Buffer.alloc(0)),
    ]);
    await panel.locator('input[aria-label="选择 NovelAI 原图"]').setInputFiles({
      name: "castle_demo.png",
      mimeType: "image/png",
      buffer: metaPngBuf,
    });
    await panel.getByText("Seed 424242").waitFor();
    await panel.getByText("NAI Diffusion V4.5 Full").waitFor();
    await press("存为整套预设");
    await panel.getByRole("grid", { name: "5x5 站位网格" }).waitFor();
    await panel
      .getByRole("button", { name: "将角色 #1 放到 B2 (30%, 30%)" })
      .click();
    assert.equal(
      await panel.getByLabel("X", { exact: true }).first().inputValue(),
      "30",
    );
    assert.equal(
      await panel.getByLabel("Y", { exact: true }).first().inputValue(),
      "30",
    );
    await press("取消编辑");

    // Snippet compact chip view, per-snippet weight stepper, dice picker & sticky dock
    await panel.getByRole("button", { name: "词块拼装" }).click();
    await panel.getByRole("button", { name: "切换为词块紧凑胶囊视图" }).click();
    await panel.locator(".snippet-chip-grid").waitFor();
    await panel.locator(".assembly-dock").waitFor();
    await panel.getByRole("button", { name: "增加权重 淡彩" }).click();
    assert.match(
      (
        await panel.getByLabel("正向拼接预览", { exact: true }).innerText()
      ).trim(),
      /1\.1::watercolor, soft lighting::/,
    );

    // v1.11.0 E2E: Clean minimalist prompt cards (title top-left, copy + X top-right,
    // prompt below; editing content auto-switches title to "自定义" & detaches from plugin;
    // manual title edit; stale host cleanup; zero idle redraw; raw box toggle)
    await panel.getByRole("button", { name: "移出 少女主体" }).click();
    await panel.getByRole("button", { name: "移出 角色负面" }).click();
    await page.evaluate(() => {
      const ghost = document.createElement("div");
      ghost.className = "nai-assistant-blocks-host";
      ghost.setAttribute("data-nai-blocks-slot", "positive");
      document.body.prepend(ghost);
    });
    await panel
      .locator(".assembly-dock")
      .getByRole("button", { name: "覆盖" })
      .click();
    await panel
      .getByRole("status")
      .filter({ hasText: "已覆盖填入生图页对应栏位" })
      .waitFor();
    await page.bringToFront();
    assert.equal(
      await page.locator('[data-nai-blocks-slot="positive"]').count(),
      1,
    );
    const blockHost = page.locator('[data-nai-blocks-slot="positive"]');
    await blockHost.waitFor();
    assert.equal(
      await page.evaluate(() =>
        document
          .querySelector(".prompt-input-box-base-prompt")
          ?.getAttribute("data-nai-raw-masked"),
      ),
      "1",
    );
    // Zero idle redraw check (no background polling touching the cards)
    await page.evaluate(() => {
      const host = document.querySelector('[data-nai-blocks-slot="positive"]');
      const stack = host?.shadowRoot?.querySelector(".stack");
      if (stack) stack.__naiStableRef = "steady";
    });
    await page.waitForTimeout(900);
    assert.equal(
      await page.evaluate(() => {
        const host = document.querySelector(
          '[data-nai-blocks-slot="positive"]',
        );
        return host?.shadowRoot?.querySelector(".stack")?.__naiStableRef;
      }),
      "steady",
    );
    // Top-left shows original snippet titles
    await blockHost.getByLabel("块标题 淡彩").waitFor();
    await blockHost.getByLabel("块标题 银发").waitFor();
    // Editing content auto-switches imported title to "自定义" & detaches from plugin
    const styleTa = blockHost.getByLabel("块内容 淡彩");
    await styleTa.fill("watercolor, golden light");
    assert.equal(
      await blockHost.getByLabel("块标题 自定义").inputValue(),
      "自定义",
    );
    // User can still manually rename the title afterwards
    await blockHost.getByLabel("块标题 自定义").fill("暖色夕阳");
    await styleTa.blur();
    await page.waitForTimeout(150);
    assert.match(await readBlockLines(prompt), /watercolor, golden light/);
    assert.doesNotMatch(await readBlockLines(prompt), /暖色夕阳/);
    // Top-right Copy button & X delete button work cleanly
    await blockHost.getByRole("button", { name: "复制 银发" }).waitFor();
    await blockHost.getByRole("button", { name: "删除 银发" }).click();
    await page.waitForTimeout(150);
    assert.doesNotMatch(await readBlockLines(prompt), /silver hair/);
    // Toggle raw box and back
    await blockHost.getByRole("button", { name: "原版框" }).click();
    assert.equal(
      await page.evaluate(() =>
        document
          .querySelector(".prompt-input-box-base-prompt")
          ?.getAttribute("data-nai-raw-masked"),
      ),
      null,
    );
    await blockHost.getByRole("button", { name: "切回块视图" }).click();
    assert.equal(
      await page.evaluate(() =>
        document
          .querySelector(".prompt-input-box-base-prompt")
          ?.getAttribute("data-nai-raw-masked"),
      ),
      "1",
    );
    // Restore original draft in raw box before subsequent account verify check
    await fillRawPrompt("keep this draft");
    await panel.bringToFront();

    // v1.11.1 E2E: Compact chip delete + undo, quick-send, and Direct-to-Page single-click mode
    const beforeChipCount = await panel.locator(".snippet-chip-item").count();
    await panel.getByRole("button", { name: "删除词块 俯视镜头" }).click();
    await panel
      .getByRole("status")
      .getByRole("button", { name: "撤销" })
      .waitFor();
    assert.equal(
      await panel.locator(".snippet-chip-item").count(),
      beforeChipCount - 1,
    );
    await panel
      .getByRole("status")
      .getByRole("button", { name: "撤销" })
      .click();
    await panel
      .getByRole("status")
      .filter({ hasText: /已恢复词块/ })
      .waitFor();
    assert.equal(
      await panel.locator(".snippet-chip-item").count(),
      beforeChipCount,
    );
    // In assemble mode, compact chip also has a one-click direct-send icon button
    await panel.getByRole("button", { name: "直接放入页面 俯视镜头" }).click();
    await panel
      .getByRole("status")
      .filter({ hasText: "已追加「俯视镜头」到生图页" })
      .waitFor();

    // Switch to Direct-to-Page mode: assembly tray hides and clicking a chip directly adds a card to page
    await panel.getByRole("tab", { name: "直放页面" }).click();
    assert.equal(await panel.locator(".assembly-tray").count(), 0);
    await panel.getByRole("button", { name: "放入页面 银发" }).click();
    await panel
      .getByRole("status")
      .filter({ hasText: "已追加「银发」到生图页" })
      .waitFor();
    await page.bringToFront();
    await page
      .locator('[data-nai-blocks-slot="positive"]')
      .getByLabel("块标题 俯视镜头")
      .waitFor();
    await page
      .locator('[data-nai-blocks-slot="positive"]')
      .getByLabel("块标题 银发")
      .waitFor();
    await fillRawPrompt("keep this draft");
    await panel.bringToFront();
    await panel.getByRole("tab", { name: "多选拼装" }).click();
    console.log("v1.11.1 compact chip delete/undo and direct-to-page mode OK");
    console.log(
      "v1.11.0 clean minimalist prompt cards (title, auto-custom on edit, copy, X delete, zero polling) OK",
    );

    // v1.14.0 E2E: Master-Branch snippet hierarchy (character master + exclusive outfits/hair/negative,
    // batch attach existing snippets, single-select swap, live assembly sync, search auto-expand,
    // multi-slot independent page cards, and detach)
    await panel.getByRole("button", { name: "切换为词块卡片视图" }).click();
    await panel
      .getByRole("button", { name: "全部", exact: false })
      .first()
      .click();

    // Create master character snippet + two standalone outfit snippets first
    await createSnippet(
      "艾莉丝本体",
      "人物词",
      "1girl, alice, silver hair, blue eyes",
      "人物正向",
    );
    await createSnippet(
      "艾莉丝校服",
      "人物词",
      "alice academy uniform, red ribbon",
      "人物正向",
    );
    await createSnippet(
      "艾莉丝礼服",
      "人物词",
      "alice white gown, lace gloves",
      "人物正向",
    );

    // Expand master snippet and batch-attach the two existing outfit snippets under "服装"
    await panel
      .getByRole("button", { name: "为词块添加分支 艾莉丝本体" })
      .click();
    await panel.getByRole("button", { name: "收编已有" }).click();
    await panel.getByLabel("收编目标分支分组").fill("服装");
    await panel.getByRole("option", { name: /艾莉丝校服/ }).click();
    await panel.getByRole("option", { name: /艾莉丝礼服/ }).click();
    await panel.getByRole("button", { name: /收编已选 \(2\)/ }).click();
    await panel
      .getByRole("status")
      .filter({ hasText: /已将 2 个词块收编到「艾莉丝本体 \/ 服装」/ })
      .waitFor();

    // Add a default hair branch and a default exclusive negative branch directly under master
    await panel.getByRole("button", { name: "新建分支", exact: true }).click();
    await panel.getByLabel("词块名称").fill("双马尾");
    await panel.getByLabel("分支分组名").fill("发型");
    await panel.getByLabel(/设为「发型」默认搭配/).check();
    await panel.getByLabel("词块提示词内容").fill("twintails, long hair");
    await press("保存词块");
    await panel.getByRole("status").filter({ hasText: "词块已保存" }).waitFor();

    await panel.getByRole("button", { name: "专属反向", exact: true }).click();
    await panel.getByLabel("词块名称").fill("艾莉丝防崩");
    await panel.getByLabel("词块提示词内容").fill("wrong eye color, extra bow");
    await press("保存词块");
    await panel.getByRole("status").filter({ hasText: "词块已保存" }).waitFor();
    await panel.getByRole("button", { name: "专属反向 艾莉丝防崩" }).waitFor();

    // Child branches are folded inside master (not cluttering outer root list)
    assert.equal(
      await panel
        .locator(".snippet-card")
        .filter({ hasText: "艾莉丝校服" })
        .count(),
      1, // only inside expanded 艾莉丝本体 card, not a separate outer card
    );

    // Collapse master, then search for hidden branch "艾莉丝礼服" -> auto-expands master & highlights hit
    await panel.getByRole("button", { name: "收起分支 艾莉丝本体" }).click();
    await panel.getByLabel("搜索词块").fill("艾莉丝礼服");
    await panel
      .locator(".branch-chip.search-hit")
      .filter({ hasText: "艾莉丝礼服" })
      .waitFor();
    await panel.getByLabel("清空词块搜索").click();

    // Expand master, pick outfit (single-select mutex swap), and sync with assembly tray
    await panel.getByRole("button", { name: "展开分支 艾莉丝本体" }).click();
    await panel.getByRole("button", { name: "服装 艾莉丝校服" }).click();
    assert.equal(
      await panel
        .getByRole("button", { name: "服装 艾莉丝校服" })
        .getAttribute("aria-pressed"),
      "true",
    );
    await panel.getByRole("button", { name: "服装 艾莉丝礼服" }).click();
    assert.equal(
      await panel
        .getByRole("button", { name: "服装 艾莉丝校服" })
        .getAttribute("aria-pressed"),
      "false",
    );
    assert.equal(
      await panel
        .getByRole("button", { name: "服装 艾莉丝礼服" })
        .getAttribute("aria-pressed"),
      "true",
    );

    // Clear previous assembly selection, then add master bundle & live-swap outfit back to 校服
    const clearBtn = panel.getByRole("button", { name: "清空", exact: true });
    if (await clearBtn.count()) await clearBtn.click();
    await panel.getByRole("button", { name: "整组加入拼装台" }).click();
    assert.match(
      await panel.getByLabel("人物正向拼接预览", { exact: true }).innerText(),
      /alice white gown, lace gloves/,
    );
    assert.match(
      await panel.getByLabel("人物反向拼接预览", { exact: true }).innerText(),
      /wrong eye color, extra bow/,
    );
    await panel.getByRole("button", { name: "服装 艾莉丝校服" }).click();
    const charPreview = await panel
      .getByLabel("人物正向拼接预览", { exact: true })
      .innerText();
    assert.match(charPreview, /alice academy uniform, red ribbon/);
    assert.ok(!charPreview.includes("alice white gown"));

    // Inject synthetic character box to verify multi-slot independent cards for master + branches + exclusive negative
    await page.evaluate(() => {
      document.getElementById("test-char-box")?.remove();
      const box = document.createElement("div");
      box.id = "test-char-box";
      box.className = "character-prompt-input";
      box.innerHTML =
        '<input value="Alice"><div contenteditable="true" class="ProseMirror"><p>standing</p></div><div contenteditable="true" class="ProseMirror"><p><br class="ProseMirror-trailingBreak"></p></div>';
      document.body.append(box);
    });

    // Send bundle directly to page in replace mode -> independent cards in character positive & negative slots
    await panel.getByRole("tab", { name: "直放页面" }).click();
    await panel.getByRole("tab", { name: "覆盖" }).click();
    await panel
      .locator(".branch-drawer")
      .getByRole("button", { name: /整组覆盖到角色 #1/ })
      .click();
    await panel
      .getByRole("status")
      .filter({ hasText: /艾莉丝本体 \+ 艾莉丝校服 \+ 双马尾 \+ 艾莉丝防崩/ })
      .waitFor();
    await page.bringToFront();
    await page
      .locator('[data-nai-blocks-slot="character:0"]')
      .getByLabel("块标题 艾莉丝本体")
      .waitFor();
    await page
      .locator('[data-nai-blocks-slot="character:0"]')
      .getByLabel("块标题 艾莉丝校服")
      .waitFor();
    await page
      .locator('[data-nai-blocks-slot="character:0"]')
      .getByLabel("块标题 双马尾")
      .waitFor();
    assert.equal(
      await readBlockLines(page.locator("#test-char-box .ProseMirror").nth(1)),
      "wrong eye color, extra bow",
    );

    // v1.14.1 E2E: Dynamically adding a 2nd character on NovelAI page auto-surfaces "角色 #2"
    // in the side panel role bar & drawer, and writing targets character:1 without touching character:0
    await page.evaluate(() => {
      document.getElementById("test-char-box-2")?.remove();
      const box2 = document.createElement("div");
      box2.id = "test-char-box-2";
      box2.className = "character-prompt-input";
      box2.innerHTML =
        '<input value="Bob"><div contenteditable="true" class="ProseMirror"><p>sitting</p></div><div contenteditable="true" class="ProseMirror"><p><br class="ProseMirror-trailingBreak"></p></div>';
      document.body.append(box2);
    });
    await panel.bringToFront();
    const roleBar = panel.getByRole("group", { name: "目标角色选择" });
    await roleBar.getByRole("button", { name: /角色 #2/ }).waitFor();
    await roleBar.getByRole("button", { name: /角色 #2/ }).click();
    await panel
      .locator(".branch-drawer")
      .getByRole("button", { name: /整组覆盖到角色 #2/ })
      .click();
    await panel
      .getByRole("status")
      .filter({ hasText: /覆盖填入角色 #2/ })
      .waitFor();
    await page.bringToFront();
    await page
      .locator('[data-nai-blocks-slot="character:1"]')
      .getByLabel("块标题 艾莉丝本体")
      .waitFor();
    await page
      .locator('[data-nai-blocks-slot="character:1"]')
      .getByLabel("块标题 艾莉丝校服")
      .waitFor();
    assert.equal(
      await readBlockLines(
        page.locator("#test-char-box-2 .ProseMirror").nth(1),
      ),
      "wrong eye color, extra bow",
    );
    // Role #1 remains intact
    await page
      .locator('[data-nai-blocks-slot="character:0"]')
      .getByLabel("块标题 艾莉丝本体")
      .waitFor();
    await page.evaluate(() => {
      document.getElementById("test-char-box")?.remove();
      document.getElementById("test-char-box-2")?.remove();
    });
    console.log("v1.14.1 live page role detection & character #2 placement OK");

    // Detach one branch back to independent snippet and restore panel mode/draft
    await panel.bringToFront();
    await panel.getByRole("button", { name: "移出主词块 艾莉丝礼服" }).click();
    await panel
      .getByRole("status")
      .filter({ hasText: /已将「艾莉丝礼服」移出主词块/ })
      .waitFor();
    await panel.getByRole("tab", { name: "多选拼装" }).click();
    await fillRawPrompt("keep this draft");
    await panel.bringToFront();
    console.log(
      "v1.14.0 master-branch snippets (fold, batch attach, mutex swap, live assembly, multi-slot cards, search) OK",
    );

    // Verify 320px narrow viewport has zero horizontal overflow
    await panel.setViewportSize({ width: 320, height: 860 });
    assert.equal(
      await panel.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      true,
    );
    await panel.setViewportSize({ width: 398, height: 860 });

    await press("用量");
    console.log(
      "v1.8.0 themes, write undo, undoable delete, PNG metadata import, 5x5 grid, snippet compact/weights/dock OK",
    );
    console.log(
      "modular prompt snippets (custom tags, newline assembly without ProseMirror gap inflation), preset compact/pin/group OK",
    );
    // A fresh site page can identify the signed-in account without replacing
    // an editor that was already open when the extension was installed.
    await ctx.route("https://novelai.net/image", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<script>fetch("https://api.novelai.net/user/data")</script>',
      }),
    );
    await ctx.route(dataURL, (r) =>
      r.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: {
          information: { accountCreatedAt: 1700000000 },
          subscription: { tier: 0 },
        },
      }),
    );
    await panel.evaluate(() => chrome.storage.session.clear());
    await panel.bringToFront();
    await press("核对账号 · 不刷新当前页");
    const probeStatus = panel
      .getByRole("status")
      .filter({ hasText: /已核对当前账号/ });
    await probeStatus.waitFor({ timeout: 26000 });
    assert.match(await probeStatus.innerText(), /已核对当前账号/);
    assert.equal((await state()).owner, u.owner);
    assert.equal((await state()).meter.trial, 0);
    assert.equal((await prompt.innerText()).trim(), "keep this draft");
    assert.equal(
      ctx.pages().filter((p) => p.url() === "https://novelai.net/image").length,
      1,
    );
    console.log(
      "account verified in a temporary tab, original draft untouched",
    );
    // Verify tab-scoped Side Panel isolation and Chrome Native Sync + Custom Drive Client
    const otherTab = await ctx.newPage();
    await otherTab.goto("about:blank");
    const sidePanelCheck = await panel.evaluate(async () => {
      const globalOpts = await chrome.sidePanel.getOptions({});
      const [naiTab] = await chrome.tabs.query({
        url: "https://novelai.net/*",
      });
      const allTabs = await chrome.tabs.query({ currentWindow: true });
      const blankTab = allTabs.find((t) => t.id !== naiTab.id);
      await chrome.sidePanel.setOptions({
        tabId: naiTab.id,
        path: "index.html?tab=" + naiTab.id,
        enabled: true,
      });
      const naiOpts = await chrome.sidePanel.getOptions({ tabId: naiTab.id });
      const otherOpts = await chrome.sidePanel.getOptions({
        tabId: blankTab.id,
      });
      return { globalOpts, naiOpts, otherOpts };
    });
    assert.equal(sidePanelCheck.globalOpts.enabled, false);
    assert.equal(sidePanelCheck.naiOpts.enabled, true);
    assert.match(sidePanelCheck.naiOpts.path, /^index\.html\?tab=\d+$/);
    assert.equal(sidePanelCheck.otherOpts.enabled, false);
    await otherTab.close();

    await send("save", {
      owner: u.owner,
      p: {
        ...second,
        id: crypto.randomUUID(),
        rev: crypto.randomUUID(),
        history: [],
        name: "Chrome云同步预设",
      },
    });
    await press("设置");
    await snap(panel, "settings-archive");
    await press("策略");
    await snap(panel, "settings-policy");
    await press("同步");
    await press("开启 Chrome 同步");
    await panel
      .getByRole("status")
      .filter({ hasText: "Chrome 账号同步完成" })
      .waitFor();
    const syncKeys = await panel.evaluate(async () =>
      Object.keys(await chrome.storage.sync.get(null)),
    );
    assert.ok(
      syncKeys.some((k) => k.startsWith("nai:c1:") && k.endsWith(":m")),
    );
    assert.ok(
      syncKeys.some((k) => k.startsWith("nai:c1:") && k.endsWith(":0")),
    );
    await press("立即同步 Chrome");
    await panel
      .getByRole("status")
      .filter({ hasText: "Chrome 云端已是最新" })
      .waitFor();
    const initialDriveCfg = (await state()).driveConfig;
    assert.equal(initialDriveCfg.builtinClient, false);
    assert.equal(initialDriveCfg.mode, "none");
    assert.equal(
      initialDriveCfg.redirectUri,
      "https://" + new URL(sw.url()).host + ".chromiumapp.org/oauth2",
    );
    await assert.rejects(() =>
      send("setDriveClient", { clientId: "invalid-client" }),
    );
    await send("setDriveClient", {
      clientId: "1234567890-customtest.apps.googleusercontent.com",
    });
    assert.equal((await state()).driveConfig.mode, "custom");
    await send("setDriveClient", { clientId: "" });
    assert.equal((await state()).driveConfig.mode, "none");
    await snap(panel, "settings-m3");
    console.log(
      "tab-scoped sidePanel, Chrome native sync and zero-rebuild custom Drive client config OK",
    );
    // Regression: unconfigured default 'local' target must NOT spawn failed jobs or leak blobs,
    // and stale unconfigured local jobs from prior builds are automatically cleaned on drain.
    assert.ok(!(await state()).dirs.local);
    await page.bringToFront();
    await page.evaluate((url) => fetch(url).then((r) => r.json()), path);
    await pollState((d) => d.stats.day.images === 4);
    assert.equal((await state()).jobs.length, 0);
    await panel.bringToFront();
    await press("用量");
    await panel.getByLabel("近 14 天生图趋势").waitFor();
    console.log("v1.8.0 14-day usage trend chart OK");
    await panel.evaluate(async (owner) => {
      const db = await new Promise((resolve) => {
        const op = indexedDB.open("novelai-studio");
        op.onsuccess = () => resolve(op.result);
      });
      const tx = db.transaction(["jobs", "photos", "events"], "readwrite");
      tx.objectStore("photos").put(
        new Blob(["orphan"], { type: "image/png" }),
        owner + "/legacy-0",
      );
      tx.objectStore("jobs").put(
        {
          id: owner + "/legacy-0/local",
          owner,
          image: owner + "/legacy-0",
          target: "local",
          path: "2026-12-23/默认/legacy.png",
          ask: false,
          manual: false,
          state: "paused",
          reason: "请到设置中授权目录",
          tries: 1,
          after: 0,
          time: Date.now(),
        },
        owner + "/legacy-0/local",
      );
      const evStore = tx.objectStore("events");
      const keys = await new Promise((resolve) => {
        const q = evStore.getAllKeys(
          IDBKeyRange.bound(owner + "/", owner + "/\uffff"),
        );
        q.onsuccess = () => resolve(q.result);
      });
      for (const k of keys) evStore.delete(k);
      await new Promise((resolve) => (tx.oncomplete = resolve));
      db.close();
    }, u.owner);
    assert.equal((await state()).jobs.length, 1);
    await send("resume");
    assert.equal((await state()).jobs.length, 0);
    const leakedPhotos = await panel.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const op = indexedDB.open("novelai-studio");
        op.onsuccess = () => resolve(op.result);
      });
      const q = db.transaction("photos").objectStore("photos").count();
      const count = await new Promise(
        (resolve) => (q.onsuccess = () => resolve(q.result)),
      );
      db.close();
      return count;
    });
    assert.equal(leakedPhotos, 0);
    console.log(
      "unconfigured local target skipped cleanly and legacy bogus local job auto-cleaned OK",
    );
    // AI prompt conversion: settings UI, local encrypted vault isolation, and live loopback generation/refine/undo
    await panel.bringToFront();
    await press("预设");
    await panel.getByRole("button", { name: "AI 转换" }).click();
    await panel.getByText("接入 AI · 自然语言直转提示词").waitFor();
    await panel.getByRole("button", { name: "前往配置 AI 接口" }).click();
    await panel.getByText("AI 提示词助手接口").waitFor();

    // Verify Grok (xAI) quick preset populates OpenAI-compatible xAI endpoint and model
    await panel.getByRole("button", { name: "Grok (xAI)" }).click();
    assert.equal(await panel.getByLabel("配置名称").inputValue(), "Grok (xAI)");
    assert.equal(await panel.getByLabel("接口协议").inputValue(), "openai");
    assert.equal(
      await panel.getByLabel("接口地址 (Base URL)").inputValue(),
      "https://api.x.ai/v1",
    );
    assert.equal(
      await panel.locator("#ai-model-name").inputValue(),
      "grok-4.20-non-reasoning",
    );

    // Save a local profile, verify API key is NOT leaked in state or JSON export
    const aiEndpoint = fixture?.aiUrl || "http://127.0.0.1:11434/v1";
    await panel.getByLabel("配置名称").fill("测试 AI");
    await panel.getByLabel("接口地址 (Base URL)").fill(aiEndpoint);
    await panel.locator("#ai-api-key").fill("sk-local-secret-never-export");
    await panel.locator("#ai-model-name").fill("mock-nai-v5");
    if (fixture?.aiUrl) {
      await panel.getByRole("button", { name: "拉取", exact: true }).click();
      await panel.getByText(/已拉取 2 个可用模型/).waitFor();
      await panel.getByRole("button", { name: "测试连接" }).click();
      await panel.locator(".ai-test-banner.ok").waitFor();
    }
    await panel.getByRole("button", { name: "保存配置" }).click();
    await panel.getByText("AI 配置已保存").waitFor();
    const afterAiSave = await state();
    assert.equal(afterAiSave.ai.profiles.length, 1);
    assert.equal(afterAiSave.ai.profiles[0].hasKey, true);
    assert.ok(
      !JSON.stringify(afterAiSave).includes("sk-local-secret-never-export"),
    );
    const exportedJson = await send("exportAll", { owner: u.owner });
    assert.ok(
      !JSON.stringify(exportedJson).includes("sk-local-secret-never-export"),
    );

    if (fixture?.aiUrl) {
      await panel.getByRole("button", { name: "去 AI 转换工作台" }).click();
      await page.bringToFront();
      await ensureRawPrompt();
      await prompt.fill("existing draft tag");
      await panel.bringToFront();

      await panel
        .getByLabel(/画面描述/)
        .fill("雨夜霓虹东京街头，撑透明雨伞的银发少女");
      await panel.getByLabel("提示词语法").selectOption("nai_v5");
      await panel.getByRole("button", { name: "AI 转换为提示词" }).click();
      await panel.getByText("雨夜霓虹涩谷少女（V5 自然语言增强）").waitFor();
      assert.ok(
        fixture.aiRequests.some((r) => r.system.includes("NovelAI V5")),
      );

      // Apply AI result (append mode) to NovelAI page and verify undo restores original draft
      await panel.getByRole("button", { name: "填入生图页" }).click();
      await panel.getByText(/已追加填入 AI 提示词/).waitFor();
      await page.bringToFront();
      await ensureRawPrompt();
      const writtenPrompt = (await prompt.textContent()) || "";
      assert.ok(writtenPrompt.includes("existing draft tag"));
      assert.ok(writtenPrompt.includes("1.2::transparent umbrella::"));

      await panel.bringToFront();
      await panel
        .locator(".toast")
        .getByRole("button", { name: "撤回" })
        .click();
      await panel.getByText("已撤回刚才的页面写入").waitFor();
      await page.bringToFront();
      await ensureRawPrompt();
      assert.equal((await prompt.textContent())?.trim(), "existing draft tag");

      // Refine current page draft mode
      await panel.bringToFront();
      await panel.getByRole("button", { name: "改写页面草稿" }).click();
      await panel.getByRole("button", { name: "读取当前页面草稿" }).click();
      await panel.getByText(/已读取：正向/).waitFor();
      await panel.getByLabel(/修改 \/ 扩写指令/).fill("改成黄昏樱花氛围");
      await panel.getByRole("button", { name: "AI 改写 / 扩写草稿" }).click();
      await panel.getByText("已按要求改写为黄昏樱花银发").waitFor();
      await panel.getByRole("button", { name: "存为正向词块" }).click();
      await panel.getByText(/已存入词块库/).waitFor();
      console.log(
        "AI natural language prompt conversion (V4/V4.5/V5 + refine + undo + secret isolation) OK",
      );
    }

    // Clean up test AI profile before encrypted sync test
    await send("aiDeleteProfile", { id: afterAiSave.ai.profiles[0].id });
    assert.equal((await state()).ai.profiles.length, 0);

    // E2E-encrypted AI sync across devices (Chrome Sync round-trip: encrypt -> wipe local -> unlock -> restore key)
    await send("aiSaveProfile", {
      name: "云端同步 AI",
      protocol: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5-mini",
      apiKey: "sk-e2e-encrypted-sync-key-888",
      rememberKey: true,
      setActive: true,
    });
    await send("setChromeSync", { owner: u.owner, enabled: true });
    await send("aiSetSync", {
      owner: u.owner,
      enabled: true,
      passphrase: "sync-pass-2026",
      rememberPassphrase: true,
      syncNow: true,
    });
    const rawSyncBucket = await panel.evaluate(() =>
      chrome.storage.sync.get(null),
    );
    assert.ok(
      !JSON.stringify(rawSyncBucket).includes("sk-e2e-encrypted-sync-key-888"),
    );

    // Simulate a second device: wipe local AI profiles, secrets, passphrase & envelope cache, keep chrome.storage.sync
    await panel.evaluate(async (owner) => {
      const db = await new Promise((resolve) => {
        const op = indexedDB.open("novelai-studio");
        op.onsuccess = () => resolve(op.result);
      });
      const tx = db.transaction("system", "readwrite");
      const store = tx.objectStore("system");
      const keys = await new Promise((resolve) => {
        const q = store.getAllKeys();
        q.onsuccess = () => resolve(q.result);
      });
      for (const k of keys) {
        if (String(k).startsWith("ai/")) store.delete(k);
      }
      await new Promise((resolve) => (tx.oncomplete = resolve));
      db.close();
      await chrome.storage.session.remove("ai-sync-passphrase");
    }, u.owner);
    assert.equal((await state()).ai.profiles.length, 0);

    // Sync on "second device" without passphrase: presets sync succeeds, AI enters pending unlock state
    await send("syncChrome", { owner: u.owner });
    const lockedState = await state();
    assert.equal(lockedState.ai.profiles.length, 0);
    assert.equal(lockedState.ai.sync.hasPendingRemote, true);
    assert.equal(lockedState.ai.sync.status.state, "need_passphrase");

    // Wrong passphrase rejected cleanly
    await assert.rejects(() =>
      send("aiSetSync", {
        owner: u.owner,
        enabled: true,
        passphrase: "wrong-pass-999",
      }),
    );

    // Correct passphrase unlocks and restores profile + API key
    await send("aiSetSync", {
      owner: u.owner,
      enabled: true,
      passphrase: "sync-pass-2026",
      rememberPassphrase: true,
    });
    const unlockedState = await state();
    assert.equal(unlockedState.ai.profiles.length, 1);
    assert.equal(unlockedState.ai.profiles[0].name, "云端同步 AI");
    assert.equal(unlockedState.ai.profiles[0].model, "gpt-5-mini");
    assert.equal(unlockedState.ai.profiles[0].hasKey, true);
    assert.equal(unlockedState.ai.sync.hasPendingRemote, false);

    // Independent toggle OFF preserves local profiles
    await send("aiSetSync", { owner: u.owner, enabled: false });
    const disabledSyncState = await state();
    assert.equal(disabledSyncState.ai.sync.enabled, false);
    assert.equal(disabledSyncState.ai.profiles.length, 1);
    console.log(
      "AI E2E-encrypted cross-device sync (PBKDF2+AES-GCM, pending unlock, wrong-pass guard, toggle off) OK",
    );

    // Clean up AI sync test state & Chrome Sync before WebDAV checks
    await send("aiDeleteProfile", { id: unlockedState.ai.profiles[0].id });
    await send("aiSetSync", {
      owner: u.owner,
      enabled: true,
      clearPassphrase: true,
    });
    await send("setChromeSync", { owner: u.owner, enabled: false });

    if (fixture)
      await verifyDav(
        fixture,
        page,
        panel,
        await state(),
        png,
        path,
        dataURL,
        async () => {
          await ctx.close();
          ctx = await launch();
          const page = ctx.pages()[0] || (await ctx.newPage());
          const panel = await ctx.newPage();
          await page.route("https://novelai.net/image", (r) =>
            r.fulfill({ contentType: "text/html", body: "<main>Test</main>" }),
          );
          await page.goto("https://novelai.net/image");
          await panel.goto(ext);
          return { page, panel };
        },
      );
  }
  assert.deepEqual(errors, []);
} finally {
  fixture?.close();
  await ctx?.close();
  await rm(profile, { recursive: true, force: true });
}
