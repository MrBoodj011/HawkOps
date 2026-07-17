import { spawnSync } from "node:child_process";

const token = process.env.RENOVATE_TOKEN;

if (!token) {
  console.error("RENOVATE_TOKEN is required for a read-only dry run.");
  process.exit(1);
}

const result = spawnSync(
  "docker",
  [
    "run",
    "--rm",
    "-e",
    "LOG_LEVEL=info",
    "-e",
    "RENOVATE_DRY_RUN=full",
    "-e",
    `RENOVATE_TOKEN=${token}`,
    "-e",
    "RENOVATE_CONFIG_FILE=/workspace/config.js",
    "-v",
    `${process.cwd()}:/workspace:ro`,
    "ghcr.io/renovatebot/renovate:43.265.5"
  ],
  {
    cwd: process.cwd(),
    stdio: "inherit",
    shell: process.platform === "win32"
  }
);

process.exit(result.status ?? 1);

