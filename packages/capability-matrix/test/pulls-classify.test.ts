import { describe, expect, it } from "bun:test";
import { classifyPulls } from "../src/pulls/classify";
import type {
  PullRequest,
  Review,
  ReviewRequest,
  Team,
} from "../src/pulls/classify";

const team: Team = {
  githubTeam: "sdk",
  members: [
    { github: "alice", name: "Alice" },
    { github: "bob", name: "Bob" },
  ],
};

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
    replies: [],
    requests: [],
    lastActivityAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

const review = (
  author: string,
  state: Review["state"],
  { isBot = false, submittedAt = "2026-12-05T00:00:00Z" } = {},
): Review => ({ author, state, isBot, submittedAt });

const request = (
  reviewer: string,
  requestedAt = "2026-12-02T00:00:00Z",
): ReviewRequest => ({ reviewer, isTeam: false, requestedAt });

const teamRequest = (
  slug = "sdk",
  requestedAt = "2026-12-02T00:00:00Z",
): ReviewRequest => ({ reviewer: slug, isTeam: true, requestedAt });

const classify = (pulls: PullRequest[]) =>
  classifyPulls("supabase/sdk", "2026-12-23T00:00:00Z", pulls, team);

const member = (pulls: PullRequest[], login: string) =>
  classify(pulls).members.find((m) => m.login === login)!;

describe("classifyPulls", () => {
  it("leaves out drafts everywhere", () => {
    const draft = pull({ isDraft: true, requests: [request("bob")] });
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
      reviews: [review("coderabbitai", "COMMENTED", { isBot: true })],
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
      reviews: [review("bob", "COMMENTED")],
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

  it("puts a change request without threads on the author", () => {
    const changes = pull({
      reviews: [review("bob", "CHANGES_REQUESTED")],
      requests: [request("bob")],
    });
    const file = classify([changes]);
    expect(file.needsAuthor).toEqual([changes.number]);
    expect(file.pulls[0].changesRequested).toBe(true);
    expect(member([changes], "alice").toAddress).toEqual([changes.number]);
    expect(member([changes], "bob").toReview).toEqual([]);
  });

  it("gives a change request back to its reviewer once they are asked again", () => {
    const reRequested = pull({
      reviews: [review("bob", "CHANGES_REQUESTED")],
      requests: [request("bob", "2026-12-06T00:00:00Z")],
    });
    const file = classify([reRequested]);
    expect(file.needsAuthor).toEqual([]);
    expect(file.pulls[0].changesRequested).toBe(false);
    expect(member([reRequested], "bob").toReview).toEqual([reRequested.number]);
  });

  it("gives a member's change request back to the team once the team is asked again", () => {
    const teamAgain = pull({
      author: "carol",
      reviews: [review("bob", "CHANGES_REQUESTED")],
      requests: [teamRequest("sdk", "2026-12-06T00:00:00Z")],
    });
    const outsider = pull({
      reviews: [review("carol", "CHANGES_REQUESTED")],
      requests: [teamRequest("sdk", "2026-12-06T00:00:00Z")],
    });
    const file = classify([teamAgain, outsider]);
    expect(file.needsAuthor).toEqual([outsider.number]);
    expect(member([teamAgain, outsider], "bob").toReviewAsTeam).toEqual([
      teamAgain.number,
    ]);
  });

  it("lists pull requests waiting on a requested reviewer", () => {
    const fresh = pull({ requests: [request("bob")] });
    const notRequested = pull();
    expect(member([fresh, notRequested], "bob").toReview).toEqual([
      fresh.number,
    ]);
  });

  it("matches logins whatever their case", () => {
    const fresh = pull({ author: "Alice", requests: [request("BOB")] });
    expect(member([fresh], "bob").toReview).toEqual([fresh.number]);
    expect(member([fresh], "alice").toReview).toEqual([]);
  });

  it("keeps a reviewed pull request with every thread resolved on its requested reviewer", () => {
    const reReview = pull({
      reviews: [review("bob", "COMMENTED")],
      requests: [request("bob")],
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
      requests: [request("bob")],
    });
    expect(member([waitingOnAuthor], "bob").toReview).toEqual([]);
  });

  it("lists a pull request directly for a reviewer the author answered", () => {
    const answered = pull({
      reviews: [review("bob", "COMMENTED")],
      replies: [{ reviewer: "bob", repliedAt: "2026-12-06T00:00:00Z" }],
      requests: [teamRequest("sdk", "2026-12-01T00:00:00Z")],
    });
    expect(classify([answered]).needsAuthor).toEqual([]);
    expect(member([answered], "bob").toReview).toEqual([answered.number]);
    expect(member([answered], "bob").toReviewAsTeam).toEqual([]);
  });

  it("leaves out a pull request the reviewer approved after the answer", () => {
    const approved = pull({
      reviews: [
        review("bob", "APPROVED", { submittedAt: "2026-12-07T00:00:00Z" }),
      ],
      replies: [{ reviewer: "bob", repliedAt: "2026-12-06T00:00:00Z" }],
    });
    expect(member([approved], "bob").toReview).toEqual([]);
  });

  it("keeps a pull request for a reviewer the author answered when someone else approves", () => {
    const answered = pull({
      reviews: [
        review("bob", "COMMENTED"),
        review("carol", "APPROVED", { submittedAt: "2026-12-07T00:00:00Z" }),
      ],
      replies: [{ reviewer: "bob", repliedAt: "2026-12-06T00:00:00Z" }],
    });
    expect(member([answered], "bob").toReview).toEqual([answered.number]);
  });

  it("sends an answered reviewer's pull request to the team queue once they approved and the team is asked again", () => {
    const askedAgain = pull({
      reviews: [
        review("bob", "APPROVED", { submittedAt: "2026-12-07T00:00:00Z" }),
      ],
      replies: [{ reviewer: "bob", repliedAt: "2026-12-06T00:00:00Z" }],
      requests: [teamRequest("sdk", "2026-12-08T00:00:00Z")],
    });
    expect(member([askedAgain], "bob").toReview).toEqual([]);
    expect(member([askedAgain], "bob").toReviewAsTeam).toEqual([
      askedAgain.number,
    ]);
  });

  it("leaves out approved pull requests", () => {
    const approved = pull({
      reviews: [review("bob", "APPROVED")],
      requests: [request("bob"), request("carol")],
    });
    expect(member([approved], "bob").toReview).toEqual([]);
  });

  it("lists a pull request for someone asked to review after an approval", () => {
    const askedAgain = pull({
      reviews: [review("bob", "APPROVED")],
      requests: [request("bob", "2026-12-06T00:00:00Z"), request("carol")],
    });
    const file = classify([askedAgain]);
    expect(member([askedAgain], "bob").toReview).toEqual([askedAgain.number]);
    expect(
      classifyPulls("supabase/sdk", "", [askedAgain], {
        githubTeam: "sdk",
        members: [{ github: "carol", name: "Carol" }],
      }).members[0].toReview,
    ).toEqual([]);
    expect(file.needsAuthor).toEqual([]);
  });

  it("does not treat a bot approval as approved", () => {
    const botApproved = pull({
      reviews: [review("copilot", "APPROVED", { isBot: true })],
      requests: [request("bob")],
    });
    expect(member([botApproved], "bob").toReview).toEqual([botApproved.number]);
  });

  it("uses the latest verdict of each reviewer", () => {
    const changedMind = pull({
      reviews: [
        review("bob", "CHANGES_REQUESTED"),
        review("bob", "COMMENTED"),
        review("bob", "APPROVED", { submittedAt: "2026-12-07T00:00:00Z" }),
      ],
      requests: [request("bob")],
    });
    expect(classify([changedMind]).needsAuthor).toEqual([]);
    expect(member([changedMind], "bob").toReview).toEqual([]);
  });

  it("gives a team request to every member but the author, below requests by name", () => {
    const byName = pull({
      createdAt: "2026-12-10T00:00:00Z",
      requests: [request("bob")],
    });
    const byTeam = pull({
      createdAt: "2026-11-01T00:00:00Z",
      requests: [teamRequest()],
    });
    const both = pull({ requests: [teamRequest(), request("bob")] });
    const otherTeam = pull({ requests: [teamRequest("security")] });
    const bob = member([byName, byTeam, both, otherTeam], "bob");
    expect(bob.toReview).toEqual([both.number, byName.number]);
    expect(bob.toReviewAsTeam).toEqual([byTeam.number]);
    expect(
      member([byName, byTeam, both, otherTeam], "alice").toReviewAsTeam,
    ).toEqual([]);
  });

  it("lists every team member, even with nothing to do", () => {
    expect(classify([]).members).toEqual([
      {
        login: "alice",
        name: "Alice",
        toAddress: [],
        toReview: [],
        toReviewAsTeam: [],
      },
      {
        login: "bob",
        name: "Bob",
        toAddress: [],
        toReview: [],
        toReviewAsTeam: [],
      },
    ]);
  });
});
