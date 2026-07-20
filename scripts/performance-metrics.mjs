function ratio(numerator, denominator) {
  return denominator ? numerator / denominator : null;
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  if (!sorted.length) {
    return null;
  }
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function hoursBetween(start, end) {
  const value = (Date.parse(end || "") - Date.parse(start || "")) / 3_600_000;
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function calculateWeeklyPerformance(repositories = []) {
  const pulls = repositories.flatMap((repository) =>
    (repository.performancePulls || []).map((pull) => ({
      ...pull,
      repository: repository.name
    }))
  );
  const completed = pulls.filter((pull) => pull.closedAt);
  const merged = completed.filter((pull) => pull.mergedAt);
  const repairHours = merged
    .map((pull) =>
      hoursBetween(
        pull.repairStartedAt || pull.createdAt,
        pull.greenAt || pull.mergedAt
      )
    )
    .filter(Number.isFinite);
  const rollbacks = merged.filter((pull) => pull.rollback);
  const totalVisibleAlerts = repositories.reduce(
    (total, repository) =>
      total +
      (repository.securityAlerts === null
        ? 0
        : Number(repository.securityAlerts || 0)),
    0
  );
  const overdueAlerts = repositories.reduce(
    (total, repository) =>
      total + Number(repository.securitySla?.total || 0),
    0
  );
  const unknownSecurityRepositories = repositories.filter(
    (repository) => repository.securityAlerts === null
  ).length;
  const repairMedian = median(repairHours);
  const rollbackRate = ratio(rollbacks.length, merged.length);
  const successRate = ratio(merged.length, completed.length);
  const slaRate = ratio(
    totalVisibleAlerts - overdueAlerts,
    totalVisibleAlerts
  );

  return {
    blockedPullRequests: pulls.filter(
      (pull) => !pull.closedAt && pull.checkState === "failed"
    ).length,
    completedPullRequests: completed.length,
    evidence: {
      repairTime:
        repairHours.length > 0
          ? "created-to-merge proxy unless a native first-green timestamp is supplied"
          : "unavailable",
      security:
        unknownSecurityRepositories > 0
          ? `${unknownSecurityRepositories} repositories have unavailable alert visibility`
          : "complete for visible repositories"
    },
    medianRepairHours:
      repairMedian === null ? null : Number(repairMedian.toFixed(2)),
    mergedPullRequests: merged.length,
    rollbackRate:
      rollbackRate === null ? null : Number(rollbackRate.toFixed(3)),
    securitySlaCompliance:
      slaRate === null ? null : Number(Math.max(0, slaRate).toFixed(3)),
    successRate:
      successRate === null ? null : Number(successRate.toFixed(3)),
    totalVisibleAlerts
  };
}

function percentage(value) {
  return value === null ? "N/A" : `${(value * 100).toFixed(1)}%`;
}

export function renderWeeklyPerformance(metrics) {
  return `## Weekly performance

| Metric | Value |
| --- | ---: |
| Successful update PRs | ${percentage(metrics.successRate)} |
| Median repair time | ${metrics.medianRepairHours === null ? "N/A" : `${metrics.medianRepairHours}h`} |
| Currently blocked PRs | ${metrics.blockedPullRequests} |
| Rollback rate | ${percentage(metrics.rollbackRate)} |
| Security SLA compliance | ${percentage(metrics.securitySlaCompliance)} |

Evidence notes:

- Repair time: ${metrics.evidence.repairTime}.
- Security visibility: ${metrics.evidence.security}.
`;
}
