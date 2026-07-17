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
const organization =
  process.env.HAWK_ORG ||
  process.env.CYBRENSE_ORG ||
  "Cybrense-IT-Services";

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
          `${organization}/*`,
          `!${organization}/.github`,
          `!${organization}/Hawk`,
          `!${organization}/cybrense-maintainer`
        ]
      }),
  onboardingConfig: {
    extends: ["config:recommended"]
  },
  ...sharedPreset
};
