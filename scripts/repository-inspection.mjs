import {
  buildTestPlan,
  ecosystemSummary,
  summarizeSpdxGraph
} from "./dependency-graph.mjs";

export function buildDoctorReport({
  branchProtection = null,
  ecosystems = [],
  files = [],
  permissions = {},
  repository,
  security = {},
  automationActive = true,
  workflows = []
}) {
  const requiredPermissions = {
    checks: "write",
    contents: "write",
    issues: "write",
    pull_requests: "write",
    vulnerability_alerts: "read"
  };
  const permissionFindings = Object.entries(requiredPermissions)
    .filter(([name, level]) => permissions[name] !== level)
    .map(
      ([name, level]) =>
        `\`${name}\`: expected ${level}, received ${permissions[name] || "none"}`
    );
  const workflowNames = new Set(workflows.map((workflow) => workflow.name));
  const workflowFindings = [
    ["Hawk dependency canary", "dependency canary"],
    ["CodeQL", "CodeQL"]
  ]
    .filter(([name]) => !workflowNames.has(name))
    .map(([, label]) => `${label} workflow is not visible`);
  const findings = [
    ...permissionFindings,
    ...workflowFindings,
    ...(!branchProtection ? ["Default branch protection is not visible"] : []),
    ...(!automationActive ? ["The GitHub event workflow is not active"] : []),
    ...(security.secretScanning === false ? ["Secret scanning is disabled"] : []),
    ...(security.dependabot === false ? ["Dependabot alerts are disabled"] : [])
  ];
  const detected =
    ecosystems.length > 0 ? ecosystems : buildTestPlan(files).ecosystems;
  return [
    `## Hawk doctor: \`${repository}\``,
    "",
    `**Status:** ${findings.length ? "[REVIEW] Attention required" : "[SAFE] Healthy"}`,
    "",
    `- Ecosystems: ${ecosystemSummary(detected)}`,
    `- GitHub event workflow: ${automationActive ? "active" : "inactive"}`,
    `- Branch protection: ${branchProtection ? "visible" : "missing or unavailable"}`,
    `- Secret scanning: ${security.secretScanning === false ? "disabled" : "enabled or unavailable on the current plan"}`,
    `- Dependabot alerts: ${security.dependabot === false ? "disabled" : "enabled or unavailable on the current plan"}`,
    "",
    findings.length
      ? findings.map((finding) => `- ${finding}`).join("\n")
      : "No installation or repository configuration issue was detected.",
    "",
    "_Hawk reports only settings visible to the GitHub App installation._"
  ].join("\n");
}

export function buildPreviewReport({
  packageName,
  pulls = [],
  reputation = null,
  sbom = {}
}) {
  const normalized = packageName.toLowerCase();
  const packages = (sbom.packages || []).filter((entry) =>
    String(entry.name || "").toLowerCase().includes(normalized)
  );
  const matchingPulls = pulls.filter((pull) =>
    `${pull.title || ""}\n${pull.body || ""}`.toLowerCase().includes(normalized)
  );
  const graph = summarizeSpdxGraph(sbom);
  return [
    `## Hawk dry-run preview: \`${packageName}\``,
    "",
    "**No branch or pull request was created.**",
    "",
    `- Package found in SBOM: **${packages.length ? "yes" : "no"}**`,
    `- Existing matching update PRs: **${matchingPulls.length}**`,
    `- Dependency graph: **${graph.direct.length} direct / ${graph.transitive.length} transitive**`,
    ...(reputation?.available
      ? [
          `- Registry reputation: **${reputation.level} (${reputation.score}/100)**`,
          `- Latest release: **${reputation.latest || "unknown"}**`
        ]
      : ["- Registry reputation: unavailable"]),
    "",
    matchingPulls.length
      ? matchingPulls
          .map(
            (pull) =>
              `- [#${pull.number} ${pull.title}](${pull.html_url || "#"})`
          )
          .join("\n")
      : "Hawk will let Renovate calculate the exact version change during an apply run.",
    "",
    "Use `/hawk apply` to create approved dependency branches after reviewing this preview."
  ].join("\n");
}
