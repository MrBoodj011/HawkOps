import assert from "node:assert/strict";
import test from "node:test";

import { buildApplyEvent, signWebhookPayload } from "./e2e-apply.mjs";

test("E2E payload is a trusted exact Hawk apply event", () => {
  const event = buildApplyEvent({
    actor: "MrBoodj011",
    installationId: 42,
    issue: {
      labels: [{ name: "dependencies" }, { name: "hawk" }],
      number: 3,
      state: "open",
      title: "Hawk Dependency Dashboard"
    },
    repository: "Cybrense-IT-Services/CBS_WorkSpace"
  });
  assert.equal(event.comment.body, "/hawk apply");
  assert.equal(event.installation.id, 42);
  assert.equal(event.repository.owner.login, "Cybrense-IT-Services");
});

test("E2E webhook signatures are deterministic", () => {
  assert.equal(
    signWebhookPayload("secret", Buffer.from('{"ok":true}')),
    "sha256=f6b4a2841c93f8bf2fb8f2c13d8fb0b6c8e8019f09ee405d248daa8385fad638"
  );
});
