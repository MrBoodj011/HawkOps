import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function evaluateReleaseReadiness({
  changelog,
  lock,
  manifest,
  releaseTag
}) {
  const findings = [];
  const version = String(manifest?.version || "");
  if (!semverPattern.test(version)) {
    findings.push("package.json version is not valid semantic versioning");
  }
  if (lock?.version !== version || lock?.packages?.[""]?.version !== version) {
    findings.push("package-lock.json version does not match package.json");
  }
  if (
    !new RegExp(
      `^## (?:\\[)?${version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\]\\([^\\n]+\\)|\\])?(?:\\s|$)`,
      "m"
    ).test(changelog)
  ) {
    findings.push(`CHANGELOG.md has no release heading for ${version}`);
  }
  if (releaseTag && releaseTag !== `v${version}`) {
    findings.push(`release tag ${releaseTag} does not match v${version}`);
  }
  return {
    checks: {
      changelog: !findings.some((entry) => entry.startsWith("CHANGELOG")),
      lockfile: !findings.some((entry) => entry.startsWith("package-lock")),
      semanticVersion: semverPattern.test(version),
      tag: !findings.some((entry) => entry.startsWith("release tag"))
    },
    findings,
    releaseTag: releaseTag || null,
    schemaVersion: 1,
    verdict: findings.length ? "Blocked" : "Safe",
    version
  };
}

export function renderReleaseReadiness(report) {
  return [
    "# HawkOps release readiness",
    "",
    `Verdict: **${report.verdict}**`,
    `Version: \`${report.version}\``,
    `Tag: \`${report.releaseTag || "not supplied"}\``,
    "",
    "| Control | Result |",
    "| --- | --- |",
    ...Object.entries(report.checks).map(
      ([name, passed]) => `| ${name} | ${passed ? "pass" : "fail"} |`
    ),
    "",
    report.findings.length
      ? `Blocking findings:\n${report.findings.map((entry) => `- ${entry}`).join("\n")}`
      : "No release-integrity mismatch detected."
  ].join("\n");
}

async function main() {
  const [manifest, lock, changelog] = await Promise.all([
    fs.readFile("package.json", "utf8").then(JSON.parse),
    fs.readFile("package-lock.json", "utf8").then(JSON.parse),
    fs.readFile("CHANGELOG.md", "utf8")
  ]);
  const report = evaluateReleaseReadiness({
    changelog,
    lock,
    manifest,
    releaseTag:
      process.env.HAWK_RELEASE_TAG ||
      (process.env.GITHUB_REF_TYPE === "tag"
        ? process.env.GITHUB_REF_NAME
        : "")
  });
  const directory = path.resolve("reports", "release-readiness");
  await fs.mkdir(directory, { recursive: true });
  const markdown = renderReleaseReadiness(report);
  await Promise.all([
    fs.writeFile(
      path.join(directory, "release-readiness.json"),
      `${JSON.stringify(report, null, 2)}\n`
    ),
    fs.writeFile(
      path.join(directory, "release-readiness.md"),
      `${markdown}\n`
    )
  ]);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }
  console.log(`Release readiness: ${report.verdict} (${report.version}).`);
  if (report.verdict !== "Safe") {
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
