interface WeightSpec {
  name: string;
  shape: number[];
  dtype: "float32" | "int32" | "bool" | "string";
  group?: "model" | "optimizer";
  quantization?: {
    scale: number;
    min: number;
    dtype: "uint16" | "uint8";
  };
}

interface ModelJson {
  modelTopology: object;
  weightsManifest: Array<{
    paths: string[];
    weights: WeightSpec[];
  }>;
  trainingConfig?: object;
  format?: string;
  generatedBy?: string;
  convertedBy?: string | null;
  userDefinedMetadata?: object;
}

interface ModelArtifacts {
  modelTopology: object;
  trainingConfig?: object;
  weightSpecs: WeightSpec[];
  weightData: ArrayBuffer;
  format?: string;
  generatedBy?: string;
  convertedBy?: string | null;
  userDefinedMetadata?: object;
}

interface Metadata {
  tfjsSpeechCommandsVersion: string;
  modelName?: string;
  timeStamp?: string;
  wordLabels: string[];
}

interface RecognitionResult {
  scores: Float32Array | Float32Array[];
}

interface ListenOptions {
  probabilityThreshold?: number;
  overlapFactor?: number;
  invokeCallbackOnNoiseAndUnknown?: boolean;
}

interface SpeechCommandRecognizer {
  ensureModelLoaded(): Promise<void>;
  wordLabels(): string[];
  listen(
    callback: (result: RecognitionResult) => void,
    options?: ListenOptions,
  ): Promise<void>;
  stopListening(): Promise<void>;
}

interface SpeechCommands {
  create(
    fftType: "BROWSER_FFT",
    vocabulary?: string,
    customModelArtifactsOrURL?: ModelArtifacts | string,
    customMetadataOrURL?: Metadata | string,
  ): SpeechCommandRecognizer;
}

declare const speechCommands: SpeechCommands;

const elements = {
  modelFile: document.querySelector<HTMLInputElement>("#model-file")!,
  metadataFile: document.querySelector<HTMLInputElement>("#metadata-file")!,
  weightsFile: document.querySelector<HTMLInputElement>("#weights-file")!,
  loadModel: document.querySelector<HTMLButtonElement>("#load-model")!,
  modelMessage: document.querySelector<HTMLParagraphElement>("#model-message")!,
  connectionStatus:
    document.querySelector<HTMLSpanElement>("#connection-status")!,
  startListening:
    document.querySelector<HTMLButtonElement>("#start-listening")!,
  stopListening:
    document.querySelector<HTMLButtonElement>("#stop-listening")!,
  listenMessage:
    document.querySelector<HTMLParagraphElement>("#listen-message")!,
  predictionLabel:
    document.querySelector<HTMLElement>("#prediction-label")!,
  predictionConfidence:
    document.querySelector<HTMLElement>("#prediction-confidence")!,
  confidence:
    document.querySelector<HTMLInputElement>("#confidence")!,
  confidenceValue:
    document.querySelector<HTMLElement>("#confidence-value")!,
  timer: document.querySelector<HTMLElement>("#timer")!,
  duration: document.querySelector<HTMLInputElement>("#duration")!,
  timerStart: document.querySelector<HTMLButtonElement>("#timer-start")!,
  timerPause: document.querySelector<HTMLButtonElement>("#timer-pause")!,
  timerReset: document.querySelector<HTMLButtonElement>("#timer-reset")!,
};

let model: SpeechCommandRecognizer | null = null;
let listening = false;
let timerEnabled = false;
let timerInterval: number | null = null;
let remainingSeconds = 10;

function setMessage(
  element: HTMLElement,
  message: string,
  isError = false,
): void {
  element.textContent = message;
  element.classList.toggle("error", isError);
}

function setStatus(message: string, state = ""): void {
  elements.connectionStatus.textContent = message;
  elements.connectionStatus.className = `status ${state}`.trim();
}

function getSelectedFiles(): [File, File, File] | null {
  const modelFile = elements.modelFile.files?.[0];
  const metadataFile = elements.metadataFile.files?.[0];
  const weightsFile = elements.weightsFile.files?.[0];

  if (!modelFile || !metadataFile || !weightsFile) {
    return null;
  }

  return [modelFile, metadataFile, weightsFile];
}

async function loadModel(): Promise<void> {
  const files = getSelectedFiles();

  if (!files) {
    setMessage(elements.modelMessage, "Choose all three model files.", true);
    return;
  }

  if (typeof speechCommands === "undefined") {
    setMessage(
      elements.modelMessage,
      "The Teachable Machine library could not be loaded.",
      true,
    );
    return;
  }

  elements.loadModel.disabled = true;
  setMessage(elements.modelMessage, "Loading model...");

  try {
    const [modelJsonText, metadataText, weightData] = await Promise.all([
      files[0].text(),
      files[1].text(),
      files[2].arrayBuffer(),
    ]);
    const modelJson = JSON.parse(modelJsonText) as ModelJson;
    const metadata = JSON.parse(metadataText) as Metadata;

    if (
      !modelJson.modelTopology ||
      !Array.isArray(modelJson.weightsManifest) ||
      !Array.isArray(metadata.wordLabels)
    ) {
      throw new Error("The selected files are not a valid audio model export.");
    }

    const artifacts: ModelArtifacts = {
      modelTopology: modelJson.modelTopology,
      trainingConfig: modelJson.trainingConfig,
      weightSpecs: modelJson.weightsManifest.reduce<WeightSpec[]>(
        (all, group) => all.concat(group.weights),
        [],
      ),
      weightData,
      format: modelJson.format,
      generatedBy: modelJson.generatedBy,
      convertedBy: modelJson.convertedBy,
      userDefinedMetadata: modelJson.userDefinedMetadata,
    };

    model = speechCommands.create(
      "BROWSER_FFT",
      undefined,
      artifacts,
      metadata,
    );
    await model.ensureModelLoaded();
    const labels = model.wordLabels();
    setMessage(
      elements.modelMessage,
      `Model loaded with ${labels.length} classes: ${labels.join(", ")}`,
    );
    setStatus("Model ready", "ready");
    elements.startListening.disabled = false;
    setMessage(elements.listenMessage, "Ready for microphone access.");
  } catch (error) {
    model = null;
    const detail = error instanceof Error ? error.message : String(error);
    setMessage(elements.modelMessage, `Model failed to load: ${detail}`, true);
    setStatus("Model not loaded");
  } finally {
    elements.loadModel.disabled = false;
  }
}

function isNoiseLabel(label: string): boolean {
  const normalized = label.trim().toLowerCase();
  return normalized === "noise" || normalized.includes("background noise");
}

function isDiceRollLabel(label: string): boolean {
  const normalized = label
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  return normalized === "dice roll";
}

function enableTimer(): void {
  if (timerEnabled) {
    return;
  }

  timerEnabled = true;
  elements.duration.disabled = false;
  elements.timerStart.disabled = false;
  elements.timerPause.disabled = false;
  elements.timerReset.disabled = false;
}

function handlePrediction(result: RecognitionResult): void {
  if (!model) {
    return;
  }

  const scores = Array.isArray(result.scores)
    ? result.scores[0]
    : result.scores;
  if (!scores) {
    return;
  }

  const labels = model.wordLabels();
  let bestIndex = 0;
  for (let index = 1; index < scores.length; index += 1) {
    if (scores[index] > scores[bestIndex]) {
      bestIndex = index;
    }
  }

  const bestLabel = labels[bestIndex] ?? "Unknown";
  const bestProbability = scores[bestIndex] ?? 0;
  const threshold = Number(elements.confidence.value) / 100;
  elements.predictionLabel.textContent = bestLabel;
  elements.predictionConfidence.textContent =
    `Confidence: ${Math.round(bestProbability * 100)}%`;

  if (
    bestProbability >= threshold &&
    isDiceRollLabel(bestLabel) &&
    !isNoiseLabel(bestLabel)
  ) {
    enableTimer();
    restartTimer();
  }
}

async function startListening(): Promise<void> {
  if (!model || listening) {
    return;
  }

  if (!window.isSecureContext) {
    setMessage(
      elements.listenMessage,
      "Microphone access requires HTTPS or localhost.",
      true,
    );
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    setMessage(
      elements.listenMessage,
      "This browser does not support microphone access.",
      true,
    );
    return;
  }

  try {
    await model.listen(handlePrediction, {
      probabilityThreshold: Number(elements.confidence.value) / 100,
      overlapFactor: 0.5,
      invokeCallbackOnNoiseAndUnknown: false,
    });
    listening = true;
    elements.startListening.disabled = true;
    elements.stopListening.disabled = false;
    setStatus("Listening", "listening");
    setMessage(elements.listenMessage, "Microphone is active.");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    setMessage(elements.listenMessage, `Could not start microphone: ${detail}`, true);
  }
}

async function stopListening(): Promise<void> {
  if (!model || !listening) {
    return;
  }

  try {
    await model.stopListening();
    listening = false;
    elements.startListening.disabled = false;
    elements.stopListening.disabled = true;
    setStatus("Model ready", "ready");
    setMessage(elements.listenMessage, "Microphone stopped.");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    setMessage(elements.listenMessage, `Could not stop microphone: ${detail}`, true);
  }
}

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function updateTimerDisplay(): void {
  elements.timer.textContent = formatTime(remainingSeconds);
}

function clearTimerInterval(): void {
  if (timerInterval !== null) {
    window.clearInterval(timerInterval);
    timerInterval = null;
  }
}

function getDuration(): number {
  const duration = Number(elements.duration.value);
  if (!Number.isFinite(duration) || duration < 1) {
    elements.duration.value = "10";
    return 10;
  }
  return Math.floor(duration);
}

function startTimer(): void {
  if (!timerEnabled || timerInterval !== null) {
    return;
  }

  if (remainingSeconds <= 0) {
    remainingSeconds = getDuration();
  }

  timerInterval = window.setInterval(() => {
    remainingSeconds -= 1;
    updateTimerDisplay();

    if (remainingSeconds <= 0) {
      clearTimerInterval();
    }
  }, 1000);
}

function pauseTimer(): void {
  clearTimerInterval();
}

function resetTimer(): void {
  clearTimerInterval();
  remainingSeconds = getDuration();
  updateTimerDisplay();
}

function restartTimer(): void {
  clearTimerInterval();
  remainingSeconds = getDuration();
  updateTimerDisplay();
  startTimer();
}

elements.loadModel.addEventListener("click", () => {
  void loadModel();
});
elements.startListening.addEventListener("click", () => {
  void startListening();
});
elements.stopListening.addEventListener("click", () => {
  void stopListening();
});
elements.confidence.addEventListener("input", () => {
  elements.confidenceValue.textContent = `${elements.confidence.value}%`;
});
elements.duration.addEventListener("change", resetTimer);
elements.timerStart.addEventListener("click", startTimer);
elements.timerPause.addEventListener("click", pauseTimer);
elements.timerReset.addEventListener("click", resetTimer);

updateTimerDisplay();
