// End to end through the Worker's handler, with GitHub's API faked.
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";

import { createHash } from "node:crypto";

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

describe("worker on its schedule", () => {
  const REPO = "PACO-Interceptor/example-repository";
  const SECOND_REPO = "PACO-Interceptor/second";
  const NOW_MS = Date.parse("2026-12-17T12:00:00Z");
  const controller = { scheduledTime: NOW_MS };
  const description = "<p>Edited in Plane</p>";
  const hashOf = (text) => createHash("sha256").update(text).digest("hex");

  const envWithCheck = {
    ...env,
    PLANE_API_KEY: "test-plane-key",
    DESCRIPTION_SYNC_REPOS: JSON.stringify([REPO]),
  };

  function workItem(overrides = {}) {
    return {
      id: "work-item-1",
      external_source: "github",
      external_id: `${REPO}#7`,
      updated_at: "2026-12-17T11:58:00Z",
      updated_by: "a-person",
      description_html: description,
      ...overrides,
    };
  }

  function issueWithReference(planeHash) {
    return {
      body: `text\n\n---\nPlane work item: [X-1](u) <!-- plane-sync work-item=work-item-1 github=aa11 plane=${planeHash} -->`,
    };
  }

  /**
   * Replaces the global fetch with Plane and GitHub faked by URL, records the
   * calls and silences the log. `tokenResponse` answers the request of a token.
   */
  function fakeApis(context, {
    workItems = [workItem()],
    issue = issueWithReference(hashOf("<p>As last synced</p>")),
    tokenResponse = () => Response.json({ token: "installation-token" }, { status: 201 }),
    planeResponse = () => Response.json({ results: workItems }),
  } = {}) {
    const calls = [];
    context.mock.method(globalThis, "fetch", async (url, options = {}) => {
      calls.push({ url: String(url), ...options });
      if (String(url).startsWith("https://api.plane.so/")) return planeResponse(String(url));
      if (/\/installation$/.test(url)) return Response.json({ id: 99 });
      if (/\/access_tokens$/.test(url)) return tokenResponse();
      if (/\/issues\/\d+$/.test(url)) return Response.json(issue);
      if (/\/dispatches$/.test(url)) return new Response(null, { status: 204 });
      throw new Error(`Unexpected request to ${url}`);
    });
    for (const method of ["log", "warn", "error"]) context.mock.method(console, method, () => {});
    return calls;
  }

  const dispatchesIn = (calls) => calls.filter(({ url }) => url.endsWith("/dispatches"));
  const logged = (method) =>
    console[method].mock.calls.map((call) => call.arguments.join(" ")).join("\n");

  for (const [name, missing] of [
    ["without the key of Plane", { PLANE_API_KEY: undefined }],
    ["without the list of repositories", { DESCRIPTION_SYNC_REPOS: undefined }],
    ["with an empty list of repositories", { DESCRIPTION_SYNC_REPOS: "[]" }],
  ]) {
    it(`makes no request ${name}`, async (context) => {
      const calls = fakeApis(context);
      await worker.scheduled(controller, { ...envWithCheck, ...missing });
      assert.equal(calls.length, 0);
    });
  }

  it("starts the workflow when the description is not the one last synced", async (context) => {
    const calls = fakeApis(context);
    await worker.scheduled(controller, envWithCheck);

    const listUrl = new URL(calls[0].url);
    assert.equal(listUrl.pathname, "/api/v1/workspaces/interceptor/projects/project-1/work-items/");
    assert.equal(listUrl.searchParams.get("order_by"), "-updated_at");
    assert.equal(listUrl.searchParams.get("per_page"), "100");
    assert.equal(calls[0].headers["X-API-Key"], "test-plane-key");
    const dispatches = dispatchesIn(calls);
    assert.equal(dispatches.length, 1);
    assert.deepEqual(JSON.parse(dispatches[0].body), {
      ref: "main",
      inputs: {
        work_item_id: "work-item-1",
        issue_number: "7",
        plane_user_id: "a-person",
        previous_values: JSON.stringify({ description: true }),
      },
    });
  });

  it("uses one token per repository, to read the issues and to start the runs", async (context) => {
    const calls = fakeApis(context);
    await worker.scheduled(controller, envWithCheck);
    const tokenRequests = calls.filter(({ url }) => url.endsWith("/access_tokens"));
    assert.equal(tokenRequests.length, 1);
    assert.deepEqual(JSON.parse(tokenRequests[0].body), {
      repositories: ["example-repository"],
      permissions: { actions: "write", issues: "read" },
    });
  });

  for (const [name, issue] of [
    ["is the one last synced", issueWithReference(hashOf(description))],
    ["has no reference in its issue", { body: "text" }],
  ]) {
    it(`starts nothing when the description ${name}`, async (context) => {
      const calls = fakeApis(context, { issue });
      await worker.scheduled(controller, envWithCheck);
      assert.equal(calls.filter(({ url }) => /\/issues\/7$/.test(url)).length, 1);
      assert.equal(dispatchesIn(calls).length, 0);
    });
  }

  it("warns and starts nothing when the list comes without the description", async (context) => {
    const calls = fakeApis(context, { workItems: [workItem({ description_html: undefined })] });
    await worker.scheduled(controller, envWithCheck);
    assert.equal(dispatchesIn(calls).length, 0);
    assert.match(logged("warn"), /description_html/);
  });

  it("names the missing permission when GitHub refuses the token", async (context) => {
    const calls = fakeApis(context, {
      tokenResponse: () => new Response('{"message":"The permissions requested are not granted"}', { status: 422 }),
    });
    await worker.scheduled(controller, envWithCheck);
    assert.equal(dispatchesIn(calls).length, 0);
    assert.match(logged("error"), /Issues: Read.*422.*not granted/);
  });

  it("goes on with the other repositories when one fails", async (context) => {
    const calls = fakeApis(context, {
      workItems: [workItem({ external_id: `${SECOND_REPO}#7` }), workItem()],
    });
    const routedFetch = globalThis.fetch;
    globalThis.fetch = async (url, options) => String(url).includes(`/repos/${SECOND_REPO}/`)
      ? new Response('{"message":"Not Found"}', { status: 404 })
      : routedFetch(url, options);
    try {
      await worker.scheduled(controller, {
        ...envWithCheck,
        REPOS: JSON.stringify({ [REPO]: "project-1", [SECOND_REPO]: "project-1" }),
        DESCRIPTION_SYNC_REPOS: JSON.stringify([SECOND_REPO, REPO]),
      });
    } finally {
      globalThis.fetch = routedFetch;
    }
    assert.equal(dispatchesIn(calls).length, 1);
    assert.match(logged("error"), /second.*404/);
  });

  it("goes on with the other projects when Plane fails for one", async (context) => {
    const calls = fakeApis(context, {
      planeResponse: (url) => url.includes("/projects/project-2/")
        ? new Response("boom", { status: 500 })
        : Response.json({ results: [workItem()] }),
    });
    await worker.scheduled(controller, {
      ...envWithCheck,
      REPOS: JSON.stringify({ [SECOND_REPO]: "project-2", [REPO]: "project-1" }),
      DESCRIPTION_SYNC_REPOS: JSON.stringify([SECOND_REPO, REPO]),
    });
    assert.equal(dispatchesIn(calls).length, 1);
    assert.match(logged("error"), /project-2.*500/);
  });
});
