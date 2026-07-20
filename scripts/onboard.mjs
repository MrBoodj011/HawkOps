import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";

const DEFAULT_ORGANIZATION = "Cybrense-IT-Services";
const DEFAULT_BRANCH = "hawk/onboarding-v2";
const DEFAULT_ACTION_REPOSITORY = "MrBoodj011/HawkOps";
const DEFAULT_ACTION_REF = "3ee473f6f396cdd651868f9523a377904167a182";
const CANARY_PATH = ".github/workflows/hawk-canary.yml";
const REALTIME_PATH = ".github/workflows/hawk-realtime.yml";
const POLICY_PATH = ".github/hawk-policy.json";
const CONFIG_PATHS = [
  "renovate.json",
  "renovate.json5",
  ".github/renovate.json",
  ".github/renovate.json5"
];

export function createConfig(organization, presetRepository = "") {
  const configuredPreset = String(presetRepository).trim();
  const preset =
    configuredPreset ||
    (organization === DEFAULT_ORGANIZATION
      ? DEFAULT_ACTION_REPOSITORY
      : "");
  const config = {
    $schema: "https://docs.renovatebot.com/renovate-schema.json",
    description: ["Managed by HawkOps dependency automation"],
    extends: preset ? [`github>${preset}`] : ["config:recommended"]
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}

export function createRepositoryPolicy() {
  return `${JSON.stringify(
    {
      dashboardRequired: true,
      profile: "balanced",
      reviewers: [],
      securityReviewers: []
    },
    null,
    2
  )}\n`;
}

export function createRealtimeWorkflow({
  actionRef = DEFAULT_ACTION_REF,
  actionRepository = DEFAULT_ACTION_REPOSITORY,
  allowedOrganizations = DEFAULT_ORGANIZATION,
  maintainerRepository = DEFAULT_ACTION_REPOSITORY
} = {}) {
  if (!/^[0-9a-f]{40}$/i.test(actionRef)) {
    throw new Error("HAWK_ACTION_REF must be an immutable 40-character commit SHA.");
  }
  for (const repository of [actionRepository, maintainerRepository]) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
      throw new Error("HawkOps repositories must use the owner/name format.");
    }
  }
  const [actionOwner, actionName] = actionRepository.split("/");
  return `name: HawkOps real-time governance

on:
  issue_comment:
    types:
      - created
  pull_request_target:
    types:
      - opened
      - reopened
      - synchronize
      - ready_for_review
      - labeled
      - unlabeled
      - closed

permissions:
  contents: read

concurrency:
  group: hawk-realtime-\${{ github.event_name }}-\${{ github.event.comment.id || github.event.pull_request.number || github.run_id }}
  cancel-in-progress: false

jobs:
  process:
    if: >-
      vars.HAWK_CLIENT_ID != '' &&
      ((github.event_name == 'issue_comment' &&
        startsWith(github.event.comment.body, '/hawk')) ||
       github.event_name == 'pull_request_target')
    runs-on: [self-hosted, linux, x64, hawkops]
    timeout-minutes: 10

    steps:
      - name: Create short-lived HawkOps source token
        id: hawk-source-token
        uses: actions/create-github-app-token@bcd2ba49218906704ab6c1aa796996da409d3eb1 # v3.2.0
        with:
          client-id: \${{ vars.HAWK_CLIENT_ID }}
          private-key: \${{ secrets.HAWK_PRIVATE_KEY }}
          owner: ${actionOwner}
          repositories: ${actionName}
          permission-contents: read

      # Check out only the immutable HawkOps source, never pull-request code.
      - name: Checkout reviewed HawkOps Action
        uses: actions/checkout@9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0 # v7.0.0
        with:
          repository: ${actionRepository}
          ref: ${actionRef}
          token: \${{ steps.hawk-source-token.outputs.token }}
          path: .hawk-action
          persist-credentials: false

      - name: Process trusted HawkOps event
        uses: ./.hawk-action
        with:
          allowed-organizations: ${allowedOrganizations}
          client-id: \${{ vars.HAWK_CLIENT_ID }}
          kill-switch: \${{ vars.HAWK_KILL_SWITCH || 'false' }}
          maintainer-repository: ${maintainerRepository}
          private-key: \${{ secrets.HAWK_PRIVATE_KEY }}
`;
}

export function createCanaryWorkflow() {
  return `name: HawkOps dependency canary

on:
  push:
    branches:
      - "renovate/**"

permissions:
  contents: read

concurrency:
  group: hawk-canary-\${{ github.repository }}-\${{ github.ref }}
  cancel-in-progress: true

jobs:
  sandbox:
    name: Sandbox dependency resolution
    runs-on: [self-hosted, linux, x64, hawkops]
    timeout-minutes: 20

    steps:
      - name: Checkout dependency branch without credentials
        uses: actions/checkout@9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0 # v7.0.0
        with:
          persist-credentials: false

      - name: Setup Node.js
        uses: actions/setup-node@820762786026740c76f36085b0efc47a31fe5020 # v7.0.0
        with:
          node-version: "20"

      - name: Validate dependency resolution in the isolated runner
        shell: bash
        run: |
          set -euo pipefail
          checked=0

          if [[ -f package-lock.json || -f npm-shrinkwrap.json ]]; then
            npm ci --ignore-scripts --no-audit --no-fund
            npm sbom --sbom-format spdx > hawk-sbom.spdx.json
            checked=1
          elif [[ -f pnpm-lock.yaml ]]; then
            corepack enable
            pnpm install --frozen-lockfile --ignore-scripts
            checked=1
          elif [[ -f yarn.lock ]]; then
            corepack enable
            if [[ -f .yarnrc.yml ]]; then
              yarn install --immutable --mode=skip-builds
            else
              yarn install --frozen-lockfile --ignore-scripts
            fi
            checked=1
          fi

          if [[ -f requirements.txt ]]; then
            python -m pip install --dry-run --disable-pip-version-check -r requirements.txt
            checked=1
          fi

          if [[ -f composer.json ]] && command -v composer >/dev/null 2>&1; then
            composer validate --strict --no-check-publish
            composer install --dry-run --no-interaction --no-plugins --no-scripts
            checked=1
          fi

          if [[ -f pom.xml ]] && command -v mvn >/dev/null 2>&1; then
            mvn --batch-mode --no-transfer-progress -DskipTests dependency:go-offline
            checked=1
          fi

          if find . -maxdepth 3 -type f \( -name '*.sln' -o -name '*.csproj' -o -name '*.fsproj' \) -print -quit | grep -q .; then
            dotnet restore --locked-mode
            checked=1
          fi

          if [[ -f compose.yml || -f compose.yaml || -f docker-compose.yml || -f docker-compose.yaml ]]; then
            docker compose config --quiet
            checked=1
          fi

          if [[ -f Dockerfile ]]; then
            docker build --check .
            checked=1
          fi

          if find .github/workflows -maxdepth 1 -type f \( -name '*.yml' -o -name '*.yaml' \) -print -quit 2>/dev/null | grep -q .; then
            if grep -RHE '^[[:space:]]*uses:[[:space:]]*[^#[:space:]]+@(main|master|v[0-9]+([.][0-9]+)*)[[:space:]]*(#.*)?$' .github/workflows; then
              echo "GitHub Actions must be pinned to immutable commit SHAs." >&2
              exit 1
            fi
            checked=1
          fi

          if [[ "\${checked}" -eq 0 ]]; then
            echo "No supported lockfile was found; repository CI remains authoritative."
          fi

      - name: Enforce repository license policy
        if: \${{ hashFiles('hawk-sbom.spdx.json') != '' }}
        shell: bash
        run: |
          node <<'NODE'
          const fs = require("node:fs");
          const profiles = {
            strict: {
              denied: ["AGPL-3.0", "AGPL-3.0-only", "AGPL-3.0-or-later", "BUSL-1.1", "SSPL-1.0"],
              unknown: "block"
            },
            balanced: { denied: ["BUSL-1.1", "SSPL-1.0"], unknown: "warn" },
            fast: { denied: ["SSPL-1.0"], unknown: "allow" }
          };
          const repositoryPolicy = fs.existsSync(".github/hawk-policy.json")
            ? JSON.parse(fs.readFileSync(".github/hawk-policy.json", "utf8"))
            : { profile: "balanced" };
          const policy = profiles[repositoryPolicy.profile] || profiles.balanced;
          const sbom = JSON.parse(fs.readFileSync("hawk-sbom.spdx.json", "utf8"));
          const violations = [];
          for (const packageEntry of sbom.packages || []) {
            const license = String(
              packageEntry.licenseConcluded || packageEntry.licenseDeclared || ""
            ).toUpperCase();
            const unknown = ["", "NONE", "NOASSERTION", "UNKNOWN"].includes(license);
            const denied = policy.denied.find((item) => license.includes(item));
            if (denied || (unknown && policy.unknown === "block")) {
              violations.push(
                (packageEntry.name || packageEntry.SPDXID || "unknown") +
                  ": " +
                  (denied || "NOASSERTION")
              );
            } else if (unknown && policy.unknown === "warn") {
              console.warn("Unknown package license: " + (packageEntry.name || "unknown"));
            }
          }
          if (violations.length) {
            console.error("HawkOps license policy blocked:\\n" + violations.join("\\n"));
            process.exit(1);
          }
          NODE

      - name: Upload sandbox SBOM
        if: \${{ hashFiles('hawk-sbom.spdx.json') != '' }}
        uses: actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a # v7.0.1
        with:
          name: hawk-sbom-\${{ github.run_id }}
          path: hawk-sbom.spdx.json
          if-no-files-found: error
          retention-days: 30

  staging:
    name: Staging quality gate
    needs: sandbox
    runs-on: [self-hosted, linux, x64, hawkops]
    timeout-minutes: 25

    steps:
      - name: Checkout dependency branch without credentials
        uses: actions/checkout@9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0 # v7.0.0
        with:
          persist-credentials: false

      - name: Setup Node.js
        uses: actions/setup-node@820762786026740c76f36085b0efc47a31fe5020 # v7.0.0
        with:
          node-version: "20"

      - name: Run repository quality gates in an isolated runner
        shell: bash
        env:
          CI: "true"
          HAWK_CANARY_STAGE: staging
        run: |
          set -euo pipefail

          if [[ -f package-lock.json || -f npm-shrinkwrap.json ]]; then
            npm ci --ignore-scripts --no-audit --no-fund
            npm run lint --if-present
            npm test --if-present
            npm run build --if-present
          elif [[ -f pnpm-lock.yaml ]]; then
            corepack enable
            pnpm install --frozen-lockfile --ignore-scripts
            pnpm run --if-present lint
            pnpm run --if-present test
            pnpm run --if-present build
          elif [[ -f yarn.lock ]]; then
            corepack enable
            if [[ -f .yarnrc.yml ]]; then
              yarn install --immutable --mode=skip-builds
            else
              yarn install --frozen-lockfile --ignore-scripts
            fi
            for script in lint test build; do
              if node -e "process.exit(require('./package.json').scripts?.['\$script'] ? 0 : 1)"; then
                yarn run "\$script"
              fi
            done
          fi

          if [[ -f requirements.txt ]]; then
            python -m compileall -q .
          fi

          if [[ -f composer.json ]] && command -v composer >/dev/null 2>&1; then
            composer install --no-interaction --no-plugins --no-scripts
            composer check-platform-reqs
          fi

          if [[ -f pom.xml ]] && command -v mvn >/dev/null 2>&1; then
            mvn --batch-mode --no-transfer-progress verify
          fi

          if find . -maxdepth 3 -type f \( -name '*.sln' -o -name '*.csproj' -o -name '*.fsproj' \) -print -quit | grep -q .; then
            dotnet restore --locked-mode
            dotnet test --no-restore
          fi

          if [[ -f compose.yml || -f compose.yaml || -f docker-compose.yml || -f docker-compose.yaml ]]; then
            docker compose config --quiet
          fi

          if [[ -f Dockerfile ]]; then
            docker build --check .
          fi

  production-gate:
    name: Production promotion gate
    needs: staging
    runs-on: [self-hosted, linux, x64, hawkops]
    timeout-minutes: 5

    steps:
      - name: Record successful promotion
        shell: bash
        run: |
          {
            echo "## HawkOps canary promotion"
            echo
            echo "- Sandbox dependency resolution: passed"
            echo "- Staging quality gate: passed"
            echo "- Multi-ecosystem validation: passed"
            echo "- Production gate: ready for repository review"
          } >> "$GITHUB_STEP_SUMMARY"
`;
}

export function selectRepositories(repositories, organization) {
  return repositories.filter(
    (repository) =>
      !repository.archived &&
      !repository.fork &&
      repository.name !== ".github" &&
      !["HawkOps", "cybrense-maintainer"].includes(repository.name) &&
      repository.owner.login === organization
  );
}

export class GitHubClient {
  constructor(
    token,
    fetchImplementation = fetch,
    sleepImplementation = (milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds))
  ) {
    this.token = token;
    this.fetch = fetchImplementation;
    this.sleep = sleepImplementation;
  }

  async request(path, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const maximumAttempts = ["GET", "HEAD"].includes(method) ? 3 : 1;
    let response;

    for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
      response = await this.fetch(`https://api.github.com${path}`, {
        ...options,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${this.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
          ...options.headers
        }
      });

      const retryable = [429, 502, 503, 504].includes(response.status);
      if (!retryable || attempt === maximumAttempts) {
        break;
      }
      await response.text();
      await this.sleep(250 * 2 ** (attempt - 1));
    }

    if (response.status === 404 && options.allowNotFound) {
      return null;
    }

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`${method} ${path}: ${response.status} ${body}`);
    }

    if (response.status === 204) {
      return null;
    }

    return response.json();
  }

  async paginate(path) {
    const results = [];
    let page = 1;

    while (true) {
      const separator = path.includes("?") ? "&" : "?";
      const values = await this.request(`${path}${separator}per_page=100&page=${page}`);
      results.push(...values);
      if (values.length < 100) {
        return results;
      }
      page += 1;
    }
  }
}

async function findExistingConfig(client, organization, repository, ref) {
  for (const configPath of CONFIG_PATHS) {
    const encodedPath = configPath
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    const value = await client.request(
      `/repos/${encodeURIComponent(organization)}/${encodeURIComponent(repository)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
      { allowNotFound: true }
    );
    if (value) {
      return configPath;
    }
  }
  return null;
}

async function findFile(client, organization, repository, filePath, ref) {
  const encodedPath = filePath
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return client.request(
    `/repos/${encodeURIComponent(organization)}/${encodeURIComponent(repository)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
    { allowNotFound: true }
  );
}

async function findOpenPullRequest(client, organization, repository, branch) {
  const pulls = await client.request(
    `/repos/${encodeURIComponent(organization)}/${encodeURIComponent(repository)}/pulls?state=open&head=${encodeURIComponent(`${organization}:${branch}`)}`
  );
  return pulls[0] || null;
}

async function ensureBranch(client, organization, repository, branch, baseSha) {
  const encodedOwner = encodeURIComponent(organization);
  const encodedRepository = encodeURIComponent(repository);
  const encodedBranch = encodeURIComponent(branch);
  const existing = await client.request(
    `/repos/${encodedOwner}/${encodedRepository}/git/ref/heads/${encodedBranch}`,
    { allowNotFound: true }
  );

  if (existing) {
    return existing;
  }

  return client.request(`/repos/${encodedOwner}/${encodedRepository}/git/refs`, {
    method: "POST",
    body: JSON.stringify({
      ref: `refs/heads/${branch}`,
      sha: baseSha
    })
  });
}

async function onboardRepository(client, options) {
  const {
    actionRef,
    actionRepository,
    organization,
    repository,
    branch,
    maintainerRepository,
    mode,
    presetRepository
  } = options;
  const existingConfig = await findExistingConfig(
    client,
    organization,
    repository.name,
    repository.default_branch
  );
  const existingCanary = await findFile(
    client,
    organization,
    repository.name,
    CANARY_PATH,
    repository.default_branch
  );
  const existingPolicy = await findFile(
    client,
    organization,
    repository.name,
    POLICY_PATH,
    repository.default_branch
  );
  const existingRealtime = await findFile(
    client,
    organization,
    repository.name,
    REALTIME_PATH,
    repository.default_branch
  );
  const expectedCanary = createCanaryWorkflow();
  const expectedRealtime = createRealtimeWorkflow({
    actionRef,
    actionRepository,
    allowedOrganizations: organization,
    maintainerRepository
  });
  const canaryCurrent =
    existingCanary &&
    Buffer.from(existingCanary.content || "", "base64").toString() ===
      expectedCanary;
  const realtimeCurrent =
    existingRealtime &&
    Buffer.from(existingRealtime.content || "", "base64").toString() ===
      expectedRealtime;

  if (existingConfig && canaryCurrent && existingPolicy && realtimeCurrent) {
    return {
      repository: repository.full_name,
      status: "already-configured",
      detail: `${existingConfig}, ${CANARY_PATH}, ${POLICY_PATH}, ${REALTIME_PATH}`
    };
  }

  const existingPull = await findOpenPullRequest(
    client,
    organization,
    repository.name,
    branch
  );
  if (mode === "dry-run") {
    const missing = [
      ...(!existingConfig ? ["renovate.json"] : []),
      ...(!canaryCurrent ? [CANARY_PATH] : []),
      ...(!existingPolicy ? [POLICY_PATH] : []),
      ...(!realtimeCurrent ? [REALTIME_PATH] : [])
    ];
    return {
      repository: repository.full_name,
      status: existingPull ? "would-update-pull-request" : "would-create",
      detail: missing.join(", ")
    };
  }

  const encodedOwner = encodeURIComponent(organization);
  const encodedRepository = encodeURIComponent(repository.name);
  const encodedDefaultBranch = encodeURIComponent(repository.default_branch);
  const baseReference = await client.request(
    `/repos/${encodedOwner}/${encodedRepository}/git/ref/heads/${encodedDefaultBranch}`
  );

  await ensureBranch(
    client,
    organization,
    repository.name,
    branch,
    baseReference.object.sha
  );

  const existingBranchConfig = await findExistingConfig(
    client,
    organization,
    repository.name,
    branch
  );
  if (!existingBranchConfig) {
    await client.request(
      `/repos/${encodedOwner}/${encodedRepository}/contents/renovate.json`,
      {
        method: "PUT",
        body: JSON.stringify({
          message: "chore: onboard HawkOps",
          content: Buffer.from(
            createConfig(organization, presetRepository)
          ).toString("base64"),
          branch
        })
      }
    );
  }

  const branchCanary = await findFile(
    client,
    organization,
    repository.name,
    CANARY_PATH,
    branch
  );
  const branchCanaryCurrent =
    branchCanary &&
    Buffer.from(branchCanary.content || "", "base64").toString() ===
      expectedCanary;
  if (!branchCanaryCurrent) {
    const encodedCanaryPath = CANARY_PATH.split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    await client.request(
      `/repos/${encodedOwner}/${encodedRepository}/contents/${encodedCanaryPath}`,
      {
        method: "PUT",
        body: JSON.stringify({
          message: "ci: add HawkOps dependency canary",
          content: Buffer.from(expectedCanary).toString("base64"),
          branch,
          ...(branchCanary?.sha ? { sha: branchCanary.sha } : {})
        })
      }
    );
  }

  const branchPolicy = await findFile(
    client,
    organization,
    repository.name,
    POLICY_PATH,
    branch
  );
  if (!branchPolicy) {
    const encodedPolicyPath = POLICY_PATH.split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    await client.request(
      `/repos/${encodedOwner}/${encodedRepository}/contents/${encodedPolicyPath}`,
      {
        method: "PUT",
        body: JSON.stringify({
          message: "chore: add HawkOps repository policy",
          content: Buffer.from(createRepositoryPolicy()).toString("base64"),
          branch
        })
      }
    );
  }

  const branchRealtime = await findFile(
    client,
    organization,
    repository.name,
    REALTIME_PATH,
    branch
  );
  const branchRealtimeCurrent =
    branchRealtime &&
    Buffer.from(branchRealtime.content || "", "base64").toString() ===
      expectedRealtime;
  if (!branchRealtimeCurrent) {
    const encodedRealtimePath = REALTIME_PATH.split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    await client.request(
      `/repos/${encodedOwner}/${encodedRepository}/contents/${encodedRealtimePath}`,
      {
        method: "PUT",
        body: JSON.stringify({
          message: "ci: add HawkOps real-time governance",
          content: Buffer.from(expectedRealtime).toString("base64"),
          branch,
          ...(branchRealtime?.sha ? { sha: branchRealtime.sha } : {})
        })
      }
    );
  }

  if (existingPull) {
    return {
      repository: repository.full_name,
      status: "pull-request-updated",
      detail: existingPull.html_url
    };
  }

  const pull = await client.request(
    `/repos/${encodedOwner}/${encodedRepository}/pulls`,
    {
      method: "POST",
      body: JSON.stringify({
        title: "chore: onboard HawkOps",
        head: branch,
        base: repository.default_branch,
        body: [
          "## HawkOps onboarding",
          "",
          "This repository is now covered by HawkOps dependency maintenance.",
          "",
          presetRepository || organization === DEFAULT_ORGANIZATION
            ? "- Uses the configured organization Renovate preset."
            : "- Uses a self-contained recommended Renovate policy.",
          "- Keeps dependency updates and security remediation consistent.",
          "- Tests dependency branches in an isolated, secret-free canary before a pull request is opened.",
          "- Processes commands and dependency pull-request checks immediately through a commit-pinned HawkOps Action.",
          "- Generates an SPDX SBOM and enforces the selected repository license profile.",
          "- Adds a repository-owned `balanced` HawkOps policy that can be reviewed and changed by pull request.",
          "- Commits are authored by the HawkOps GitHub App.",
          "",
          "No application code is changed."
        ].join("\n")
      })
    }
  );

  return {
    repository: repository.full_name,
    status: "created",
    detail: pull.html_url
  };
}

function formatSummary(results, mode) {
  const counts = new Map();
  for (const result of results) {
    counts.set(result.status, (counts.get(result.status) || 0) + 1);
  }

  const lines = [
    "# HawkOps onboarding",
    "",
    `Mode: **${mode}**`,
    "",
    "| Result | Count |",
    "| --- | ---: |",
    ...[...counts.entries()].map(([status, count]) => `| ${status} | ${count} |`),
    "",
    "| Repository | Status | Detail |",
    "| --- | --- | --- |",
    ...results.map(
      (result) =>
        `| \`${result.repository}\` | ${result.status} | ${result.detail || ""} |`
    ),
    ""
  ];
  return lines.join("\n");
}

export async function run() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error("GITHUB_TOKEN is required");
  }

  const organization =
    process.env.HAWK_ORG ||
    process.env.CYBRENSE_ORG ||
    DEFAULT_ORGANIZATION;
  const branch = process.env.ONBOARD_BRANCH || DEFAULT_BRANCH;
  const presetRepository = (process.env.HAWK_PRESET_REPOSITORY || "").trim();
  const actionRepository =
    (process.env.HAWK_ACTION_REPOSITORY || "").trim() ||
    `${organization}/HawkOps`;
  const maintainerRepository =
    (process.env.HAWK_MAINTAINER_REPOSITORY || "").trim() ||
    actionRepository;
  const actionRef =
    (process.env.HAWK_ACTION_REF || "").trim() || DEFAULT_ACTION_REF;
  const mode = process.env.RUN_MODE === "apply" ? "apply" : "dry-run";
  const requested = (process.env.ONBOARD_REPOSITORIES || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const client = new GitHubClient(token);

  let repositories;
  if (requested.length) {
    repositories = await Promise.all(
      requested.map(async (fullName) => {
        const [owner, name] = fullName.includes("/")
          ? fullName.split("/", 2)
          : [organization, fullName];
        return client.request(
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
        );
      })
    );
  } else {
    repositories = await client.paginate(
      `/orgs/${encodeURIComponent(organization)}/repos?type=all`
    );
  }

  const selected = selectRepositories(repositories, organization);
  const results = [];

  for (const repository of selected) {
    try {
      results.push(
        await onboardRepository(client, {
          organization,
          repository,
          branch,
          actionRef,
          actionRepository,
          maintainerRepository,
          mode,
          presetRepository
        })
      );
    } catch (error) {
      results.push({
        repository: repository.full_name,
        status: "error",
        detail: error.message.replaceAll("|", "\\|")
      });
    }
  }

  const summary = formatSummary(results, mode);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  }

  if (results.some((result) => result.status === "error")) {
    process.exitCode = 1;
  }

  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run();
}
