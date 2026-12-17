// Logic of the Worker that receives Plane's webhook, and checks on a schedule for
// descriptions edited in Plane, and starts the sync workflow in the repository of
// the issue (see worker.mjs). Only web APIs are used
// (no Buffer, no node:*): a Cloudflare Worker has no Node APIs by default, while
// Node has these, so the tests run without installing anything.

const ORGANIZATION = "PACO-Interceptor";
const WORKFLOW_FILE = "plane-sync.yml";
const WORKFLOW_REF = "main";

const WORK_ITEM_UPDATED_EVENT = "workitem.updated";
const WORK_ITEM_CREATED_EVENT = "workitem.created";
// Sent as `issue_number`: the workflow finds or creates the issue from the work
// item. It is a value of an input that callers already declare.
const ISSUE_NUMBER_FROM_WORK_ITEM = "0";
// Keys of `previous_attributes` as Plane names them.
const STATE_ATTRIBUTE = "state_id";
const NAME_ATTRIBUTE = "name";
// Lists of ids, by the key they get in the input `previous_values`.
const ID_LIST_ATTRIBUTES = { assignees: "assignee_ids", labels: "label_ids" };
// The organization's issue fields, named as Plane names them. Only sent for
// repositories that have a repository label.
const ISSUE_FIELD_ATTRIBUTES = ["priority", "start_date", "target_date"];
const SYNCED_EXTERNAL_SOURCE = "github";
// The number must end the id: comments synced to Plane have longer ids.
const ISSUE_EXTERNAL_ID_PATTERN = new RegExp(
  `^(${ORGANIZATION}/([A-Za-z0-9_.-]+))#([0-9]+)$`,
);

const GITHUB_API_URL = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
// GitHub answers 403 to requests without a User-Agent, and Workers add none.
const USER_AGENT = "plane-webhook-worker";
const MAX_ERROR_TEXT_LENGTH = 500;

const PLANE_API_URL = "https://api.plane.so/api/v1";
const PLANE_WORKSPACE = "interceptor";
// Only the first page is read, one request per project: with more work items than
// this, the check relies on Plane returning the last updated ones first.
const PLANE_PAGE_SIZE = 100;
const PLANE_RATE_LIMIT_HEADER = "X-RateLimit-Remaining";
// Twice the interval of the Cron Trigger, so that one skipped run loses nothing.
const DESCRIPTION_CHECK_WINDOW_MINUTES = 10;
// Each candidate can take two subrequests, and the free plan allows 50 per run.
const MAX_DESCRIPTION_CANDIDATES = 15;
// The reference the sync workflow leaves in the footer of an issue (`link_line`).
const SYNC_REFERENCE_PATTERN =
  /<!-- plane-sync work-item=([^ ]+) github=([0-9a-f]+) plane=([0-9a-f]+) -->/g;

const SECONDS_PER_MINUTE = 60;
const MILLISECONDS_PER_SECOND = 1000;
// Backdated, as GitHub recommends, in case this clock is ahead of theirs.
const JWT_BACKDATE_SECONDS = 60;
// GitHub refuses App tokens that live longer than 10 minutes.
const JWT_LIFETIME_SECONDS = 540;

const HEX_PATTERN = /^([0-9a-f]{2})+$/i;
const HEX_RADIX = 16;
const HEX_CHARACTERS_PER_BYTE = 2;

const DER_SEQUENCE_TAG = 0x30;
const DER_OCTET_STRING_TAG = 0x04;
// Lengths from this value on do not fit in one byte: the first byte then says
// how many bytes the length takes.
const DER_LONG_FORM_THRESHOLD = 0x80;
const BITS_PER_BYTE = 8;
const BYTE_MASK = 0xff;
// PKCS#8 version 0 followed by the algorithm identifier of rsaEncryption.
const PKCS8_RSA_PREFIX = [
  0x02, 0x01, 0x00,
  0x30, 0x0d,
  0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
  0x05, 0x00,
];

const textEncoder = new TextEncoder();

/**
 * Says whether `signatureHeader` is the hex HMAC-SHA256 of `rawBody` with `secret`.
 * A missing or malformed header is a false, not an error, so the caller answers 401.
 */
export async function verifySignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !HEX_PATTERN.test(signatureHeader)) return false;
  const signature = Uint8Array.from(
    signatureHeader.match(/../g),
    (hexByte) => parseInt(hexByte, HEX_RADIX),
  );
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  // `verify` compares in constant time, unlike comparing two hex strings.
  return crypto.subtle.verify("HMAC", key, signature, textEncoder.encode(rawBody));
}

/** Plane sends `previous_attributes` as an object or as a JSON string such as "{}". */
function parsePreviousAttributes(previousAttributes) {
  if (typeof previousAttributes !== "string") return previousAttributes;
  try {
    return JSON.parse(previousAttributes);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // Unreadable means no change can be proved, which is ignored.
    return null;
  }
}

/**
 * Says which synced fields other than the state changed, in the shape the workflow
 * reads: `{name: true, assignees: [ids before], labels: [ids before]}`, with only
 * the keys of what changed. The previous title is free text and is not needed.
 */
function previousValuesOfSyncedFields(previousAttributes) {
  const previousValues = {};
  if (Object.hasOwn(previousAttributes, NAME_ATTRIBUTE)) previousValues.name = true;
  for (const [field, attribute] of Object.entries(ID_LIST_ATTRIBUTES)) {
    if (!Object.hasOwn(previousAttributes, attribute)) continue;
    const previousIds = previousAttributes[attribute] ?? [];
    // Dropped instead of throwing: a 500 is retried, and repeated ones make Plane
    // disable the webhook, for closing and reopening too.
    if (!Array.isArray(previousIds)) {
      console.warn(`Ignoring ${attribute}: its previous value is not a list`);
      continue;
    }
    previousValues[field] = previousIds.map((item) => String(item?.id ?? item));
  }
  return previousValues;
}

/**
 * Ids of the labels that stand for a repository and can be on a work item of
 * `projectId`: all of them, but the ones of a repository of another project.
 */
function repositoryLabelIdsOf(projectId, config) {
  return Object.entries(config.repositoryLabels ?? {})
    .filter(([, repo]) => !Object.hasOwn(config.repos, repo) || config.repos[repo] === projectId)
    .map(([labelId]) => labelId);
}

/** Says whether something new is enabled for `repo`, that is, a label stands for it. */
function hasRepositoryLabel(repo, config) {
  return Object.values(config.repositoryLabels ?? {}).includes(repo);
}

/**
 * Decides whether a delivery about a work item without issue asks for one.
 * Returns `{repo, inputs}` or `{ignore: reason}`, like `decideDispatch`.
 */
function decideIssueCreation(payload, config) {
  const workItem = payload.data;
  if (payload.event === WORK_ITEM_UPDATED_EVENT) {
    const previousAttributes = parsePreviousAttributes(payload.previous_attributes) ?? {};
    const mayNowAskForIssue = [ID_LIST_ATTRIBUTES.labels, STATE_ATTRIBUTE]
      .some((attribute) => Object.hasOwn(previousAttributes, attribute));
    if (!mayNowAskForIssue) return { ignore: "neither the labels nor the state changed" };
  }
  // Read tolerantly: Plane names this list differently in different answers.
  const labels = workItem.label_ids ?? workItem.labels;
  const labelIds = Array.isArray(labels) ? labels.map((item) => String(item?.id ?? item)) : [];
  const mappedLabelIds = Object.keys(config.repositoryLabels)
    .filter((labelId) => labelIds.includes(labelId));
  if (mappedLabelIds.length !== 1) {
    return { ignore: "the work item does not have exactly one repository label" };
  }
  const [labelId] = mappedLabelIds;
  const repo = config.repositoryLabels[labelId];
  if (!Object.hasOwn(config.repos, repo)) {
    return { ignore: "the repository is not enabled in REPOS" };
  }
  if (config.repos[repo] !== workItem.project_id) {
    return { ignore: "the work item is not in the project of its repository" };
  }
  const author = workItem.updated_by_id ?? workItem.created_by_id;
  if (author === config.githubSyncUserId) {
    return { ignore: "the change was written by GitHub Sync" };
  }
  return {
    repo,
    inputs: {
      work_item_id: String(workItem.id),
      issue_number: ISSUE_NUMBER_FROM_WORK_ITEM,
      plane_user_id: String(author ?? ""),
      previous_values: JSON.stringify({
        create_issue: labelId,
        repository_labels: repositoryLabelIdsOf(workItem.project_id, config),
      }),
    },
  };
}

/** Says whether `delivery` put one of the resync labels on its work item. */
function addsResyncLabel(payload, config) {
  const resyncLabels = config.resyncLabels ?? [];
  if (resyncLabels.length === 0) return false;
  const previousAttributes = parsePreviousAttributes(payload.previous_attributes) ?? {};
  const previousLabels = previousAttributes[ID_LIST_ATTRIBUTES.labels] ?? [];
  if (!Object.hasOwn(previousAttributes, ID_LIST_ATTRIBUTES.labels) || !Array.isArray(previousLabels)) {
    return false;
  }
  // Read tolerantly: Plane names this list differently in different answers.
  const currentLabels = payload.data?.label_ids ?? payload.data?.labels;
  if (!Array.isArray(currentLabels)) return false;
  const idOf = (item) => String(item?.id ?? item);
  const previousIds = previousLabels.map(idOf);
  return currentLabels.map(idOf)
    .some((id) => resyncLabels.includes(id) && !previousIds.includes(id));
}

/**
 * Decides whether a delivery that put a resync label on a work item asks to copy
 * the whole work item to its issue. Returns `{repo, inputs}`, or null when it is
 * not a resync and the delivery is decided as any other.
 */
function decideResync(payload, config) {
  if (!addsResyncLabel(payload, config)) return null;
  const workItem = payload.data;
  if (workItem.external_source !== SYNCED_EXTERNAL_SOURCE) return null;
  const match = ISSUE_EXTERNAL_ID_PATTERN.exec(workItem.external_id ?? "");
  if (!match) return null;
  const [, repo, , issueNumber] = match;
  if (!Object.hasOwn(config.repos, repo) || config.repos[repo] !== workItem.project_id) return null;
  // No GitHub Sync filter here: Plane does not update updated_by_id when only the
  // labels change, so it still names whoever wrote the work item last, often
  // GitHub Sync. There is no loop: the workflow never puts this label in Plane.
  // With empty previous lists the workflow adds everything the work item has and
  // removes nothing, so what is only on GitHub stays.
  const previousValues = {
    resync: true,
    name: true,
    state: true,
    description: true,
    assignees: [],
    labels: [],
  };
  if (hasRepositoryLabel(repo, config)) {
    for (const attribute of ISSUE_FIELD_ATTRIBUTES) previousValues[attribute] = true;
    previousValues.repository_labels = repositoryLabelIdsOf(workItem.project_id, config);
  }
  return {
    repo,
    inputs: {
      work_item_id: String(workItem.id),
      issue_number: issueNumber,
      plane_user_id: String(workItem.updated_by_id ?? ""),
      previous_values: JSON.stringify(previousValues),
    },
  };
}

/**
 * Decides what a webhook delivery about a work item asks for.
 *
 * @param payload Parsed body of the delivery.
 * @param config `{repos: {"<owner>/<repo>": "<Plane project id>"}, githubSyncUserId,
 *   repositoryLabels: {"<Plane label id>": "<owner>/<repo>"},
 *   resyncLabels: ["<Plane label id>"]}`. Without `repositoryLabels`, or for a
 *   repository that no label stands for, only the state, title, assignees and
 *   labels of synced work items are sent. Without `resyncLabels` no resync is asked.
 * @returns `{repo, inputs}` for the workflow to start, or `{ignore: reason}`.
 */
export function decideDispatch(payload, config) {
  const isWorkItemEvent = payload.event === WORK_ITEM_UPDATED_EVENT ||
    payload.event === WORK_ITEM_CREATED_EVENT;
  const workItemHasNoExternalLink = payload.data &&
    !payload.data.external_source && !payload.data.external_id;
  const someLabelIsMapped = Object.keys(config.repositoryLabels ?? {}).length > 0;
  if (isWorkItemEvent && workItemHasNoExternalLink && someLabelIsMapped) {
    return decideIssueCreation(payload, config);
  }
  if (payload.event !== WORK_ITEM_UPDATED_EVENT) {
    return { ignore: `event is not ${WORK_ITEM_UPDATED_EVENT}` };
  }
  // Instead of the usual label change: one run that copies everything.
  const resync = decideResync(payload, config);
  if (resync) return resync;
  const previousAttributes = parsePreviousAttributes(payload.previous_attributes);
  if (!previousAttributes) {
    return { ignore: "neither the state nor a synced field changed" };
  }
  const stateChanged = Object.hasOwn(previousAttributes, STATE_ATTRIBUTE);
  const previousValues = previousValuesOfSyncedFields(previousAttributes);
  // Whether these count is only known once the repository is.
  const changedIssueFields = ISSUE_FIELD_ATTRIBUTES
    .filter((attribute) => Object.hasOwn(previousAttributes, attribute));
  const nothingSynced = { ignore: "neither the state nor a synced field changed" };
  if (!stateChanged && Object.keys(previousValues).length === 0 && changedIssueFields.length === 0) {
    return nothingSynced;
  }
  const workItem = payload.data;
  if (workItem?.external_source !== SYNCED_EXTERNAL_SOURCE) {
    return { ignore: "the work item is not synced from GitHub" };
  }
  const match = ISSUE_EXTERNAL_ID_PATTERN.exec(workItem?.external_id ?? "");
  if (!match) {
    return { ignore: `external_id is not an issue of ${ORGANIZATION}` };
  }
  const [, repo, , issueNumber] = match;
  if (hasRepositoryLabel(repo, config)) {
    for (const attribute of changedIssueFields) previousValues[attribute] = true;
  }
  const fieldsChanged = Object.keys(previousValues).length > 0;
  if (!stateChanged && !fieldsChanged) return nothingSynced;
  if (!Object.hasOwn(config.repos, repo)) {
    return { ignore: "the repository is not enabled in REPOS" };
  }
  if (config.repos[repo] !== workItem.project_id) {
    return { ignore: "the work item is not in the project of its repository" };
  }
  // The GitHub to Plane sync writes with this account: sending its changes
  // back would be an echo. Not for labels and assignees: Plane does not update
  // updated_by_id when only they change, so it can still name GitHub Sync after
  // a person changed them, and ignoring it lost that change. Their echo is
  // harmless: the workflow finds the issue already has them and changes nothing.
  const listsChanged = previousValues.labels !== undefined || previousValues.assignees !== undefined;
  if (workItem.updated_by_id === config.githubSyncUserId && !listsChanged) {
    return { ignore: "the change was written by GitHub Sync" };
  }
  const inputs = {
    work_item_id: String(workItem.id),
    issue_number: issueNumber,
    plane_user_id: String(workItem.updated_by_id ?? ""),
  };
  // Left out when only the state changed: without it the workflow only closes or
  // reopens, and a caller that does not declare the input keeps working.
  if (fieldsChanged) {
    if (previousValues.labels && hasRepositoryLabel(repo, config)) {
      previousValues.repository_labels = repositoryLabelIdsOf(workItem.project_id, config);
    }
    inputs.previous_values = JSON.stringify(
      stateChanged ? { ...previousValues, state: true } : previousValues,
    );
  }
  return { repo, inputs };
}

// Plane documents `workitem.comment.<action>`; the older names are accepted too.
const COMMENT_EVENT_PATTERN = /^(workitem|work_item|issue)[._]comment/i;

/** Says whether a delivery is about a comment of a work item. */
export function isCommentEvent(payload) {
  return COMMENT_EVENT_PATTERN.test(payload.event ?? "");
}

/**
 * Reads from a comment delivery what is needed to route it. Read tolerantly: a
 * deletion brings the comment in `previous_attributes` and its work item in `data`,
 * so `data` is only the comment if it names a work item. Otherwise the comment
 * comes inside `data.comment` next to the id of its work item.
 */
function readComment(payload) {
  const data = payload.data ?? {};
  const previousAttributes = parsePreviousAttributes(payload.previous_attributes) ?? {};
  const isFlatInData = ["issue_id", "issue", "work_item_id", "work_item"]
    .some((key) => data[key] !== undefined);
  const comment = data.comment ?? previousAttributes.comment ??
    (isFlatInData ? data : previousAttributes);
  return {
    id: comment.id,
    workItemId: comment.issue_id ?? comment.issue ?? comment.work_item_id ??
      comment.work_item ?? (data.comment ? data.id : undefined),
    projectId: comment.project_id ?? comment.project ?? data.project_id,
    authorId: comment.actor_id ?? comment.actor ?? comment.created_by_id ?? comment.created_by,
    externalSource: comment.external_source,
  };
}

/**
 * Decides what a webhook delivery about a comment asks for.
 *
 * @param payload Parsed body of the delivery.
 * @param config As in `decideDispatch`.
 * @returns `{dispatches: [{repo, inputs}]}`, one per repository that may have the
 *   issue of the work item (the workflow finds out which), or `{ignore: reason}`.
 */
export function decideCommentDispatches(payload, config) {
  const comment = readComment(payload);
  if (!comment.id || !comment.workItemId) {
    // Only the names of the keys: they show the real shape in the logs of the
    // Worker without logging what somebody wrote.
    const previousAttributes = parsePreviousAttributes(payload.previous_attributes) ?? {};
    const keys = {
      data: Object.keys(payload.data ?? {}),
      "data.comment": Object.keys(payload.data?.comment ?? {}),
      previous_attributes: Object.keys(previousAttributes),
    };
    return { ignore: `the ids of the comment could not be read; keys: ${JSON.stringify(keys)}` };
  }
  if (comment.externalSource === SYNCED_EXTERNAL_SOURCE) {
    return { ignore: "the comment was copied from GitHub" };
  }
  if (comment.authorId === config.githubSyncUserId) {
    return { ignore: "the comment was written by GitHub Sync" };
  }
  const repos = Object.entries(config.repos)
    .filter(([repo, projectId]) => hasRepositoryLabel(repo, config) &&
      (comment.projectId === undefined || comment.projectId === projectId))
    .map(([repo]) => repo);
  if (repos.length === 0) {
    return { ignore: "no repository of the project of the comment is in REPOSITORY_LABELS" };
  }
  const previousValues = { comment: String(comment.id) };
  if (/created$/i.test(payload.event)) previousValues.created = true;
  const inputs = {
    work_item_id: String(comment.workItemId),
    issue_number: ISSUE_NUMBER_FROM_WORK_ITEM,
    plane_user_id: String(comment.authorId ?? ""),
    previous_values: JSON.stringify(previousValues),
  };
  return { dispatches: repos.map((repo) => ({ repo, inputs })) };
}

function bytesToBase64Url(bytes) {
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function jsonToBase64Url(value) {
  return bytesToBase64Url(textEncoder.encode(JSON.stringify(value)));
}

/** Encodes one DER element: its tag, the length of its content and the content. */
function derElement(tag, content) {
  const lengthBytes = [];
  if (content.length < DER_LONG_FORM_THRESHOLD) {
    lengthBytes.push(content.length);
  } else {
    for (let rest = content.length; rest > 0; rest >>= BITS_PER_BYTE) {
      lengthBytes.unshift(rest & BYTE_MASK);
    }
    lengthBytes.unshift(DER_LONG_FORM_THRESHOLD | lengthBytes.length);
  }
  return new Uint8Array([tag, ...lengthBytes, ...content]);
}

/**
 * GitHub hands out App keys as PKCS#1 ("BEGIN RSA PRIVATE KEY") and Web Crypto
 * only imports PKCS#8, so the key is wrapped here and the .pem can be pasted as is.
 */
function pkcs1PemToPkcs8(pemPkcs1) {
  const base64 = pemPkcs1.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  const pkcs1 = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  return derElement(DER_SEQUENCE_TAG, [
    ...PKCS8_RSA_PREFIX,
    ...derElement(DER_OCTET_STRING_TAG, pkcs1),
  ]);
}

/** Returns a signed JWT that authenticates as the GitHub App `appId`. */
export async function githubAppJwt(appId, pemPkcs1) {
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs1PemToPkcs8(pemPkcs1),
    algorithm,
    false,
    ["sign"],
  );
  const nowSeconds = Math.floor(Date.now() / MILLISECONDS_PER_SECOND);
  const issuedAt = nowSeconds - JWT_BACKDATE_SECONDS;
  const unsigned = [
    jsonToBase64Url({ alg: "RS256", typ: "JWT" }),
    jsonToBase64Url({ iss: appId, iat: issuedAt, exp: issuedAt + JWT_LIFETIME_SECONDS }),
  ].join(".");
  const signature = await crypto.subtle.sign(algorithm, key, textEncoder.encode(unsigned));
  return `${unsigned}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

/** Calls GitHub's API and returns the response, or throws with its status and text. */
async function callGitHub(fetchFn, method, path, token, body) {
  const response = await fetchFn(`${GITHUB_API_URL}${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": USER_AGENT,
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const text = (await response.text()).slice(0, MAX_ERROR_TEXT_LENGTH);
    throw new Error(`GitHub answered ${response.status} to ${method} ${path}: ${text}`);
  }
  return response;
}

/**
 * Returns a token of the GitHub App described by `env.GITHUB_APP_ID` and
 * `env.GITHUB_APP_PRIVATE_KEY`, limited to `repo` ("owner/name") and to `permissions`.
 * Throws with GitHub's status and text if any of the calls is refused.
 */
export async function installationToken(repo, permissions, env, fetchFn) {
  const appToken = await githubAppJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY);
  const installationResponse = await callGitHub(
    fetchFn, "GET", `/repos/${repo}/installation`, appToken,
  );
  const { id: installationId } = await installationResponse.json();

  const repositoryName = repo.split("/")[1];
  const tokenResponse = await callGitHub(
    fetchFn, "POST", `/app/installations/${installationId}/access_tokens`, appToken,
    { repositories: [repositoryName], permissions },
  );
  const { token } = await tokenResponse.json();
  return token;
}

/** Starts the sync workflow of `repo` with `inputs`, using an installation `token`. */
export async function startWorkflow(repo, inputs, token, fetchFn) {
  await callGitHub(
    fetchFn, "POST", `/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
    token, { ref: WORKFLOW_REF, inputs },
  );
}

/**
 * Starts the sync workflow of `repo` ("owner/name") with `inputs`, as the GitHub App
 * described by `env.GITHUB_APP_ID` and `env.GITHUB_APP_PRIVATE_KEY`.
 * Throws with GitHub's status and text if any of the calls is refused.
 */
export async function dispatch(repo, inputs, env, fetchFn) {
  // Only Actions: the webhook must keep working while the App has no other permission.
  const token = await installationToken(repo, { actions: "write" }, env, fetchFn);
  await startWorkflow(repo, inputs, token, fetchFn);
}

/** Returns the issue `issueNumber` of `repo` as GitHub's API gives it. */
export async function readIssue(repo, issueNumber, token, fetchFn) {
  const response = await callGitHub(fetchFn, "GET", `/repos/${repo}/issues/${issueNumber}`, token);
  return response.json();
}

/**
 * Returns the work items of a Plane project, the last updated first if Plane
 * honours the order. Only one page is read.
 */
export async function recentWorkItems(projectId, apiKey, fetchFn) {
  const path = `/workspaces/${PLANE_WORKSPACE}/projects/${projectId}/work-items/`;
  const query = new URLSearchParams({ order_by: "-updated_at", per_page: String(PLANE_PAGE_SIZE) });
  const response = await fetchFn(`${PLANE_API_URL}${path}?${query}`, {
    headers: { "X-API-Key": apiKey, "User-Agent": USER_AGENT },
  });
  if (!response.ok) {
    const text = (await response.text()).slice(0, MAX_ERROR_TEXT_LENGTH);
    throw new Error(`Plane answered ${response.status} to GET ${path}: ${text}`);
  }
  const remaining = response.headers.get(PLANE_RATE_LIMIT_HEADER);
  if (remaining !== null) console.log(`Plane ${PLANE_RATE_LIMIT_HEADER}: ${remaining}`);
  const answer = await response.json();
  const workItems = Array.isArray(answer) ? answer : answer.results;
  if (!Array.isArray(workItems)) throw new Error(`Plane did not return a list to GET ${path}`);
  return workItems;
}

/**
 * Picks the work items whose description may have to be copied to their issue:
 * updated within the window and synced with an issue of a listed repository, in
 * the project of that repository. The window is checked here, item by item, so it
 * holds whatever order Plane returns.
 *
 * @param workItems Work items as Plane's REST API lists them, with `project`.
 * @param config `{repos: {"<owner>/<repo>": "<Plane project id>"}, descriptionRepos: ["<owner>/<repo>"]}`.
 * @param nowMs Current time in milliseconds since the epoch.
 * @returns `[{repo, issueNumber, workItem}]`.
 */
export function descriptionCandidates(workItems, config, nowMs) {
  const windowMs = DESCRIPTION_CHECK_WINDOW_MINUTES * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
  const candidates = [];
  for (const workItem of workItems) {
    // An unreadable date gives NaN, which fails the comparison.
    const updatedRecently = nowMs - Date.parse(workItem.updated_at) <= windowMs;
    if (!updatedRecently || workItem.external_source !== SYNCED_EXTERNAL_SOURCE) continue;
    const match = ISSUE_EXTERNAL_ID_PATTERN.exec(workItem.external_id ?? "");
    if (!match) continue;
    const [, repo, , issueNumber] = match;
    if (!config.descriptionRepos.includes(repo) || config.repos[repo] !== workItem.project) continue;
    candidates.push({ repo, issueNumber, workItem });
  }
  if (candidates.length > MAX_DESCRIPTION_CANDIDATES) {
    console.warn(
      `${candidates.length} work items were updated recently: only ${MAX_DESCRIPTION_CANDIDATES} are checked`,
    );
  }
  return candidates.slice(0, MAX_DESCRIPTION_CANDIDATES);
}

/**
 * Returns `{githubHash, planeHash}` from the last sync reference in `issueBody`, or
 * null if there is none or it is the reference of another work item.
 */
export function syncReferenceOf(issueBody, workItemId) {
  const last = [...(issueBody ?? "").matchAll(SYNC_REFERENCE_PATTERN)].at(-1);
  if (!last || last[1] !== workItemId) return null;
  return { githubHash: last[2], planeHash: last[3] };
}

/** Returns the hex SHA-256 of `text` as UTF-8, which is what the workflow stores. */
export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(text));
  return Array.from(
    new Uint8Array(digest),
    (byte) => byte.toString(HEX_RADIX).padStart(HEX_CHARACTERS_PER_BYTE, "0"),
  ).join("");
}
