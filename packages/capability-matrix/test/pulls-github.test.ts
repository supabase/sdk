import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseTeam } from "../src/pulls/fetch-cli";
import { fetchOpenPullRequests, toPullRequest } from "../src/pulls/github";
import type { PullRequestNode } from "../src/pulls/github";

function node(overrides: Partial<PullRequestNode> = {}): PullRequestNode {
  return {
    number: 1,
    title: "A change",
    url: "https://github.com/supabase/sdk/pull/1",
    isDraft: false,
    createdAt: "2026-12-01T00:00:00Z",
    author: { login: "alice" },
    reviews: { nodes: [] },
    reviewThreads: { nodes: [] },
    commits: { nodes: [] },
    comments: { nodes: [] },
    timelineItems: { nodes: [] },
    ...overrides,
  };
}

describe("toPullRequest", () => {
  it("counts unresolved threads whose last comment is not by the author", () => {
    const thread = (isResolved: boolean, ...logins: string[]) => ({
      isResolved,
      comments: {
        nodes: logins.map((login, index) => ({
          createdAt: `2026-12-02T00:00:0${index}Z`,
          author: { login },
        })),
      },
    });
    const pull = toPullRequest(
      node({
        reviewThreads: {
          nodes: [
            thread(true, "bob"),
            thread(false, "bob"),
            thread(false, "bob", "Alice"),
            thread(false, "bob", "alice", "coderabbitai"),
          ],
        },
      }),
    );
    expect(pull.unresolvedThreads).toBe(2);
  });

  it("lists the people the author answered last in an unresolved thread", () => {
    const thread = (isResolved: boolean, ...logins: string[]) => ({
      isResolved,
      comments: {
        nodes: logins.map((login, index) => ({
          createdAt: `2026-12-0${index + 2}T00:00:00Z`,
          author: { login },
        })),
      },
    });
    const pull = toPullRequest(
      node({
        reviewThreads: {
          nodes: [
            thread(false, "bob", "alice"),
            thread(false, "Carol", "alice", "bob", "alice"),
            thread(true, "dave", "alice"),
          ],
        },
      }),
    );
    expect(pull.replies).toEqual([
      { reviewer: "bob", repliedAt: "2026-12-05T00:00:00Z" },
      { reviewer: "Carol", repliedAt: "2026-12-05T00:00:00Z" },
    ]);
  });

  it("marks reviews by bots", () => {
    const pull = toPullRequest(
      node({
        reviews: {
          nodes: [
            {
              state: "COMMENTED",
              submittedAt: "2026-12-02T00:00:00Z",
              author: { __typename: "Bot", login: "coderabbitai" },
            },
            {
              state: "APPROVED",
              submittedAt: "2026-12-03T00:00:00Z",
              author: { __typename: "User", login: "bob" },
            },
          ],
        },
      }),
    );
    expect(pull.reviews).toEqual([
      {
        author: "coderabbitai",
        isBot: true,
        state: "COMMENTED",
        submittedAt: "2026-12-02T00:00:00Z",
      },
      {
        author: "bob",
        isBot: false,
        state: "APPROVED",
        submittedAt: "2026-12-03T00:00:00Z",
      },
    ]);
  });

  it("keeps the latest of each request and drops removed ones", () => {
    const requested = (
      reviewer: { login?: string; slug?: string },
      createdAt: string,
    ) => ({
      __typename: "ReviewRequestedEvent" as const,
      createdAt,
      requestedReviewer: reviewer,
    });
    const pull = toPullRequest(
      node({
        timelineItems: {
          nodes: [
            requested({ login: "bob" }, "2026-12-02T00:00:00Z"),
            requested({ login: "carol" }, "2026-12-02T00:00:00Z"),
            requested({ slug: "sdk" }, "2026-12-02T00:00:00Z"),
            requested({}, "2026-12-02T00:00:00Z"),
            {
              __typename: "ReviewRequestRemovedEvent",
              createdAt: "2026-12-03T00:00:00Z",
              requestedReviewer: { login: "carol" },
            },
            requested({ login: "bob" }, "2026-12-04T00:00:00Z"),
          ],
        },
      }),
    );
    expect(pull.requests).toEqual([
      { reviewer: "bob", isTeam: false, requestedAt: "2026-12-04T00:00:00Z" },
      { reviewer: "sdk", isTeam: true, requestedAt: "2026-12-02T00:00:00Z" },
    ]);
  });

  it("takes the newest commit, request, or human review or comment as the last activity", () => {
    const base = {
      commits: {
        nodes: [{ commit: { committedDate: "2026-12-03T00:00:00Z" } }],
      },
      reviews: {
        nodes: [
          {
            state: "COMMENTED" as const,
            submittedAt: "2026-12-09T00:00:00Z",
            author: { __typename: "Bot", login: "coderabbitai" },
          },
        ],
      },
      comments: {
        nodes: [
          { createdAt: "2026-12-04T00:00:00Z", author: { __typename: "User" } },
          { createdAt: "2026-12-10T00:00:00Z", author: { __typename: "Bot" } },
        ],
      },
    };
    expect(toPullRequest(node(base)).lastActivityAt).toBe(
      "2026-12-04T00:00:00Z",
    );
    expect(toPullRequest(node()).lastActivityAt).toBe("2026-12-01T00:00:00Z");
  });

  it("names deleted accounts ghost", () => {
    expect(toPullRequest(node({ author: null })).author).toBe("ghost");
  });
});

describe("fetchOpenPullRequests", () => {
  it("follows the pages", async () => {
    const cursors: (string | null)[] = [];
    const pages = [
      { hasNextPage: true, endCursor: "page-2", nodes: [node({ number: 1 })] },
      { hasNextPage: false, endCursor: null, nodes: [node({ number: 2 })] },
    ];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      cursors.push(JSON.parse(init.body as string).variables.cursor);
      const page = pages[cursors.length - 1];
      return Response.json({
        data: {
          repository: {
            pullRequests: {
              pageInfo: {
                hasNextPage: page.hasNextPage,
                endCursor: page.endCursor,
              },
              nodes: page.nodes,
            },
          },
        },
      });
    }) as unknown as typeof fetch;
    const pulls = await fetchOpenPullRequests(
      "supabase/sdk",
      "token",
      fetchImpl,
    );
    expect(pulls.map((pull) => pull.number)).toEqual([1, 2]);
    expect(cursors).toEqual([null, "page-2"]);
  });

  it("throws on GraphQL errors", async () => {
    const fetchImpl = (async () =>
      Response.json({
        errors: [{ message: "Bad credentials" }],
      })) as unknown as typeof fetch;
    const error = await fetchOpenPullRequests(
      "supabase/sdk",
      "token",
      fetchImpl,
    ).catch((e: unknown) => e);
    expect((error as Error).message).toBe("Bad credentials");
  });
});

describe("parseTeam", () => {
  it("rejects a list without its GitHub team", () => {
    expect(() => parseTeam("members: []\n")).toThrow(
      "team.yaml has no githubTeam",
    );
  });

  it("reads the committed team list", () => {
    const source = readFileSync(join(import.meta.dir, "../team.yaml"), "utf8");
    expect(parseTeam(source).members.length).toBeGreaterThan(0);
  });

  it("reads the members", () => {
    expect(
      parseTeam(
        "githubTeam: sdk\nmembers:\n  - github: alice\n    name: Alice\n",
      ),
    ).toEqual({
      githubTeam: "sdk",
      members: [{ github: "alice", name: "Alice" }],
    });
  });

  it("rejects a member without a login", () => {
    expect(() =>
      parseTeam("githubTeam: sdk\nmembers:\n  - name: Alice\n"),
    ).toThrow("team.yaml member 1 needs github and name");
  });
});
