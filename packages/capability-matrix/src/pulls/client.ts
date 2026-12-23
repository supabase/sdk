// The Pull requests page: loads pulls.json and renders its sections.
// Bundled for the browser by generate-site.ts.
import { el } from "../site/dom.js";
import type { MemberQueue, PullsFile, PullSummary } from "./payload.js";

const DAY_MS = 86_400_000;

function age(createdAt: string, now: number): string {
  const days = Math.floor((now - Date.parse(createdAt)) / DAY_MS);
  if (days === 0) return "opened today";
  return days === 1 ? "open for 1 day" : `open for ${days} days`;
}

function threads(count: number): string {
  return count === 1 ? "1 unresolved thread" : `${count} unresolved threads`;
}

function pullList(
  pulls: Map<number, PullSummary>,
  numbers: number[],
  now: number,
  empty: string,
): HTMLElement {
  if (numbers.length === 0) return el("p", { class: "pulls-empty" }, empty);
  const items = numbers
    .map((number) => pulls.get(number))
    .filter((pull) => pull !== undefined)
    .map((pull) => {
      const meta = [`@${pull.author}`, age(pull.createdAt, now)];
      if (pull.changesRequested) meta.push("changes requested");
      if (pull.unresolvedThreads > 0) {
        meta.push(threads(pull.unresolvedThreads));
      }
      return el(
        "li",
        { class: "pull" },
        el(
          "a",
          {
            class: "pull-title",
            href: pull.url,
            target: "_blank",
            rel: "noopener noreferrer",
          },
          el("span", { class: "pull-number" }, `#${pull.number}`),
          ` ${pull.title}`,
        ),
        el("span", { class: "pull-meta" }, meta.join(" · ")),
      );
    });
  return el("ul", { class: "pull-list" }, ...items);
}

function section(
  title: string,
  description: string,
  ...children: HTMLElement[]
): HTMLElement {
  return el(
    "section",
    { class: "pulls-section" },
    el("h2", {}, title),
    el("p", { class: "pulls-desc" }, description),
    ...children,
  );
}

function memberDetails(
  file: PullsFile,
  pulls: Map<number, PullSummary>,
  member: MemberQueue | undefined,
  now: number,
): HTMLElement {
  if (!member) return el("div", { id: "member-details" });
  const teamRequests =
    member.toReviewAsTeam.length === 0
      ? []
      : [
          el("h4", {}, `Requested from @${file.githubTeam}`),
          pullList(pulls, member.toReviewAsTeam, now, ""),
        ];
  return el(
    "div",
    { id: "member-details" },
    el("h3", {}, "Comments to address"),
    pullList(
      pulls,
      member.toAddress,
      now,
      "No unresolved comments on their pull requests.",
    ),
    el("h3", {}, "To review"),
    pullList(
      pulls,
      member.toReview,
      now,
      teamRequests.length === 0
        ? "No pull requests waiting on their review."
        : "No pull requests that request them by name.",
    ),
    ...teamRequests,
  );
}

function memberSection(
  file: PullsFile,
  pulls: Map<number, PullSummary>,
  now: number,
): HTMLElement {
  const selected = new URLSearchParams(location.search).get("member") ?? "";
  const find = (login: string) =>
    file.members.find((m) => m.login.toLowerCase() === login.toLowerCase());

  const select = el(
    "select",
    { id: "member-select", "aria-label": "Team member" },
    el("option", { value: "" }, "Choose a team member"),
    ...file.members.map((member) =>
      el(
        "option",
        { value: member.login },
        `${member.name} (@${member.login})`,
      ),
    ),
  );
  select.value = find(selected)?.login ?? "";

  const container = section(
    "Team member",
    "What one person needs to do: comments to address on their own pull requests first, then pull requests waiting on their review, with the ones that request them by name above the ones that request their team.",
    select,
    memberDetails(file, pulls, find(selected), now),
  );

  select.addEventListener("change", () => {
    const url = new URL(location.href);
    if (select.value) url.searchParams.set("member", select.value);
    else url.searchParams.delete("member");
    history.replaceState(null, "", url);
    container
      .querySelector("#member-details")!
      .replaceWith(memberDetails(file, pulls, find(select.value), now));
  });
  return container;
}

function render(root: HTMLElement, file: PullsFile): void {
  const now = Date.now();
  const pulls = new Map(file.pulls.map((pull) => [pull.number, pull]));
  root.replaceChildren(
    section(
      "Needs the author's attention",
      "Reviewed pull requests with unresolved review threads, or with changes requested by a reviewer who has not been asked to review again.",
      pullList(pulls, file.needsAuthor, now, "None."),
    ),
    section(
      "Not reviewed yet",
      "Pull requests nobody but the author has reviewed, oldest first.",
      pullList(pulls, file.notReviewed, now, "None."),
    ),
    memberSection(file, pulls, now),
  );
}

async function main(): Promise<void> {
  const root = document.getElementById("pulls-root")!;
  let file: PullsFile;
  try {
    const response = await fetch("pulls.json");
    if (!response.ok) throw new Error(String(response.status));
    file = (await response.json()) as PullsFile;
  } catch {
    root.replaceChildren(
      el(
        "p",
        { class: "pulls-empty" },
        "Pull request data isn't available yet.",
      ),
    );
    return;
  }
  const updated = new Date(file.generatedAt).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });
  document.getElementById("pulls-updated")!.textContent =
    `Open, non-draft pull requests in ${file.repo} · Updated ${updated} UTC`;
  render(root, file);
}

void main();
