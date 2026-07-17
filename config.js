const fs = require("node:fs");
const path = require("node:path");

const actionPreset = "/github-action/config-source/default.json";
const presetPath = fs.existsSync(actionPreset)
  ? actionPreset
  : path.join(__dirname, "default.json");
const { $schema, ...sharedPreset } = require(presetPath);

const repositories = (process.env.RENOVATE_REPOSITORIES || "")
  .split(",")
  .map((repository) => repository.trim())
  .filter(Boolean);

module.exports = {
  platform: "github",
  endpoint: "https://api.github.com/",
  onboarding: false,
  requireConfig: "optional",
  forkProcessing: "disabled",
  ...(repositories.length
    ? {
        autodiscover: false,
        repositories
      }
    : {
        autodiscover: true,
        autodiscoverFilter: [
          "Cybrense-IT-Services/*",
          "!Cybrense-IT-Services/.github",
          "!Cybrense-IT-Services/Hawk",
          "!Cybrense-IT-Services/cybrense-maintainer"
        ]
      }),
  onboardingConfig: {
    extends: ["config:recommended"]
  },
  ...sharedPreset
};
