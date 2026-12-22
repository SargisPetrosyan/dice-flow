# Dice Flow

A mobile-first countdown timer with a top-to-bottom elapsed/remaining wipe,
adjustable duration and warning, optional web sound, and dice-roll recognition.

The original model/upload checker is kept in [`checker/`](./checker).

## Run locally

```sh
npm install
npm run build:all
python3 -m http.server 8000
```

Open `http://localhost:8000` in a browser. The browser needs internet access to
load the recognition libraries, and microphone access requires localhost or
HTTPS.

1. Wait for **Dice ready**, then click the dice button and allow microphone
   access. The button turns green while it is listening.
2. Roll the dice near the microphone. Only a confident `Dice roll` prediction
   restarts the timer; `Background Noise` and `hand dice sound` are ignored.
3. Click the dice button again to stop listening. Click the sound button to
   toggle the warning tone.

Double-click or double-tap the timer to restart it, and use the play/pause button
to pause or resume. The Seconds buttons adjust the remaining time while running,
or the configured duration while paused. Notify At controls the warning time.

The build copies every file from `AI_files/` into `dist/AI_files/`, and the
timer loads the model from that build folder. To use a different model,
replace the three files in `AI_files/` and rebuild.
Only the `dice roll` class starts the timer; adding a class requires a matching
model export, not just a metadata edit.

## Checker

Open `http://localhost:8000/checker/` to upload and test a Teachable Machine
model separately.

## Teachable Machine model

1. In Teachable Machine, create an **Audio Project** and train classes for your
   dice calls.
2. Export the model as a **TensorFlow.js** model.
3. In the checker, choose `model.json`, `metadata.json`, and `weights.bin`.
4. Click **Load model**, then **Start microphone**.

The model files remain in the browser and are not uploaded to a server.
