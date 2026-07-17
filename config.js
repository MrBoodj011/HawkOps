const { $schema, ...sharedPreset } = require("./default.json");

const repositories = (process.env.RENOVATE_REPOSITORIES || "Cybrense-IT-Services/CBS_Mail")
  .split(",")
  .map((repository) => repository.trim())
  .filter(Boolean);

module.exports = {
  platform: "github",
  endpoint: "https://api.github.com/",
  repositories,
  onboarding: false,
  requireConfig: "optional",
  onboardingConfig: {
    extends: ["config:recommended"]
  },
  ...sharedPreset
};

