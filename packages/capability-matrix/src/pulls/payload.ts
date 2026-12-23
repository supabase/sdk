// The shape of site/pulls.json, written by fetch-cli.ts and read by client.ts.

export interface PullSummary {
  number: number;
  title: string;
  url: string;
  author: string;
  createdAt: string;
  unresolvedThreads: number;
}

export interface MemberQueue {
  login: string;
  name: string;
  /** Pull requests they authored that need the author's attention. */
  toAddress: number[];
  /** Pull requests they were requested to review and that wait on a review. */
  toReview: number[];
}

export interface PullsFile {
  version: 1;
  repo: string;
  generatedAt: string;
  pulls: PullSummary[];
  needsAuthor: number[];
  notReviewed: number[];
  members: MemberQueue[];
}
