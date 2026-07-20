import crypto from "node:crypto";

function boundedScore(value) {
  return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
}

function tenantKey(masterKey, tenant) {
  if (!masterKey || !tenant) {
    throw new Error("A master key and tenant identifier are required.");
  }
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      Buffer.isBuffer(masterKey)
        ? masterKey
        : crypto.createHash("sha256").update(String(masterKey)).digest(),
      Buffer.from("cybrense-hawk-tenant-v1"),
      Buffer.from(String(tenant)),
      32
    )
  );
}

export class TenantVault {
  constructor(masterKey) {
    this.masterKey = masterKey;
  }

  encrypt(tenant, value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(
      "aes-256-gcm",
      tenantKey(this.masterKey, tenant),
      iv,
      { authTagLength: 16 }
    );
    cipher.setAAD(Buffer.from(`hawk-tenant:${tenant}:v1`));
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(value)),
      cipher.final()
    ]);
    return {
      algorithm: "A256GCM",
      ciphertext: ciphertext.toString("base64"),
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      tenant,
      version: 1
    };
  }

  decrypt(tenant, envelope) {
    if (envelope?.tenant !== tenant || envelope?.version !== 1) {
      throw new Error("Cross-tenant decryption is forbidden.");
    }
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      tenantKey(this.masterKey, tenant),
      Buffer.from(envelope.iv, "base64"),
      { authTagLength: 16 }
    );
    decipher.setAAD(Buffer.from(`hawk-tenant:${tenant}:v1`));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    return JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, "base64")),
        decipher.final()
      ]).toString("utf8")
    );
  }
}

function editDistance(left = "", right = "") {
  const previous = Array.from(
    { length: right.length + 1 },
    (_, index) => index
  );
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] +
          (left[row - 1] === right[column - 1] ? 0 : 1)
      );
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous.at(-1);
}

function normalizedPackage(value = "") {
  return String(value).toLowerCase().replace(/[-_.]/g, "");
}

export function assessPackageThreats({
  knownPackages = [],
  metadata = {},
  now = Date.now(),
  packageName,
  previousMetadata = {}
}) {
  const findings = [];
  const normalized = normalizedPackage(packageName);
  const lookalike = knownPackages
    .filter((candidate) => candidate !== packageName)
    .map((candidate) => ({
      distance: editDistance(normalized, normalizedPackage(candidate)),
      packageName: candidate
    }))
    .sort((left, right) => left.distance - right.distance)[0];
  if (lookalike && lookalike.distance <= 1 && normalized.length >= 5) {
    findings.push({
      confidence: 90,
      evidence: `One-character distance from ${lookalike.packageName}`,
      risk: 38,
      type: "typosquatting"
    });
  }
  const maintainers = new Set((metadata.maintainers || []).map(String));
  const previousMaintainers = new Set(
    (previousMetadata.maintainers || []).map(String)
  );
  if (
    previousMaintainers.size &&
    [...previousMaintainers].every((maintainer) => !maintainers.has(maintainer))
  ) {
    findings.push({
      confidence: 85,
      evidence: "The complete maintainer set changed since the previous release",
      risk: 32,
      type: "maintainer-takeover"
    });
  }
  const scripts = metadata.scripts || {};
  for (const name of ["preinstall", "install", "postinstall"]) {
    const script = String(scripts[name] || "");
    if (
      /(?:curl|wget|powershell|Invoke-WebRequest|child_process|\/dev\/tcp)/i.test(
        script
      )
    ) {
      findings.push({
        confidence: 95,
        evidence: `${name} executes a network or shell-capable command`,
        risk: 45,
        type: "malicious-install-script"
      });
    }
  }
  const releaseAgeHours =
    metadata.publishedAt &&
    (now - Date.parse(metadata.publishedAt)) / 3_600_000;
  if (
    Number.isFinite(releaseAgeHours) &&
    releaseAgeHours < 24 &&
    Number(metadata.weeklyDownloads || 0) < 100
  ) {
    findings.push({
      confidence: 65,
      evidence: "A low-adoption release is less than 24 hours old",
      risk: 18,
      type: "suspicious-release"
    });
  }
  return {
    findings,
    packageName,
    riskScore: boundedScore(
      findings.reduce((total, finding) => total + finding.risk, 0)
    ),
    verdict: findings.some((finding) => finding.risk >= 40)
      ? "blocked"
      : findings.length
        ? "review"
        : "clear"
  };
}

export function buildIncidentPlan({
  affectedPackages = [],
  owners = [],
  repositories = [],
  vulnerability
}) {
  if (!vulnerability || !affectedPackages.length) {
    throw new Error(
      "Incident mode requires a vulnerability and affected package."
    );
  }
  return {
    actions: [
      {
        action: "freeze",
        packages: affectedPackages
      },
      {
        action: "close-risky-pull-requests",
        repositories
      },
      {
        action: "open-security-advisory",
        vulnerability
      },
      {
        action: "generate-rollback",
        repositories
      },
      {
        action: "notify",
        owners
      }
    ],
    affectedPackages,
    createdAt: new Date().toISOString(),
    mergeAllowed: false,
    owners,
    repositories,
    status: "containment-required",
    vulnerability
  };
}

function ratio(numerator, denominator) {
  return denominator ? numerator / denominator : 0;
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  if (!sorted.length) {
    return 0;
  }
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function calculateBenchmark(results = []) {
  const tools = new Map();
  for (const result of results) {
    const current = tools.get(result.tool) || {
      falseNegatives: 0,
      falsePositives: 0,
      remediationAttempts: 0,
      remediationSuccesses: 0,
      timeToMergeHours: [],
      truePositives: 0
    };
    current.truePositives += Number(result.truePositives || 0);
    current.falsePositives += Number(result.falsePositives || 0);
    current.falseNegatives += Number(result.falseNegatives || 0);
    current.remediationAttempts += Number(result.remediationAttempts || 0);
    current.remediationSuccesses += Number(result.remediationSuccesses || 0);
    if (Number.isFinite(Number(result.timeToMergeHours))) {
      current.timeToMergeHours.push(Number(result.timeToMergeHours));
    }
    tools.set(result.tool, current);
  }
  return [...tools.entries()]
    .map(([tool, value]) => {
      const precision = ratio(
        value.truePositives,
        value.truePositives + value.falsePositives
      );
      const recall = ratio(
        value.truePositives,
        value.truePositives + value.falseNegatives
      );
      return {
        f1: Number(ratio(2 * precision * recall, precision + recall).toFixed(3)),
        medianTimeToMergeHours: median(value.timeToMergeHours),
        precision: Number(precision.toFixed(3)),
        recall: Number(recall.toFixed(3)),
        remediationSuccess: Number(
          ratio(
            value.remediationSuccesses,
            value.remediationAttempts
          ).toFixed(3)
        ),
        tool
      };
    })
    .sort((left, right) => right.f1 - left.f1);
}
