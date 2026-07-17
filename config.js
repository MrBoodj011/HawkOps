const { $schema, ...sharedPreset } = require("./default.json");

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
          "!Cybrense-IT-Services/cybrense-maintainer"
        ]
      }),
  onboardingConfig: {
    extends: ["config:recommended"]
  },
  ...sharedPreset
};
