import crypto from "node:crypto";
import http from "node:http";
import { spawnSync } from "node:child_process";

const host = "127.0.0.1";
const port = Number(process.env.CYBRENSE_APP_SETUP_PORT || 8765);
const repository = "Cybrense-IT-Services/Hawk";
const state = crypto.randomBytes(32).toString("hex");
const baseUrl = `http://${host}:${port}`;
const webhookUrl =
  process.env.HAWK_WEBHOOK_URL ||
  "https://mail.cybrense.com/hawk/webhooks/github";

const manifest = {
  name: "Cybrense Hawk",
  url: "https://github.com/Cybrense-IT-Services/Hawk",
  description:
    "Security-conscious dependency maintenance, governance, and trusted ChatOps for GitHub organizations.",
  hook_attributes: {
    url: webhookUrl,
    active: true
  },
  redirect_url: `${baseUrl}/callback`,
  public: true,
  default_permissions: {
    administration: "read",
    checks: "write",
    contents: "write",
    issues: "write",
    members: "read",
    metadata: "read",
    pull_requests: "write",
    statuses: "write",
    vulnerability_alerts: "read",
    workflows: "write"
  },
  default_events: ["issue_comment", "pull_request"]
};

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function sendHtml(response, status, title, body) {
  response.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; form-action https://github.com; base-uri 'none'; frame-ancestors 'none'"
  });
  response.end(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)}</title>
    <style>
      :root { color-scheme: light; font-family: Inter, system-ui, sans-serif; }
      body { min-height: 100vh; margin: 0; display: grid; place-items: center; background: #f4f7fb; color: #071b35; }
      main { width: min(92vw, 560px); padding: 32px; border: 1px solid #d9e3f0; border-radius: 8px; background: #fff; box-shadow: 0 20px 60px rgb(7 27 53 / 12%); }
      h1 { margin: 0 0 12px; font-size: 24px; }
      p { line-height: 1.6; color: #516078; }
      button, a.button { display: inline-flex; min-height: 44px; align-items: center; justify-content: center; padding: 0 20px; border: 0; border-radius: 6px; background: #0877ff; color: #fff; font-weight: 700; text-decoration: none; cursor: pointer; }
      small { display: block; margin-top: 18px; color: #6c7a90; }
    </style>
  </head>
  <body>
    <main>${body}</main>
  </body>
</html>`);
}

function runGh(args, input) {
  const result = spawnSync("gh", args, {
    encoding: "utf8",
    input,
    shell: false,
    windowsHide: true
  });

  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `gh ${args.join(" ")} failed`);
  }
}

async function convertManifest(code) {
  const response = await fetch(
    `https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`,
    {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "cybrense-hawk-setup",
        "X-GitHub-Api-Version": "2022-11-28"
      }
    }
  );

  if (!response.ok) {
    throw new Error(`GitHub manifest conversion failed (${response.status})`);
  }

  return response.json();
}

async function getBotUserId(slug) {
  const login = `${slug}[bot]`;

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const response = await fetch(
      `https://api.github.com/users/${encodeURIComponent(login)}`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "cybrense-hawk-setup",
          "X-GitHub-Api-Version": "2022-11-28"
        }
      }
    );

    if (response.ok) {
      const bot = await response.json();
      return bot.id;
    }

    if (response.status !== 404 || attempt === 5) {
      throw new Error(`GitHub App bot identity lookup failed (${response.status})`);
    }

    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }

  throw new Error("GitHub App bot identity lookup failed");
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url || "/", baseUrl);

  if (request.method === "GET" && url.pathname === "/") {
    const action =
      `https://github.com/organizations/Cybrense-IT-Services/settings/apps/new` +
      `?state=${encodeURIComponent(state)}`;

    sendHtml(
      response,
      200,
      "Create Hawk",
      `<h1>Create Hawk</h1>
       <p>This registers an organization-owned GitHub App with the permissions required to maintain dependencies across approved repositories.</p>
       <form action="${escapeHtml(action)}" method="post">
         <input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
         <button type="submit">Create GitHub App</button>
       </form>
       <small>GitHub will show the exact app name and permissions before creation.</small>`
    );
    return;
  }

  if (request.method === "GET" && url.pathname === "/callback") {
    if (url.searchParams.get("state") !== state) {
      sendHtml(response, 403, "Invalid setup request", "<h1>Invalid setup request</h1>");
      return;
    }

    const code = url.searchParams.get("code");
    if (!code) {
      sendHtml(response, 400, "Missing setup code", "<h1>Missing setup code</h1>");
      return;
    }

    try {
      const app = await convertManifest(code);
      const botUserId = await getBotUserId(app.slug);
      runGh(
        [
          "variable",
          "set",
          "HAWK_APP_ID",
          "--repo",
          repository,
          "--body",
          String(app.id)
        ]
      );
      runGh(
        [
          "variable",
          "set",
          "HAWK_BOT_USER_ID",
          "--repo",
          repository,
          "--body",
          String(botUserId)
        ]
      );
      runGh(
        [
          "variable",
          "set",
          "HAWK_CLIENT_ID",
          "--repo",
          repository,
          "--body",
          app.client_id
        ]
      );
      runGh(
        [
          "secret",
          "set",
          "HAWK_PRIVATE_KEY",
          "--repo",
          repository
        ],
        app.pem
      );

      const installUrl = `https://github.com/apps/${app.slug}/installations/new`;
      sendHtml(
        response,
        200,
        "Hawk created",
        `<h1>App created securely</h1>
         <p>The App ID and private key are now configured in the private bot repository. Install the app on <strong>Cybrense-IT-Services</strong> and choose <strong>All repositories</strong>.</p>
         <a class="button" href="${escapeHtml(installUrl)}">Install GitHub App</a>
         <small>The private key was sent directly to GitHub Actions Secrets and was not written to disk.</small>`
      );
      console.log(`Hawk GitHub App created: ${app.slug} (${app.id})`);
      setTimeout(() => server.close(), 5_000);
    } catch (error) {
      console.error(error.message);
      sendHtml(
        response,
        500,
        "Setup failed",
        `<h1>Setup failed</h1><p>${escapeHtml(error.message)}</p>`
      );
    }
    return;
  }

  response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  response.end("Not found");
});

server.listen(port, host, () => {
  console.log(`Open ${baseUrl} in the browser where you are signed in to GitHub.`);
});

server.on("error", (error) => {
  console.error(`Setup server failed: ${error.message}`);
  process.exitCode = 1;
});
