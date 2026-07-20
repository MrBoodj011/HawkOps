import crypto from "node:crypto";

const failurePatterns = [
  {
    category: "github-actions",
    confidence: "high",
    pattern:
      /(?:github actions|workflow|action\.ya?ml|\.github\/workflows|unrecognized named-value|yaml syntax)/i
  },
  {
    category: "database-schema",
    confidence: "high",
    pattern:
      /(?:database|schema|migration|prisma|drizzle|doctrine|alembic|flyway|liquibase)/i
  },
  {
    category: "typescript",
    confidence: "high",
    pattern:
      /(?:typescript|\btsc\b|tsconfig|type error|\bTS\d{4}\b|compiler option)/i
  },
  {
    category: "eslint-config",
    confidence: "high",
    pattern:
      /(?:eslint|eslint\.config|eslintrc|flat config|lint configuration)/i
  },
  {
    category: "react-next",
    confidence: "high",
    pattern:
      /(?:react-dom|react |next\.config|next\.js|\bnext build\b|server component|client component)/i
  },
  {
    category: "composer-php",
    confidence: "high",
    pattern:
      /(?:composer(?:\.json|\.lock)?|\bphp(?:stan|unit)?\b|autoload|psr-[04])/i
  },
  {
    category: "python",
    confidence: "high",
    pattern:
      /(?:python|pytest|pyproject\.toml|requirements\.txt|poetry|pip|traceback \(most recent call last\))/i
  },
  {
    category: "docker",
    confidence: "high",
    pattern: /(?:dockerfile|docker build|buildkit|container image|hadolint)/i
  },
  {
    category: "dependency-resolution",
    confidence: "medium",
    pattern:
      /(?:eresolve|peer dependency|dependency resolution|could not resolve|version conflict|lock file is not up to date)/i
  },
  {
    category: "test-regression",
    confidence: "medium",
    pattern:
      /(?:test(?:s| suite)? failed|assertionerror|expected .* received|not ok \d+|failures?=)/i
  }
];

function boundedFailureText(failure, limit = 20_000) {
  return String(failure?.message || failure || "")
    .replace(/\u0000/g, "")
    .slice(-limit);
}

function normalizedFailureText(value) {
  return String(value || "")
    .replaceAll("\\", "/")
    .replace(/[A-Za-z]:\/[^\s:]+/g, "<path>")
    .replace(/\/(?:home|Users|tmp|var\/tmp)\/[^\s:]+/g, "<path>")
    .replace(/\b0x[0-9a-f]+\b/gi, "<address>")
    .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.+-]+Z?\b/g, "<timestamp>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 4_000);
}

export function classifyFailure(failure) {
  const message = boundedFailureText(failure);
  const match = failurePatterns.find((candidate) =>
    candidate.pattern.test(message)
  );
  return {
    category: match?.category || "unknown",
    confidence: match?.confidence || "low",
    message
  };
}

export function failureFingerprint(failure) {
  const classified = classifyFailure(failure);
  return crypto
    .createHash("sha256")
    .update(
      `${classified.category}\0${normalizedFailureText(classified.message)}`
    )
    .digest("hex")
    .slice(0, 20);
}

function failureSummary(failure) {
  const classified = classifyFailure(failure);
  return {
    category: classified.category,
    confidence: classified.confidence,
    fingerprint: failureFingerprint(failure),
    message: classified.message.slice(0, 4_000)
  };
}

export async function runFailureRepairLoop({
  applyRepair,
  initialFailure,
  maximumAttempts = 3,
  planRepair,
  verify
}) {
  if (!Number.isInteger(maximumAttempts) || maximumAttempts < 1 || maximumAttempts > 5) {
    throw new Error("HawkOps repair attempts must be an integer between 1 and 5.");
  }
  if (
    typeof applyRepair !== "function" ||
    typeof planRepair !== "function" ||
    typeof verify !== "function"
  ) {
    throw new Error("HawkOps repair loop requires plan, apply, and verify functions.");
  }

  const attempts = [];
  const seenFailures = new Set();
  const usedRecipes = new Set();
  let failure = initialFailure;

  for (let attemptNumber = 1; attemptNumber <= maximumAttempts; attemptNumber += 1) {
    const before = failureSummary(failure);
    if (seenFailures.has(before.fingerprint)) {
      return {
        attempts,
        finalFailure: before,
        status: "blocked",
        stopReason: "repeated-failure"
      };
    }
    seenFailures.add(before.fingerprint);

    const repair = await planRepair({
      attemptNumber,
      failure: before,
      usedRecipeIds: [...usedRecipes]
    });
    if (!repair) {
      return {
        attempts,
        finalFailure: before,
        status: "blocked",
        stopReason: "no-safe-repair"
      };
    }
    if (!repair.id || usedRecipes.has(repair.id)) {
      return {
        attempts,
        finalFailure: before,
        status: "blocked",
        stopReason: "repeated-repair"
      };
    }
    usedRecipes.add(repair.id);

    const attempt = {
      attempt: attemptNumber,
      failure: before,
      repair: {
        ecosystem: repair.ecosystem,
        files: repair.files || [],
        id: repair.id,
        source: repair.source || "unknown"
      },
      result: "failed"
    };
    attempts.push(attempt);

    try {
      const applied = await applyRepair(repair, {
        attemptNumber,
        failure: before
      });
      attempt.repair = {
        ...attempt.repair,
        ...(applied || {})
      };
      if (!applied?.changed) {
        attempt.result = "no-progress";
        return {
          attempts,
          finalFailure: before,
          status: "blocked",
          stopReason: "no-progress"
        };
      }
      await verify({ attemptNumber, repair, applied });
      attempt.result = "passed";
      return {
        attempts,
        finalFailure: null,
        status: "passed",
        stopReason: "checks-green"
      };
    } catch (error) {
      failure = error;
      attempt.afterFailure = failureSummary(error);
    }
  }

  return {
    attempts,
    finalFailure: failureSummary(failure),
    status: "blocked",
    stopReason: "maximum-attempts"
  };
}
