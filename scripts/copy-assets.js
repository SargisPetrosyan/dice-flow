const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const source = path.join(projectRoot, "AI_files");
const destination = path.join(projectRoot, "dist", "AI_files");
const { version } = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));

if (typeof version !== "string" || !version.trim()) {
  throw new Error("package.json must contain a version.");
}

fs.rmSync(destination, { recursive: true, force: true });
fs.cpSync(source, destination, { recursive: true });
fs.writeFileSync(path.join(projectRoot, "dist", "version.json"), `${JSON.stringify({ version })}\n`);
