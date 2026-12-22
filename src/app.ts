import { VoicePrediction, VoiceRecognizer } from "./audio.js";

const elements = {
  stage: document.querySelector<HTMLElement>(".timer")!,
  time: document.querySelector<HTMLElement>(".time")!,
  play: document.querySelector<HTMLButtonElement>(".status")!,
  seconds: document.querySelector<HTMLInputElement>("#seconds")!,
  notify: document.querySelector<HTMLInputElement>("#notify")!,
  sound: document.querySelector<HTMLButtonElement>("#sound-toggle")!,
  dice: document.querySelector<HTMLButtonElement>("#dice-toggle")!,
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
let lastTouch = 0;

function showMessage(message: string, isError = false): void {
  elements.message.textContent = message;
  elements.message.classList.toggle("error", isError);
}

function selectedValue(input: HTMLInputElement): number | null {
  const value = Number(input.value);
  const valid =
    input.value !== "" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    Number.isSafeInteger(Date.now() + value * 1000);
  input.setCustomValidity(
    valid ? "" : "Enter a valid positive whole number of seconds.",
  );
  return input.reportValidity() ? value : null;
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
  const minutes = Math.floor(total / 60);
  elements.time.textContent = `${String(minutes).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  elements.play.textContent = running ? "\u275a\u275a" : "\u25b6";
  elements.play.setAttribute("aria-label", running ? "Pause timer" : "Play timer");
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

function adjustInput(input: HTMLInputElement, adjustment: number): void {
  const current = selectedValue(input);
  if (current === null) return;
  const next = Math.max(1, current + adjustment);
  if (!Number.isSafeInteger(Date.now() + next * 1000)) {
    input.setCustomValidity("The seconds value is too large.");
    input.reportValidity();
    return;
  }
  input.value = String(next);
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
    if (running) {
      endAt = Math.max(Date.now(), endAt + adjustment * 1000);
      renderTimer();
    } else {
      adjustInput(elements.seconds, adjustment);
    }
  });
}

for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-notify]"))) {
  button.addEventListener("click", () => {
    adjustInput(elements.notify, Number(button.dataset.notify));
    updateWarningThreshold();
  });
}

elements.play.addEventListener("click", toggleTimer);
elements.stage.addEventListener("dblclick", (event) => {
  if (event.target instanceof Element && event.target.closest("button")) return;
  if (Date.now() - lastTouch < 500) return;
  restartTimer();
});
elements.stage.addEventListener("touchend", (event) => {
  if (event.target instanceof Element && event.target.closest("button")) return;
  const now = Date.now();
  if (now - lastTouch < 350) {
    event.preventDefault();
    restartTimer();
  }
  lastTouch = now;
});

elements.sound.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  elements.sound.setAttribute("aria-pressed", String(soundEnabled));
  elements.sound.setAttribute("aria-label", soundEnabled ? "Sound on" : "Sound off");
});
elements.dice.addEventListener("click", () => void toggleDice());

renderTimer();
window.setInterval(() => {
  if (running) renderTimer();
}, 100);
void loadModel().then(() => {
  elements.dice.disabled = false;
});
