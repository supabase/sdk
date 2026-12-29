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

/** An approval given after the person was last asked to review settles it. */
function waitsOnReviewFrom(
  pull: PullRequest,
  login: string,
  team: Team,
): boolean {
  const requests = requestsFor(pull, login, team);
  if (
    requests.length === 0 ||
    sameLogin(pull.author, login) ||
    needsAuthor(pull, team)
  ) {
    return false;
  }
  const requestedAt = latestRequest(requests);
  const approvals = [...verdicts(pull).values()].filter(
    (review) =>
      review.state === "APPROVED" &&
      (isApproved(pull) || sameLogin(review.author, login)),
  );
  return !approvals.some((review) => review.submittedAt > requestedAt);
}

const requestsPerson = (pull: PullRequest, login: string) =>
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
    const direct = waiting.filter((pull) => requestsPerson(pull, github));
    const viaTeam = waiting.filter((pull) => !requestsPerson(pull, github));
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
