import type { MemberQueue, PullsFile, PullSummary } from "./payload.js";

export type ReviewState =
  | "APPROVED"
  | "CHANGES_REQUESTED"
  | "COMMENTED"
  | "DISMISSED"
  | "PENDING";

export interface Review {
  author: string;
  isBot: boolean;
  state: ReviewState;
}

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  author: string;
  isDraft: boolean;
  createdAt: string;
  /** In the order they were submitted. */
  reviews: Review[];
  unresolvedThreads: number;
  /** Everyone ever requested to review, minus removed requests. */
  requestedReviewers: string[];
}

export interface TeamMember {
  github: string;
  name: string;
}

const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const byAge = (a: PullRequest, b: PullRequest) =>
  a.createdAt.localeCompare(b.createdAt) || a.number - b.number;

/** The latest approval, change request or dismissal of each human reviewer. */
function verdicts(pull: PullRequest): Map<string, ReviewState> {
  const latest = new Map<string, ReviewState>();
  for (const review of pull.reviews) {
    if (review.isBot || sameLogin(review.author, pull.author)) continue;
    if (review.state === "COMMENTED" || review.state === "PENDING") continue;
    latest.set(review.author.toLowerCase(), review.state);
  }
  return latest;
}

function isReviewed(pull: PullRequest): boolean {
  return pull.reviews.some(
    (review) =>
      review.state !== "PENDING" && !sameLogin(review.author, pull.author),
  );
}

function isApproved(pull: PullRequest): boolean {
  const states = [...verdicts(pull).values()];
  return states.includes("APPROVED") && !states.includes("CHANGES_REQUESTED");
}

function waitsOnReviewFrom(pull: PullRequest, login: string): boolean {
  return (
    !sameLogin(pull.author, login) &&
    pull.unresolvedThreads === 0 &&
    !isApproved(pull) &&
    pull.requestedReviewers.some((reviewer) => sameLogin(reviewer, login)) &&
    verdicts(pull).get(login.toLowerCase()) !== "APPROVED"
  );
}

export function classifyPulls(
  repo: string,
  generatedAt: string,
  pulls: PullRequest[],
  team: TeamMember[],
): PullsFile {
  const open = pulls.filter((pull) => !pull.isDraft).sort(byAge);
  const needsAuthor = open.filter(
    (pull) => isReviewed(pull) && pull.unresolvedThreads > 0,
  );
  const notReviewed = open.filter((pull) => !isReviewed(pull));
  const numbers = (list: PullRequest[]) => list.map((pull) => pull.number);

  const members: MemberQueue[] = team.map((member) => ({
    login: member.github,
    name: member.name,
    toAddress: numbers(
      needsAuthor.filter((pull) => sameLogin(pull.author, member.github)),
    ),
    toReview: numbers(
      open.filter((pull) => waitsOnReviewFrom(pull, member.github)),
    ),
  }));

  const summaries: PullSummary[] = open.map((pull) => ({
    number: pull.number,
    title: pull.title,
    url: pull.url,
    author: pull.author,
    createdAt: pull.createdAt,
    unresolvedThreads: pull.unresolvedThreads,
  }));

  return {
    version: 1,
    repo,
    generatedAt,
    pulls: summaries,
    needsAuthor: numbers(needsAuthor),
    notReviewed: numbers(notReviewed),
    members,
  };
}
