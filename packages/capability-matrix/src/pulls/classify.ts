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
  submittedAt: string;
}

export interface ReviewRequest {
  /** A login, or the slug of a team. */
  reviewer: string;
  isTeam: boolean;
  /** When the request was last made. */
  requestedAt: string;
}

export interface ThreadReply {
  reviewer: string;
  /** When the author last answered in an unresolved thread the reviewer is in. */
  repliedAt: string;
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
  /** The unresolved threads whose last comment is not by the author. */
  unresolvedThreads: number;
  replies: ThreadReply[];
  /** Every request ever made and not removed since. */
  requests: ReviewRequest[];
  lastActivityAt: string;
}

export interface TeamMember {
  github: string;
  name: string;
}

export interface Team {
  /** The slug of the GitHub team whose review requests go to every member. */
  githubTeam: string;
  members: TeamMember[];
}

const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const byAge = (a: PullRequest, b: PullRequest) =>
  a.createdAt.localeCompare(b.createdAt) || a.number - b.number;

/** The latest approval, change request or dismissal of each human reviewer. */
function verdicts(pull: PullRequest): Map<string, Review> {
  const latest = new Map<string, Review>();
  for (const review of pull.reviews) {
    if (review.isBot || sameLogin(review.author, pull.author)) continue;
    if (review.state === "COMMENTED" || review.state === "PENDING") continue;
    latest.set(review.author.toLowerCase(), review);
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
  const states = [...verdicts(pull).values()].map((review) => review.state);
  return states.includes("APPROVED") && !states.includes("CHANGES_REQUESTED");
}

/** The requests that ask this person to review, by name or through the team. */
function requestsFor(
  pull: PullRequest,
  login: string,
  team: Team,
): ReviewRequest[] {
  const inTeam = team.members.some((member) => sameLogin(member.github, login));
  return pull.requests.filter((request) =>
    request.isTeam
      ? inTeam && sameLogin(request.reviewer, team.githubTeam)
      : sameLogin(request.reviewer, login),
  );
}

const latestRequest = (requests: ReviewRequest[]) =>
  requests.reduce(
    (latest, request) =>
      request.requestedAt > latest ? request.requestedAt : latest,
    "",
  );

const repliesTo = (pull: PullRequest, login: string) =>
  pull.replies.filter((reply) => sameLogin(reply.reviewer, login));

const latestReply = (replies: ThreadReply[]) =>
  replies.reduce(
    (latest, reply) => (reply.repliedAt > latest ? reply.repliedAt : latest),
    "",
  );

/** A change request whose reviewer has not been asked to review again since. */
function hasOpenChangeRequest(pull: PullRequest, team: Team): boolean {
  return [...verdicts(pull).values()].some(
    (review) =>
      review.state === "CHANGES_REQUESTED" &&
      latestRequest(requestsFor(pull, review.author, team)) <=
        review.submittedAt,
  );
}

function needsAuthor(pull: PullRequest, team: Team): boolean {
  return (
    isReviewed(pull) &&
    (pull.unresolvedThreads > 0 || hasOpenChangeRequest(pull, team))
  );
}

/**
 * A person is asked by a review request or by the author's answer in a thread
 * they are in. An approval given after the last request settles it, from anyone
 * once the pull request is approved. Only the person's own approval settles an
 * answer.
 */
function waitsOnReviewFrom(
  pull: PullRequest,
  login: string,
  team: Team,
): boolean {
  const requests = requestsFor(pull, login, team);
  const replies = repliesTo(pull, login);
  if (
    (requests.length === 0 && replies.length === 0) ||
    sameLogin(pull.author, login) ||
    needsAuthor(pull, team)
  ) {
    return false;
  }
  const requestSettled = [...verdicts(pull).values()].some(
    (review) =>
      review.state === "APPROVED" &&
      review.submittedAt > latestRequest(requests) &&
      (isApproved(pull) || sameLogin(review.author, login)),
  );
  return (
    (requests.length > 0 && !requestSettled) || awaitsAnswerReview(pull, login)
  );
}

/** An answer to this person that they have not approved the pull request since. */
function awaitsAnswerReview(pull: PullRequest, login: string): boolean {
  const replies = repliesTo(pull, login);
  if (replies.length === 0) return false;
  const verdict = verdicts(pull).get(login.toLowerCase());
  return !(
    verdict?.state === "APPROVED" && verdict.submittedAt > latestReply(replies)
  );
}

const asksPerson = (pull: PullRequest, login: string) =>
  awaitsAnswerReview(pull, login) ||
  pull.requests.some(
    (request) => !request.isTeam && sameLogin(request.reviewer, login),
  );

export function classifyPulls(
  repo: string,
  generatedAt: string,
  pulls: PullRequest[],
  team: Team,
): PullsFile {
  const open = pulls.filter((pull) => !pull.isDraft).sort(byAge);
  const authorQueue = open.filter((pull) => needsAuthor(pull, team));
  const numbers = (list: PullRequest[]) => list.map((pull) => pull.number);

  const members: MemberQueue[] = team.members.map(({ github, name }) => {
    const waiting = open.filter((pull) =>
      waitsOnReviewFrom(pull, github, team),
    );
    const direct = waiting.filter((pull) => asksPerson(pull, github));
    const viaTeam = waiting.filter((pull) => !asksPerson(pull, github));
    return {
      login: github,
      name,
      toAddress: numbers(
        authorQueue.filter((pull) => sameLogin(pull.author, github)),
      ),
      toReview: numbers(direct),
      toReviewAsTeam: numbers(viaTeam),
    };
  });

  const summaries: PullSummary[] = open.map((pull) => ({
    number: pull.number,
    title: pull.title,
    url: pull.url,
    author: pull.author,
    createdAt: pull.createdAt,
    lastActivityAt: pull.lastActivityAt,
    unresolvedThreads: pull.unresolvedThreads,
    changesRequested: hasOpenChangeRequest(pull, team),
  }));

  return {
    version: 1,
    repo,
    githubTeam: team.githubTeam,
    generatedAt,
    pulls: summaries,
    needsAuthor: numbers(authorQueue),
    notReviewed: numbers(open.filter((pull) => !isReviewed(pull))),
    members,
  };
}
