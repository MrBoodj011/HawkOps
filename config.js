const fs = require("node:fs");
const path = require("node:path");

const actionPreset = "/github-action/config-source/default.json";
const presetPath = fs.existsSync(actionPreset)
  ? actionPreset
  : path.join(__dirname, "default.json");
const { $schema, packageRules: presetRules = [], ...sharedPreset } = require(presetPath);
const runtimePolicyPath = path.join(
  path.dirname(presetPath),
  ".reports",
  "runtime-policy.json"
);
let runtimeRules = [];
if (fs.existsSync(runtimePolicyPath)) {
  const policy = JSON.parse(fs.readFileSync(runtimePolicyPath, "utf8"));
  if (policy.version !== 1 || !Array.isArray(policy.packageRules)) {
    throw new Error("Invalid Hawk runtime policy.");
  }
  runtimeRules = policy.packageRules.filter(
    (rule) =>
      rule?.enabled === false &&
      Array.isArray(rule.matchRepositories) &&
      rule.matchRepositories.length === 1 &&
      Array.isArray(rule.matchPackageNames) &&
      rule.matchPackageNames.length === 1
  );
}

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
  ...sharedPreset,
  packageRules: [...presetRules, ...runtimeRules]
};
