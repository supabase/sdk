import type { PullRequest, ReviewRequest, ReviewState } from "./classify.js";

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
        reviews(last: 100) {
          nodes { state submittedAt author { __typename login } }
        }
        reviewThreads(last: 100) {
          nodes { isResolved }
        }
        commits(last: 1) {
          nodes { commit { committedDate } }
        }
        comments(last: 100) {
          nodes { createdAt author { __typename } }
        }
        timelineItems(last: 100, itemTypes: [REVIEW_REQUESTED_EVENT, REVIEW_REQUEST_REMOVED_EVENT]) {
          nodes {
            __typename
            ... on ReviewRequestedEvent { createdAt requestedReviewer { ...Reviewer } }
            ... on ReviewRequestRemovedEvent { createdAt requestedReviewer { ...Reviewer } }
          }
        }
      }
    }
  }
}

fragment Reviewer on RequestedReviewer {
  ... on User { login }
  ... on Team { slug }
}`;

interface Actor {
  __typename?: string;
  login: string;
}

interface ReviewRequestEvent {
  __typename: "ReviewRequestedEvent" | "ReviewRequestRemovedEvent";
  createdAt: string;
  requestedReviewer: { login?: string; slug?: string } | null;
}

export interface PullRequestNode {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  createdAt: string;
  author: Actor | null;
  reviews: {
    nodes: {
      state: ReviewState;
      submittedAt: string | null;
      author: Actor | null;
    }[];
  };
  reviewThreads: { nodes: { isResolved: boolean }[] };
  commits: { nodes: { commit: { committedDate: string } }[] };
  comments: {
    nodes: { createdAt: string; author: { __typename?: string } | null }[];
  };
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

function reviewRequests(events: ReviewRequestEvent[]): ReviewRequest[] {
  const requests = new Map<string, ReviewRequest>();
  for (const event of events) {
    const { login, slug } = event.requestedReviewer ?? {};
    const reviewer = login ?? slug;
    if (!reviewer) continue;
    const key = `${slug ? "team" : "user"}:${reviewer.toLowerCase()}`;
    if (event.__typename === "ReviewRequestedEvent") {
      requests.set(key, {
        reviewer,
        isTeam: slug !== undefined,
        requestedAt: event.createdAt,
      });
    } else {
      requests.delete(key);
    }
  }
  return [...requests.values()];
}

const isBot = (actor: { __typename?: string } | null) =>
  actor?.__typename === "Bot";

/** The newest commit, request, or review or comment by a person. */
function lastActivity(node: PullRequestNode): string {
  const times = [
    node.createdAt,
    ...node.commits.nodes.map((commit) => commit.commit.committedDate),
    ...node.reviews.nodes
      .filter((review) => !isBot(review.author))
      .map((review) => review.submittedAt ?? ""),
    ...node.comments.nodes
      .filter((comment) => !isBot(comment.author))
      .map((comment) => comment.createdAt),
    ...node.timelineItems.nodes.map((event) => event.createdAt),
  ];
  return times.reduce((latest, time) => (time > latest ? time : latest));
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
      isBot: isBot(review.author),
      state: review.state,
      submittedAt: review.submittedAt ?? "",
    })),
    unresolvedThreads: node.reviewThreads.nodes.filter(
      (thread) => !thread.isResolved,
    ).length,
    requests: reviewRequests(node.timelineItems.nodes),
    lastActivityAt: lastActivity(node),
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
