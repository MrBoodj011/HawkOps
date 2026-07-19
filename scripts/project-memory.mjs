const maximumHistory = 20;
const maximumReviewedPulls = 10;
const maximumCommands = 12;
const maximumConventions = 12;
const botSuffix = "[bot]";

function encodeRepository(repository) {
  return repository.split("/").map(encodeURIComponent).join("/");
}

async function safeRequest(client, endpoint, fallback) {
  try {
    return await client.request(endpoint);
  } catch (error) {
    if ([403, 404, 409, 451].includes(error?.status)) {
      return fallback;
    }
    throw error;
  }
}

function decodeRepositoryFile(value) {
  if (
    value?.type !== "file" ||
    value?.encoding !== "base64" ||
    typeof value.content !== "string" ||
    value.content.length > 1_500_000
  ) {
    return "";
  }
  return Buffer.from(value.content, "base64").toString("utf8");
}

async function repositoryText(client, repository, filePath, ref) {
  const encodedPath = filePath
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  const value = await safeRequest(
    client,
    `/repos/${encodeRepository(repository)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
    null
  );
  return decodeRepositoryFile(value);
}

function parseJson(value) {
  try {
    return value ? JSON.parse(value) : {};
  } catch {
    return {};
  }
}

function commandEntries(prefix, scripts = {}) {
  return Object.keys(scripts)
    .filter(
      (name) =>
        name.length <= 80 &&
        /^(?:test|check|lint|typecheck|verify|ci)(?::[A-Za-z0-9_.-]+)*$/i.test(
          name
        )
    )
    .sort()
    .map((name) => `${prefix} ${name}`);
}

export function inferTestCommands({ composer = {}, packageJson = {} } = {}) {
  return [
    ...commandEntries("npm run", packageJson.scripts),
    ...commandEntries("composer", composer.scripts)
  ].slice(0, maximumCommands);
}

const conventionMatchers = [
  [/^\.editorconfig$/i, "EditorConfig formatting"],
  [/(^|\/)(?:eslint\.config\.|\.eslintrc)/i, "ESLint rules"],
  [/(^|\/)(?:prettier\.config\.|\.prettierrc)/i, "Prettier formatting"],
  [/(^|\/)tsconfig(?:\.[^/]+)?\.json$/i, "TypeScript compiler rules"],
  [/(^|\/)(?:phpstan|psalm)(?:\.|$)/i, "PHP static analysis"],
  [/(^|\/)(?:phpunit\.xml|phpunit\.xml\.dist)$/i, "PHPUnit testing"],
  [/(^|\/)(?:ruff\.toml|pyproject\.toml)$/i, "Python project rules"],
  [/(^|\/)(?:mypy\.ini|\.flake8)$/i, "Python static analysis"],
  [/(^|\/)(?:checkstyle|spotbugs|pmd)(?:\.|\/)/i, "JVM quality rules"],
  [
    /(^|\/)(?:Directory\.Build\.props|Directory\.Packages\.props|\.globalconfig)$/i,
    ".NET project rules"
  ],
  [/(^|\/)\.github\/CODEOWNERS$/i, "CODEOWNERS review routing"],
  [/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i, "Repository CI workflows"]
];

export function inferConventions(files = []) {
  const conventions = [];
  for (const [pattern, label] of conventionMatchers) {
    if (files.some((file) => pattern.test(String(file)))) {
      conventions.push(label);
    }
  }
  return [...new Set(conventions)].slice(0, maximumConventions);
}

export function parseCodeOwners(value = "") {
  const owners = new Set();
  for (const rawLine of String(value).split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    for (const token of line.split(/\s+/).slice(1)) {
      if (/^@[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?$/.test(token)) {
        owners.add(token);
      }
    }
  }
  return [...owners].slice(0, 10);
}

function latestReviews(reviews = []) {
  const latest = new Map();
  const values = Array.isArray(reviews) ? reviews : [];
  for (const review of [...values].sort((left, right) =>
    String(left.submitted_at || "").localeCompare(
      String(right.submitted_at || "")
    )
  )) {
    const login = String(review.user?.login || "");
    if (login && !login.endsWith(botSuffix)) {
      latest.set(login, review);
    }
  }
  return [...latest.values()];
}

export function inferAcceptedReviewers({
  mergedPulls = [],
  reviewsByPull = new Map()
} = {}) {
  const counts = new Map();
  for (const pull of mergedPulls) {
    for (const review of latestReviews(reviewsByPull.get(pull.number) || [])) {
      if (
        review.state === "APPROVED" &&
        review.user?.login !== pull.user?.login
      ) {
        counts.set(
          review.user.login,
          (counts.get(review.user.login) || 0) + 1
        );
      }
    }
  }
  return [...counts.entries()]
    .sort(
      ([leftLogin, leftCount], [rightLogin, rightCount]) =>
        rightCount - leftCount || leftLogin.localeCompare(rightLogin)
    )
    .slice(0, 5)
    .map(([login, approvals]) => ({ approvals, login }));
}

function acceptedChanges(mergedPulls) {
  return mergedPulls.slice(0, 8).map((pull) => ({
    labels: (pull.labels || [])
      .map((label) => String(label?.name || label))
      .filter(Boolean)
      .slice(0, 5),
    number: pull.number,
    title: String(pull.title || "").slice(0, 180)
  }));
}

export function buildProjectMemory({
  codeowners = "",
  composer = {},
  defaultBranch = "main",
  files = [],
  mergedPulls = [],
  packageJson = {},
  repository,
  reviewsByPull = new Map()
}) {
  const accepted = mergedPulls
    .filter(
      (pull) =>
        Number.isInteger(pull?.number) &&
        Boolean(pull.merged_at) &&
        typeof pull.title === "string"
    )
    .slice(0, maximumHistory);
  const reviewers = inferAcceptedReviewers({
    mergedPulls: accepted,
    reviewsByPull
  });
  const testCommands = inferTestCommands({ composer, packageJson });
  const conventions = inferConventions(files);
  const owners = parseCodeOwners(codeowners);
  const evidenceCount =
    accepted.length + reviewers.length + testCommands.length + conventions.length;

  return {
    acceptedChanges: acceptedChanges(accepted),
    codeOwners: owners,
    confidence:
      evidenceCount >= 12 ? "high" : evidenceCount >= 5 ? "medium" : "low",
    conventions,
    defaultBranch,
    mergedPullsAnalyzed: accepted.length,
    repository,
    reviewers,
    testCommands,
    version: 1
  };
}

export async function loadProjectMemory({
  client,
  defaultBranch = "main",
  repository
}) {
  const encoded = encodeRepository(repository);
  const [closedValue, treeValue, packageText, composerText, ...ownerFiles] =
    await Promise.all([
      safeRequest(
        client,
        `/repos/${encoded}/pulls?state=closed&sort=updated&direction=desc&per_page=${maximumHistory}`,
        []
      ),
      safeRequest(
        client,
        `/repos/${encoded}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`,
        { tree: [] }
      ),
      repositoryText(client, repository, "package.json", defaultBranch),
      repositoryText(client, repository, "composer.json", defaultBranch),
      repositoryText(client, repository, ".github/CODEOWNERS", defaultBranch),
      repositoryText(client, repository, "CODEOWNERS", defaultBranch),
      repositoryText(client, repository, "docs/CODEOWNERS", defaultBranch)
    ]);
  const mergedPulls = (Array.isArray(closedValue) ? closedValue : [])
    .filter((pull) => pull?.merged_at)
    .slice(0, maximumHistory);
  const reviewsByPull = new Map(
    await Promise.all(
      mergedPulls.slice(0, maximumReviewedPulls).map(async (pull) => [
        pull.number,
        await safeRequest(
          client,
          `/repos/${encoded}/pulls/${encodeURIComponent(pull.number)}/reviews?per_page=100`,
          []
        )
      ])
    )
  );

  return buildProjectMemory({
    codeowners: ownerFiles.find(Boolean) || "",
    composer: parseJson(composerText),
    defaultBranch,
    files: (Array.isArray(treeValue?.tree) ? treeValue.tree : [])
      .filter((entry) => entry?.type === "blob")
      .map((entry) => entry.path),
    mergedPulls,
    packageJson: parseJson(packageText),
    repository,
    reviewsByPull
  });
}

export function summarizeProjectMemory(memory = {}) {
  const accepted = (memory.acceptedChanges || [])
    .slice(0, 3)
    .map((pull) => `#${pull.number} ${pull.title}`)
    .join("; ");
  const reviewerText = (memory.reviewers || [])
    .map((reviewer) => `@${reviewer.login}`)
    .join(", ");
  return {
    accepted: accepted || "No accepted pull request pattern available",
    confidence: memory.confidence || "low",
    conventions: (memory.conventions || []).join(", ") || "None detected",
    history: `${Number(memory.mergedPullsAnalyzed || 0)} merged pull request(s)`,
    reviewers: reviewerText || (memory.codeOwners || []).join(", ") || "Repository owners",
    tests: (memory.testCommands || []).join(", ") || "Repository CI"
  };
}
