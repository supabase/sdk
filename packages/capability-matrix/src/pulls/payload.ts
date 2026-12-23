// The shape of site/pulls.json, written by fetch-cli.ts and read by client.ts.

export interface PullSummary {
  number: number;
  title: string;
  url: string;
  author: string;
  createdAt: string;
  /** The newest commit, review request, or review or comment by a person. */
  lastActivityAt: string;
  unresolvedThreads: number;
  /** A reviewer requested changes and has not been asked to review again. */
  changesRequested: boolean;
}

export interface MemberQueue {
  login: string;
  name: string;
  /** Pull requests they authored that need the author's attention. */
  toAddress: number[];
  /** Pull requests that request their review by name. */
  toReview: number[];
  /** Pull requests that only request a review from the team. */
  toReviewAsTeam: number[];
}

export interface PullsFile {
  version: 1;
  repo: string;
  githubTeam: string;
  generatedAt: string;
  pulls: PullSummary[];
  needsAuthor: number[];
  notReviewed: number[];
  members: MemberQueue[];
}
