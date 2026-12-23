import type { PullRequest, ReviewState } from "./classify.js";

const QUERY = `
query ($owner: String!, $name: String!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 50, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number
        title
        url
        isDraft
        createdAt
        author { login }
        reviews(first: 100) {
          nodes { state author { __typename login } }
        }
        reviewThreads(first: 100) {
          nodes { isResolved }
        }
        timelineItems(first: 100, itemTypes: [REVIEW_REQUESTED_EVENT, REVIEW_REQUEST_REMOVED_EVENT]) {
          nodes {
            __typename
            ... on ReviewRequestedEvent { requestedReviewer { ... on User { login } } }
            ... on ReviewRequestRemovedEvent { requestedReviewer { ... on User { login } } }
          }
        }
      }
    }
  }
}`;

interface Actor {
  __typename?: string;
  login: string;
}

interface ReviewRequestEvent {
  __typename: "ReviewRequestedEvent" | "ReviewRequestRemovedEvent";
  requestedReviewer: { login?: string } | null;
}

export interface PullRequestNode {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  createdAt: string;
  author: Actor | null;
  reviews: { nodes: { state: ReviewState; author: Actor | null }[] };
  reviewThreads: { nodes: { isResolved: boolean }[] };
  timelineItems: { nodes: ReviewRequestEvent[] };
}

interface QueryResponse {
  data?: {
    repository: {
      pullRequests: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: PullRequestNode[];
      };
    } | null;
  };
  errors?: { message: string }[];
}

const GHOST = "ghost";

/** Only people count as requested reviewers; team requests are ignored. */
function requestedReviewers(events: ReviewRequestEvent[]): string[] {
  const requested = new Set<string>();
  for (const event of events) {
    const login = event.requestedReviewer?.login;
    if (!login) continue;
    if (event.__typename === "ReviewRequestedEvent") requested.add(login);
    else requested.delete(login);
  }
  return [...requested];
}

export function toPullRequest(node: PullRequestNode): PullRequest {
  return {
    number: node.number,
    title: node.title,
    url: node.url,
    author: node.author?.login ?? GHOST,
    isDraft: node.isDraft,
    createdAt: node.createdAt,
    reviews: node.reviews.nodes.map((review) => ({
      author: review.author?.login ?? GHOST,
      isBot: review.author?.__typename === "Bot",
      state: review.state,
    })),
    unresolvedThreads: node.reviewThreads.nodes.filter(
      (thread) => !thread.isResolved,
    ).length,
    requestedReviewers: requestedReviewers(node.timelineItems.nodes),
  };
}

export async function fetchOpenPullRequests(
  repo: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PullRequest[]> {
  const [owner, name] = repo.split("/");
  const pulls: PullRequest[] = [];
  let cursor: string | null = null;
  do {
    const response = await fetchImpl("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: QUERY,
        variables: { owner, name, cursor },
      }),
    });
    if (!response.ok) {
      throw new Error(`GitHub GraphQL API answered HTTP ${response.status}`);
    }
    const body = (await response.json()) as QueryResponse;
    if (body.errors?.length) {
      throw new Error(body.errors.map((error) => error.message).join("; "));
    }
    const connection = body.data?.repository?.pullRequests;
    if (!connection) throw new Error(`Repository ${repo} not found`);
    pulls.push(...connection.nodes.map(toPullRequest));
    cursor = connection.pageInfo.hasNextPage
      ? connection.pageInfo.endCursor
      : null;
  } while (cursor);
  return pulls;
}
