// End to end through the Worker's handler, with GitHub's API faked.
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";

import worker from "./worker.mjs";

const TEST_KEY_BITS = 2048;
const { privateKey: privateKeyPem } = generateKeyPairSync("rsa", {
  modulusLength: TEST_KEY_BITS,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const env = {
  PLANE_WEBHOOK_SECRET: "test-webhook-secret",
  GITHUB_APP_ID: "12345",
  GITHUB_APP_PRIVATE_KEY: privateKeyPem,
  GITHUB_SYNC_USER_ID: "sync-user",
  REPOS: JSON.stringify({ "PACO-Interceptor/example-repository": "project-1" }),
};

function signedStateChange() {
  return signedDelivery({
    event: "workitem.updated",
    previous_attributes: { state_id: "old-state" },
    data: {
      id: "work-item-1",
      project_id: "project-1",
      external_source: "github",
      external_id: "PACO-Interceptor/example-repository#7",
      updated_by_id: "a-person",
    },
  });
}

/** Builds the request Plane would send for `payload`. */
function signedDelivery(payload) {
  const body = JSON.stringify(payload);
  const signature = createHmac("sha256", env.PLANE_WEBHOOK_SECRET)
    .update(body)
    .digest("hex");
  return new Request("https://worker.example", {
    method: "POST",
    headers: { "X-Plane-Signature": signature },
    body,
  });
}

/** Replaces the global fetch with one that gives `responses` in order. */
function fakeGitHub(context, responses) {
  return context.mock.method(globalThis, "fetch", async () => responses.shift());
}

describe("worker", () => {
  it("answers 202 after starting the workflow", async (context) => {
    const githubFetch = fakeGitHub(context, [
      Response.json({ id: 99 }),
      Response.json({ token: "installation-token" }, { status: 201 }),
      new Response(null, { status: 204 }),
    ]);

    const response = await worker.fetch(signedStateChange(), env);

    assert.equal(response.status, 202);
    assert.equal(githubFetch.mock.callCount(), 3);
  });

  it("answers 202 to a new work item with the label of a repository in REPOSITORY_LABELS", async (context) => {
    fakeGitHub(context, [
      Response.json({ id: 99 }),
      Response.json({ token: "installation-token" }, { status: 201 }),
      new Response(null, { status: 204 }),
    ]);
    const envWithLabels = {
      ...env,
      REPOSITORY_LABELS: JSON.stringify({ "label-1": "PACO-Interceptor/example-repository" }),
    };
    const delivery = signedDelivery({
      event: "workitem.created",
      data: { id: "work-item-2", project_id: "project-1", labels: ["label-1"], created_by_id: "a-person" },
    });

    const response = await worker.fetch(delivery, envWithLabels);

    assert.equal(response.status, 202);
  });

  function signedCommentForTwoRepositories() {
    return signedDelivery({
      event: "workitem.comment.created",
      data: { id: "work-item-1", comment: { id: "comment-1", issue_id: "work-item-1", actor_id: "a-person" } },
    });
  }
  const envWithTwoLabelledRepositories = {
    ...env,
    REPOS: JSON.stringify({ "PACO-Interceptor/first": "project-1", "PACO-Interceptor/second": "project-1" }),
    REPOSITORY_LABELS: JSON.stringify({ "label-1": "PACO-Interceptor/first", "label-2": "PACO-Interceptor/second" }),
  };

  it("starts the workflow of every repository a comment may belong to", async (context) => {
    const githubFetch = fakeGitHub(context, [
      Response.json({ id: 99 }),
      Response.json({ token: "installation-token" }, { status: 201 }),
      new Response(null, { status: 204 }),
      Response.json({ id: 99 }),
      Response.json({ token: "installation-token" }, { status: 201 }),
      new Response(null, { status: 204 }),
    ]);

    const response = await worker.fetch(signedCommentForTwoRepositories(), envWithTwoLabelledRepositories);

    assert.equal(response.status, 202);
    assert.equal(githubFetch.mock.callCount(), 6);
  });

  it("tries the other repositories and answers 202 when only some workflows cannot be started", async (context) => {
    const githubFetch = fakeGitHub(context, [
      new Response('{"message":"Not Found"}', { status: 404 }),
      Response.json({ id: 99 }),
      Response.json({ token: "installation-token" }, { status: 201 }),
      new Response(null, { status: 204 }),
    ]);
    const errorLog = context.mock.method(console, "error", () => {});

    const response = await worker.fetch(signedCommentForTwoRepositories(), envWithTwoLabelledRepositories);

    assert.equal(response.status, 202);
    assert.equal(githubFetch.mock.callCount(), 4);
    assert.match(String(errorLog.mock.calls[0].arguments.join(" ")), /first.*404.*Not Found/);
  });

  it("answers 502 and logs the reason when the workflow cannot be started", async (context) => {
    fakeGitHub(context, [new Response('{"message":"Not Found"}', { status: 404 })]);
    const errorLog = context.mock.method(console, "error", () => {});

    const response = await worker.fetch(signedStateChange(), env);

    assert.equal(response.status, 502);
    assert.match(String(errorLog.mock.calls[0].arguments.join(" ")), /404.*Not Found/);
  });
});
