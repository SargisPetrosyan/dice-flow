const assert = require("node:assert/strict");
const { access, readFile } = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");

const root = path.resolve(__dirname, "..");
const site = path.join(root, "site");

test("deployment contains the built apps, sounds, and recognition model", async () => {
  for (const file of [
    "index.html",
    "styles.css",
    "dist/app.js",
    "dist/audio.js",
    "dist/version.json",
    "dist/AI_files/model.json",
    "dist/AI_files/metadata.json",
    "dist/AI_files/weights.bin",
    "assets/end-sound.mp3",
    "assets/notify-sound.mp3",
    "checker/index.html",
    "checker/styles.css",
    "checker/dist/app.js",
  ]) {
    assert.deepEqual(await readFile(path.join(site, file)), await readFile(path.join(root, file)), file);
  }
  for (const file of ["node_modules", "src", "tests", ".env"]) {
    await assert.rejects(access(path.join(site, file)), { code: "ENOENT" });
  }
});
