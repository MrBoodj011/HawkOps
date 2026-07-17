import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const failures = [];

function requireFile(relativePath) {
  if (!fs.existsSync(path.join(root, relativePath))) {
    failures.push(`${relativePath}: missing required file`);
  }
}

function requireText(relativePath, text, message) {
  const value = fs.readFileSync(path.join(root, relativePath), "utf8");
  if (!value.includes(text)) {
    failures.push(`${relativePath}: ${message}`);
  }
}

for (const file of [
  ".github/workflows/renovate.yml",
  ".github/workflows/validate.yml",
  "assets/cybrense-maintainer.png",
  "config.js",
  "default.json",
  "docs/SETUP.md",
  "LICENSE",
  "README.md",
  "SECURITY.md"
]) {
  requireFile(file);
}

const preset = JSON.parse(fs.readFileSync(path.join(root, "default.json"), "utf8"));
const config = require(path.join(root, "config.js"));

if (config.platform !== "github") {
  failures.push("config.js: platform must be github");
}
if (!Array.isArray(config.repositories) || config.repositories.length === 0) {
  failures.push("config.js: at least one target repository is required");
}
if (config.automerge === true || preset.automerge === true) {
  failures.push("Renovate: global automerge must remain disabled");
}
if (preset.major?.dependencyDashboardApproval !== true) {
  failures.push("default.json: major updates must require dashboard approval");
}
if (!preset.extends?.some((entry) => entry.includes("enableVulnerabilityAlerts"))) {
  failures.push("default.json: vulnerability alert remediation must be enabled");
}

requireText(
  ".github/workflows/renovate.yml",
  "CYBRENSE_MAINTAINER_PRIVATE_KEY",
  "private key must come from GitHub Secrets"
);
requireText(
  ".github/workflows/renovate.yml",
  "CYBRENSE_MAINTAINER_APP_ID",
  "App ID must come from GitHub Actions variables"
);

const trackedFiles = fs
  .readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.join(entry.parentPath || entry.path, entry.name));

for (const file of trackedFiles) {
  if (/\.(pem|key|p12|pfx)$/i.test(file)) {
    failures.push(`${path.relative(root, file)}: private credentials must never be committed`);
  }
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}

console.log("Cybrense Maintainer configuration verified.");

