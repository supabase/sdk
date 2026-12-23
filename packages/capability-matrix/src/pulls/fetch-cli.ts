// Writes site/pulls.json, the data of the Pull requests page.
//
//   GITHUB_TOKEN=$(gh auth token) bun run pulls [site/pulls.json]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { classifyPulls } from "./classify.js";
import type { Team, TeamMember } from "./classify.js";
import { fetchOpenPullRequests } from "./github.js";

const REPO = "supabase/sdk";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function parseTeam(source: string): Team {
  const team = parse(source) as { githubTeam?: unknown; members?: unknown };
  if (typeof team?.githubTeam !== "string") {
    throw new Error("team.yaml has no githubTeam");
  }
  if (!Array.isArray(team.members)) {
    throw new Error("team.yaml has no members list");
  }
  const members = team.members.map(
    (member: Partial<TeamMember>, index: number) => {
      if (
        typeof member?.github !== "string" ||
        typeof member.name !== "string"
      ) {
        throw new Error(`team.yaml member ${index + 1} needs github and name`);
      }
      return { github: member.github, name: member.name };
    },
  );
  return { githubTeam: team.githubTeam, members };
}

async function main(): Promise<void> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.error(
      "GITHUB_TOKEN is required, since the GitHub GraphQL API has no anonymous access. Run with GITHUB_TOKEN=$(gh auth token).",
    );
    process.exit(1);
  }
  const outPath = resolve(
    process.argv[2] ?? join(packageRoot, "site/pulls.json"),
  );
  const team = parseTeam(readFileSync(join(packageRoot, "team.yaml"), "utf8"));
  const pulls = await fetchOpenPullRequests(REPO, token);
  const file = classifyPulls(REPO, new Date().toISOString(), pulls, team);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(file), "utf8");
  console.log(
    `Pull requests → ${outPath} (${file.pulls.length} open, ${file.needsAuthor.length} need the author, ${file.notReviewed.length} not reviewed)`,
  );
}

if (import.meta.main) await main();
