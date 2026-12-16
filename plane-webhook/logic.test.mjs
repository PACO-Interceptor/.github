// The signature check and the filters are what keeps strangers out and what
// prevents a loop with the GitHub to Plane sync, so they are always tested.
// Run with: node --test plane-webhook/*.test.mjs
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, verify } from "node:crypto";
import { describe, it } from "node:test";

import {
  decideDispatch,
  dispatch,
  githubAppJwt,
  verifySignature,
} from "./logic.mjs";

const WEBHOOK_SECRET = "test-webhook-secret";
const RAW_BODY = '{"event":"workitem.updated"}';
const validSignature = createHmac("sha256", WEBHOOK_SECRET)
  .update(RAW_BODY)
  .digest("hex");

const TEST_KEY_BITS = 2048;
const { privateKey: privateKeyPem, publicKey: publicKeyPem } =
  generateKeyPairSync("rsa", {
    modulusLength: TEST_KEY_BITS,
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

const APP_ID = "12345";
const MILLISECONDS_PER_SECOND = 1000;
const MAX_JWT_LIFETIME_SECONDS = 600;

describe("verifySignature", () => {
  it("accepts the HMAC of the body", async () => {
    assert.equal(
      await verifySignature(RAW_BODY, validSignature, WEBHOOK_SECRET),
      true,
    );
  });

  it("rejects the HMAC made with another secret", async () => {
    const forged = createHmac("sha256", "other").update(RAW_BODY).digest("hex");
    assert.equal(await verifySignature(RAW_BODY, forged, WEBHOOK_SECRET), false);
  });

  it("rejects a body that changed after it was signed", async () => {
    assert.equal(
      await verifySignature(RAW_BODY + " ", validSignature, WEBHOOK_SECRET),
      false,
    );
  });

  for (const header of [null, undefined, "", "abc", "not-hex!"]) {
    it(`rejects the header ${JSON.stringify(header) ?? "undefined"}`, async () => {
      assert.equal(await verifySignature(RAW_BODY, header, WEBHOOK_SECRET), false);
    });
  }
});

describe("decideDispatch", () => {
  const REPO = "PACO-Interceptor/example-repository";
  const PROJECT_ID = "project-1";
  const config = {
    repos: { [REPO]: PROJECT_ID },
    githubSyncUserId: "sync-user",
  };

  function payloadWith({ data = {}, ...topLevel } = {}) {
    return {
      event: "workitem.updated",
      previous_attributes: { state_id: "old-state", completed_at: null },
      ...topLevel,
      data: {
        id: "work-item-1",
        project_id: PROJECT_ID,
        external_source: "github",
        external_id: `${REPO}#7`,
        updated_by_id: "a-person",
        ...data,
      },
    };
  }

  const expectedDispatch = {
    repo: REPO,
    inputs: {
      work_item_id: "work-item-1",
      issue_number: "7",
      plane_user_id: "a-person",
    },
  };

  it("dispatches a state change made by a person on a synced work item", () => {
    assert.deepEqual(decideDispatch(payloadWith(), config), expectedDispatch);
  });

  it("reads previous_attributes when it comes as a JSON string", () => {
    const payload = payloadWith({
      previous_attributes: '{"state_id": "old-state"}',
    });
    assert.deepEqual(decideDispatch(payload, config), expectedDispatch);
  });

  it("sends no previous_values when only the state changed", () => {
    // Callers that do not declare that input yet must keep closing and reopening.
    const { inputs } = decideDispatch(payloadWith(), config);
    assert.equal(Object.hasOwn(inputs, "previous_values"), false);
  });

  const PREVIOUS_ID = "00000000-0000-4000-8000-000000000001";
  const OTHER_PREVIOUS_ID = "00000000-0000-4000-8000-000000000002";
  // The keys are the ones of real deliveries; titles and ids are made up.
  const fieldCases = [
    ["a new title", { name: "old title" }, { name: true }],
    ["someone assigned", { assignee_ids: [] }, { assignees: [] }],
    ["someone unassigned", { assignee_ids: [PREVIOUS_ID] }, { assignees: [PREVIOUS_ID] }],
    ["a label added", { label_ids: [] }, { labels: [] }],
    ["a label removed", { label_ids: [PREVIOUS_ID, OTHER_PREVIOUS_ID] }, { labels: [PREVIOUS_ID, OTHER_PREVIOUS_ID] }],
    ["previous labels given as objects", { label_ids: [{ id: PREVIOUS_ID }] }, { labels: [PREVIOUS_ID] }],
    ["previous_attributes as a JSON string", '{"label_ids": []}', { labels: [] }],
    ["a state and a label at once", { state_id: "old-state", label_ids: [] }, { state: true, labels: [] }],
  ];
  for (const [name, previousAttributes, expectedPreviousValues] of fieldCases) {
    it(`dispatches ${name} with what changed in previous_values`, () => {
      const decision = decideDispatch(
        payloadWith({ previous_attributes: previousAttributes }),
        config,
      );
      assert.equal(decision.repo, REPO);
      const { previous_values: previousValues, ...otherInputs } = decision.inputs;
      assert.deepEqual(otherInputs, expectedDispatch.inputs);
      // Workflow inputs are text.
      assert.equal(typeof previousValues, "string");
      assert.deepEqual(JSON.parse(previousValues), expectedPreviousValues);
    });
  }

  // An exception here is a 500, and repeated 500s make Plane disable the webhook,
  // for closing and reopening too.
  const unreadableFieldCases = [
    ["keeps the other fields", { name: "old title", label_ids: "not-a-list" }, { name: true }],
    ["keeps the state change", { state_id: "old-state", assignee_ids: { id: PREVIOUS_ID } }, undefined],
  ];
  for (const [name, previousAttributes, expectedPreviousValues] of unreadableFieldCases) {
    it(`drops a list of ids that is not a list and ${name}`, (context) => {
      const warning = context.mock.method(console, "warn", () => {});
      const { inputs } = decideDispatch(
        payloadWith({ previous_attributes: previousAttributes }),
        config,
      );
      const { previous_values: previousValues, ...otherInputs } = inputs;
      assert.deepEqual(otherInputs, expectedDispatch.inputs);
      assert.deepEqual(
        previousValues === undefined ? undefined : JSON.parse(previousValues),
        expectedPreviousValues,
      );
      assert.equal(warning.mock.callCount(), 1);
    });
  }

  it("ignores a delivery whose only change is a list of ids that is not a list", (context) => {
    context.mock.method(console, "warn", () => {});
    const payload = payloadWith({ previous_attributes: { label_ids: 1 } });
    assert.match(decideDispatch(payload, config).ignore, /synced field/);
  });

  it("ignores a synced field written by GitHub Sync", () => {
    const payload = payloadWith({
      previous_attributes: { label_ids: [] },
      data: { updated_by_id: "sync-user" },
    });
    assert.match(decideDispatch(payload, config).ignore, /GitHub Sync/);
  });

  const ignoredCases = [
    ["another event", { event: "workitem.created" }, /event/],
    ["no previous_attributes", { previous_attributes: undefined }, /state/],
    ["null previous_attributes", { previous_attributes: null }, /state/],
    ["an empty previous_attributes string", { previous_attributes: "{}" }, /state/],
    ["an unreadable previous_attributes string", { previous_attributes: "{" }, /state/],
    ["a change of another field", { previous_attributes: { priority: "none" } }, /state/],
    ["a work item from elsewhere", { data: { external_source: null } }, /not synced/],
    ["no external_id", { data: { external_id: null } }, /external_id/],
    ["an external_id without number", { data: { external_id: REPO } }, /external_id/],
    ["an external_id of a comment", { data: { external_id: `${REPO}#7/comment/1` } }, /external_id/],
    ["another organization", { data: { external_id: "someone/example-repository#7" } }, /external_id/],
    ["a repository that is not configured", { data: { external_id: "PACO-Interceptor/other#7" } }, /not enabled/],
    ["a name inherited by every object", { data: { external_id: "PACO-Interceptor/constructor#7", project_id: undefined } }, /not enabled/],
    ["a work item of another project", { data: { project_id: "project-2" } }, /project/],
    ["a change written by GitHub Sync", { data: { updated_by_id: "sync-user" } }, /GitHub Sync/],
  ];
  for (const [name, overrides, reason] of ignoredCases) {
    it(`ignores ${name}`, () => {
      const decision = decideDispatch(payloadWith(overrides), config);
      assert.deepEqual(Object.keys(decision), ["ignore"]);
      assert.match(decision.ignore, reason);
    });
  }

  it("ignores a body without data", () => {
    const decision = decideDispatch(
      { event: "workitem.updated", previous_attributes: { state_id: "x" } },
      config,
    );
    assert.match(decision.ignore, /not synced/);
  });
});

function decodeBase64UrlJson(segment) {
  return JSON.parse(Buffer.from(segment, "base64url").toString());
}

describe("githubAppJwt", () => {
  it("signs a short-lived RS256 token with the PKCS#1 key GitHub provides", async () => {
    const jwt = await githubAppJwt(APP_ID, privateKeyPem);
    const [header, claims, signature] = jwt.split(".");

    assert.match(jwt, /^[\w-]+\.[\w-]+\.[\w-]+$/);
    assert.deepEqual(decodeBase64UrlJson(header), { alg: "RS256", typ: "JWT" });
    assert.ok(
      verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${claims}`),
        publicKeyPem,
        Buffer.from(signature, "base64url"),
      ),
    );

    const { iss, iat, exp } = decodeBase64UrlJson(claims);
    const nowSeconds = Date.now() / MILLISECONDS_PER_SECOND;
    assert.equal(iss, APP_ID);
    assert.ok(iat < nowSeconds);
    assert.ok(exp > nowSeconds);
    assert.ok(exp - iat <= MAX_JWT_LIFETIME_SECONDS);
  });

  it("accepts the key pasted with Windows line endings", async () => {
    const jwt = await githubAppJwt(APP_ID, privateKeyPem.replaceAll("\n", "\r\n"));
    assert.equal(jwt.split(".").length, 3);
  });
});

describe("dispatch", () => {
  const env = { GITHUB_APP_ID: APP_ID, GITHUB_APP_PRIVATE_KEY: privateKeyPem };
  const repo = "PACO-Interceptor/example-repository";
  const inputs = { work_item_id: "w", issue_number: "7", plane_user_id: "u" };

  /** Builds a fetch that answers the given responses in order and records the calls. */
  function fakeFetch(responses) {
    const calls = [];
    const fetchFn = async (url, options) => {
      calls.push({ url, ...options });
      return responses[calls.length - 1];
    };
    return { calls, fetchFn };
  }

  const installationFound = () => Response.json({ id: 99 });
  const tokenCreated = () => Response.json({ token: "installation-token" }, { status: 201 });

  it("starts the workflow of the repository with a token for that repository only", async () => {
    const { calls, fetchFn } = fakeFetch([
      installationFound(),
      tokenCreated(),
      new Response(null, { status: 204 }),
    ]);

    await dispatch(repo, inputs, env, fetchFn);

    assert.deepEqual(
      calls.map(({ method, url }) => `${method} ${url}`),
      [
        "GET https://api.github.com/repos/PACO-Interceptor/example-repository/installation",
        "POST https://api.github.com/app/installations/99/access_tokens",
        "POST https://api.github.com/repos/PACO-Interceptor/example-repository/actions/workflows/plane-sync.yml/dispatches",
      ],
    );
    assert.deepEqual(JSON.parse(calls[1].body), {
      repositories: ["example-repository"],
      permissions: { actions: "write" },
    });
    assert.deepEqual(JSON.parse(calls[2].body), { ref: "main", inputs });
    assert.equal(calls[2].headers.Authorization, "Bearer installation-token");
    // GitHub refuses requests without a User-Agent, and Workers send none.
    for (const call of calls) assert.ok(call.headers["User-Agent"]);
  });

  it("fails with GitHub's answer when the App is not installed in the repository", async () => {
    const { calls, fetchFn } = fakeFetch([
      new Response('{"message":"Not Found"}', { status: 404 }),
    ]);

    await assert.rejects(dispatch(repo, inputs, env, fetchFn), /404.*Not Found/);
    assert.equal(calls.length, 1);
  });

  it("fails with GitHub's answer when the dispatch is refused", async () => {
    const { fetchFn } = fakeFetch([
      installationFound(),
      tokenCreated(),
      new Response('{"message":"Workflow does not have \'workflow_dispatch\' trigger"}', { status: 422 }),
    ]);

    await assert.rejects(dispatch(repo, inputs, env, fetchFn), /422.*workflow_dispatch/);
  });
});
