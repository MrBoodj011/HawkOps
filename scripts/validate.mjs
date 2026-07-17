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
  "docs/OPERATIONS.md",
  "docs/SETUP.md",
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "scripts/register-github-app.mjs"
]) {
  requireFile(file);
}

const preset = JSON.parse(fs.readFileSync(path.join(root, "default.json"), "utf8"));
const config = require(path.join(root, "config.js"));

if (config.platform !== "github") {
  failures.push("config.js: platform must be github");
}
if (process.env.RENOVATE_REPOSITORIES) {
  if (!Array.isArray(config.repositories) || config.repositories.length === 0) {
    failures.push("config.js: RENOVATE_REPOSITORIES must produce a repository list");
  }
} else {
  if (config.autodiscover !== true) {
    failures.push("config.js: organization-wide autodiscovery must be enabled");
  }
  if (!config.autodiscoverFilter?.includes("Cybrense-IT-Services/*")) {
    failures.push("config.js: autodiscovery must be limited to Cybrense-IT-Services");
  }
  if (!config.autodiscoverFilter?.includes("!Cybrense-IT-Services/.github")) {
    failures.push("config.js: the organization profile repository must be excluded");
  }
  if (!config.autodiscoverFilter?.includes("!Cybrense-IT-Services/cybrense-maintainer")) {
    failures.push("config.js: the bot repository must be excluded");
  }
}
if (config.forkProcessing !== "disabled") {
  failures.push("config.js: fork processing must remain disabled");
}
if (config.automerge === true || preset.automerge === true) {
  failures.push("Renovate: global automerge must remain disabled");
}
if (preset.major?.dependencyDashboardApproval !== true) {
  failures.push("default.json: major updates must require dashboard approval");
}
if (
  !preset.dependencyDashboardLabels?.includes("dependencies") ||
  !preset.dependencyDashboardLabels?.includes("cybrense-maintainer")
) {
  failures.push("default.json: dependency dashboards must use Cybrense labels");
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
requireText(
  ".github/workflows/renovate.yml",
  "CYBRENSE_MAINTAINER_CLIENT_ID",
  "Client ID must come from GitHub Actions variables"
);
requireText(
  ".github/workflows/renovate.yml",
  "${{ github.workspace }}:/github-action/config-source:ro",
  "the shared preset must be mounted read-only for Renovate"
);
requireText(
  ".github/workflows/renovate.yml",
  "permission-pull-requests: write",
  "the short-lived token must be able to manage dependency pull requests"
);
requireText(
  ".github/workflows/renovate.yml",
  "permission-workflows: write",
  "the short-lived token must be able to update pinned GitHub Actions"
);
requireText(
  ".github/workflows/renovate.yml",
  "cybrense-maintainer[bot]@users.noreply.github.com",
  "bot commits must use the GitHub App identity"
);

const workflow = fs.readFileSync(
  path.join(root, ".github/workflows/renovate.yml"),
  "utf8"
);
if (/^\s+repositories:\s*$/m.test(workflow)) {
  failures.push(
    ".github/workflows/renovate.yml: token must cover every repository in the app installation"
  );
}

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
