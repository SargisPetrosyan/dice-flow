const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { test } = require("node:test");
const { chromium, webkit } = require("playwright");
const { version: appVersion } = require("../package.json");

const root = path.resolve(__dirname, "..", process.env.DICE_FLOW_TEST_SITE === "1" ? "site" : ".");
const mime = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".bin": "application/octet-stream",
  ".mp3": "audio/mpeg",
};

async function mockDiceResources(page, onTensorflow) {
  await page.route("https://cdn.jsdelivr.net/**", async (route) => {
    if (route.request().url().includes("@tensorflow/tfjs@")) {
      await onTensorflow(route);
    } else {
      await route.fulfill({
        contentType: "application/javascript",
        body: `window.speechCommands = {
          create() {
            return {
              ensureModelLoaded: async () => {},
              wordLabels: () => ["Dice roll"],
              listen: async () => {},
              stopListening: async () => {}
            };
          }
        };`,
      });
    }
  });
  await page.route("**/dist/AI_files/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith("model.json")) {
      await route.fulfill({
        json: { modelTopology: {}, weightsManifest: [{ paths: ["weights.bin"], weights: [] }] },
      });
    } else if (url.endsWith("metadata.json")) {
      await route.fulfill({ json: { wordLabels: ["Dice roll"] } });
    } else {
      await route.fulfill({ body: Buffer.from([0]) });
    }
  });
  await page.addInitScript(() => {
    window.microphoneRequests = 0;
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        async getUserMedia() {
          window.microphoneRequests++;
          return { getTracks: () => [{ stop() {} }] };
        },
      },
    });
  });
}

test("mobile toolbar and warning animation", async (t) => {
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = path.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(`${root}${path.sep}`)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const data = await readFile(file);
      const headers = {
        "Content-Type": mime[path.extname(file)] || "application/octet-stream",
        "Accept-Ranges": "bytes",
      };
      const range = req.headers.range;
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        const start = match && match[1] !== ""
          ? Number(match[1])
          : match && match[2] !== "" ? Math.max(0, data.length - Number(match[2])) : NaN;
        const end = match && match[1] !== "" && match[2] !== ""
          ? Math.min(Number(match[2]), data.length - 1)
          : data.length - 1;
        if (!Number.isSafeInteger(start) || start < 0 || start >= data.length || end < start) {
          res.writeHead(416, { "Content-Range": `bytes */${data.length}` }).end();
          return;
        }
        const body = data.subarray(start, end + 1);
        res.writeHead(206, {
          ...headers,
          "Content-Range": `bytes ${start}-${end}/${data.length}`,
          "Content-Length": body.length,
        }).end(body);
      } else {
        res.writeHead(200, { ...headers, "Content-Length": data.length }).end(data);
      }
    } catch (error) {
      if (error.code === "ENOENT") res.writeHead(404).end();
      else res.writeHead(500).end(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/`;

  for (const [name, engine] of [["Chromium", chromium], ["WebKit", webkit]]) {
    await t.test(name, async (t) => {
      const browser = await engine.launch();
      t.after(() => browser.close());

      await t.test("information displays the deployed version and reports loading errors", async (t) => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        let versionRequests = 0;
        await page.route("**/dist/version.json", (route) => {
          versionRequests++;
          return versionRequests === 1 ? route.fulfill({ status: 503 }) : route.continue();
        });
        await page.goto(url);
        await page.locator("#info-toggle").click();
        await page.waitForFunction(() => document.querySelector("#app-version").textContent === "Version unavailable.");
        await page.locator("#info-close").click();
        await page.locator(".status").click();
        assert.equal(await page.locator(".status").getAttribute("aria-label"), "Pause timer");

        await page.reload();
        await page.locator("#info-toggle").click();
        await page.waitForFunction(
          (version) => document.querySelector("#app-version").textContent === `Version: ${version}`,
          appVersion,
        );
      });

      await t.test("timer works while dice resources download", async (t) => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        t.after(() => context.close());
        const page = await context.newPage();
        let releaseDownload;
        const downloadGate = new Promise((resolve) => { releaseDownload = resolve; });
        t.after(() => releaseDownload());
        let requests = 0;
        await mockDiceResources(page, async (route) => {
          requests++;
          await downloadGate;
          await route.fulfill({ contentType: "application/javascript", body: "" });
        });

        await page.goto(url, { waitUntil: "domcontentloaded" });
        await page.locator(".status").click();
        assert.equal(await page.locator(".status").getAttribute("aria-label"), "Pause timer");
        await page.locator("#dice-toggle").click();
        await page.locator("#dice-toggle").click();
        assert.match(await page.locator(".voice-status").textContent(), /Downloading dice recognition/);
        assert.equal(await page.evaluate(() => window.microphoneRequests), 0);
        assert.equal(requests, 1);

        releaseDownload();
        await page.waitForFunction(() => document.querySelector(".voice-status").textContent.includes("Dice ready"));
        assert.equal(await page.locator(".status").getAttribute("aria-label"), "Pause timer");
        assert.equal(await page.evaluate(() => window.microphoneRequests), 0);
        await page.locator("#dice-toggle").click();
        await page.waitForFunction(() => document.querySelector("#dice-toggle").getAttribute("aria-pressed") === "true");
        assert.equal(await page.evaluate(() => window.microphoneRequests), 1);
        await page.locator("#dice-toggle").click();
        await page.waitForFunction(() => document.querySelector("#dice-toggle").getAttribute("aria-pressed") === "false");
      });

      await t.test("failed dice downloads can be retried", async (t) => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        t.after(() => context.close());
        const page = await context.newPage();
        let requests = 0;
        await mockDiceResources(page, async (route) => {
          requests++;
          if (requests === 1) await route.abort();
          else await route.fulfill({ contentType: "application/javascript", body: "" });
        });

        await page.goto(url, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.querySelector(".voice-status").textContent.includes("download failed"));
        await page.locator(".status").click();
        assert.equal(await page.locator(".status").getAttribute("aria-label"), "Pause timer");
        await page.locator("#dice-toggle").click();
        await page.waitForFunction(() => document.querySelector(".voice-status").textContent.includes("Dice ready"));
        assert.equal(requests, 2);
        assert.equal(await page.evaluate(() => window.microphoneRequests), 0);
      });

      for (const viewport of [
        { width: 320, height: 640 },
        { width: 390, height: 844 },
        { width: 1802, height: 1920 },
        { width: 844, height: 390 },
        { width: 1280, height: 720 },
      ]) {
        await t.test(`${viewport.width}x${viewport.height} touch toolbar`, async (t) => {
          const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
          t.after(() => context.close());
          const page = await context.newPage();
          await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
          await page.goto(url);

          const diceToggle = page.locator("#dice-toggle");
          assert.equal(await diceToggle.locator(".dice-ai-label").innerText(), "AI");
          assert.equal(await diceToggle.locator(".dice-development-label").innerText(), "DEVELOPING");
          assert.equal(
            await diceToggle.getAttribute("aria-label"),
            "AI dice recognition in development. Microphone off.",
          );
          const diceButtonBox = await diceToggle.boundingBox();
          const diceAiBox = await diceToggle.locator(".dice-ai-label").boundingBox();
          const diceIconBox = await diceToggle.locator(".dice-icon").boundingBox();
          const diceLabelBox = await diceToggle.locator(".dice-development-label").boundingBox();
          assert.ok(diceAiBox.y + diceAiBox.height <= diceIconBox.y);
          assert.ok(diceIconBox.y + diceIconBox.height <= diceLabelBox.y);
          for (const [name, box] of [["AI", diceAiBox], ["icon", diceIconBox], ["label", diceLabelBox]]) {
            assert.ok(
              box.x >= diceButtonBox.x && box.x + box.width <= diceButtonBox.x + diceButtonBox.width,
              `${name} must fit inside the dice button: ${JSON.stringify({ box, diceButtonBox })}`,
            );
            assert.ok(box.y >= diceButtonBox.y && box.y + box.height <= diceButtonBox.y + diceButtonBox.height);
          }

          const toggle = page.locator("#toolbar-toggle");
          const bar = page.locator(".bar");
          const appearance = await toggle.evaluate((element) => {
            const style = getComputedStyle(element);
            return { background: style.backgroundColor, border: style.borderTopWidth, color: style.color };
          });
          assert.equal(appearance.background, "rgba(0, 0, 0, 0)");
          assert.equal(appearance.border, "0px");
          assert.equal(appearance.color, "rgb(255, 255, 255)");
          assert.equal(await page.locator(".time").evaluate((element) => getComputedStyle(element).userSelect), "none");
          const expanded = await bar.boundingBox();
          const arrow = await toggle.boundingBox();
          assert.ok(Math.abs(arrow.x + arrow.width / 2 - viewport.width / 2) < 1);
          assert.ok(Math.abs(arrow.y + arrow.height - expanded.y) < 2, "toggle sits above the toolbar");
          assert.ok(arrow.height >= 44 && arrow.width >= 44);
          assert.ok(expanded.y + expanded.height <= viewport.height + 1);
          const label = await page.locator('label[for="seconds"]').boundingBox();
          assert.ok(label.y - expanded.y <= 12, "toolbar controls fill the space below the toggle");
          const status = await page.locator(".voice-status").boundingBox();
          assert.ok(status.y + status.height <= arrow.y, "status stays clear of the toggle");

          const controls = await page.locator(".toolbar-body button, .toolbar-body input").all();
          for (const control of controls) {
            const box = await control.boundingBox();
            assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 1);
            assert.ok(box.y >= expanded.y && box.y + box.height <= viewport.height + 1);
          }
          const value = await page.locator("#seconds").boundingBox();
          const notifyValue = await page.locator("#notify").boundingBox();
          assert.ok(Math.abs(value.y - notifyValue.y) < 1);
          assert.ok(Math.abs(value.height - notifyValue.height) < 1);
          for (const control of await page.locator(".sidebar button").all()) {
            const box = await control.boundingBox();
            assert.ok(box.x + box.width <= value.x, "sidebar does not overlap seconds controls");
          }
          for (const type of ["seconds", "notify"]) {
            const input = await page.locator(`#${type}`).boundingBox();
            const minus5 = await page.locator(`[data-${type}="-5"]`).boundingBox();
            const plus5 = await page.locator(`[data-${type}="5"]`).boundingBox();
            const minus15 = await page.locator(`[data-${type}="-15"]`).boundingBox();
            const plus15 = await page.locator(`[data-${type}="15"]`).boundingBox();
            assert.ok(minus5.x < plus5.x && minus15.x < plus15.x);
            assert.ok(minus5.y < minus15.y && plus5.y < plus15.y);
            assert.ok(Math.abs(minus5.y - plus5.y) < 1 && Math.abs(minus15.y - plus15.y) < 1);
            assert.ok([plus5, minus5, minus15, plus15].every((box) => box.width >= 44 && box.height >= 44));
            if (viewport.width <= 650 || viewport.height > viewport.width) {
              assert.ok(input.y + input.height <= minus5.y, "input remains above buttons");
            } else {
              assert.ok(input.x + input.width <= minus5.x, "input remains left of buttons");
            }
          }
          assert.equal(await page.locator("#seconds").evaluate((el) => {
            const style = getComputedStyle(el);
            const canvas = document.createElement("canvas");
            const context = canvas.getContext("2d");
            context.font = style.font;
            return context.measureText(el.value).width <= el.clientWidth -
              parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          }), true, "seconds value fits without clipping");

          await toggle.tap();
          await page.waitForTimeout(350);
          const collapsed = await bar.boundingBox();
          assert.equal(await toggle.getAttribute("aria-expanded"), "false");
          assert.ok(collapsed.height <= 2, `collapsed height: ${collapsed.height}`);
          const collapsedArrow = await toggle.boundingBox();
          assert.ok(Math.abs(collapsedArrow.y + collapsedArrow.height - collapsed.y) < 2);
          assert.equal(await toggle.locator("svg").evaluate((element) => new DOMMatrix(getComputedStyle(element).transform).a), -1);
          assert.equal(await page.locator("#toolbar-controls").evaluate((el) => el.inert), true);

          await toggle.tap();
          await page.waitForTimeout(350);
          const reopened = await bar.boundingBox();
          assert.equal(await toggle.getAttribute("aria-expanded"), "true");
          assert.ok(Math.abs(reopened.height - expanded.height) < 2);
          assert.equal(await page.locator("#toolbar-controls").evaluate((el) => el.inert), false);
          await page.locator('[data-seconds="5"]').tap();
          assert.equal(await page.locator("#seconds").inputValue(), "01:05");
          await page.locator('[data-seconds="-5"]').tap();
          assert.equal(await page.locator("#seconds").inputValue(), "01:00");
          await page.locator('[data-seconds="-15"]').tap();
          assert.equal(await page.locator("#seconds").inputValue(), "45");
          await page.locator('[data-seconds="15"]').tap();
          assert.equal(await page.locator("#seconds").inputValue(), "01:00");
          await page.locator('[data-notify="-5"]').tap();
          assert.equal(await page.locator("#notify").inputValue(), "10");
          await page.locator('[data-notify="5"]').tap();
          assert.equal(await page.locator("#notify").inputValue(), "15");
          await page.locator('[data-notify="-15"]').tap();
          assert.equal(await page.locator("#notify").inputValue(), "00");
          await page.locator('[data-notify="15"]').tap();
          assert.equal(await page.locator("#notify").inputValue(), "15");
        });
      }

      await t.test("setting feedback colors and enlarges only the changed value", async (t) => {
        for (const viewport of [{ width: 390, height: 844 }, { width: 1000, height: 600 }]) {
          const context = await browser.newContext({ viewport });
          t.after(() => context.close());
          const page = await context.newPage();
          await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
          await page.goto(url);

          const seconds = page.locator("#seconds");
          const notify = page.locator("#notify");
          const appearance = (field) => field.evaluate((element) => {
            const style = getComputedStyle(element);
            return {
              color: style.color,
              fontSize: parseFloat(style.fontSize),
              background: style.backgroundColor,
              border: style.borderColor,
              shadow: style.boxShadow,
            };
          });
          const original = await appearance(seconds);
          const originalBox = await seconds.boundingBox();
          await page.locator('[data-seconds="5"]').click();
          await page.waitForTimeout(80);
          const increased = await appearance(seconds);
          assert.notEqual(increased.color, original.color);
          assert.ok(increased.fontSize > original.fontSize);
          assert.equal(increased.background, original.background);
          assert.equal(increased.border, original.border);
          assert.equal(increased.shadow, original.shadow);
          assert.deepEqual(await seconds.boundingBox(), originalBox);
          assert.equal(await page.locator(".value-change-indicator").count(), 0);

          await page.locator('[data-notify="-5"]').click();
          assert.equal(await notify.evaluate((element) => element.classList.contains("value-decrease")), true);
          await page.waitForTimeout(500);
          assert.deepEqual(await appearance(seconds), original);
          assert.equal(await notify.evaluate((element) => element.classList.contains("value-decrease")), false);

          await notify.fill("60");
          assert.equal(await notify.evaluate((element) => element.classList.contains("value-increase")), true);
          await seconds.fill("30");
          await seconds.dispatchEvent("change");
          assert.equal(await seconds.evaluate((element) => element.classList.contains("value-decrease")), true);
          assert.equal(await notify.evaluate((element) => element.classList.contains("value-decrease")), true);
          assert.equal(await notify.inputValue(), "30");
          await context.close();
        }
      });

      await t.test("seconds and notify buttons show pressed feedback", async (t) => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);

        for (const type of ["seconds", "notify"]) {
          const button = page.locator(`[data-${type}="5"]`);
          const initial = await button.evaluate((element) => getComputedStyle(element).backgroundColor);
          const box = await button.boundingBox();
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          await page.waitForTimeout(150);
          assert.notEqual(await button.evaluate((element) => getComputedStyle(element).backgroundColor), initial);
          await page.mouse.up();
          await page.waitForTimeout(120);
          assert.ok(await button.locator("span").evaluate((element) =>
            new DOMMatrix(getComputedStyle(element).transform).a > 1));
          await page.waitForTimeout(300);
          assert.equal(await button.evaluate((element) => getComputedStyle(element).backgroundColor), initial);
          assert.equal(await button.locator("span").evaluate((element) =>
            new DOMMatrix(getComputedStyle(element).transform).a), 1);
        }
        assert.equal(await page.locator("#seconds").inputValue(), "01:05");
        assert.equal(await page.locator("#notify").inputValue(), "20");
      });

      await t.test("rapid button taps keep the mobile viewport scale", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);
        const settings = await page.evaluate(() => ({
          viewport: document.querySelector('meta[name="viewport"]').content,
          rootTouchAction: getComputedStyle(document.documentElement).touchAction,
          buttonTouchAction: getComputedStyle(document.querySelector('[data-seconds="5"]')).touchAction,
          scale: window.visualViewport.scale,
        }));
        assert.doesNotMatch(settings.viewport, /user-scalable\s*=\s*no|maximum-scale/i);
        assert.equal(settings.rootTouchAction, "manipulation");
        assert.equal(settings.buttonTouchAction, "manipulation");
        const box = await page.locator('[data-seconds="5"]').boundingBox();
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForTimeout(350);
        assert.equal(await page.locator("#seconds").inputValue(), "01:10");
        assert.equal(await page.evaluate(() => window.visualViewport.scale), settings.scale);
      });

      await t.test("timer button icons are centered and controls work", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);
        const play = page.locator(".status");
        const restart = page.locator(".restart");
        async function assertCentered(button, icon) {
          const buttonBox = await button.boundingBox();
          const iconBox = await icon.boundingBox();
          assert.ok(Math.abs((buttonBox.x + buttonBox.width / 2) - (iconBox.x + iconBox.width / 2)) < 1);
          assert.ok(Math.abs((buttonBox.y + buttonBox.height / 2) - (iconBox.y + iconBox.height / 2)) < 1);
        }
        await assertCentered(play, page.locator(".play-icon"));
        await assertCentered(restart, restart.locator("svg"));
        const playBox = await play.boundingBox();
        const restartBox = await restart.boundingBox();
        assert.ok(playBox.width >= 64 && restartBox.width >= 64);
        const tailGap = await restart.locator("svg").evaluate((svg) => {
          const [curve, arrow] = svg.querySelectorAll("path");
          const tail = curve.getPointAtLength(curve.getTotalLength());
          const length = arrow.getTotalLength();
          let closest = Infinity;
          for (let i = 0; i <= 100; i++) {
            const point = arrow.getPointAtLength(length * i / 100);
            closest = Math.min(closest, Math.hypot(tail.x - point.x, tail.y - point.y));
          }
          return closest - Number(svg.getAttribute("stroke-width"));
        });
        assert.ok(tailGap >= 1, "reset arrow tail remains visibly separated from its head");
        await play.tap();
        assert.equal(await play.getAttribute("aria-label"), "Pause timer");
        await assertCentered(play, page.locator(".pause-icon path"));
        assert.equal(await restart.isVisible(), false);
        await play.tap();
        assert.equal(await play.getAttribute("aria-label"), "Play timer");
        assert.equal(await restart.isVisible(), true);
        await restart.tap();
        assert.equal(await play.getAttribute("aria-label"), "Pause timer");
      });

      await t.test("skip touch areas start below the controls and exclude the center", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);
        const playBox = await page.locator(".status").boundingBox();
        const restartBox = await page.locator(".restart").boundingBox();
        const timerBox = await page.locator(".timer").boundingBox();
        const controlsBottom = Math.max(playBox.y + playBox.height, restartBox.y + restartBox.height);
        assert.ok(controlsBottom > timerBox.y + timerBox.height / 2 && controlsBottom < timerBox.y + timerBox.height);
        const left = timerBox.x + timerBox.width * 0.18;
        const right = timerBox.x + timerBox.width * 0.82;
        await page.touchscreen.tap((playBox.x + playBox.width + restartBox.x) / 2, playBox.y + playBox.height / 2);
        await page.touchscreen.tap(left, controlsBottom - 2);
        await page.touchscreen.tap(right, controlsBottom - 2);
        assert.equal(await page.locator(".time").innerText(), "01:00");
        await page.touchscreen.tap(left, controlsBottom + 2);
        assert.equal(await page.locator(".time").innerText(), "50");
        await page.touchscreen.tap(right, controlsBottom + 2);
        assert.equal(await page.locator(".time").innerText(), "01:00");
      });

      await t.test("timer control icons animate without delaying actions", async (t) => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);
        const play = page.locator(".status");
        const restart = page.locator(".restart");
        const peakScale = (element) => element.evaluate((icon) => {
          const animation = icon.getAnimations().find((item) =>
            item.effect.getKeyframes().some((frame) => frame.transform?.startsWith("scale(")));
          return animation.effect.getKeyframes()[1].transform;
        });

        await play.click();
        assert.equal(await play.getAttribute("aria-label"), "Pause timer");
        assert.equal(await peakScale(page.locator(".pause-icon")), "scale(1.8)");
        await play.click();
        assert.equal(await play.getAttribute("aria-label"), "Play timer");
        assert.equal(await peakScale(page.locator(".play-icon")), "scale(1.8)");
        await restart.click();
        assert.equal(await play.getAttribute("aria-label"), "Pause timer");
        assert.equal(await restart.isVisible(), false);
        const feedback = page.locator(".timer-action-feedback");
        assert.equal(await feedback.getAttribute("aria-hidden"), "true");
        assert.equal(await peakScale(feedback.locator("svg")), "scale(1.8)");
        await feedback.waitFor({ state: "detached" });

        await page.emulateMedia({ reducedMotion: "reduce" });
        await play.click();
        assert.equal(await page.locator(".play-icon").evaluate((icon) => icon.getAnimations().length), 0);
        await restart.click();
        assert.equal(await page.locator(".timer-action-feedback").count(), 0);
        assert.equal(await restart.isVisible(), false);
      });

      await t.test("restart slides behind the play control without showing through", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          reducedMotion: "no-preference",
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);

        async function checkOverlap(restartSelector) {
          const positions = await page.evaluate((selector) => {
            const actions = document.querySelector(".timer-actions");
            for (const animation of actions.getAnimations({ subtree: true })) {
              animation.pause();
              animation.currentTime = 150;
            }
            const play = document.querySelector(".status").getBoundingClientRect();
            const restart = document.querySelector(selector).getBoundingClientRect();
            return {
              overlap: {
                x: Math.round((Math.max(play.left, restart.left) + Math.min(play.right, restart.right)) / 2) - 3,
                y: Math.round(play.top + play.height / 2) - 3,
                width: 6,
                height: 6,
              },
              exposed: {
                x: Math.round(restart.right - 12),
                y: Math.round(restart.top + restart.height / 2) - 3,
                width: 6,
                height: 6,
              },
              overlapWidth: Math.min(play.right, restart.right) - Math.max(play.left, restart.left),
            };
          }, restartSelector);
          assert.ok(positions.overlapWidth > 6, "controls overlap at the midpoint");
          const overlap = await page.screenshot({ clip: positions.overlap });
          const exposed = await page.screenshot({ clip: positions.exposed });
          await page.locator(restartSelector).evaluate((element) => { element.style.visibility = "hidden"; });
          assert.deepEqual(await page.screenshot({ clip: positions.overlap }), overlap,
            "restart is invisible through the play control");
          assert.notDeepEqual(await page.screenshot({ clip: positions.exposed }), exposed,
            "the exposed portion of restart remains visible");
          await page.locator(restartSelector).evaluate((element) => { element.style.visibility = ""; });
        }

        await page.locator(".status").click();
        await checkOverlap(".timer-action-feedback");
        await page.evaluate(() => {
          for (const animation of document.querySelector(".timer-actions").getAnimations({ subtree: true })) {
            animation.finish();
          }
        });
        await page.locator(".timer-action-feedback").waitFor({ state: "detached" });
        await page.locator(".status").click();
        await checkOverlap(".restart");
      });

      await t.test("restart stays behind the play control on touch devices", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          deviceScaleFactor: 3,
          hasTouch: true,
          isMobile: true,
          reducedMotion: "no-preference",
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);

        async function checkOverlap(selector) {
          for (const time of [75, 150, 225]) {
            const bounds = await page.evaluate(({ selector, time }) => {
              for (const animation of document.querySelector(".timer-actions").getAnimations({ subtree: true })) {
                animation.pause();
                animation.currentTime = time;
              }
              const play = document.querySelector(".status").getBoundingClientRect();
              const restart = document.querySelector(selector).getBoundingClientRect();
              return {
                play: { x: play.x, y: play.y, width: play.width, height: play.height },
                clip: {
                  x: Math.floor(Math.min(play.left, restart.left)) - 2,
                  y: Math.floor(Math.min(play.top, restart.top)) - 2,
                  width: Math.ceil(Math.max(play.right, restart.right) - Math.min(play.left, restart.left)) + 4,
                  height: Math.ceil(Math.max(play.bottom, restart.bottom) - Math.min(play.top, restart.top)) + 4,
                },
              };
            }, { selector, time });
            const visible = await page.screenshot({ clip: bounds.clip });
            await page.locator(selector).evaluate((element) => { element.style.visibility = "hidden"; });
            const hidden = await page.screenshot({ clip: bounds.clip });
            await page.locator(selector).evaluate((element) => { element.style.visibility = ""; });
            const differingPixels = await page.evaluate(async ({ visible, hidden, bounds }) => {
              async function pixels(data) {
                const image = new Image();
                image.src = `data:image/png;base64,${data}`;
                await image.decode();
                const canvas = document.createElement("canvas");
                canvas.width = image.width;
                canvas.height = image.height;
                const context = canvas.getContext("2d");
                context.drawImage(image, 0, 0);
                return { data: context.getImageData(0, 0, image.width, image.height).data, width: image.width, height: image.height };
              }
              const a = await pixels(visible);
              const b = await pixels(hidden);
              const scale = a.width / bounds.clip.width;
              const centerX = bounds.play.x + bounds.play.width / 2;
              const centerY = bounds.play.y + bounds.play.height / 2;
              const radius = bounds.play.width / 2 - 2;
              let differences = 0;
              for (let y = 0; y < a.height; y++) {
                for (let x = 0; x < a.width; x++) {
                  const screenX = bounds.clip.x + (x + 0.5) / scale;
                  const screenY = bounds.clip.y + (y + 0.5) / scale;
                  if (Math.hypot(screenX - centerX, screenY - centerY) >= radius) continue;
                  const offset = (y * a.width + x) * 4;
                  if (a.data.slice(offset, offset + 4).some((value, index) => value !== b.data[offset + index])) {
                    differences++;
                  }
                }
              }
              return differences;
            }, { visible: visible.toString("base64"), hidden: hidden.toString("base64"), bounds });
            assert.equal(differingPixels, 0, `restart shows through at ${time}ms`);
          }
        }

        await page.locator(".status").tap();
        await checkOverlap(".timer-action-feedback");
        await page.evaluate(() => {
          for (const animation of document.querySelector(".timer-actions").getAnimations({ subtree: true })) {
            animation.finish();
          }
        });
        await page.locator(".timer-action-feedback").waitFor({ state: "detached" });
        await page.locator(".status").tap();
        await checkOverlap(".restart");
      });

      await t.test("restart mask tracks the play control during mobile animation", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          deviceScaleFactor: 3,
          hasTouch: true,
          isMobile: true,
          reducedMotion: "no-preference",
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);

        async function trackMask(selector) {
          return page.evaluate(async (selector) => {
            const samples = [];
            await new Promise((resolve) => {
              function sample() {
                const play = document.querySelector(".status").getBoundingClientRect();
                const restart = document.querySelector(selector);
                if (!restart || !restart.getAnimations().length) {
                  resolve();
                  return;
                }
                const rect = restart.getBoundingClientRect();
                const [x, y] = getComputedStyle(restart).maskPosition.split(" ").map(parseFloat);
                samples.push({
                  x: Math.abs(rect.left + x + 256 - (play.left + play.width / 2)),
                  y: Math.abs(rect.top + y + 256 - (play.top + play.height / 2)),
                });
                requestAnimationFrame(sample);
              }
              requestAnimationFrame(sample);
            });
            return samples;
          }, selector);
        }

        await page.locator(".status").tap();
        const outgoing = await trackMask(".timer-action-feedback");
        await page.locator(".status").tap();
        const incoming = await trackMask(".restart");
        for (const [direction, samples] of [["outgoing", outgoing], ["incoming", incoming]]) {
          assert.ok(samples.length >= 3, `${direction} animation has multiple frames`);
          assert.ok(samples.every(({ x, y }) => x < 1 && y < 1),
            `${direction} mask should follow play: ${JSON.stringify(samples)}`);
        }
      });

      await t.test("progress boundary and line stay connected during adjustments", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
          reducedMotion: "no-preference",
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.clock.install();
        await page.goto(url);
        await page.locator(".status").tap();
        await page.clock.fastForward(20000);
        await page.locator(".status").tap();
        await page.clock.runFor(200);

        const stage = page.locator(".timer");
        const progress = page.locator(".timer-progress");
        const bounds = await stage.boundingBox();
        for (const [x, direction] of [[0.25, 1], [0.75, -1]]) {
          const position = { x: bounds.width * x, y: bounds.height * 0.8 };
          await stage.tap({ position });
          await stage.tap({ position });
          await page.clock.runFor(16);
          const samples = await progress.evaluate((element) => {
            const animation = element.getAnimations().find((item) => item.transitionProperty === "height");
            if (!animation) return null;
            animation.pause();
            const samples = [0, 50, 100].map((time) => {
              animation.currentTime = time;
              return {
                height: element.getBoundingClientRect().height,
                lineTop: parseFloat(getComputedStyle(element, "::after").top),
                lineHeight: parseFloat(getComputedStyle(element, "::after").height),
              };
            });
            animation.finish();
            return samples;
          });
          await page.clock.runFor(150);
          assert.ok(samples, "adjustment animates the boundary");
          const [before, middle, after] = samples;
          for (const sample of samples) {
            assert.ok(Math.abs(sample.height - sample.lineTop) < 0.1, "line meets the moving boundary");
            assert.equal(sample.lineHeight, 1);
          }
          assert.ok(direction * (after.height - before.height) > 1, "boundary moves in the expected direction");
          assert.ok(direction * (middle.height - before.height) > 0, "boundary moves during the transition");
          assert.ok(direction * (after.height - middle.height) > 0, "transition has not finished halfway through");
        }
      });

      await t.test("sound button toggles and restores the saved preference", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);
        const sound = page.locator("#sound-toggle");
        assert.equal(await sound.getAttribute("aria-pressed"), "true");
        await sound.tap();
        assert.equal(await sound.getAttribute("aria-label"), "Sound off");
        assert.equal(await page.locator("dialog[open]").count(), 0);
        await page.reload();
        assert.equal(await sound.getAttribute("aria-pressed"), "false");
        await sound.tap();
        await page.reload();
        assert.equal(await sound.getAttribute("aria-label"), "Sound on");
      });

      await t.test("timer sounds load and play at the warning and end", { timeout: 15000 }, async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.addInitScript(() => {
          window.timerSoundPlays = [];
          HTMLMediaElement.prototype.play = function () {
            window.timerSoundPlays.push(new URL(this.src).pathname);
            return Promise.resolve();
          };
        });
        await page.clock.install();
        await page.goto(url);
        for (const file of ["notify-sound.mp3", "end-sound.mp3"]) {
          const readyState = await page.evaluate((file) => new Promise((resolve, reject) => {
            const audio = new Audio(`assets/${file}`);
            audio.addEventListener("canplay", () => resolve(audio.readyState), { once: true });
            audio.addEventListener("error", () => reject(new Error(`${file} failed to load`)), { once: true });
            audio.load();
          }), file);
          assert.ok(readyState >= 2, `${file} is ready to play`);
        }
        await page.locator(".status").tap();
        await page.clock.fastForward(45100);
        assert.deepEqual(await page.evaluate(() => window.timerSoundPlays), ["/assets/notify-sound.mp3"]);
        await page.clock.fastForward(15000);
        assert.deepEqual(await page.evaluate(() => window.timerSoundPlays), [
          "/assets/notify-sound.mp3", "/assets/end-sound.mp3",
        ]);
        await page.clock.fastForward(1000);
        assert.equal(await page.evaluate(() => window.timerSoundPlays.length), 2);
      });

      await t.test("finished timer pulses repeatedly and respects reduced motion", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
          reducedMotion: "no-preference",
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.clock.install();
        await page.goto(url);
        await page.locator("#notify").fill("0");
        await page.locator("#seconds").fill("1");
        await page.locator("#seconds").dispatchEvent("change");
        await page.locator(".restart").tap();
        await page.clock.fastForward(1100);
        assert.equal(await page.locator(".time").textContent(), "00");
        const pulse = await page.locator(".time").evaluate((element) => {
          const animation = element.getAnimations()[0];
          if (!animation) return null;
          animation.pause();
          const scales = [0, 150, 1000, 1150, 2150].map((time) => {
            animation.currentTime = time;
            return new DOMMatrix(getComputedStyle(element).transform).a;
          });
          return { iterations: animation.effect.getTiming().iterations, scales };
        });
        assert.ok(pulse, "finished timer has a pulse animation");
        assert.equal(pulse.iterations, 3);
        for (const [actual, expected] of pulse.scales.map((scale, index) => [scale, [1, 2, 1, 2, 2][index]])) {
          assert.ok(Math.abs(actual - expected) < 0.01);
        }
        const diceToggle = page.locator("#dice-toggle");
        await diceToggle.evaluate((element) => element.setAttribute("aria-pressed", "true"));
        assert.equal(
          await page.locator(".dice-cube").evaluate((element) => getComputedStyle(element).animationName),
          "dice-roll",
        );
        await page.emulateMedia({ reducedMotion: "reduce" });
        assert.equal(await page.locator(".time").evaluate((element) => element.getAnimations().length), 0);
        assert.equal(
          await page.locator(".dice-cube").evaluate((element) => getComputedStyle(element).animationName),
          "none",
        );
        await page.locator(".restart").tap();
        assert.equal(await page.locator(".timer").evaluate((element) => element.classList.contains("finished")), false);
      });

      await t.test("notification cannot exceed the configured duration", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);
        const seconds = page.locator("#seconds");
        const notify = page.locator("#notify");
        await seconds.fill("20");
        await seconds.blur();
        await page.locator('[data-notify="15"]').tap();
        assert.equal(await notify.inputValue(), "15");
        assert.match(await page.locator(".settings-error").textContent(), /cannot exceed/);
        await notify.fill("25");
        await notify.blur();
        assert.equal(await notify.inputValue(), "15");
        await seconds.fill("10");
        await seconds.blur();
        assert.equal(await seconds.inputValue(), "10");
        assert.equal(await notify.inputValue(), "10");
        await notify.fill("10");
        await notify.blur();
        assert.equal(await notify.inputValue(), "10");
        assert.equal(await page.locator(".settings-error").textContent(), "");
        await notify.fill("0");
        await notify.blur();
        await seconds.fill("0");
        await seconds.blur();
        await page.locator('[data-notify="5"]').tap();
        assert.equal(await seconds.inputValue(), "00");
        assert.equal(await notify.inputValue(), "00");
      });

      await t.test("notify setting takes effect only after restart", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.clock.install();
        await page.goto(url);
        await page.locator("#notify").fill("3");
        await page.locator("#notify").dispatchEvent("change");
        await page.locator("#seconds").fill("5");
        await page.locator("#seconds").dispatchEvent("change");
        await page.locator(".restart").tap();
        await page.locator("#notify").fill("5");
        await page.locator("#notify").fill("4");
        assert.equal(await page.locator(".time").textContent(), "05");
        assert.equal(await page.locator(".timer").evaluate((el) => el.classList.contains("warning")), false);
        await page.clock.fastForward(2000);
        assert.equal(await page.locator(".time").textContent(), "03");
        assert.equal(await page.locator(".timer").evaluate((el) => el.classList.contains("warning")), true);
        await page.locator("#notify").fill("1");
        await page.locator("#notify").fill("2");
        assert.equal(await page.locator(".timer").evaluate((el) => el.classList.contains("warning")), true);
        await page.locator(".status").tap();
        await page.locator(".restart").tap();
        assert.equal(await page.locator(".time").textContent(), "05");
        await page.clock.fastForward(2000);
        assert.equal(await page.locator(".time").textContent(), "03");
        assert.equal(await page.locator(".timer").evaluate((el) => el.classList.contains("warning")), false);
        await page.clock.fastForward(1000);
        assert.equal(await page.locator(".time").textContent(), "02");
        assert.equal(await page.locator(".timer").evaluate((el) => el.classList.contains("warning")), true);
      });

      await t.test("warning scales without moving controls", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
          reducedMotion: "no-preference",
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);
        await page.locator("#notify").fill("3");
        await page.locator("#notify").dispatchEvent("change");
        await page.locator("#seconds").fill("3");
        await page.locator(".restart").tap();
        const result = await page.locator(".time").evaluate((el) => {
          const animation = el.getAnimations()[0];
          if (!animation) return null;
          window.firstWarningAnimation = animation;
          animation.pause();
          const sibling = document.querySelector(".timer-actions");
          const before = sibling.getBoundingClientRect().top;
          const duration = animation.effect.getTiming().duration;
          animation.currentTime = duration * 0.15;
          const peak = new DOMMatrix(getComputedStyle(el).transform).a;
          animation.currentTime = duration * 0.7;
          const later = new DOMMatrix(getComputedStyle(el).transform).a;
          return { peak, later, before, after: sibling.getBoundingClientRect().top };
        });
        assert.ok(result, "warning animation is active");
        assert.ok(Math.abs(result.peak - 2) < 0.001);
        assert.ok(result.later > 1 && result.later < result.peak);
        assert.equal(result.before, result.after);
        await page.waitForFunction(() => document.querySelector(".time").textContent === "02");
        assert.equal(await page.locator(".time").evaluate((el) => {
          const animations = el.getAnimations();
          window.secondWarningAnimation = animations[0];
          return animations.length === 1 && animations[0] !== window.firstWarningAnimation;
        }), true);
        await page.waitForFunction(() => document.querySelector(".time").textContent === "00");
        assert.equal(await page.locator(".time").evaluate((el) => {
          const animations = el.getAnimations();
          return window.secondWarningAnimation.playState === "idle" &&
            !animations.includes(window.secondWarningAnimation) &&
            animations.some((animation) => animation.animationName === "finished-pulse");
        }), true);
        assert.equal(await page.locator(".time").evaluate((el) => getComputedStyle(el).color), "rgb(253, 224, 71)");
      });

      await t.test("reduced motion disables the warning pulse", async (t) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
          reducedMotion: "reduce",
        });
        t.after(() => context.close());
        const page = await context.newPage();
        await page.route("https://cdn.jsdelivr.net/**", (route) => route.abort());
        await page.goto(url);
        await page.locator("#notify").fill("3");
        await page.locator("#notify").dispatchEvent("change");
        await page.locator("#seconds").fill("3");
        await page.locator(".restart").tap();
        assert.equal(await page.locator(".time").evaluate((el) => el.getAnimations().length), 0);
        assert.equal(await page.locator(".timer").evaluate((el) => el.classList.contains("warning")), true);
      });
    });
  }
});
