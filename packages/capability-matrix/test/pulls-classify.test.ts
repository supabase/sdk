import { describe, expect, it } from "bun:test";
import { classifyPulls } from "../src/pulls/classify";
import type { PullRequest, Review, TeamMember } from "../src/pulls/classify";

const team: TeamMember[] = [
  { github: "alice", name: "Alice" },
  { github: "bob", name: "Bob" },
];

let nextNumber = 1;

function pull(overrides: Partial<PullRequest> = {}): PullRequest {
  const number = overrides.number ?? nextNumber++;
  return {
    number,
    title: `Pull ${number}`,
    url: `https://github.com/supabase/sdk/pull/${number}`,
    author: "alice",
    isDraft: false,
    createdAt: "2026-12-01T00:00:00Z",
    reviews: [],
    unresolvedThreads: 0,
    requestedReviewers: [],
    ...overrides,
  };
}

const review = (
  author: string,
  state: Review["state"],
  isBot = false,
): Review => ({ author, state, isBot });

const classify = (pulls: PullRequest[]) =>
  classifyPulls("supabase/sdk", "2026-12-23T00:00:00Z", pulls, team);

const member = (pulls: PullRequest[], login: string) =>
  classify(pulls).members.find((m) => m.login === login)!;

describe("classifyPulls", () => {
  it("leaves out drafts everywhere", () => {
    const draft = pull({ isDraft: true, requestedReviewers: ["bob"] });
    const file = classify([draft]);
    expect(file.pulls).toEqual([]);
    expect(file.notReviewed).toEqual([]);
    expect(member([draft], "bob").toReview).toEqual([]);
  });

  it("lists pull requests nobody but the author reviewed, oldest first", () => {
    const newer = pull({ createdAt: "2026-12-10T00:00:00Z" });
    const older = pull({ createdAt: "2026-11-01T00:00:00Z" });
    const ownReply = pull({ reviews: [review("alice", "COMMENTED")] });
    expect(classify([newer, older, ownReply]).notReviewed).toEqual([
      older.number,
      ownReply.number,
      newer.number,
    ]);
  });

  it("counts a bot review as a review", () => {
    const botReviewed = pull({
      reviews: [review("coderabbitai", "COMMENTED", true)],
      unresolvedThreads: 2,
    });
    const file = classify([botReviewed]);
    expect(file.notReviewed).toEqual([]);
    expect(file.needsAuthor).toEqual([botReviewed.number]);
  });

  it("does not count a pending review", () => {
    const pending = pull({ reviews: [review("bob", "PENDING")] });
    expect(classify([pending]).notReviewed).toEqual([pending.number]);
  });

  it("puts reviewed pull requests with unresolved threads on their author", () => {
    const own = pull({
      reviews: [review("bob", "CHANGES_REQUESTED")],
      unresolvedThreads: 1,
    });
    const other = pull({
      author: "carol",
      reviews: [review("bob", "APPROVED")],
      unresolvedThreads: 3,
    });
    expect(classify([own, other]).needsAuthor).toEqual([
      own.number,
      other.number,
    ]);
    expect(member([own, other], "alice").toAddress).toEqual([own.number]);
  });

  it("lists pull requests waiting on a requested reviewer", () => {
    const fresh = pull({ requestedReviewers: ["bob"] });
    const notRequested = pull();
    expect(member([fresh, notRequested], "bob").toReview).toEqual([
      fresh.number,
    ]);
  });

  it("matches logins whatever their case", () => {
    const fresh = pull({ author: "Alice", requestedReviewers: ["BOB"] });
    expect(member([fresh], "bob").toReview).toEqual([fresh.number]);
    expect(member([fresh], "alice").toReview).toEqual([]);
  });

  it("keeps a reviewed pull request with every thread resolved on its requested reviewer", () => {
    const reReview = pull({
      reviews: [review("bob", "CHANGES_REQUESTED")],
      requestedReviewers: ["bob"],
    });
    const file = classify([reReview]);
    expect(file.needsAuthor).toEqual([]);
    expect(file.notReviewed).toEqual([]);
    expect(member([reReview], "bob").toReview).toEqual([reReview.number]);
  });

  it("leaves out of the review list pull requests with unresolved threads", () => {
    const waitingOnAuthor = pull({
      reviews: [review("bob", "COMMENTED")],
      unresolvedThreads: 1,
      requestedReviewers: ["bob"],
    });
    expect(member([waitingOnAuthor], "bob").toReview).toEqual([]);
  });

  it("leaves out approved pull requests", () => {
    const approved = pull({
      reviews: [review("bob", "APPROVED")],
      requestedReviewers: ["bob", "carol"],
    });
    expect(member([approved], "bob").toReview).toEqual([]);
  });

  it("does not treat a bot approval as approved", () => {
    const botApproved = pull({
      reviews: [review("copilot", "APPROVED", true)],
      requestedReviewers: ["bob"],
    });
    expect(member([botApproved], "bob").toReview).toEqual([botApproved.number]);
  });

  it("keeps a pull request with a change request on reviewers who have not approved", () => {
    const split = pull({
      author: "carol",
      reviews: [
        review("alice", "APPROVED"),
        review("bob", "CHANGES_REQUESTED"),
      ],
      requestedReviewers: ["alice", "bob"],
    });
    expect(member([split], "alice").toReview).toEqual([]);
    expect(member([split], "bob").toReview).toEqual([split.number]);
  });

  it("uses the latest verdict of each reviewer", () => {
    const changedMind = pull({
      reviews: [
        review("bob", "CHANGES_REQUESTED"),
        review("bob", "COMMENTED"),
        review("bob", "APPROVED"),
      ],
      requestedReviewers: ["bob"],
    });
    expect(member([changedMind], "bob").toReview).toEqual([]);
  });

  it("lists every team member, even with nothing to do", () => {
    expect(classify([]).members).toEqual([
      { login: "alice", name: "Alice", toAddress: [], toReview: [] },
      { login: "bob", name: "Bob", toAddress: [], toReview: [] },
    ]);
  });
});
