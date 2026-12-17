// Cloudflare Worker that receives Plane's webhook and, when a person changed the
// work item of a GitHub issue or asked for an issue with a repository label, starts
// the sync workflow in the repository of that issue. Plane's webhook says nothing
// useful about descriptions, so with a Cron Trigger it also looks for the ones
// edited in Plane. It never touches the issue itself: the workflow does, with its
// own token.
//
// Environment: secrets PLANE_WEBHOOK_SECRET and GITHUB_APP_PRIVATE_KEY; variables
// GITHUB_APP_ID, GITHUB_SYNC_USER_ID, REPOS ({"<owner>/<repo>": "<Plane project id>"})
// and, optional, REPOSITORY_LABELS ({"<Plane label id>": "<owner>/<repo>"}), which
// switches on for those repositories what goes beyond the state, title, assignees
// and labels, and RESYNC_LABELS (["<Plane label id>"]), the ids of the label
// `resync` of each project, which copies the whole work item to its issue.
// The scheduled check of descriptions is off unless there are both the secret
// PLANE_API_KEY and the variable DESCRIPTION_SYNC_REPOS (["<owner>/<repo>"]), and
// needs the permission Issues: Read in the GitHub App.
// On one line: the command that pastes both files together drops it with grep.
import { decideCommentDispatches, decideDispatch, descriptionCandidates, dispatch, installationToken, isCommentEvent, readIssue, recentWorkItems, sha256Hex, startWorkflow, syncReferenceOf, verifySignature } from "./logic.mjs";

const SIGNATURE_HEADER = "X-Plane-Signature";
const STATUS_OK = 200;
const STATUS_ACCEPTED = 202;
const STATUS_UNAUTHORIZED = 401;
const STATUS_METHOD_NOT_ALLOWED = 405;
const STATUS_BAD_GATEWAY = 502;

// Wrapped: in Workers, `fetch` called with another `this` throws.
const globalFetch = (...args) => fetch(...args);

/**
 * Starts the workflow of `candidate` if the description of its work item is not the
 * one its issue says was last synced. `token` can read the issue and start runs.
 */
async function startIfDescriptionChanged({ repo, issueNumber, workItem }, token) {
  if (typeof workItem.description_html !== "string") {
    console.warn(
      `Plane listed work item ${workItem.id} without description_html: its description cannot be checked`,
    );
    return;
  }
  const issue = await readIssue(repo, issueNumber, token, globalFetch);
  const reference = syncReferenceOf(issue.body, workItem.id);
  if (!reference) {
    console.log(`${repo}#${issueNumber} has no reference of work item ${workItem.id}: nothing is started`);
    return;
  }
  if (reference.planeHash === await sha256Hex(workItem.description_html)) return;
  const inputs = {
    work_item_id: String(workItem.id),
    issue_number: issueNumber,
    plane_user_id: String(workItem.updated_by_id ?? workItem.updated_by?.id ?? workItem.updated_by ?? ""),
    previous_values: JSON.stringify({ description: true }),
  };
  await startWorkflow(repo, inputs, token, globalFetch);
  console.log(`Started the workflow of ${repo} for the description of work item ${workItem.id}`);
}

/**
 * Looks for work items of the listed repositories whose description was edited in
 * Plane and starts their workflows. What fails is logged and the rest goes on.
 */
async function checkDescriptions(env, nowMs) {
  if (!env.PLANE_API_KEY || !env.DESCRIPTION_SYNC_REPOS) return;
  const config = {
    repos: JSON.parse(env.REPOS),
    descriptionRepos: JSON.parse(env.DESCRIPTION_SYNC_REPOS),
  };
  const projectIds = new Set(
    config.descriptionRepos
      .filter((repo) => Object.hasOwn(config.repos, repo))
      .map((repo) => config.repos[repo]),
  );
  const workItems = [];
  for (const projectId of projectIds) {
    try {
      const listed = await recentWorkItems(projectId, env.PLANE_API_KEY, globalFetch);
      console.log(`Plane listed ${listed.length} work items of project ${projectId}`);
      // The project is the one asked for, whatever shape the list gives it in.
      workItems.push(...listed.map((workItem) => ({ ...workItem, project: projectId })));
    } catch (error) {
      console.error(`Could not list the work items of project ${projectId}: ${error.message}`);
    }
  }

  const candidates = descriptionCandidates(workItems, config, nowMs);
  console.log(`${candidates.length} work items to check for an edited description`);
  for (const repo of new Set(candidates.map((candidate) => candidate.repo))) {
    let token;
    try {
      token = await installationToken(repo, { actions: "write", issues: "read" }, env, globalFetch);
    } catch (error) {
      console.error(
        `Could not get a token to check the descriptions of ${repo}. If the GitHub App is installed there, ` +
        `it probably lacks the permission Issues: Read (add it to the App and accept it in the organization). ` +
        error.message,
      );
      continue;
    }
    for (const candidate of candidates.filter((each) => each.repo === repo)) {
      try {
        await startIfDescriptionChanged(candidate, token);
      } catch (error) {
        console.error(`Could not check the description of ${repo}#${candidate.issueNumber}: ${error.message}`);
      }
    }
  }
}

export default {
  async scheduled(controller, env) {
    await checkDescriptions(env, controller.scheduledTime);
  },

  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("Only POST is accepted", {
        status: STATUS_METHOD_NOT_ALLOWED,
        headers: { Allow: "POST" },
      });
    }

    // Read once: the signature is over the exact text Plane sent.
    const rawBody = await request.text();
    const signature = request.headers.get(SIGNATURE_HEADER);
    if (!(await verifySignature(rawBody, signature, env.PLANE_WEBHOOK_SECRET))) {
      return new Response("Invalid signature", { status: STATUS_UNAUTHORIZED });
    }

    const payload = JSON.parse(rawBody);
    const config = {
      repos: JSON.parse(env.REPOS),
      githubSyncUserId: env.GITHUB_SYNC_USER_ID,
      repositoryLabels: env.REPOSITORY_LABELS ? JSON.parse(env.REPOSITORY_LABELS) : {},
      resyncLabels: env.RESYNC_LABELS ? JSON.parse(env.RESYNC_LABELS) : [],
    };
    const decision = isCommentEvent(payload)
      ? decideCommentDispatches(payload, config)
      : decideDispatch(payload, config);
    if (decision.ignore) {
      // Logged too: the body of the answer is only seen from Plane.
      console.log(`Ignored: ${decision.ignore}`);
      return new Response(`Ignored: ${decision.ignore}`, { status: STATUS_OK });
    }

    const dispatches = decision.dispatches ?? [decision];
    let failedDispatchCount = 0;
    for (const { repo, inputs } of dispatches) {
      try {
        await dispatch(repo, inputs, env, globalFetch);
      } catch (error) {
        console.error(`Could not start the workflow of ${repo}: ${error.message}`);
        failedDispatchCount += 1;
      }
    }
    // 502 makes Plane retry and, repeated, disable the webhook for every
    // repository, so one broken repository among several must not cause it.
    // Retrying is harmless because the workflow reads the current values.
    if (failedDispatchCount === dispatches.length) {
      return new Response("Could not start the workflow", { status: STATUS_BAD_GATEWAY });
    }
    return new Response("Workflow started", { status: STATUS_ACCEPTED });
  },
};
