import { loadRecognitionLibraries, VoicePrediction, VoiceRecognizer } from "./audio.js";

const elements = {
    stage: document.querySelector<HTMLElement>(".timer")!,
    actions: document.querySelector<HTMLElement>(".timer-actions")!,
    time: document.querySelector<HTMLElement>(".time")!,
    play: document.querySelector<HTMLButtonElement>(".status")!,
    restart: document.querySelector<HTMLButtonElement>(".restart")!,
    feedback: document.querySelector<HTMLElement>(".tap-feedback")!,
    feedbackLabel: document.querySelector<HTMLElement>(".tap-feedback-label")!,
    skipBack: document.querySelector<SVGSVGElement>(".skip-hint-back svg")!,
    skipForward: document.querySelector<SVGSVGElement>(".skip-hint-forward svg")!,
    seconds: document.querySelector<HTMLInputElement>("#seconds")!,
    notify: document.querySelector<HTMLInputElement>("#notify")!,
    sound: document.querySelector<HTMLButtonElement>("#sound-toggle")!,
    dice: document.querySelector<HTMLButtonElement>("#dice-toggle")!,
    info: document.querySelector<HTMLButtonElement>("#info-toggle")!,
    infoDialog: document.querySelector<HTMLDialogElement>("#timer-info")!,
    infoClose: document.querySelector<HTMLButtonElement>("#info-close")!,
    version: document.querySelector<HTMLElement>("#app-version")!,
    message: document.querySelector<HTMLElement>(".voice-status")!,
    settingsError: document.querySelector<HTMLElement>(".settings-error")!,
    bar: document.querySelector<HTMLElement>(".bar")!,
    toolbarToggle: document.querySelector<HTMLButtonElement>("#toolbar-toggle")!,
    toolbarControls: document.querySelector<HTMLElement>("#toolbar-controls")!,
};

const voice = new VoiceRecognizer();
const notifySound = new Audio("assets/notify-sound.mp3");
const endSound = new Audio("assets/end-sound.mp3");
let modelReady = false;
let modelLoading = false;
let soundEnabled = true;
let remainingMs = 60_000;
let durationMs = 60_000;
let endAt = 0;
let running = false;
let started = false;
let finished = false;
let configuredSeconds = 60;
let configuredWarningThreshold = 15;
let warningThreshold = 15;
let warningTriggered = false;
type TimerZone = "top" | "left" | "right";
let lastTouchAt: number | null = null;
let feedbackAnimation: Animation | null = null;
let warningAnimation: Animation | null = null;
let controlAnimations: Animation[] = [];
let outgoingRestart: HTMLButtonElement | null = null;
let animatedSecond: number | null = null;
const valueChangeTimeouts = new WeakMap<HTMLInputElement, number>();
const iconAnimations = new WeakMap<SVGSVGElement, Animation>();

function animateIcon(icon: SVGSVGElement, scale: number): Animation | null {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return null;
    iconAnimations.get(icon)?.cancel();
    const animation = icon.animate(
        [
            { transform: "scale(1)" },
            { transform: `scale(${scale})`, offset: 0.35 },
            { transform: "scale(1)" },
        ],
        { duration: 350, easing: "ease-out" },
    );
    iconAnimations.set(icon, animation);
    return animation;
}

function showValueChange(input: HTMLInputElement, previousValue: number, nextValue: number): void {
    if (previousValue === nextValue) return;

    const direction = nextValue > previousValue ? "increase" : "decrease";
    const existingTimeout = valueChangeTimeouts.get(input);
    if (existingTimeout !== undefined) window.clearTimeout(existingTimeout);

    input.classList.remove("value-increase", "value-decrease");
    void input.offsetWidth;

    input.classList.add(direction === "increase" ? "value-increase" : "value-decrease");

    const timeout = window.setTimeout(() => {
        input.classList.remove("value-increase", "value-decrease");
    }, 200);
    valueChangeTimeouts.set(input, timeout);
}

function showMessage(message: string, isError = false): void {
    elements.message.textContent = message;
    elements.message.classList.toggle("error", isError);
}

async function loadVersion(): Promise<void> {
    try {
        const response = await fetch("dist/version.json", { cache: "no-cache" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data: unknown = await response.json();
        if (
            typeof data !== "object" || data === null ||
            !("version" in data) || typeof data.version !== "string" || !data.version.trim()
        ) {
            throw new Error("Invalid version metadata.");
        }
        elements.version.textContent = `Version: ${data.version}`;
    } catch (error) {
        elements.version.textContent = "Version unavailable.";
        console.error("Could not load the app version:", error);
    }
}

function formatSeconds(total: number): string {
    const seconds = String(total % 60).padStart(2, "0");
    return total >= 60
        ? `${String(Math.floor(total / 60)).padStart(2, "0")}:${seconds}`
        : seconds;
}

function selectedValue(input: HTMLInputElement, allowZero = false): number | null {
    const match = /^(\d+)(?::([0-5]\d))?$/.exec(input.value.trim());
    const value = match
        ? match[2] === undefined
            ? Number(match[1])
            : Number(match[1]) * 60 + Number(match[2])
        : NaN;
    const minimum = allowZero ? 0 : 1;
    const valid =
        Number.isSafeInteger(value) &&
        value >= minimum &&
        Number.isSafeInteger(Date.now() + value * 1000);
    input.setCustomValidity(
        valid
            ? ""
            : allowZero
                ? "Enter zero or a positive time in seconds or minutes:seconds."
                : "Enter a positive time in seconds or minutes:seconds.",
    );
    if (!input.reportValidity()) return null;
    input.value = formatSeconds(value);
    return value;
}

function playSound(sound: HTMLAudioElement, label: string): void {
    if (!soundEnabled) return;
    sound.currentTime = 0;
    void sound.play().catch((error: unknown) => {
        showMessage(`${label} sound error: ${String(error)}`, true);
    });
}

function finishTimer(): void {
    running = false;
    finished = true;
    playSound(endSound, "End");
}

function updateTimerControls(): void {
    if (elements.restart.hidden === running) return;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const playBefore = elements.play.getBoundingClientRect();
    const restartBefore = elements.restart.hidden ? null : elements.restart.getBoundingClientRect();
    const restartCopy = !reducedMotion && restartBefore
        ? elements.restart.cloneNode(true) as HTMLButtonElement
        : null;

    for (const animation of controlAnimations) animation.cancel();
    controlAnimations = [];
    outgoingRestart?.remove();
    outgoingRestart = null;
    elements.restart.hidden = running;
    if (reducedMotion) return;

    const playAfter = elements.play.getBoundingClientRect();
    controlAnimations.push(elements.play.animate(
        [{ left: `${playBefore.left - playAfter.left}px` }, { left: "0px" }],
        { duration: 300, easing: "ease-in-out" },
    ));

    const maskPosition = (play: DOMRect, restartLeft: number, restartTop: number): string =>
        `${play.left + play.width / 2 - restartLeft - 256}px ${play.top + play.height / 2 - restartTop - 256}px`;
    const maskRestart = (restart: HTMLButtonElement): void => {
        restart.style.maskImage = `radial-gradient(ellipse ${playBefore.width / 2}px ${playBefore.height / 2}px at 256px 256px, transparent 99%, black 100%)`;
        restart.style.maskSize = "512px 512px";
        restart.style.maskRepeat = "no-repeat";
    };

    if (restartCopy && restartBefore) {
        const actionsBounds = elements.actions.getBoundingClientRect();
        restartCopy.classList.remove("restart");
        restartCopy.classList.add("timer-action-feedback");
        restartCopy.setAttribute("aria-hidden", "true");
        restartCopy.inert = true;
        restartCopy.style.left = `${restartBefore.left - actionsBounds.left}px`;
        restartCopy.style.top = `${restartBefore.top - actionsBounds.top}px`;
        restartCopy.style.width = `${restartBefore.width}px`;
        restartCopy.style.height = `${restartBefore.height}px`;
        maskRestart(restartCopy);
        elements.actions.append(restartCopy);
        outgoingRestart = restartCopy;
        const animation = restartCopy.animate(
            [
                { left: `${restartBefore.left - actionsBounds.left}px`, maskPosition: maskPosition(playBefore, restartBefore.left, restartBefore.top) },
                { left: `${playAfter.left - actionsBounds.left}px`, maskPosition: maskPosition(playAfter, playAfter.left, restartBefore.top) },
            ],
            { duration: 300, easing: "ease-in-out" },
        );
        const removeCopy = () => {
            restartCopy.remove();
            if (outgoingRestart === restartCopy) outgoingRestart = null;
        };
        animation.onfinish = removeCopy;
        animation.oncancel = removeCopy;
        controlAnimations.push(animation);
    } else {
        const restartAfter = elements.restart.getBoundingClientRect();
        maskRestart(elements.restart);
        const animation = elements.restart.animate(
            [
                { left: `${playBefore.left - restartAfter.left}px`, maskPosition: maskPosition(playBefore, playBefore.left, restartAfter.top) },
                { left: "0px", maskPosition: maskPosition(playAfter, restartAfter.left, restartAfter.top) },
            ],
            { duration: 300, easing: "ease-in-out" },
        );
        const clearMask = () => {
            elements.restart.style.maskImage = "";
            elements.restart.style.maskSize = "";
            elements.restart.style.maskRepeat = "";
        };
        animation.onfinish = clearMask;
        animation.oncancel = clearMask;
        controlAnimations.push(animation);
    }
}

function renderTimer(): void {
    if (running) {
        remainingMs = Math.max(0, endAt - Date.now());
        if (remainingMs === 0) finishTimer();
    }

    const total = Math.ceil(remainingMs / 1000);
    const display = formatSeconds(total);
    if (elements.time.textContent !== display) elements.time.textContent = display;
    elements.play.classList.toggle("is-running", running);
    elements.play.setAttribute("aria-label", running ? "Pause timer" : "Play timer");
    updateTimerControls();
    const elapsed = durationMs === 0
        ? 0
        : Math.max(0, Math.min(1, 1 - remainingMs / durationMs));
    elements.stage.style.setProperty("--elapsed", `${elapsed * 100}%`);
    const warning = total > 0 && total <= warningThreshold;
    const completedWarning = started && durationMs > 0 && total === 0 && warningThreshold > 0;
    elements.stage.classList.toggle("warning", warning || completedWarning);
    elements.stage.classList.toggle("finished", finished);
    if (!running || !warning) {
        warningAnimation?.cancel();
        warningAnimation = null;
        animatedSecond = null;
    } else if (animatedSecond !== total) {
        warningAnimation?.cancel();
        animatedSecond = total;
        if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
            const currentSecondMs = remainingMs - (total - 1) * 1000;
            warningAnimation = elements.time.animate(
                [
                    { transform: "scale(1)", offset: 0 },
                    { transform: "scale(2)", offset: 0.15 },
                    { transform: "scale(1)", offset: 1 },
                ],
                { duration: currentSecondMs, easing: "linear" },
            );
        }
    }
    if (running && warning && !warningTriggered) {
        warningTriggered = true;
        playSound(notifySound, "Notification");
    }
    if (!warning) warningTriggered = false;
}

function restartTimer(): void {
    const seconds = selectedValue(elements.seconds, true);
    if (seconds === null || !applySetting(elements.seconds, seconds)) return;
    warningThreshold = configuredWarningThreshold;
    durationMs = seconds * 1000;
    remainingMs = durationMs;
    endAt = Date.now() + remainingMs;
    started = true;
    finished = false;
    running = seconds > 0;
    warningTriggered = false;
    renderTimer();
}

function toggleTimer(): void {
    if (running) {
        remainingMs = Math.max(0, endAt - Date.now());
        if (remainingMs === 0) finishTimer();
        else running = false;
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
    const elapsed = Math.max(0, durationMs - current);
    const nextDuration = elapsed + next;
    if (!Number.isSafeInteger(now + next) || !Number.isSafeInteger(nextDuration)) {
        showMessage("The remaining time is too large.", true);
        return false;
    }
    remainingMs = next;
    durationMs = nextDuration;
    if (running) endAt = now + next;
    if (next > 0) {
        started = true;
        finished = false;
    }
    renderTimer();
    return true;
}

function timerZone(x: number, y: number): TimerZone | null {
    const bounds = elements.stage.getBoundingClientRect();
    if (y < bounds.top + bounds.height / 2) return "top";
    if (y < elements.actions.getBoundingClientRect().bottom) return null;
    if (x < bounds.left + bounds.width * 0.4) return "left";
    if (x >= bounds.left + bounds.width * 0.6) return "right";
    return null;
}

function activateZone(zone: TimerZone | null): void {
    if (zone === null) return;
    if (zone === "top") {
        restartTimer();
        elements.feedbackLabel.textContent = "Timer restarted";
        elements.feedback.classList.add("feedback-top");
        feedbackAnimation?.cancel();
        feedbackAnimation = elements.feedback.animate(
            [{ opacity: 0.9 }, { opacity: 0 }],
            { duration: 800, easing: "ease-out" },
        );
        return;
    }
    const adjustment = zone === "left" ? -10 : 10;
    if (!adjustRemaining(adjustment)) return;
    elements.feedbackLabel.textContent = adjustment > 0 ? "+10" : "-10";
    const icon = zone === "left" ? elements.skipBack : elements.skipForward;
    animateIcon(icon, 2);
}

function adjustInput(input: HTMLInputElement, adjustment: number): number | null {
    const allowZero = input === elements.seconds || input === elements.notify;
    const current = selectedValue(input, allowZero);
    if (current === null) return null;
    const next = Math.max(0, current + adjustment);
    if (!Number.isSafeInteger(Date.now() + next * 1000)) {
        input.setCustomValidity("The seconds value is too large.");
        input.reportValidity();
        return null;
    }
    if (!applySetting(input, next)) return null;
    return next;
}

function applySetting(input: HTMLInputElement, value: number): boolean {
    const isSeconds = input === elements.seconds;
    if (!isSeconds && value > configuredSeconds) {
        input.value = formatSeconds(configuredWarningThreshold);
        elements.settingsError.textContent = "Notify At cannot exceed Seconds.";
        return false;
    }
    elements.settingsError.textContent = "";
    const previousValue = isSeconds ? configuredSeconds : configuredWarningThreshold;
    input.value = formatSeconds(value);
    if (isSeconds) {
        configuredSeconds = value;
        if (configuredWarningThreshold > value) {
            const previousNotifyValue = configuredWarningThreshold;
            configuredWarningThreshold = value;
            elements.notify.value = formatSeconds(value);
            elements.notify.setCustomValidity("");
            showValueChange(elements.notify, previousNotifyValue, value);
        }
        showValueChange(input, previousValue, value);
        return true;
    }
    configuredWarningThreshold = value;
    showValueChange(input, previousValue, value);
    return true;
}

function isDiceRoll(prediction: VoicePrediction): boolean {
    const label = prediction.label.trim().toLowerCase()
        .replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    return prediction.probability >= 0.75 && label === "dice roll";
}

async function loadModel(): Promise<void> {
    if (modelLoading || modelReady) return;
    modelLoading = true;
    showMessage("Downloading dice recognition resources...");
    try {
        await loadRecognitionLibraries();
        await voice.loadFromUrls("dist/AI_files/model.json", "dist/AI_files/metadata.json");
        modelReady = true;
        showMessage("Dice ready. Microphone off.");
    } catch (error) {
        modelReady = false;
        showMessage(`Dice recognition download failed: ${String(error)}. Tap dice to retry.`, true);
    } finally {
        modelLoading = false;
    }
}

async function toggleDice(): Promise<void> {
    if (!modelReady) {
        if (modelLoading) showMessage("Downloading dice recognition resources...");
        else void loadModel();
        return;
    }
    elements.dice.disabled = true;
    try {
        if (voice.isListening()) {
            await voice.stop();
            elements.dice.setAttribute("aria-pressed", "false");
            elements.dice.setAttribute(
                "aria-label",
                "AI dice recognition in development. Microphone off.",
            );
            elements.dice.title =
                "AI dice recognition in development. Microphone off.";
            showMessage("Dice ready. Microphone off.");
        } else {
            if (
                typeof navigator === "undefined" ||
                !navigator.mediaDevices ||
                typeof navigator.mediaDevices.getUserMedia !== "function"
            ) {
                throw new Error(
                    "Microphone access is unavailable. Use a secure HTTPS or localhost link in Chrome or Safari.",
                );
            }
            if (
                typeof window !== "undefined" &&
                window.isSecureContext === false
            ) {
                throw new Error(
                    "Microphone access requires HTTPS or localhost.",
                );
            }
            showMessage("Starting microphone...");
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            for (const track of stream.getTracks()) track.stop();
            await voice.start(0.75, (prediction) => {
                if (isDiceRoll(prediction)) restartTimer();
            });
            elements.dice.setAttribute("aria-pressed", "true");
            elements.dice.setAttribute(
                "aria-label",
                "AI dice recognition in development. Microphone listening.",
            );
            elements.dice.title =
                "AI dice recognition in development. Microphone listening.";
            showMessage("Listening for dice rolls.");
        }
    } catch (error) {
        const name =
            typeof error === "object" && error && "name" in error
                ? String((error as { name: unknown }).name)
                : "";
        if (name === "NotAllowedError" || name === "SecurityError") {
            showMessage("Microphone permission denied. Allow microphone access in browser settings.", true);
        } else if (name === "NotFoundError") {
            showMessage("No microphone was found on this device.", true);
        } else {
            showMessage(`Dice recognition unavailable: ${String(error)}`, true);
        }
    } finally {
        elements.dice.disabled = false;
    }
}

for (const input of [elements.seconds, elements.notify]) {
    input.addEventListener("input", () => input.setCustomValidity(""));
}
elements.notify.addEventListener("input", () => {
    const value = selectedValue(elements.notify, true);
    if (value !== null) applySetting(elements.notify, value);
});
for (const input of [elements.seconds, elements.notify]) {
    input.addEventListener("change", () => {
        const value = selectedValue(input, true);
        if (value !== null) applySetting(input, value);
    });
}

function showButtonFeedback(button: HTMLButtonElement): void {
    button.classList.remove("button-feedback");
    void button.offsetWidth;
    button.classList.add("button-feedback");
}

for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-seconds]"))) {
    button.addEventListener("click", () => {
        showButtonFeedback(button);
        const adjustment = Number(button.dataset.seconds);
        adjustInput(elements.seconds, adjustment);
    });
}

for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-notify]"))) {
    button.addEventListener("click", () => {
        showButtonFeedback(button);
        adjustInput(elements.notify, Number(button.dataset.notify));
    });
}

elements.play.addEventListener("click", () => {
    toggleTimer();
    const icon = elements.play.querySelector<SVGSVGElement>(running ? ".pause-icon" : ".play-icon")!;
    animateIcon(icon, 1.8);
});
elements.restart.addEventListener("click", () => {
    const icon = elements.restart.querySelector<SVGSVGElement>("svg")!;
    restartTimer();
    if (!elements.restart.hidden) {
        animateIcon(icon, 1.8);
        return;
    }
    const feedbackIcon = outgoingRestart?.querySelector<SVGSVGElement>("svg");
    if (feedbackIcon) animateIcon(feedbackIcon, 1.8);
});
elements.stage.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("button")) return;
    if (event.detail === 0) return;
    if (lastTouchAt !== null && Date.now() - lastTouchAt < 700) return;
    activateZone(timerZone(event.clientX, event.clientY));
});
elements.stage.addEventListener("touchend", (event) => {
    lastTouchAt = Date.now();
    if (
        (event.target instanceof Element && event.target.closest("button")) ||
        event.touches.length > 0 ||
        event.changedTouches.length !== 1
    ) return;
    const { clientX: x, clientY: y } = event.changedTouches[0];
    event.preventDefault();
    activateZone(timerZone(x, y));
}, { passive: false });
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

function renderSoundControl(): void {
    elements.sound.setAttribute("aria-pressed", String(soundEnabled));
    elements.sound.setAttribute("aria-label", soundEnabled ? "Sound on" : "Sound off");
    const symbolElement = elements.sound.querySelector<HTMLElement>(".symbol");
    if (symbolElement) symbolElement.textContent = soundEnabled ? "\uD83D\uDD0A" : "\uD83D\uDD07";
}

function initializeSound(): void {
    try {
        const stored = localStorage.getItem("dice-flow-notification-mode");
        soundEnabled = stored !== "off" && stored !== "vibration";
    } catch {
        showMessage("Sound preference could not be loaded; sound is on.", true);
    }
    renderSoundControl();
}

elements.sound.addEventListener("click", () => {
    soundEnabled = !soundEnabled;
    renderSoundControl();
    try {
        localStorage.setItem("dice-flow-notification-mode", soundEnabled ? "sound" : "off");
    } catch {
        showMessage("Sound preference could not be saved.", true);
    }
});

elements.toolbarToggle.addEventListener("click", () => {
    const collapsed = elements.bar.classList.toggle("toolbar-collapsed");
    elements.toolbarControls.inert = collapsed;
    elements.toolbarToggle.setAttribute("aria-expanded", String(!collapsed));
    elements.toolbarToggle.setAttribute(
        "aria-label",
        collapsed ? "Show timer toolbar" : "Hide timer toolbar",
    );
});

elements.dice.addEventListener("click", () => void toggleDice());
elements.info.addEventListener("click", () => elements.infoDialog.showModal());
elements.infoClose.addEventListener("click", () => elements.infoDialog.close());

initializeSound();
renderTimer();
void loadVersion();
window.setInterval(() => {
    if (running) renderTimer();
}, 100);
void loadModel();
