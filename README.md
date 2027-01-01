# Dice Flow

Dice Flow is a browser-based board game timer that needs no login. Its toolbar
lets you set the countdown and warning time, control sound alerts, and adjust
the timer as you play. You can start, pause, restart, and adjust it manually.

For dice games, enable AI dice recognition and allow microphone access.
This feature is in development and may not detect every roll. When a
roll is recognized, Dice Flow automatically restarts the timer.

**Privacy:** Dice recognition runs in your browser using the included model
files; the app does not upload microphone audio. The recognition libraries are
downloaded from a CDN, and the model files are loaded from the site.

The original model/upload checker is kept in [`checker/`](./checker).

## Run locally

```sh
npm install
npm run build:all
python3 -m http.server 8000
```

Open `http://localhost:8000` in a browser. The timer can be used while dice
recognition resources download in the background. The browser needs internet
access to load the recognition libraries, and microphone access requires
localhost or HTTPS. Tap the dice button to see the download status; if loading
fails, tap it to retry.

1. Wait for **Dice ready**, then click the dice button and allow microphone
   access. The button turns green while it is listening.
2. Roll the dice near the microphone. Only a confident `Dice roll` prediction
   restarts the timer; `Background Noise` and `hand dice sound` are ignored.
3. Click the dice button again to stop listening. Click the sound button to
   turn the warning and timer end sounds on or off; the preference is saved in
   the browser.

Use Play to start or resume, Pause to pause, and Restart to start again from the
configured duration. Restart is shown while the timer is stopped or paused.
Tap the top half of the timer once to restart, or tap the outer left and right
below the controls to subtract or add 10 seconds. The area between the top
half and the bottom of the controls, and the bottom center, do not adjust the
timer. When the timer has
keyboard focus, the left and right arrow keys also adjust the countdown. The
Seconds buttons adjust the duration used on the next start or restart without
changing the current countdown. For both Seconds and Notify At, the buttons
are arranged as -5 and +5 above -15 and +15. Notify At controls the warning
time for the next start or restart; changing it does not affect a countdown
already in progress, including when paused. The Seconds and Notify At fields
accept non-negative whole seconds or minutes:seconds, and display values of
one minute or more as MM:SS. A zero duration does not start the countdown; a
zero Notify At disables the warning. Notify At cannot exceed Seconds. Lowering
Seconds below Notify At automatically lowers Notify At to match.
The fields briefly change color and size when their values change, and the
timer controls provide animated feedback. Reduced-motion settings disable
the control animations.
During the warning, the countdown briefly grows to twice its size and
then shrinks with each displayed second. It may be clipped on smaller screens.
At zero, the countdown pulses three times, unless reduced motion is enabled.
When a warning is configured, it remains yellow at zero.
Use the centered arrow above the toolbar to hide or show it.
Select the information button for a quick guide to the controls.
The information dialog shows the version from `package.json` at build time;
it updates when a new version is built and deployed.

Run the mobile layout and touch tests with:

```sh
npx playwright install chromium webkit
npm run test:mobile
```

CI runs on pushes and pull requests targeting `development` or `main`. It builds
the deployable site and runs all timer and mobile browser
tests in Chromium and WebKit. To run the same checks locally after installing
those browsers, use:

```sh
npm run build:site
DICE_FLOW_TEST_SITE=1 node --test tests/*.test.cjs
```

For Netlify, connect this repository and select `main` as the production
branch. The included `netlify.toml` builds and publishes the `site/` directory.
The build recreates `site/`, so do not store source files there.
Merging a pull request into `main` then triggers a production deploy.

## Versioning and releases

Versions follow `MAJOR.MINOR.PATCH`: increment PATCH for backward-compatible
bug fixes, MINOR for backward-compatible features, and MAJOR for breaking
changes. For example, after `1.0.0`, a bug-fix release can be `1.0.1`, a
feature release `1.1.0`, and a breaking release `2.0.0`.

Before a release, update both package files with
`npm version <version> --no-git-tag-version` and merge the change into `main`.
After CI passes, create a GitHub release tagged `v<version>` at that commit.
Use a suffix such as `1.0.0-rc.1` and mark the GitHub release as a
prerelease for a release candidate; the stable release is `1.0.0`.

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
