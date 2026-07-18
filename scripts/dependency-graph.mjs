const ecosystemDefinitions = [
  {
    id: "npm",
    label: "npm / Node.js",
    matches: (file) =>
      /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/i.test(
        file
      ),
    tests: [
      "Validate the lockfile with scripts disabled",
      "Run repository lint, test, and build scripts",
      "Generate an SPDX SBOM when npm supports it"
    ]
  },
  {
    id: "composer",
    label: "Composer / PHP",
    matches: (file) => /(^|\/)composer\.(json|lock)$/i.test(file),
    tests: [
      "Run Composer validation",
      "Install with plugins and scripts disabled",
      "Run the repository PHP test suite"
    ]
  },
  {
    id: "docker",
    label: "Docker",
    matches: (file) =>
      /(^|\/)(Dockerfile(?:\.[^/]+)?|docker-compose(?:\.[^/]+)?\.ya?ml|compose(?:\.[^/]+)?\.ya?ml)$/i.test(
        file
      ),
    tests: [
      "Validate Compose configuration",
      "Run Docker build checks without publishing images"
    ]
  },
  {
    id: "github-actions",
    label: "GitHub Actions",
    matches: (file) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(file),
    tests: [
      "Validate workflow YAML",
      "Require immutable action commit pinning"
    ]
  },
  {
    id: "python",
    label: "Python",
    matches: (file) =>
      /(^|\/)(requirements(?:[-.][^/]*)?\.txt|pyproject\.toml|poetry\.lock|Pipfile(?:\.lock)?|uv\.lock)$/i.test(
        file
      ),
    tests: [
      "Validate Python dependency metadata",
      "Resolve dependencies in dry-run mode",
      "Run the repository Python test suite"
    ]
  },
  {
    id: "maven",
    label: "Maven / Java",
    matches: (file) => /(^|\/)pom\.xml$/i.test(file),
    tests: [
      "Resolve Maven dependencies",
      "Run Maven verification with batch mode enabled"
    ]
  },
  {
    id: "nuget",
    label: "NuGet / .NET",
    matches: (file) =>
      /(^|\/)([^/]+\.(?:csproj|fsproj|vbproj|sln)|packages\.lock\.json|Directory\.Packages\.props)$/i.test(
        file
      ),
    tests: [
      "Restore NuGet dependencies in locked mode",
      "Run the repository .NET test suite"
    ]
  }
];

function fileName(file) {
  return String(typeof file === "string" ? file : file?.filename || "")
    .replaceAll("\\", "/")
    .replace(/^\.?\//, "");
}

export function detectEcosystems(files = []) {
  const normalizedFiles = files.map(fileName).filter(Boolean);
  return ecosystemDefinitions
    .filter((definition) =>
      normalizedFiles.some((file) => definition.matches(file))
    )
    .map((definition) => ({
      files: normalizedFiles.filter((file) => definition.matches(file)),
      id: definition.id,
      label: definition.label,
      tests: definition.tests
    }));
}

export function buildTestPlan(files = []) {
  const ecosystems = detectEcosystems(files);
  return {
    ecosystems,
    supported: ecosystems.length > 0,
    tests: ecosystems.flatMap((ecosystem) =>
      ecosystem.tests.map((test) => ({
        ecosystem: ecosystem.id,
        test
      }))
    )
  };
}

function packageId(packageEntry) {
  return packageEntry?.SPDXID || packageEntry?.spdxId || "";
}

function dependencyRelationship(relationship) {
  const type = String(relationship?.relationshipType || "").toUpperCase();
  const source =
    relationship?.spdxElementId || relationship?.sourceSpdxElementId || "";
  const target =
    relationship?.relatedSpdxElement ||
    relationship?.targetSpdxElementId ||
    "";
  if (type === "DEPENDS_ON") {
    return { source, target };
  }
  if (type === "DEPENDENCY_OF") {
    return { source: target, target: source };
  }
  return null;
}

export function summarizeSpdxGraph(sbom = {}) {
  const packages = Array.isArray(sbom.packages) ? sbom.packages : [];
  const ids = new Set(packages.map(packageId).filter(Boolean));
  const adjacency = new Map();
  for (const relationship of sbom.relationships || []) {
    const dependency = dependencyRelationship(relationship);
    if (
      !dependency ||
      !ids.has(dependency.source) ||
      !ids.has(dependency.target)
    ) {
      continue;
    }
    const targets = adjacency.get(dependency.source) || new Set();
    targets.add(dependency.target);
    adjacency.set(dependency.source, targets);
  }

  const described = new Set(
    [
      ...(sbom.documentDescribes || []),
      ...(sbom.creationInfo?.documentDescribes || [])
    ].filter((id) => ids.has(id))
  );
  const incoming = new Map([...ids].map((id) => [id, 0]));
  for (const targets of adjacency.values()) {
    for (const target of targets) {
      incoming.set(target, (incoming.get(target) || 0) + 1);
    }
  }
  const roots = described.size
    ? described
    : new Set([...ids].filter((id) => (incoming.get(id) || 0) === 0));
  const direct = new Set();
  for (const root of roots) {
    for (const dependency of adjacency.get(root) || []) {
      direct.add(dependency);
    }
  }

  const reachable = new Set();
  const queue = [...direct];
  while (queue.length) {
    const current = queue.shift();
    if (reachable.has(current) || roots.has(current)) {
      continue;
    }
    reachable.add(current);
    for (const dependency of adjacency.get(current) || []) {
      queue.push(dependency);
    }
  }
  const transitive = new Set(
    [...reachable].filter((id) => !direct.has(id))
  );
  const dependencyIds = new Set([...ids].filter((id) => !roots.has(id)));
  const unknown = new Set(
    [...dependencyIds].filter(
      (id) => !direct.has(id) && !transitive.has(id)
    )
  );
  const packageById = new Map(packages.map((entry) => [packageId(entry), entry]));
  const names = (values) =>
    [...values]
      .map((id) => packageById.get(id)?.name || id)
      .sort((left, right) => left.localeCompare(right));

  return {
    direct: names(direct),
    edges: [...adjacency.values()].reduce(
      (total, targets) => total + targets.size,
      0
    ),
    roots: names(roots),
    total: dependencyIds.size,
    transitive: names(transitive),
    unknown: names(unknown)
  };
}

export function ecosystemSummary(ecosystems = []) {
  return ecosystems.length
    ? ecosystems.map((ecosystem) => ecosystem.label).join(", ")
    : "No supported dependency ecosystem detected";
}
