const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const output = path.join(root, "site");

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(path.join(output, "checker"), { recursive: true });

for (const item of ["index.html", "styles.css", "assets", "dist"]) {
  fs.cpSync(path.join(root, item), path.join(output, item), { recursive: true });
}
for (const item of ["index.html", "styles.css", "dist"]) {
  fs.cpSync(path.join(root, "checker", item), path.join(output, "checker", item), { recursive: true });
}
