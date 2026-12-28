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

interface SpeechCommandRecognizer {
  ensureModelLoaded(): Promise<void>;
  wordLabels(): string[];
  listen(
    callback: (result: RecognitionResult) => void,
    options?: {
      probabilityThreshold?: number;
      overlapFactor?: number;
      invokeCallbackOnNoiseAndUnknown?: boolean;
    },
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

let tensorflowLoaded = false;
let speechCommandsLoaded = false;

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error(`Could not load recognition library: ${url}`));
    };
    document.head.appendChild(script);
  });
}

export async function loadRecognitionLibraries(): Promise<void> {
  if (!tensorflowLoaded) {
    await loadScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@1.3.1/dist/tf.min.js");
    tensorflowLoaded = true;
  }
  if (!speechCommandsLoaded) {
    await loadScript(
      "https://cdn.jsdelivr.net/npm/@tensorflow-models/speech-commands@0.4.0/dist/speech-commands.min.js",
    );
    speechCommandsLoaded = true;
  }
}

export interface VoicePrediction {
  label: string;
  probability: number;
}

export class VoiceRecognizer {
  private model: SpeechCommandRecognizer | null = null;
  private listening = false;

  public async loadFromUrls(
    modelUrl: string,
    metadataUrl: string,
  ): Promise<void> {
    if (typeof speechCommands === "undefined") {
      throw new Error("The speech recognition library could not be loaded.");
    }

    const modelResponse = await fetch(modelUrl);
    const metadataResponse = await fetch(metadataUrl);
    if (!modelResponse.ok || !metadataResponse.ok) {
      throw new Error("The model files could not be fetched.");
    }

    const modelJson = (await modelResponse.json()) as ModelJson;
    const metadata = (await metadataResponse.json()) as Metadata;
    if (
      !modelJson.modelTopology ||
      !Array.isArray(modelJson.weightsManifest) ||
      !Array.isArray(metadata.wordLabels)
    ) {
      throw new Error("The model files are not a valid audio export.");
    }

    const weightPaths = modelJson.weightsManifest.reduce<string[]>(
      (all, group) => all.concat(group.paths),
      [],
    );
    const weightBuffers = await Promise.all(
      weightPaths.map(async (path) => {
        const weightUrl = new URL(path, new URL(modelUrl, window.location.href));
        const response = await fetch(weightUrl);
        if (!response.ok) {
          throw new Error(`Could not fetch ${path}.`);
        }
        return response.arrayBuffer();
      }),
    );

    const artifacts: ModelArtifacts = {
      modelTopology: modelJson.modelTopology,
      trainingConfig: modelJson.trainingConfig,
      weightSpecs: modelJson.weightsManifest.reduce<WeightSpec[]>(
        (all, group) => all.concat(group.weights),
        [],
      ),
      weightData: concatenateBuffers(weightBuffers),
      format: modelJson.format,
      generatedBy: modelJson.generatedBy,
      convertedBy: modelJson.convertedBy,
      userDefinedMetadata: modelJson.userDefinedMetadata,
    };

    this.model = speechCommands.create(
      "BROWSER_FFT",
      undefined,
      artifacts,
      metadata,
    );
    await this.model.ensureModelLoaded();
  }

  public async start(
    threshold: number,
    onPrediction: (prediction: VoicePrediction) => void,
  ): Promise<void> {
    if (!this.model || this.listening) {
      return;
    }

    await this.model.listen(
      (result) => {
        const scores = Array.isArray(result.scores)
          ? result.scores[0]
          : result.scores;
        if (!scores) {
          return;
        }

        const labels = this.model?.wordLabels() ?? [];
        let bestIndex = 0;
        for (let index = 1; index < scores.length; index += 1) {
          if (scores[index] > scores[bestIndex]) {
            bestIndex = index;
          }
        }

        onPrediction({
          label: labels[bestIndex] ?? "Unknown",
          probability: scores[bestIndex] ?? 0,
        });
      },
      {
        probabilityThreshold: threshold,
        overlapFactor: 0.5,
        invokeCallbackOnNoiseAndUnknown: false,
      },
    );
    this.listening = true;
  }

  public async stop(): Promise<void> {
    if (!this.model || !this.listening) {
      return;
    }

    await this.model.stopListening();
    this.listening = false;
  }

  public isListening(): boolean {
    return this.listening;
  }

  public isLoaded(): boolean {
    return this.model !== null;
  }
}

function concatenateBuffers(buffers: ArrayBuffer[]): ArrayBuffer {
  const length = buffers.reduce((total, buffer) => total + buffer.byteLength, 0);
  const combined = new Uint8Array(length);
  let offset = 0;

  for (const buffer of buffers) {
    combined.set(new Uint8Array(buffer), offset);
    offset += buffer.byteLength;
  }

  return combined.buffer;
}
