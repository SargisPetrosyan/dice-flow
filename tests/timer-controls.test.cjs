const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
const { version } = require("../package.json");

const root = path.join(__dirname, "..");
const source = fs.readFileSync(path.join(root, "src/app.ts"), "utf8");
const script = ts.transpile(source, {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2020,
});
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

function createApp(storage = new Map(), reducedMotion = false) {
  let now = 1_000_000;
  let interval;
  let intervalCount = 0;
  let vibrations = 0;
  const sounds = [];

  class Element {
    constructor(value = "") {
      this.value = value;
      this.hidden = false;
      this.dataset = {};
      this.listeners = {};
      this.attributes = {};
      this.classList = {
        values: new Set(),
        add(name) {
          this.values.add(name);
        },
        remove(...names) {
          for (const name of names) this.values.delete(name);
        },
        toggle(name, enabled) {
          if (enabled === undefined) {
            if (this.values.has(name)) {
              this.values.delete(name);
              return false;
            }
            this.values.add(name);
            return true;
          }
          if (enabled) this.values.add(name);
          else this.values.delete(name);
          return enabled;
        },
        contains(name) {
          return this.values.has(name);
        },
      };
      this.style = {
        properties: {},
        setProperty(name, value) {
          this.properties[name] = value;
        },
      };
    }

    addEventListener(name, callback) {
      this.listeners[name] = callback;
    }

    dispatch(name, properties = {}) {
      this.listeners[name]?.({ target: this, preventDefault() {}, ...properties });
    }

    getBoundingClientRect() {
      return { left: 0, top: 0, width: 320, height: 400 };
    }

    animate(keyframes, options) {
      const animation = {
        keyframes,
        options,
        cancelled: false,
        cancel() {
          this.cancelled = true;
          this.oncancel?.();
        },
      };
      this.animations ??= [];
      this.animations.push(animation);
      return animation;
    }

    setAttribute(name, value) {
      this.attributes[name] = value;
    }

    setCustomValidity(message) {
      this.validationMessage = message;
    }

    reportValidity() {
      return !this.validationMessage;
    }

    showModal() {
      this.open = true;
    }

    close() {
      this.open = false;
    }

    closest() {
      return null;
    }

    querySelector(selector) {
      if ([".play-icon", ".pause-icon", "svg"].includes(selector)) {
        this.icons ??= {};
        this.icons[selector] ??= new Element();
        return this.icons[selector];
      }
      return this;
    }

    cloneNode() {
      return new Element();
    }

    append(element) {
      this.children ??= [];
      this.children.push(element);
    }

    remove() {
      this.removed = true;
    }
  }

  const elements = {
    ".timer": new Element(),
    ".timer-actions": new Element(),
    ".time": new Element(),
    ".tap-feedback": new Element(),
    ".tap-feedback-label": new Element(),
    ".skip-hint-back svg": new Element(),
    ".skip-hint-forward svg": new Element(),
    ".status": new Element(),
    ".restart": new Element(),
    "#seconds": new Element("01:00"),
    "#notify": new Element("15"),
    "#sound-toggle": new Element(),
    "#dice-toggle": new Element(),
    "#info-toggle": new Element(),
    "#timer-info": new Element(),
    "#info-close": new Element(),
    "#app-version": new Element(),
    ".voice-status": new Element(),
    ".settings-error": new Element(),
    ".bar": new Element(),
    "#toolbar-controls": new Element(),
    "#toolbar-toggle": new Element(),
  };
  elements[".timer-actions"].getBoundingClientRect = () => ({
    left: 0, top: 244, width: 128, height: 56, bottom: 300,
  });
  const buttons = { seconds: [], notify: [] };
  for (const [, type, amount] of html.matchAll(/data-(seconds|notify)="(-?\d+)"/g)) {
    const button = new Element();
    button.dataset[type] = amount;
    buttons[type].push(button);
  }
  class FakeDate extends Date {
    static now() {
      return now;
    }
  }

  class Audio {
    constructor(src) {
      this.src = src;
      this.currentTime = 0;
      this.plays = 0;
      sounds.push(this);
    }
    play() {
      this.plays++;
      return this.error ? Promise.reject(this.error) : Promise.resolve();
    }
  }

  const context = {
    exports: {},
    require() {
      return {
        async loadRecognitionLibraries() {},
        VoiceRecognizer: class {
          async loadFromUrls() {}
        },
      };
    },
    document: {
      querySelector: (selector) => elements[selector],
      querySelectorAll: (selector) =>
        selector === "[data-seconds]"
          ? buttons.seconds
          : selector === "[data-notify]"
            ? buttons.notify
            : [],
    },
    window: {
      setTimeout: () => 1,
      clearTimeout: () => {},
      matchMedia: () => ({ matches: reducedMotion }),
      setInterval: (callback) => {
        interval = callback;
        intervalCount++;
      },
      isSecureContext: true,
    },
    Element,
    Audio,
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    navigator: { vibrate: () => { vibrations++; } },
    fetch: async () => ({ ok: true, json: async () => ({ version }) }),
    Date: FakeDate,
    console,
  };
  vm.runInNewContext(script, context);

  return {
    elements,
    buttons,
    adjust(type, amount) {
      const button = buttons[type].find((item) => Number(item.dataset[type]) === amount);
      assert.ok(button, `missing ${type} ${amount} button`);
      button.dispatch("click");
    },
    advance(seconds) {
      now += seconds * 1000;
      interval();
    },
    elapse(seconds) {
      now += seconds * 1000;
    },
    clickZone(zone) {
      const position = {
        top: { clientX: 160, clientY: 40 },
        left: { clientX: 80, clientY: 320 },
        right: { clientX: 240, clientY: 320 },
      }[zone];
      elements[".timer"].dispatch("click", { ...position, detail: 1 });
    },
    tap(x, y, properties = {}) {
      elements[".timer"].dispatch("touchend", {
        touches: [],
        changedTouches: [{ clientX: x, clientY: y }],
        ...properties,
      });
    },
    restart() {
      this.clickZone("top");
    },
    get tones() {
      return this.notifySound.plays;
    },
    get notifySound() {
      return sounds.find((sound) => sound.src === "assets/notify-sound.mp3");
    },
    get endSound() {
      return sounds.find((sound) => sound.src === "assets/end-sound.mp3");
    },
    get vibrations() {
      return vibrations;
    },
    get intervalCount() {
      return intervalCount;
    },
  };
}

test("seconds adjustments persist through pause and restart", () => {
  const app = createApp();
  assert.deepEqual(app.buttons.seconds.map((button) => Number(button.dataset.seconds)), [-5, 5, -15, 15]);
  assert.deepEqual(app.buttons.notify.map((button) => Number(button.dataset.notify)), [-5, 5, -15, 15]);

  app.adjust("seconds", 5);
  assert.equal(app.elements["#seconds"].value, "01:05");
  assert.equal(app.elements[".time"].textContent, "01:00");
  assert.equal(app.elements["#notify"].value, "15");

  app.elements[".status"].dispatch("click");
  app.advance(10);
  app.adjust("seconds", -15);
  assert.equal(app.elements["#seconds"].value, "50");
  assert.equal(app.elements[".time"].textContent, "55");

  app.elements[".status"].dispatch("click");
  app.adjust("seconds", 5);
  assert.equal(app.elements[".time"].textContent, "55");
  app.elements[".status"].dispatch("click");
  assert.equal(app.elements[".time"].textContent, "55");
  app.restart();
  assert.equal(app.elements[".time"].textContent, "55");
});

test("notification adjustments are independent and control warning timing", () => {
  const app = createApp();
  app.adjust("notify", 15);
  app.adjust("notify", -5);
  assert.equal(app.elements["#notify"].value, "25");
  assert.equal(app.elements["#seconds"].value, "01:00");
  assert.equal(app.elements[".time"].textContent, "01:00");

  app.elements[".status"].dispatch("click");
  app.advance(34);
  assert.equal(app.tones, 0);
  app.advance(1);
  assert.equal(app.tones, 1);
  assert.equal(app.elements[".timer"].classList.contains("warning"), true);

  app.restart();
  app.advance(35);
  assert.equal(app.tones, 2);
});

test("notification changes take effect on restart without affecting the active countdown", () => {
  const app = createApp();
  const notify = app.elements["#notify"];
  const timer = app.elements[".timer"];
  const play = app.elements[".status"];
  play.dispatch("click");
  app.advance(20);
  notify.value = "45";
  notify.dispatch("input");

  assert.equal(app.elements[".time"].textContent, "40");
  assert.equal(timer.classList.contains("warning"), false);
  assert.equal(app.tones, 0);

  app.adjust("notify", -5);
  play.dispatch("click");
  notify.value = "30";
  notify.dispatch("change");
  app.advance(5);
  assert.equal(app.elements[".time"].textContent, "40");
  play.dispatch("click");
  app.advance(24);
  assert.equal(app.elements[".time"].textContent, "16");
  assert.equal(timer.classList.contains("warning"), false);
  assert.equal(app.tones, 0);
  app.advance(1);
  assert.equal(timer.classList.contains("warning"), true);
  assert.equal(app.tones, 1);

  notify.value = "05";
  notify.dispatch("change");
  app.adjust("notify", 5);
  assert.equal(timer.classList.contains("warning"), true);
  app.advance(1);
  assert.equal(app.tones, 1);

  app.restart();
  assert.equal(app.elements[".time"].textContent, "01:00");
  assert.equal(timer.classList.contains("warning"), false);
  app.advance(49);
  assert.equal(app.elements[".time"].textContent, "11");
  assert.equal(app.tones, 1);
  app.advance(1);
  assert.equal(app.elements[".time"].textContent, "10");
  assert.equal(timer.classList.contains("warning"), true);
  assert.equal(app.tones, 2);
});

test("pending notification setting governs validation independently of the active threshold", () => {
  const app = createApp();
  const notify = app.elements["#notify"];
  const seconds = app.elements["#seconds"];
  app.elements[".status"].dispatch("click");
  notify.value = "10";
  notify.dispatch("change");
  seconds.value = "12";
  seconds.dispatch("change");
  assert.equal(seconds.value, "12");
  app.restart();
  assert.equal(app.elements[".time"].textContent, "12");
  app.advance(2);
  assert.equal(app.tones, 1);
});

test("decreases clamp to zero seconds without changing the other setting", () => {
  const app = createApp();
  app.adjust("notify", -15);
  for (let i = 0; i < 5; i++) app.adjust("seconds", -15);
  assert.equal(app.elements["#seconds"].value, "00");
  assert.equal(app.elements["#notify"].value, "00");
  assert.equal(app.elements[".time"].textContent, "01:00");
  app.restart();
  assert.equal(app.elements[".time"].textContent, "00");
});

test("changing duration does not end a running countdown", () => {
  const app = createApp();
  app.elements[".status"].dispatch("click");
  app.advance(55);
  app.adjust("seconds", -15);
  assert.equal(app.elements["#seconds"].value, "45");
  assert.equal(app.elements[".time"].textContent, "05");
  app.advance(5);
  assert.equal(app.elements[".time"].textContent, "00");
  app.elements[".status"].dispatch("click");
  assert.equal(app.elements[".time"].textContent, "45");
});

test("play, pause, and restart controls follow the timer state", () => {
  const app = createApp();
  const play = app.elements[".status"];
  const restart = app.elements[".restart"];

  assert.equal(play.attributes["aria-label"], "Play timer");
  assert.equal(restart.hidden, false);
  play.dispatch("click");
  assert.equal(play.attributes["aria-label"], "Pause timer");
  assert.equal(play.classList.contains("is-running"), true);
  assert.equal(restart.hidden, true);

  app.advance(10);
  play.dispatch("click");
  assert.equal(play.attributes["aria-label"], "Play timer");
  assert.equal(play.classList.contains("is-running"), false);
  assert.equal(restart.hidden, false);
  app.adjust("seconds", 15);
  restart.dispatch("click");
  assert.equal(app.elements[".time"].textContent, "01:15");
  assert.equal(play.attributes["aria-label"], "Pause timer");
  assert.equal(restart.hidden, true);

  app.advance(75);
  assert.equal(play.attributes["aria-label"], "Play timer");
  assert.equal(restart.hidden, false);
});

test("play, pause, and restart icons grow without delaying timer controls", () => {
  const app = createApp();
  const play = app.elements[".status"];
  const restart = app.elements[".restart"];
  play.dispatch("click");
  assert.equal(play.attributes["aria-label"], "Pause timer");
  const pauseIcon = play.querySelector(".pause-icon");
  assert.equal(pauseIcon.animations[0].keyframes[1].transform, "scale(1.8)");
  play.dispatch("click");
  assert.equal(play.attributes["aria-label"], "Play timer");
  assert.equal(play.animations[0].cancelled, true);
  assert.equal(play.querySelector(".play-icon").animations[0].keyframes[1].transform, "scale(1.8)");
  restart.dispatch("click");
  assert.equal(restart.hidden, true);
  const feedback = app.elements[".timer-actions"].children.at(-1);
  assert.equal(feedback.querySelector("svg").animations[0].keyframes[1].transform, "scale(1.8)");
  feedback.animations[0].onfinish();
  assert.equal(feedback.removed, true);
});

test("timer control feedback respects reduced motion", () => {
  const app = createApp(new Map(), true);
  const play = app.elements[".status"];
  play.dispatch("click");
  play.dispatch("click");
  app.elements[".restart"].dispatch("click");
  assert.equal(play.animations, undefined);
  assert.equal(play.querySelector(".pause-icon").animations, undefined);
  assert.equal(app.elements[".timer-actions"].children, undefined);
  assert.equal(app.elements[".restart"].hidden, true);
});

test("timer controls slide together and apart without delaying state changes", () => {
  const app = createApp();
  const play = app.elements[".status"];
  const restart = app.elements[".restart"];
  play.getBoundingClientRect = () => ({
    left: restart.hidden ? 100 : 64, top: 0, width: 56, height: 56,
  });
  restart.getBoundingClientRect = () => ({ left: 136, top: 0, width: 56, height: 56 });

  play.dispatch("click");
  assert.equal(restart.hidden, true);
  assert.equal(play.animations[0].keyframes[0].left, "-36px");
  const copy = app.elements[".timer-actions"].children[0];
  assert.equal(copy.attributes["aria-hidden"], "true");
  assert.equal(copy.inert, true);
  assert.equal(copy.animations[0].keyframes[1].left, "100px");
  assert.equal(copy.animations[0].keyframes[0].maskPosition, "-300px -228px");
  assert.equal(copy.animations[0].keyframes[1].maskPosition, "-228px -228px");
  assert.match(copy.style.maskImage, /^radial-gradient/);
  assert.equal(copy.animations[0].keyframes.some((frame) => "opacity" in frame), false);
  assert.equal(copy.animations[0].options.duration, 300);
  assert.equal(play.animations[0].options.duration, 300);

  play.dispatch("click");
  assert.equal(restart.hidden, false);
  assert.equal(copy.removed, true);
  assert.equal(play.animations[1].keyframes[0].left, "36px");
  assert.equal(restart.animations[0].keyframes[0].left, "-36px");
  assert.equal(restart.animations[0].keyframes[0].maskPosition, "-228px -228px");
  assert.equal(restart.animations[0].keyframes[1].maskPosition, "-300px -228px");
  assert.equal(restart.animations[0].keyframes.some((frame) => "opacity" in frame), false);
  assert.equal(restart.animations[0].options.duration, 300);
  restart.animations[0].onfinish();
  assert.equal(restart.style.maskImage, "");
});

test("the display switches between minutes and padded seconds", () => {
  const app = createApp();
  const time = app.elements[".time"];
  app.clickZone("right");
  assert.equal(time.textContent, "01:10");
  app.elements[".status"].dispatch("click");
  app.advance(10);
  assert.equal(time.textContent, "01:00");
  app.advance(1);
  assert.equal(time.textContent, "59");
  app.advance(49);
  assert.equal(time.textContent, "10");
  app.advance(5);
  assert.equal(time.textContent, "05");
  app.advance(5);
  assert.equal(time.textContent, "00");
});

test("countdown adjustments work while running and paused without changing settings", () => {
  const app = createApp();
  const time = app.elements[".time"];
  const play = app.elements[".status"];
  play.dispatch("click");
  app.advance(5);
  app.clickZone("right");
  assert.equal(time.textContent, "01:05");
  app.advance(3);
  app.clickZone("left");
  assert.equal(time.textContent, "52");
  play.dispatch("click");
  app.clickZone("right");
  assert.equal(time.textContent, "01:02");
  app.advance(5);
  assert.equal(time.textContent, "01:02");
  play.dispatch("click");
  app.clickZone("left");
  assert.equal(time.textContent, "52");
  assert.equal(app.elements["#seconds"].value, "01:00");
  assert.equal(app.elements["#notify"].value, "15");
  app.restart();
  assert.equal(time.textContent, "01:00");
  assert.equal(app.intervalCount, 1);
});

test("timer progress follows countdown adjustments and keeps moving", () => {
  const app = createApp();
  const progress = () => Number.parseFloat(app.elements[".timer"].style.properties["--elapsed"]);

  app.elements[".status"].dispatch("click");
  app.advance(10);
  assert.ok(Math.abs(progress() - (10 / 60) * 100) < 0.001);

  app.clickZone("right");
  assert.equal(app.elements[".time"].textContent, "01:00");
  assert.ok(Math.abs(progress() - (10 / 70) * 100) < 0.001);

  const adjustedProgress = progress();
  app.advance(1);
  assert.ok(progress() > adjustedProgress);
});

test("subtracting clamps at zero and adding time can resume a stopped timer", () => {
  const app = createApp();
  const time = app.elements[".time"];
  app.elements[".status"].dispatch("click");
  app.advance(55);
  app.clickZone("left");
  assert.equal(time.textContent, "00");
  assert.equal(app.elements[".status"].attributes["aria-label"], "Play timer");
  app.clickZone("right");
  assert.equal(time.textContent, "10");
  app.elements[".status"].dispatch("click");
  app.advance(1);
  assert.equal(time.textContent, "09");
});

test("countdown adjustments still trigger warnings at the configured threshold", () => {
  const app = createApp();
  app.elements[".status"].dispatch("click");
  app.advance(40);
  app.clickZone("left");
  assert.equal(app.tones, 1);
  app.clickZone("right");
  app.advance(5);
  assert.equal(app.tones, 2);
});

test("both settings format adjustments across the one-minute boundary", () => {
  const app = createApp();
  const seconds = app.elements["#seconds"];
  const notify = app.elements["#notify"];

  app.adjust("seconds", 5);
  assert.equal(seconds.value, "01:05");
  app.adjust("seconds", -15);
  assert.equal(seconds.value, "50");

  app.adjust("seconds", 15);
  notify.value = "55";
  notify.dispatch("change");
  app.adjust("notify", 5);
  assert.equal(notify.value, "01:00");
  app.adjust("notify", -5);
  assert.equal(notify.value, "55");
  assert.equal(seconds.value, "01:05");

  notify.value = "10";
  notify.dispatch("change");
  app.adjust("notify", -5);
  assert.equal(notify.value, "05");
});

test("quick adjustments keep notification within seconds", () => {
  const app = createApp();
  const seconds = app.elements["#seconds"];
  const notify = app.elements["#notify"];
  app.adjust("notify", 15);
  app.adjust("notify", 15);
  app.adjust("notify", 15);
  assert.equal(notify.value, "01:00");
  app.adjust("notify", 5);
  assert.equal(notify.value, "01:00");
  assert.match(app.elements[".settings-error"].textContent, /cannot exceed/);
  app.adjust("seconds", -5);
  assert.equal(seconds.value, "55");
  assert.equal(notify.value, "55");
  assert.equal(app.elements[".settings-error"].textContent, "");
  app.adjust("notify", -5);
  app.adjust("seconds", -5);
  assert.equal(seconds.value, "50");
  assert.equal(notify.value, "50");
  assert.equal(app.elements[".settings-error"].textContent, "");
});

test("manual settings enforce the limit without affecting a running timer", () => {
  const app = createApp();
  const seconds = app.elements["#seconds"];
  const notify = app.elements["#notify"];
  app.elements[".status"].dispatch("click");
  app.advance(10);
  notify.value = "1:01";
  notify.dispatch("change");
  assert.equal(notify.value, "15");
  seconds.value = "14";
  seconds.dispatch("change");
  assert.equal(seconds.value, "14");
  assert.equal(notify.value, "14");
  assert.equal(app.elements[".time"].textContent, "50");
  app.advance(35);
  assert.equal(app.elements[".time"].textContent, "15");
  assert.equal(app.tones, 1);
  notify.value = "14";
  notify.dispatch("change");
  assert.equal(notify.value, "14");
  app.restart();
  assert.equal(app.elements[".time"].textContent, "14");
  assert.equal(app.tones, 2);
});

test("manual seconds and minutes:seconds settings control restart and notification", () => {
  const app = createApp();
  const seconds = app.elements["#seconds"];
  const notify = app.elements["#notify"];

  seconds.value = "70";
  seconds.dispatch("change");
  assert.equal(seconds.value, "01:10");
  notify.value = "1:00";
  notify.dispatch("change");
  assert.equal(notify.value, "01:00");
  app.restart();
  assert.equal(app.elements[".time"].textContent, "01:10");
  app.advance(9);
  assert.equal(app.tones, 0);
  app.advance(1);
  assert.equal(app.tones, 1);
});

test("invalid settings report an error without changing the saved threshold", () => {
  const app = createApp();
  const notify = app.elements["#notify"];
  notify.value = "1:60";
  notify.dispatch("change");
  assert.ok(notify.validationMessage);

  app.elements[".status"].dispatch("click");
  app.advance(45);
  assert.equal(app.tones, 1);
});

test("information opens and closes without interrupting the timer", () => {
  const app = createApp();
  app.elements[".status"].dispatch("click");
  app.elements["#info-toggle"].dispatch("click");
  assert.equal(app.elements["#timer-info"].open, true);
  app.advance(5);
  app.elements["#info-close"].dispatch("click");
  assert.equal(app.elements["#timer-info"].open, false);
  assert.equal(app.elements[".time"].textContent, "55");
  assert.equal(app.elements[".status"].attributes["aria-label"], "Pause timer");
});

test("single touch taps animate the corresponding skip icon", () => {
  const app = createApp();
  const time = app.elements[".time"];
  const feedback = app.elements[".tap-feedback"];
  const feedbackLabel = app.elements[".tap-feedback-label"];
  const back = app.elements[".skip-hint-back svg"];
  const forward = app.elements[".skip-hint-forward svg"];

  app.tap(80, 320);
  assert.equal(time.textContent, "50");
  assert.equal(feedbackLabel.textContent, "-10");
  assert.equal(feedback.animations, undefined);
  assert.equal(back.animations[0].keyframes[1].transform, "scale(2)");
  assert.equal(forward.animations, undefined);

  app.tap(240, 320);
  assert.equal(time.textContent, "01:00");
  assert.equal(feedbackLabel.textContent, "+10");
  assert.equal(feedback.animations, undefined);
  assert.equal(forward.animations[0].keyframes[1].transform, "scale(2)");
  app.tap(240, 320);
  assert.equal(forward.animations[0].cancelled, true);
  assert.equal(forward.animations.length, 2);
  app.elements[".timer"].dispatch("click", { clientX: 240, clientY: 320, detail: 1 });
  assert.equal(time.textContent, "01:10");

  app.tap(160, 40);
  assert.equal(app.elements[".status"].attributes["aria-label"], "Pause timer");
  assert.equal(feedbackLabel.textContent, "Timer restarted");
  assert.equal(feedback.classList.contains("feedback-top"), true);
  assert.equal(feedback.animations.length, 1);
  app.advance(10);
  app.tap(160, 40);
  assert.equal(time.textContent, "01:00");
});

test("skip icon feedback respects reduced motion", () => {
  const app = createApp(new Map(), true);
  app.tap(80, 320);
  app.tap(240, 320);
  assert.equal(app.elements[".time"].textContent, "01:00");
  assert.equal(app.elements[".skip-hint-back svg"].animations, undefined);
  assert.equal(app.elements[".skip-hint-forward svg"].animations, undefined);
});

test("buttons and multitouch do not trigger timer-zone actions", () => {
  const app = createApp();
  const stage = app.elements[".timer"];
  const button = app.elements[".status"];
  button.closest = () => button;

  app.tap(80, 320);
  assert.equal(app.elements[".time"].textContent, "50");
  app.tap(240, 320);
  assert.equal(app.elements[".time"].textContent, "01:00");
  app.tap(80, 320, { target: button });
  assert.equal(app.elements[".time"].textContent, "01:00");
  app.tap(80, 320, { touches: [{}] });
  assert.equal(app.elements[".time"].textContent, "01:00");

  app.advance(1);
  stage.dispatch("click", { clientX: 80, clientY: 320, detail: 1 });
  assert.equal(app.elements[".time"].textContent, "50");
});

test("the bottom center does not adjust the timer on touch or click", () => {
  for (const input of ["touch", "click"]) {
    const app = createApp();
    const stage = app.elements[".timer"];
    const press = (x) => input === "touch"
      ? app.tap(x, 320)
      : stage.dispatch("click", { clientX: x, clientY: 320, detail: 1 });

    press(127);
    assert.equal(app.elements[".time"].textContent, "50");
    for (const x of [128, 155, 160, 165, 191]) press(x);
    assert.equal(app.elements[".time"].textContent, "50");
    press(192);
    assert.equal(app.elements[".time"].textContent, "01:00");
  }
});

test("skip areas start below the timer controls", () => {
  for (const input of ["touch", "click"]) {
    const app = createApp();
    const stage = app.elements[".timer"];
    const press = (x, y) => input === "touch"
      ? app.tap(x, y)
      : stage.dispatch("click", { clientX: x, clientY: y, detail: 1 });

    press(80, 299);
    press(240, 299);
    assert.equal(app.elements[".time"].textContent, "01:00");
    press(80, 300);
    assert.equal(app.elements[".time"].textContent, "50");
    press(240, 300);
    assert.equal(app.elements[".time"].textContent, "01:00");
  }
});

test("keyboard arrows adjust the focused timer", () => {
  const app = createApp();
  const stage = app.elements[".timer"];
  stage.dispatch("keydown", { key: "ArrowRight" });
  assert.equal(app.elements[".time"].textContent, "01:10");
  stage.dispatch("keydown", { key: "ArrowLeft" });
  assert.equal(app.elements[".time"].textContent, "01:00");
  stage.dispatch("keydown", { key: "ArrowRight", target: app.elements[".status"] });
  assert.equal(app.elements[".time"].textContent, "01:00");
});

test("successive desktop clicks each adjust the timer", () => {
  const app = createApp();
  const stage = app.elements[".timer"];
  for (const [detail, expected] of [[1, "50"], [2, "40"], [3, "30"], [4, "20"]]) {
    stage.dispatch("click", { clientX: 80, clientY: 320, detail });
    assert.equal(app.elements[".time"].textContent, expected);
  }
});

test("toolbar collapses and expands", () => {
  const app = createApp();
  const toolbar = app.elements[".bar"];
  const toggle = app.elements["#toolbar-toggle"];

  toggle.dispatch("click");
  assert.equal(toolbar.classList.contains("toolbar-collapsed"), true);
  assert.equal(toggle.attributes["aria-expanded"], "false");
  assert.equal(app.elements["#toolbar-controls"].inert, true);
  toggle.dispatch("click");
  assert.equal(toolbar.classList.contains("toolbar-collapsed"), false);
  assert.equal(toggle.attributes["aria-expanded"], "true");
  assert.equal(app.elements["#toolbar-controls"].inert, false);

});

test("sound toggle persists and controls warning tones without vibration", () => {
  const storage = new Map();
  const app = createApp(storage);
  const sound = app.elements["#sound-toggle"];
  assert.equal(sound.attributes["aria-pressed"], "true");
  sound.dispatch("click");
  assert.equal(sound.attributes["aria-label"], "Sound off");
  assert.equal(storage.get("dice-flow-notification-mode"), "off");
  app.elements[".status"].dispatch("click");
  app.advance(45);
  assert.equal(app.tones, 0);
  assert.equal(app.vibrations, 0);
  const reloaded = createApp(storage);
  assert.equal(reloaded.elements["#sound-toggle"].attributes["aria-pressed"], "false");
  sound.dispatch("click");
  assert.equal(sound.attributes["aria-label"], "Sound on");
  assert.equal(storage.get("dice-flow-notification-mode"), "sound");
  app.restart();
  app.advance(45);
  assert.equal(app.tones, 1);
  assert.equal(app.vibrations, 0);
});

test("notification sound plays at the warning threshold and rewinds on later warnings", () => {
  const app = createApp();
  assert.equal(app.notifySound.src, "assets/notify-sound.mp3");
  app.elements[".status"].dispatch("click");
  app.advance(44);
  assert.equal(app.notifySound.plays, 0);
  app.advance(1);
  assert.equal(app.notifySound.plays, 1);
  app.notifySound.currentTime = 1;
  app.restart();
  app.advance(45);
  assert.equal(app.notifySound.plays, 2);
  assert.equal(app.notifySound.currentTime, 0);
});

test("notification sound playback errors are reported", async () => {
  const app = createApp();
  app.notifySound.error = new Error("Playback blocked");
  app.elements[".status"].dispatch("click");
  app.advance(45);
  await Promise.resolve();
  assert.match(app.elements[".voice-status"].textContent, /Notification sound error:.*Playback blocked/);
});

test("end sound plays once per completed countdown and respects sound settings", () => {
  const app = createApp();
  assert.equal(app.endSound.src, "assets/end-sound.mp3");
  app.elements[".status"].dispatch("click");
  app.advance(59);
  assert.equal(app.endSound.plays, 0);
  app.advance(1);
  assert.equal(app.endSound.plays, 1);
  app.advance(5);
  assert.equal(app.endSound.plays, 1);

  app.endSound.currentTime = 3;
  app.restart();
  app.advance(60);
  assert.equal(app.endSound.plays, 2);
  assert.equal(app.endSound.currentTime, 0);

  app.elements["#sound-toggle"].dispatch("click");
  app.restart();
  app.advance(60);
  assert.equal(app.endSound.plays, 2);
});

test("end sound plays when a running timer reaches zero between ticks or by adjustment", () => {
  const app = createApp();
  app.elements[".status"].dispatch("click");
  app.elapse(60);
  app.elements[".status"].dispatch("click");
  assert.equal(app.endSound.plays, 1);

  app.restart();
  app.advance(55);
  app.clickZone("left");
  assert.equal(app.endSound.plays, 2);
  app.clickZone("left");
  assert.equal(app.endSound.plays, 2);
});

test("end sound playback errors are reported", async () => {
  const app = createApp();
  app.endSound.error = new Error("Playback blocked");
  app.elements[".status"].dispatch("click");
  app.advance(60);
  await Promise.resolve();
  assert.match(app.elements[".voice-status"].textContent, /End sound error:.*Playback blocked/);
});

test("legacy notification preferences retain their sound setting", () => {
  for (const [mode, enabled] of [
    ["off", false],
    ["sound", true],
    ["vibration", false],
    ["sound-vibration", true],
  ]) {
    const app = createApp(new Map([["dice-flow-notification-mode", mode]]));
    assert.equal(app.elements["#sound-toggle"].attributes["aria-pressed"], String(enabled));
    app.elements[".status"].dispatch("click");
    app.advance(45);
    assert.equal(app.tones, enabled ? 1 : 0);
    assert.equal(app.vibrations, 0);
  }
});

test("warning animation follows displayed seconds and stops on pause or finish", () => {
  const app = createApp();
  const time = app.elements[".time"];
  app.elements[".status"].dispatch("click");
  app.advance(45);
  assert.equal(time.textContent, "15");
  assert.equal(time.animations.length, 1);
  assert.equal(time.animations[0].options.duration, 1000);
  app.advance(0.5);
  assert.equal(time.animations.length, 1);
  app.advance(0.5);
  assert.equal(time.textContent, "14");
  assert.equal(time.animations.length, 2);
  assert.equal(time.animations[0].cancelled, true);
  app.elements[".status"].dispatch("click");
  assert.equal(time.animations[1].cancelled, true);
  app.elements[".status"].dispatch("click");
  assert.equal(time.animations.length, 3);
  app.advance(14);
  assert.equal(time.textContent, "00");
  assert.equal(time.animations[2].cancelled, true);
  assert.equal(app.elements[".timer"].classList.contains("warning"), true);
  assert.equal(app.elements[".timer"].classList.contains("finished"), true);
  app.clickZone("right");
  assert.equal(app.elements[".timer"].classList.contains("finished"), false);
  app.restart();
  assert.equal(app.elements[".timer"].classList.contains("finished"), false);
});

test("zero stays uncolored when the warning is disabled", () => {
  const app = createApp();
  const notify = app.elements["#notify"];
  notify.value = "0";
  notify.dispatch("input");
  app.restart();
  app.advance(60);
  assert.equal(app.elements[".time"].textContent, "00");
  assert.equal(app.elements[".timer"].classList.contains("warning"), false);
  assert.equal(app.elements[".timer"].classList.contains("finished"), true);
  assert.equal(app.notifySound.plays, 0);
});
