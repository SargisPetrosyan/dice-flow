import { VoicePrediction, VoiceRecognizer } from "./audio.js";

const elements = {
  stage: document.querySelector<HTMLElement>(".timer")!,
  time: document.querySelector<HTMLElement>(".time")!,
  play: document.querySelector<HTMLButtonElement>(".status")!,
  restart: document.querySelector<HTMLButtonElement>(".restart")!,
  feedback: document.querySelector<HTMLElement>(".tap-feedback")!,
  seconds: document.querySelector<HTMLInputElement>("#seconds")!,
  notify: document.querySelector<HTMLInputElement>("#notify")!,
  sound: document.querySelector<HTMLButtonElement>("#sound-toggle")!,
  dice: document.querySelector<HTMLButtonElement>("#dice-toggle")!,
  info: document.querySelector<HTMLButtonElement>("#info-toggle")!,
  infoDialog: document.querySelector<HTMLDialogElement>("#timer-info")!,
  infoClose: document.querySelector<HTMLButtonElement>("#info-close")!,
  message: document.querySelector<HTMLElement>(".voice-status")!,
};

const voice = new VoiceRecognizer();
let modelReady = false;
let soundEnabled = true;
let remainingMs = 60_000;
let durationMs = 60_000;
let endAt = 0;
let running = false;
let started = false;
let warningThreshold = 15;
let warningTriggered = false;
type TimerZone = "top" | "left" | "right";
let lastTouchAt: number | null = null;
let lastTap: { zone: TimerZone; time: number; x: number; y: number } | null = null;
let firstMouseZone: TimerZone | null = null;
let feedbackAnimation: Animation | null = null;

function showMessage(message: string, isError = false): void {
  elements.message.textContent = message;
  elements.message.classList.toggle("error", isError);
}

function formatSeconds(total: number): string {
  const seconds = String(total % 60).padStart(2, "0");
  return total >= 60
    ? `${String(Math.floor(total / 60)).padStart(2, "0")}:${seconds}`
    : seconds;
}

function selectedValue(input: HTMLInputElement): number | null {
  const match = /^(\d+)(?::([0-5]\d))?$/.exec(input.value.trim());
  const value = match
    ? match[2] === undefined
      ? Number(match[1])
      : Number(match[1]) * 60 + Number(match[2])
    : NaN;
  const valid =
    Number.isSafeInteger(value) &&
    value >= 1 &&
    Number.isSafeInteger(Date.now() + value * 1000);
  input.setCustomValidity(
    valid ? "" : "Enter a positive time in seconds or minutes:seconds.",
  );
  if (!input.reportValidity()) return null;
  input.value = formatSeconds(value);
  return value;
}

function playWarningTone(): void {
  if (!soundEnabled) return;

  try {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(740, context.currentTime);
    gain.gain.setValueAtTime(0.18, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.35);
    oscillator.addEventListener("ended", () => {
      void context.close().catch((error: unknown) => {
        showMessage(`Sound error: ${String(error)}`, true);
      });
    });
  } catch (error) {
    showMessage(`Sound error: ${String(error)}`, true);
  }
}

function renderTimer(): void {
  if (running) {
    remainingMs = Math.max(0, endAt - Date.now());
    if (remainingMs === 0) running = false;
  }

  const total = Math.ceil(remainingMs / 1000);
  const display = formatSeconds(total);
  if (elements.time.textContent !== display) elements.time.textContent = display;
  elements.play.textContent = running ? "\u275a\u275a" : "\u25b6";
  elements.play.setAttribute("aria-label", running ? "Pause timer" : "Play timer");
  elements.restart.hidden = running;
  const elapsed = Math.max(0, Math.min(1, 1 - remainingMs / durationMs));
  elements.stage.style.setProperty("--elapsed", `${elapsed * 100}%`);
  const warning = total > 0 && total <= warningThreshold;
  elements.stage.classList.toggle("warning", warning);
  if (running && warning && !warningTriggered) {
    warningTriggered = true;
    playWarningTone();
  }
  if (!warning) warningTriggered = false;
}

function restartTimer(): void {
  const seconds = selectedValue(elements.seconds);
  if (seconds === null) return;
  durationMs = seconds * 1000;
  remainingMs = durationMs;
  endAt = Date.now() + remainingMs;
  started = true;
  running = true;
  warningTriggered = false;
  renderTimer();
}

function toggleTimer(): void {
  if (running) {
    remainingMs = Math.max(0, endAt - Date.now());
    running = false;
  } else {
    if (!started || remainingMs === 0) {
      restartTimer();
      return;
    }
    endAt = Date.now() + remainingMs;
    running = true;
  }
  renderTimer();
}

function adjustRemaining(adjustment: number): boolean {
  const now = Date.now();
  const current = running ? Math.max(0, endAt - now) : remainingMs;
  const next = Math.max(0, current + adjustment * 1000);
  if (!Number.isSafeInteger(now + next)) {
    showMessage("The remaining time is too large.", true);
    return false;
  }
  remainingMs = next;
  if (running) endAt = now + next;
  if (next > 0) started = true;
  renderTimer();
  return true;
}

function timerZone(x: number, y: number): TimerZone {
  const bounds = elements.stage.getBoundingClientRect();
  if (y < bounds.top + bounds.height / 2) return "top";
  return x < bounds.left + bounds.width / 2 ? "left" : "right";
}

function activateZone(zone: TimerZone): void {
  if (zone === "top") {
    restartTimer();
    return;
  }
  const adjustment = zone === "left" ? -10 : 10;
  if (!adjustRemaining(adjustment)) return;
  elements.feedback.textContent = adjustment > 0 ? "+10" : "-10";
  elements.feedback.classList.toggle("feedback-right", zone === "right");
  feedbackAnimation?.cancel();
  feedbackAnimation = elements.feedback.animate(
    [{ opacity: 0.9 }, { opacity: 0 }],
    { duration: 800, easing: "ease-out" },
  );
}

function adjustInput(input: HTMLInputElement, adjustment: number): number | null {
  const current = selectedValue(input);
  if (current === null) return null;
  const next = Math.max(1, current + adjustment);
  if (!Number.isSafeInteger(Date.now() + next * 1000)) {
    input.setCustomValidity("The seconds value is too large.");
    input.reportValidity();
    return null;
  }
  input.value = formatSeconds(next);
  return next;
}

function updateWarningThreshold(): void {
  const value = selectedValue(elements.notify);
  if (value === null) return;
  warningThreshold = value;
  warningTriggered = remainingMs > 0 && remainingMs <= value * 1000;
  renderTimer();
}

function isDiceRoll(prediction: VoicePrediction): boolean {
  const label = prediction.label.trim().toLowerCase()
    .replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  return prediction.probability >= 0.75 && label === "dice roll";
}

async function loadModel(): Promise<boolean> {
  try {
    showMessage("Loading dice model...");
    await voice.loadFromUrls("dist/AI_files/model.json", "dist/AI_files/metadata.json");
    modelReady = true;
    showMessage("Dice ready. Microphone off.");
    return true;
  } catch (error) {
    modelReady = false;
    showMessage(`Dice model error: ${String(error)}. Tap dice to retry.`, true);
    return false;
  }
}

async function toggleDice(): Promise<void> {
  elements.dice.disabled = true;
  try {
    if (voice.isListening()) {
      await voice.stop();
      elements.dice.setAttribute("aria-pressed", "false");
      elements.dice.setAttribute("aria-label", "Dice recognition off");
      showMessage("Dice ready. Microphone off.");
    } else {
      if (!modelReady && !(await loadModel())) return;
      showMessage("Starting microphone...");
      await voice.start(0.75, (prediction) => {
        if (isDiceRoll(prediction)) restartTimer();
      });
      elements.dice.setAttribute("aria-pressed", "true");
      elements.dice.setAttribute("aria-label", "Dice recognition on");
      showMessage("Listening for dice rolls.");
    }
  } catch (error) {
    showMessage(`Dice recognition error: ${String(error)}`, true);
  } finally {
    elements.dice.disabled = false;
  }
}

for (const input of [elements.seconds, elements.notify]) {
  input.addEventListener("input", () => input.setCustomValidity(""));
}
elements.seconds.addEventListener("change", () => selectedValue(elements.seconds));
elements.notify.addEventListener("change", updateWarningThreshold);

for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-seconds]"))) {
  button.addEventListener("click", () => {
    const adjustment = Number(button.dataset.seconds);
    adjustInput(elements.seconds, adjustment);
  });
}

for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-notify]"))) {
  button.addEventListener("click", () => {
    if (adjustInput(elements.notify, Number(button.dataset.notify)) !== null) {
      updateWarningThreshold();
    }
  });
}

elements.play.addEventListener("click", toggleTimer);
elements.restart.addEventListener("click", restartTimer);
elements.stage.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("button")) {
    firstMouseZone = null;
    return;
  }
  if (lastTouchAt !== null && Date.now() - lastTouchAt < 700) return;
  if (event.detail % 2 === 1) firstMouseZone = timerZone(event.clientX, event.clientY);
});
elements.stage.addEventListener("dblclick", (event) => {
  if (event.target instanceof Element && event.target.closest("button")) return;
  if (lastTouchAt !== null && Date.now() - lastTouchAt < 700) return;
  const zone = timerZone(event.clientX, event.clientY);
  if (zone === firstMouseZone) activateZone(zone);
  firstMouseZone = null;
});
elements.stage.addEventListener("touchend", (event) => {
  const now = Date.now();
  lastTouchAt = now;
  firstMouseZone = null;
  if (
    (event.target instanceof Element && event.target.closest("button")) ||
    event.touches.length > 0 ||
    event.changedTouches.length !== 1
  ) {
    lastTap = null;
    return;
  }
  const { clientX: x, clientY: y } = event.changedTouches[0];
  const zone = timerZone(x, y);
  if (
    lastTap &&
    lastTap.zone === zone &&
    now - lastTap.time < 350 &&
    Math.hypot(x - lastTap.x, y - lastTap.y) <= 48
  ) {
    event.preventDefault();
    lastTap = null;
    activateZone(zone);
  } else {
    lastTap = { zone, time: now, x, y };
  }
}, { passive: false });
elements.stage.addEventListener("touchcancel", () => {
  lastTap = null;
});
elements.stage.addEventListener("keydown", (event) => {
  if (
    event.target !== elements.stage ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    activateZone(event.key === "ArrowLeft" ? "left" : "right");
  }
});

elements.sound.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  elements.sound.setAttribute("aria-pressed", String(soundEnabled));
  elements.sound.setAttribute("aria-label", soundEnabled ? "Sound on" : "Sound off");
});
elements.dice.addEventListener("click", () => void toggleDice());
elements.info.addEventListener("click", () => elements.infoDialog.showModal());
elements.infoClose.addEventListener("click", () => elements.infoDialog.close());

renderTimer();
window.setInterval(() => {
  if (running) renderTimer();
}, 100);
void loadModel().then(() => {
  elements.dice.disabled = false;
});
