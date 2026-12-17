// The signature check and the filters are what keeps strangers out and what
// prevents a loop with the GitHub to Plane sync, so they are always tested.
// Run with: node --test plane-webhook/*.test.mjs
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, verify } from "node:crypto";
import { describe, it } from "node:test";

import {
  decideCommentDispatches,
  decideDispatch,
  dispatch,
  githubAppJwt,
  verifySignature,
} from "./logic.mjs";

import { descriptionCandidates, sha256Hex, syncReferenceOf } from "./logic.mjs";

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

  it("ignores a title change written by GitHub Sync", () => {
    const payload = payloadWith({
      previous_attributes: { name: "Old title" },
      data: { updated_by_id: "sync-user" },
    });
    assert.match(decideDispatch(payload, config).ignore, /GitHub Sync/);
  });

  // Plane does not update updated_by_id when only the labels or the assignees
  // change (measured in demo on 2026-12-17), so it can name GitHub Sync while a
  // person made the change; ignoring it lost the change.
  for (const [field, previousValuesKey] of [["label_ids", "labels"], ["assignee_ids", "assignees"]]) {
    it(`does not ignore a change of ${field} whose updated_by_id is GitHub Sync`, () => {
      const payload = payloadWith({
        previous_attributes: { [field]: ["old-id"] },
        data: { updated_by_id: "sync-user" },
      });
      const decision = decideDispatch(payload, config);
      assert.equal(decision.repo, REPO);
      assert.deepEqual(JSON.parse(decision.inputs.previous_values)[previousValuesKey], ["old-id"]);
    });
  }

  const ignoredCases = [
    ["another event", { event: "workitem.created" }, /event/],
    ["no previous_attributes", { previous_attributes: undefined }, /state/],
    ["null previous_attributes", { previous_attributes: null }, /state/],
    ["an empty previous_attributes string", { previous_attributes: "{}" }, /state/],
    ["an unreadable previous_attributes string", { previous_attributes: "{" }, /state/],
    ["a change of another field", { previous_attributes: { estimate_point: null } }, /state/],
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

// These filters are what keeps a work item from getting an issue twice or in the
// wrong repository.
describe("decideDispatch with repository labels", () => {
  const DEMO_REPO = "PACO-Interceptor/demo";
  const OTHER_REPO = "PACO-Interceptor/other";
  const PROJECT_ID = "project-1";
  const OTHER_PROJECT_ID = "project-2";
  const DEMO_LABEL = "00000000-0000-4000-8000-0000000000d1";
  const SECOND_LABEL = "00000000-0000-4000-8000-0000000000d2";
  const PLAIN_LABEL = "00000000-0000-4000-8000-0000000000d3";
  const config = {
    repos: { [DEMO_REPO]: PROJECT_ID, [OTHER_REPO]: PROJECT_ID },
    githubSyncUserId: "sync-user",
    repositoryLabels: { [DEMO_LABEL]: DEMO_REPO },
  };
  const configWithTwoLabels = {
    ...config,
    repositoryLabels: { [DEMO_LABEL]: DEMO_REPO, [SECOND_LABEL]: "PACO-Interceptor/not-in-repos" },
  };

  function unsynced({ data = {}, ...topLevel } = {}) {
    return {
      event: "workitem.created",
      ...topLevel,
      data: {
        id: "work-item-1",
        project_id: PROJECT_ID,
        external_source: null,
        external_id: null,
        labels: [DEMO_LABEL, PLAIN_LABEL],
        created_by_id: "a-person",
        updated_by_id: null,
        ...data,
      },
    };
  }

  function updated(previousAttributes, data = {}) {
    return unsynced({
      event: "workitem.updated",
      previous_attributes: previousAttributes,
      data: { updated_by_id: "a-person", ...data },
    });
  }

  function assertCreates(payload, usedConfig = config) {
    const { repo, inputs } = decideDispatch(payload, usedConfig);
    assert.equal(repo, DEMO_REPO);
    const { previous_values: previousValues, ...otherInputs } = inputs;
    assert.deepEqual(otherInputs, {
      work_item_id: "work-item-1",
      issue_number: "0",
      plane_user_id: "a-person",
    });
    assert.deepEqual(JSON.parse(previousValues), {
      create_issue: DEMO_LABEL,
      repository_labels: Object.keys(usedConfig.repositoryLabels),
    });
  }

  it("creates the issue of a new work item with the label of a repository", () => {
    assertCreates(unsynced());
  });

  it("creates the issue of an old work item when the label is put on it", () => {
    assertCreates(updated({ label_ids: [] }));
  });

  it("creates the issue of a work item without one when it is reopened", () => {
    assertCreates(updated({ state_id: "done" }));
  });

  it("reads the labels when they come as objects", () => {
    assertCreates(unsynced({ data: { labels: [{ id: DEMO_LABEL }] } }));
  });

  it("reads the labels when they come as label_ids", () => {
    assertCreates(unsynced({ data: { labels: undefined, label_ids: [DEMO_LABEL] } }));
  });

  const ignoredCases = [
    ["two repository labels", unsynced({ data: { labels: [DEMO_LABEL, SECOND_LABEL] } }), configWithTwoLabels, /exactly one/],
    ["no repository label", unsynced({ data: { labels: [PLAIN_LABEL] } }), config, /exactly one/],
    ["no labels at all", unsynced({ data: { labels: undefined } }), config, /exactly one/],
    ["an external_id of the old integration", unsynced({ data: { external_id: "123456" } }), config, /event|not synced/],
    ["an external_source that is set", unsynced({ data: { external_source: "jira" } }), config, /event|not synced/],
    ["a work item created by GitHub Sync", unsynced({ data: { created_by_id: "sync-user" } }), config, /GitHub Sync/],
    ["a label put by GitHub Sync", updated({ label_ids: [] }, { updated_by_id: "sync-user" }), config, /GitHub Sync/],
    ["a repository that is not in REPOS", unsynced(), { ...config, repos: { [OTHER_REPO]: PROJECT_ID } }, /not enabled/],
    ["a work item of another project", unsynced({ data: { project_id: OTHER_PROJECT_ID } }), config, /project/],
    ["an update of neither the labels nor the state", updated({ name: "old title" }), config, /neither/],
    ["an update without previous_attributes", updated(undefined), config, /neither/],
  ];
  for (const [name, payload, usedConfig, reason] of ignoredCases) {
    it(`does not create an issue for ${name}`, () => {
      const decision = decideDispatch(payload, usedConfig);
      assert.deepEqual(Object.keys(decision), ["ignore"]);
      assert.match(decision.ignore, reason);
    });
  }

  function syncedWith(repo, previousAttributes) {
    return updated(previousAttributes, { external_source: "github", external_id: `${repo}#7` });
  }

  it("says which labels are repository labels when the labels of a synced work item change", () => {
    const { inputs } = decideDispatch(syncedWith(DEMO_REPO, { label_ids: [] }), config);
    assert.equal(inputs.issue_number, "7");
    assert.deepEqual(JSON.parse(inputs.previous_values), {
      labels: [],
      repository_labels: [DEMO_LABEL],
    });
  });

  it("leaves out of repository_labels the labels of repositories of another project", () => {
    const usedConfig = {
      ...config,
      repos: { ...config.repos, "PACO-Interceptor/elsewhere": OTHER_PROJECT_ID },
      repositoryLabels: { [DEMO_LABEL]: DEMO_REPO, [SECOND_LABEL]: "PACO-Interceptor/elsewhere" },
    };
    const { inputs } = decideDispatch(syncedWith(DEMO_REPO, { label_ids: [] }), usedConfig);
    assert.deepEqual(JSON.parse(inputs.previous_values).repository_labels, [DEMO_LABEL]);
  });

  const issueFieldCases = [
    ["the priority", { priority: "none" }, { priority: true }],
    ["the start date", { start_date: null }, { start_date: true }],
    ["the due date", { target_date: "2026-12-01" }, { target_date: true }],
  ];
  for (const [name, previousAttributes, expectedPreviousValues] of issueFieldCases) {
    it(`says that ${name} of a synced work item changed`, () => {
      const { inputs } = decideDispatch(syncedWith(DEMO_REPO, previousAttributes), config);
      assert.equal(inputs.issue_number, "7");
      assert.deepEqual(JSON.parse(inputs.previous_values), expectedPreviousValues);
    });

    it(`ignores a change of ${name} in a repository that is not in the variable`, () => {
      assert.match(
        decideDispatch(syncedWith(OTHER_REPO, previousAttributes), config).ignore,
        /synced field/,
      );
    });
  }

  // The switch: a repository that is not in the variable gets what it got before.
  const unchangedCases = [
    ["a state change", { state_id: "old-state" }],
    ["a label change", { label_ids: [PLAIN_LABEL] }],
  ];
  for (const [name, previousAttributes] of unchangedCases) {
    it(`sends exactly the same inputs as without the variable for ${name} of another repository`, () => {
      const payload = syncedWith(OTHER_REPO, previousAttributes);
      const { repositoryLabels, ...configWithoutVariable } = config;
      assert.deepEqual(
        decideDispatch(payload, config),
        decideDispatch(payload, configWithoutVariable),
      );
      assert.doesNotMatch(JSON.stringify(decideDispatch(payload, config)), /repository_labels/);
    });
  }
});

// The resync label starts a run that overwrites an issue with its work item, so
// when it is sent, and when it is not, is always tested.
describe("decideDispatch with a resync label", () => {
  const REPO = "PACO-Interceptor/demo";
  const PROJECT_ID = "project-1";
  const RESYNC_LABEL = "00000000-0000-4000-8000-0000000000e1";
  const OTHER_LABEL = "00000000-0000-4000-8000-0000000000e2";
  const REPOSITORY_LABEL = "00000000-0000-4000-8000-0000000000e3";
  const configWithoutResync = {
    repos: { [REPO]: PROJECT_ID },
    githubSyncUserId: "sync-user",
  };
  const config = { ...configWithoutResync, resyncLabels: [RESYNC_LABEL] };

  function labelledWith({
    before = [OTHER_LABEL],
    now = [OTHER_LABEL, RESYNC_LABEL],
    data = {},
  } = {}) {
    return {
      event: "workitem.updated",
      previous_attributes: { label_ids: before },
      data: {
        id: "work-item-1",
        project_id: PROJECT_ID,
        external_source: "github",
        external_id: `${REPO}#7`,
        updated_by_id: "a-person",
        label_ids: now,
        ...data,
      },
    };
  }

  const resyncValues = {
    resync: true,
    name: true,
    state: true,
    description: true,
    assignees: [],
    labels: [],
  };

  function assertResync(payload, usedConfig, expectedPreviousValues) {
    const { repo, inputs } = decideDispatch(payload, usedConfig);
    assert.equal(repo, REPO);
    const { previous_values: previousValues, ...otherInputs } = inputs;
    assert.deepEqual(otherInputs, {
      work_item_id: "work-item-1",
      issue_number: "7",
      plane_user_id: "a-person",
    });
    assert.deepEqual(JSON.parse(previousValues), expectedPreviousValues);
  }

  it("asks for everything when the label is put on a synced work item", () => {
    assertResync(labelledWith(), config, resyncValues);
  });

  it("asks for priority and dates too in a repository with a repository label", () => {
    const usedConfig = { ...config, repositoryLabels: { [REPOSITORY_LABEL]: REPO } };
    assertResync(labelledWith(), usedConfig, {
      ...resyncValues,
      priority: true,
      start_date: true,
      target_date: true,
      repository_labels: [REPOSITORY_LABEL],
    });
  });

  it("reads the current labels when they come as objects in labels", () => {
    const payload = labelledWith({
      data: { label_ids: undefined, labels: [{ id: RESYNC_LABEL }] },
    });
    assertResync(payload, config, resyncValues);
  });

  it("sends the usual label change when the resync label was already there", () => {
    const payload = labelledWith({
      before: [RESYNC_LABEL],
      now: [RESYNC_LABEL, OTHER_LABEL],
    });
    const { inputs } = decideDispatch(payload, config);
    assert.deepEqual(JSON.parse(inputs.previous_values), { labels: [RESYNC_LABEL] });
  });

  it("resyncs even when updated_by_id is GitHub Sync, because a label change does not update it", () => {
    const payload = labelledWith({ data: { updated_by_id: "sync-user" } });
    const { repo, inputs } = decideDispatch(payload, config);
    assert.equal(repo, REPO);
    assert.equal(JSON.parse(inputs.previous_values).resync, true);
  });

  it("decides as before without resync labels in the configuration", () => {
    const { inputs } = decideDispatch(labelledWith(), configWithoutResync);
    assert.deepEqual(JSON.parse(inputs.previous_values), { labels: [OTHER_LABEL] });
  });

  const notResyncedCases = [
    ["a work item of another project", { project_id: "project-2" }, /project/],
    ["a repository that is not in REPOS", { external_id: "PACO-Interceptor/other#7" }, /not enabled/],
    ["a work item from elsewhere", { external_source: "jira" }, /not synced/],
  ];
  for (const [name, data, reason] of notResyncedCases) {
    it(`does not resync ${name}`, () => {
      assert.match(decideDispatch(labelledWith({ data }), config).ignore, reason);
    });
  }
});

describe("decideCommentDispatches", () => {
  const DEMO_REPO = "PACO-Interceptor/demo";
  const SECOND_REPO = "PACO-Interceptor/second";
  const config = {
    repos: {
      [DEMO_REPO]: "project-1",
      [SECOND_REPO]: "project-1",
      "PACO-Interceptor/without-label": "project-1",
      "PACO-Interceptor/elsewhere": "project-2",
    },
    githubSyncUserId: "sync-user",
    repositoryLabels: {
      "label-1": DEMO_REPO,
      "label-2": SECOND_REPO,
      "label-3": "PACO-Interceptor/elsewhere",
    },
  };

  /** A delivery with the shape Plane documents; `comment` overrides keys of the comment. */
  function commentEvent(action, comment = {}) {
    return {
      event: `workitem.comment.${action}`,
      data: {
        id: "work-item-1",
        comment: { id: "comment-1", issue_id: "work-item-1", actor_id: "a-person", ...comment },
      },
    };
  }

  function expectedFor(repos, previousValues) {
    return {
      dispatches: repos.map((repo) => ({
        repo,
        inputs: {
          work_item_id: "work-item-1",
          issue_number: "0",
          plane_user_id: "a-person",
          previous_values: JSON.stringify(previousValues),
        },
      })),
    };
  }

  const allLabelledRepos = [DEMO_REPO, SECOND_REPO, "PACO-Interceptor/elsewhere"];

  it("asks every repository with a label, because the delivery does not name the project", () => {
    assert.deepEqual(
      decideCommentDispatches(commentEvent("created"), config),
      expectedFor(allLabelledRepos, { comment: "comment-1", created: true }),
    );
  });

  it("asks only the repositories of the project when the delivery names it", () => {
    assert.deepEqual(
      decideCommentDispatches(commentEvent("created", { project_id: "project-1" }), config),
      expectedFor([DEMO_REPO, SECOND_REPO], { comment: "comment-1", created: true }),
    );
  });

  it("does not say that an edited comment was created", () => {
    assert.deepEqual(
      decideCommentDispatches(commentEvent("updated"), config),
      expectedFor(allLabelledRepos, { comment: "comment-1" }),
    );
  });

  it("reads a deleted comment from previous_attributes", () => {
    const payload = {
      event: "workitem.comment.deleted",
      data: {},
      previous_attributes: { id: "comment-1", issue_id: "work-item-1", actor_id: "a-person" },
    };
    assert.deepEqual(
      decideCommentDispatches(payload, config),
      expectedFor(allLabelledRepos, { comment: "comment-1" }),
    );
  });

  /** A deletion as Plane sends it: `data` is the work item and the comment comes before it. */
  function realDeletion(comment = {}) {
    return {
      event: "workitem.comment.deleted",
      data: {
        id: "work-item-1",
        name: "a work item",
        state_id: "state-1",
        label_ids: ["label-1"],
        project_id: "project-1",
        external_source: "github",
        external_id: `${DEMO_REPO}#7`,
        updated_by_id: "sync-user",
        sequence_id: 7,
      },
      previous_attributes: {
        id: "comment-1",
        access: "INTERNAL",
        actor_id: "a-person",
        issue_id: "work-item-1",
        project_id: "project-1",
        deleted_at: "2026-12-17T10:00:00Z",
        external_id: null,
        external_source: null,
        created_by_id: "a-person",
        deleted_by_id: "a-person",
        ...comment,
      },
    };
  }

  it("reads a deleted comment when data is its work item, synced from GitHub", () => {
    assert.deepEqual(
      decideCommentDispatches(realDeletion(), config),
      expectedFor([DEMO_REPO, SECOND_REPO], { comment: "comment-1" }),
    );
  });

  it("ignores the deletion of a comment copied from GitHub", () => {
    const decision = decideCommentDispatches(realDeletion({ external_source: "github" }), config);
    assert.deepEqual(Object.keys(decision), ["ignore"]);
    assert.match(decision.ignore, /copied from GitHub/);
  });

  it("reads a comment that comes flat in data", () => {
    const payload = {
      event: "workitem.comment.created",
      data: { id: "comment-1", issue_id: "work-item-1", actor_id: "a-person" },
    };
    assert.deepEqual(
      decideCommentDispatches(payload, config),
      expectedFor(allLabelledRepos, { comment: "comment-1", created: true }),
    );
  });

  // Without these two the copy of a GitHub comment would come back to GitHub.
  const ignoredCases = [
    ["a comment copied from GitHub", commentEvent("created", { external_source: "github" }), config, /copied from GitHub/],
    ["a comment of GitHub Sync", commentEvent("created", { actor_id: "sync-user" }), config, /GitHub Sync/],
    ["a comment of a project without labelled repositories", commentEvent("created", { project_id: "project-3" }), config, /REPOSITORY_LABELS/],
    ["a comment without REPOSITORY_LABELS", commentEvent("created"), { repos: config.repos, githubSyncUserId: "sync-user" }, /REPOSITORY_LABELS/],
  ];
  for (const [name, payload, usedConfig, reason] of ignoredCases) {
    it(`ignores ${name}`, () => {
      const decision = decideCommentDispatches(payload, usedConfig);
      assert.deepEqual(Object.keys(decision), ["ignore"]);
      assert.match(decision.ignore, reason);
    });
  }

  it("says which keys came, and none of their values, when the ids cannot be read", () => {
    const payload = {
      event: "workitem.comment.deleted",
      data: {},
      previous_attributes: { id: "comment-1", comment_stripped: "private text" },
    };
    const { ignore } = decideCommentDispatches(payload, config);
    assert.match(ignore, /comment_stripped/);
    assert.doesNotMatch(ignore, /private text/);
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

// What the scheduled check reads and compares decides when a run that rewrites
// the text of an issue is started.
describe("descriptionCandidates", () => {
  const REPO = "PACO-Interceptor/demo";
  const PROJECT_ID = "project-1";
  const NOW_MS = Date.parse("2026-12-17T12:00:00Z");
  const config = {
    repos: { [REPO]: PROJECT_ID, "PACO-Interceptor/not-listed": PROJECT_ID },
    descriptionRepos: [REPO],
  };

  function workItem(overrides = {}) {
    return {
      id: "work-item-1",
      project: PROJECT_ID,
      external_source: "github",
      external_id: `${REPO}#7`,
      updated_at: "2026-12-17T11:55:00Z",
      ...overrides,
    };
  }

  it("takes a synced work item of a listed repository updated within the window", () => {
    assert.deepEqual(descriptionCandidates([workItem()], config, NOW_MS), [
      { repo: REPO, issueNumber: "7", workItem: workItem() },
    ]);
  });

  it("takes one updated exactly at the start of the window", () => {
    const atTheLimit = workItem({ updated_at: "2026-12-17T11:50:00Z" });
    assert.equal(descriptionCandidates([atTheLimit], config, NOW_MS).length, 1);
  });

  const leftOut = [
    ["updated before the window", { updated_at: "2026-12-17T11:49:59Z" }],
    ["without a readable date", { updated_at: null }],
    ["from elsewhere", { external_source: "jira" }],
    ["without external_id", { external_id: null }],
    ["of a comment id", { external_id: `${REPO}#7/comment/1` }],
    ["of a repository that is not listed", { external_id: "PACO-Interceptor/not-listed#7" }],
    ["of another project", { project: "project-2" }],
  ];
  for (const [name, overrides] of leftOut) {
    it(`leaves out a work item ${name}`, () => {
      assert.deepEqual(descriptionCandidates([workItem(overrides)], config, NOW_MS), []);
    });
  }

  it("does not depend on the order of the list", () => {
    const old = workItem({ id: "old", updated_at: "2026-12-01T00:00:00Z" });
    assert.equal(descriptionCandidates([old, workItem()], config, NOW_MS).length, 1);
  });

  it("stops at 15 candidates and says so", (context) => {
    const warning = context.mock.method(console, "warn", () => {});
    const workItems = Array.from({ length: 16 }, (_, index) =>
      workItem({ external_id: `${REPO}#${index + 1}` }));
    assert.equal(descriptionCandidates(workItems, config, NOW_MS).length, 15);
    assert.equal(warning.mock.callCount(), 1);
  });
});

describe("syncReferenceOf", () => {
  const reference = (workItemId, githubHash, planeHash) =>
    `<!-- plane-sync work-item=${workItemId} github=${githubHash} plane=${planeHash} -->`;

  it("reads the hashes of the reference of the work item", () => {
    const body = `text\n\n---\nPlane work item: [X-1](u) ${reference("work-item-1", "aa11", "bb22")}`;
    assert.deepEqual(syncReferenceOf(body, "work-item-1"), { githubHash: "aa11", planeHash: "bb22" });
  });

  it("takes the last one, because the footer is at the end", () => {
    const body = `${reference("work-item-1", "aa11", "bb22")}\ntext\n${reference("work-item-1", "cc33", "dd44")}`;
    assert.deepEqual(syncReferenceOf(body, "work-item-1"), { githubHash: "cc33", planeHash: "dd44" });
  });

  it("is null for the reference of another work item", () => {
    assert.equal(syncReferenceOf(reference("work-item-2", "aa11", "bb22"), "work-item-1"), null);
  });

  for (const body of [null, "", "Plane work item: [X-1](u)"]) {
    it(`is null without a reference (${JSON.stringify(body)})`, () => {
      assert.equal(syncReferenceOf(body, "work-item-1"), null);
    });
  }
});

describe("sha256Hex", () => {
  it("gives what sha256sum gives in the workflow, also with accents", async () => {
    // printf %s 'Descripción añadida en Plane: ñandú, camión' | sha256sum
    assert.equal(
      await sha256Hex("Descripción añadida en Plane: ñandú, camión"),
      "685c617a2146b27406a1a1564bb7cc2ac0133662346be6dde3e6d96df8dd4be4",
    );
  });
});
