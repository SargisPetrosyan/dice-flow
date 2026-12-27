const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { test } = require("node:test");
const { chromium, webkit } = require("playwright");

const root = path.resolve(__dirname, "..");
const mime = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".bin": "application/octet-stream",
};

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
      res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" });
      res.end(data);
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

          const toggle = page.locator("#toolbar-toggle");
          const bar = page.locator(".bar");
          const expanded = await bar.boundingBox();
          const arrow = await toggle.boundingBox();
          assert.ok(Math.abs(arrow.x + arrow.width / 2 - viewport.width / 2) < 1);
          assert.ok(Math.abs(arrow.y - expanded.y) < 2);
          assert.ok(arrow.height >= 44 && arrow.width >= 44);
          assert.ok(expanded.y + expanded.height <= viewport.height + 1);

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
          assert.ok(collapsed.height <= arrow.height + 2, `collapsed height: ${collapsed.height}`);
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
        assert.equal(await seconds.inputValue(), "20");
        await notify.fill("20");
        await notify.blur();
        assert.equal(await notify.inputValue(), "20");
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
        assert.equal(await page.locator(".time").evaluate(
          (el) => el.getAnimations().length === 1 && el.getAnimations()[0] !== window.firstWarningAnimation,
        ), true);
        await page.waitForFunction(() => document.querySelector(".time").textContent === "00");
        assert.equal(await page.locator(".time").evaluate((el) => el.getAnimations().length), 0);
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
