const state = {
  current: null,
  filter: "all",
  search: ""
};

const elements = {
  attention: document.querySelector("#attention-list"),
  chart: document.querySelector("#trend-chart"),
  filter: document.querySelector("#risk-filter"),
  lastUpdated: document.querySelector("#last-updated"),
  liveStatus: document.querySelector("#live-status"),
  organization: document.querySelector("#organization"),
  refresh: document.querySelector("#refresh"),
  rows: document.querySelector("#repository-rows"),
  search: document.querySelector("#repository-search"),
  trendRange: document.querySelector("#trend-range")
};

function value(summary, key) {
  return Number(summary?.[key] ?? 0);
}

function setMetric(id, nextValue) {
  document.querySelector(id).textContent =
    nextValue === null || nextValue === undefined ? "--" : String(nextValue);
}

function riskFor(repository) {
  if (repository.risk?.level) {
    return repository.risk;
  }
  const security = repository.securityBreakdown || {};
  if (repository.inspectionError || value(security, "critical") > 0) {
    return { level: "Critical", reasons: ["Inspection or critical security alert"] };
  }
  if (value(security, "high") > 0 || value(repository, "failedUpdatePulls") > 0) {
    return { level: "High", reasons: ["Failed checks or high security alert"] };
  }
  if (value(repository, "staleUpdatePulls") > 0 || !repository.dashboardUrl) {
    return { level: "Moderate", reasons: ["Maintenance attention required"] };
  }
  if (value(repository, "openUpdatePulls") > 0) {
    return { level: "Low", reasons: ["Updates awaiting review"] };
  }
  return { level: "Healthy", reasons: [] };
}

function governanceScore(repository) {
  const checks = Object.values(repository.governance || {}).filter(
    (item) => item !== null && item !== undefined
  );
  if (!checks.length) {
    return null;
  }
  return Math.round(
    (checks.filter(Boolean).length / checks.length) * 100
  );
}

function repositoryScore(repository) {
  if (typeof repository.risk?.score === "number") {
    return repository.risk.score;
  }
  const risk = riskFor(repository).level.toLowerCase();
  return { critical: 25, high: 50, moderate: 70, low: 85, healthy: 100 }[risk];
}

function renderSummary(snapshot) {
  const summary = snapshot?.summary;
  setMetric("#metric-score", summary?.maintenanceScore);
  setMetric("#metric-repositories", summary?.repositories);
  setMetric("#metric-risk", summary?.highRiskRepositories);
  setMetric("#metric-security", summary?.securityAlerts);
  setMetric("#metric-pulls", summary?.openUpdatePulls);
  elements.organization.textContent = snapshot
    ? `${snapshot.organization} health`
    : "Organization health";
  elements.lastUpdated.textContent = snapshot
    ? `Updated ${new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short"
      }).format(new Date(snapshot.generatedAt))}`
    : "Waiting for the latest health snapshot.";
}

function createSvg(name, attributes = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, item] of Object.entries(attributes)) {
    node.setAttribute(key, item);
  }
  return node;
}

function renderTrend(history) {
  elements.chart.replaceChildren();
  const points = history
    .map((snapshot) => ({
      date: new Date(snapshot.generatedAt),
      score: snapshot.summary?.maintenanceScore
    }))
    .filter((point) => Number.isFinite(point.score))
    .slice(-30);
  if (!points.length) {
    const text = createSvg("text", {
      class: "chart-empty",
      x: 350,
      y: 112
    });
    text.textContent = "History will appear after the first health snapshots.";
    elements.chart.append(text);
    elements.trendRange.textContent = "No history";
    return;
  }

  const width = 700;
  const height = 220;
  const padding = { bottom: 30, left: 40, right: 20, top: 18 };
  for (const score of [25, 50, 75, 100]) {
    const y =
      padding.top +
      ((100 - score) / 100) * (height - padding.top - padding.bottom);
    elements.chart.append(
      createSvg("line", {
        class: "chart-grid",
        x1: padding.left,
        x2: width - padding.right,
        y1: y,
        y2: y
      })
    );
    const label = createSvg("text", {
      class: "chart-label",
      x: 4,
      y: y + 4
    });
    label.textContent = score;
    elements.chart.append(label);
  }
  const coordinates = points.map((point, index) => {
    const x =
      padding.left +
      (index / Math.max(1, points.length - 1)) *
        (width - padding.left - padding.right);
    const y =
      padding.top +
      ((100 - point.score) / 100) *
        (height - padding.top - padding.bottom);
    return { ...point, x, y };
  });
  elements.chart.append(
    createSvg("polyline", {
      class: "chart-line",
      fill: "none",
      points: coordinates.map((point) => `${point.x},${point.y}`).join(" ")
    })
  );
  for (const point of coordinates) {
    const dot = createSvg("circle", {
      class: "chart-dot",
      cx: point.x,
      cy: point.y,
      r: 5
    });
    const title = createSvg("title");
    title.textContent = `${point.score}/100 on ${point.date.toLocaleDateString()}`;
    dot.append(title);
    elements.chart.append(dot);
  }
  elements.trendRange.textContent =
    points.length === 1
      ? "Latest snapshot"
      : `${points[0].date.toLocaleDateString()} - ${points.at(-1).date.toLocaleDateString()}`;
}

function renderAttention(repositories) {
  const ranked = repositories
    .map((repository) => ({ repository, risk: riskFor(repository) }))
    .filter((item) => !["Healthy", "Low"].includes(item.risk.level))
    .sort(
      (left, right) =>
        repositoryScore(left.repository) - repositoryScore(right.repository)
    )
    .slice(0, 5);
  elements.attention.replaceChildren();
  if (!ranked.length) {
    const empty = document.createElement("p");
    empty.className = "empty-copy";
    empty.textContent = repositories.length
      ? "No high-priority repository requires attention."
      : "No snapshot is available yet.";
    elements.attention.append(empty);
    return;
  }
  for (const item of ranked) {
    const link = document.createElement("a");
    link.className = "attention-item";
    link.href = item.repository.url;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.innerHTML = `
      <span class="risk-dot risk-${item.risk.level.toLowerCase()}"></span>
      <span><strong>${escapeHtml(item.repository.name)}</strong><small>${escapeHtml(item.risk.reasons[0] || "Review repository health")}</small></span>
      <b>${repositoryScore(item.repository)}</b>
    `;
    elements.attention.append(link);
  }
}

function escapeHtml(input) {
  const element = document.createElement("span");
  element.textContent = String(input);
  return element.innerHTML;
}

function renderRepositories() {
  const repositories = state.current?.repositories || [];
  const filtered = repositories.filter((repository) => {
    const risk = riskFor(repository).level.toLowerCase();
    return (
      (state.filter === "all" || risk === state.filter) &&
      repository.name.toLowerCase().includes(state.search)
    );
  });
  elements.rows.replaceChildren();
  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "table-empty";
    empty.textContent = repositories.length
      ? "No repository matches this view."
      : "No repository snapshot is available yet.";
    elements.rows.append(empty);
    return;
  }
  for (const repository of filtered) {
    const risk = riskFor(repository);
    const security = Object.values(repository.securityBreakdown || {}).reduce(
      (total, item) => total + Number(item || 0),
      0
    );
    const row = document.createElement("a");
    row.className = "repository-row";
    row.href = repository.url;
    row.target = "_blank";
    row.rel = "noreferrer";
    row.setAttribute("role", "row");
    row.innerHTML = `
      <span class="repository-name" role="cell"><strong>${escapeHtml(repository.name)}</strong><small>${escapeHtml(repository.defaultBranch || "default branch")}</small></span>
      <span role="cell"><b class="risk-badge risk-${risk.level.toLowerCase()}">${escapeHtml(risk.level)}</b></span>
      <span role="cell" data-label="Score">${repositoryScore(repository)}</span>
      <span role="cell" data-label="Update PRs">${value(repository, "openUpdatePulls")}</span>
      <span role="cell" data-label="Security">${security}</span>
      <span role="cell" data-label="Governance">${governanceScore(repository) ?? "--"}</span>
    `;
    elements.rows.append(row);
  }
}

async function loadDashboard() {
  elements.refresh.disabled = true;
  elements.liveStatus.textContent = "Refreshing";
  try {
    const organization = new URLSearchParams(window.location.search).get(
      "organization"
    );
    const endpoint = new URL("api/dashboard", window.location.href);
    if (organization) {
      endpoint.searchParams.set("organization", organization);
    }
    const response = await fetch(endpoint, {
      headers: { Accept: "application/json" }
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    state.current = data.current;
    renderSummary(data.current);
    renderTrend(data.history || []);
    renderAttention(data.current?.repositories || []);
    renderRepositories();
    elements.liveStatus.textContent = data.current ? "Live" : "Ready";
    elements.liveStatus.classList.add("is-live");
  } catch {
    elements.liveStatus.textContent = "Unavailable";
    elements.liveStatus.classList.remove("is-live");
    elements.lastUpdated.textContent =
      "The live health service could not be reached.";
  } finally {
    elements.refresh.disabled = false;
  }
}

elements.refresh.addEventListener("click", loadDashboard);
elements.search.addEventListener("input", (event) => {
  state.search = event.target.value.trim().toLowerCase();
  renderRepositories();
});
elements.filter.addEventListener("change", (event) => {
  state.filter = event.target.value;
  renderRepositories();
});

loadDashboard();
setInterval(loadDashboard, 300_000);
