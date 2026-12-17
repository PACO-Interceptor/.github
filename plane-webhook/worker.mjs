// Cloudflare Worker that receives Plane's webhook and, when a person changed the
// work item of a GitHub issue or asked for an issue with a repository label, starts
// the sync workflow in the repository of that issue. It never touches the issue
// itself: the workflow does, with its own token.
//
// Environment: secrets PLANE_WEBHOOK_SECRET and GITHUB_APP_PRIVATE_KEY; variables
// GITHUB_APP_ID, GITHUB_SYNC_USER_ID, REPOS ({"<owner>/<repo>": "<Plane project id>"})
// and, optional, REPOSITORY_LABELS ({"<Plane label id>": "<owner>/<repo>"}), which
// switches on for those repositories what goes beyond the state, title, assignees
// and labels, and RESYNC_LABELS (["<Plane label id>"]), the ids of the label
// `resync` of each project, which copies the whole work item to its issue.
// On one line: the command that pastes both files together drops it with grep.
import { decideCommentDispatches, decideDispatch, dispatch, isCommentEvent, verifySignature } from "./logic.mjs";

const SIGNATURE_HEADER = "X-Plane-Signature";
const STATUS_OK = 200;
const STATUS_ACCEPTED = 202;
const STATUS_UNAUTHORIZED = 401;
const STATUS_METHOD_NOT_ALLOWED = 405;
const STATUS_BAD_GATEWAY = 502;

export default {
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
        // Wrapped: in Workers, `fetch` called with another `this` throws.
        await dispatch(repo, inputs, env, (...args) => fetch(...args));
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
