const fs = require("node:fs");
const path = require("node:path");

const sourceCandidates = [
  process.env.HAWK_CONFIG_SOURCE,
  "/github-action/config-source",
  __dirname
].filter(Boolean);
const sourceRoot = sourceCandidates.find(
  (candidate) =>
    path.isAbsolute(candidate) &&
    fs.existsSync(path.join(candidate, "default.json")) &&
    fs.existsSync(
      path.join(candidate, "scripts", "runtime-policy-schema.cjs")
    )
);
if (!sourceRoot) {
  throw new Error("Unable to locate the HawkOps configuration source.");
}

const { isSafeRuntimeRule } = require(
  path.join(sourceRoot, "scripts", "runtime-policy-schema.cjs")
);
const presetPath = path.join(sourceRoot, "default.json");
const { $schema, packageRules: presetRules = [], ...sharedPreset } = require(presetPath);
const runtimePolicyPath = path.join(
  sourceRoot,
  ".reports",
  "runtime-policy.json"
);
let runtimeRules = [];
if (fs.existsSync(runtimePolicyPath)) {
  const policy = JSON.parse(fs.readFileSync(runtimePolicyPath, "utf8"));
  if (![1, 2].includes(policy.version) || !Array.isArray(policy.packageRules)) {
    throw new Error("Invalid HawkOps runtime policy.");
  }
  if (policy.version === 1) {
    runtimeRules = policy.packageRules.filter(
      (rule) =>
        rule?.enabled === false &&
        Array.isArray(rule.matchRepositories) &&
        rule.matchRepositories.length === 1 &&
        Array.isArray(rule.matchPackageNames) &&
        rule.matchPackageNames.length === 1
    );
    if (runtimeRules.length !== policy.packageRules.length) {
      throw new Error("Unsafe legacy HawkOps runtime policy rule.");
    }
  } else {
    runtimeRules = policy.packageRules.filter(isSafeRuntimeRule);
    if (runtimeRules.length !== policy.packageRules.length) {
      throw new Error("Unsafe HawkOps runtime policy rule.");
    }
  }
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
          "!MrBoodj011/HawkOps",
          `!${organization}/cybrense-maintainer`
        ]
      }),
  onboardingConfig: {
    extends: ["config:recommended"]
  },
  ...sharedPreset,
  packageRules: [...presetRules, ...runtimeRules]
};
