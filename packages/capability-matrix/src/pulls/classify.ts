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

/**
 * A change request whose reviewer has not been asked to review again since,
 * by name or, for a member of the team, through the team.
 */
function hasOpenChangeRequest(pull: PullRequest, team: Team): boolean {
  return [...verdicts(pull).values()].some((review) => {
    if (review.state !== "CHANGES_REQUESTED") return false;
    const inTeam = team.members.some((member) =>
      sameLogin(member.github, review.author),
    );
    return !pull.requests.some(
      (request) =>
        request.requestedAt > review.submittedAt &&
        (request.isTeam
          ? inTeam && sameLogin(request.reviewer, team.githubTeam)
          : sameLogin(request.reviewer, review.author)),
    );
  });
}

function needsAuthor(pull: PullRequest, team: Team): boolean {
  return (
    isReviewed(pull) &&
    (pull.unresolvedThreads > 0 || hasOpenChangeRequest(pull, team))
  );
}

function waitsOnReviewFrom(
  pull: PullRequest,
  login: string,
  team: Team,
): boolean {
  return (
    !sameLogin(pull.author, login) &&
    !needsAuthor(pull, team) &&
    !isApproved(pull) &&
    verdicts(pull).get(login.toLowerCase())?.state !== "APPROVED"
  );
}

const requestsPerson = (pull: PullRequest, login: string) =>
  pull.requests.some(
    (request) => !request.isTeam && sameLogin(request.reviewer, login),
  );

const requestsTeam = (pull: PullRequest, slug: string) =>
  pull.requests.some(
    (request) => request.isTeam && sameLogin(request.reviewer, slug),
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
    const viaTeam = waiting.filter(
      (pull) =>
        !requestsPerson(pull, github) && requestsTeam(pull, team.githubTeam),
    );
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
