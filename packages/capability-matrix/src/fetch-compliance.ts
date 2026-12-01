type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const COMPLIANCE_PATH = "sdk-compliance.yaml";

export interface ComplianceCommit {
  sha: string;
  /** Committer date, ISO 8601. */
  date: string;
}

function githubHeaders(token: string, accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const trimmedToken = token.trim();
  if (trimmedToken) {
    headers.Authorization = `Bearer ${trimmedToken}`;
  }
  return headers;
}

/**
 * Returns the repo's sdk-compliance.yaml, at `ref` when given and at the
 * default branch otherwise, or null when the file does not exist there.
 */
export async function fetchComplianceFile(
  slug: string,
  token: string,
  fetchImpl: FetchLike = fetch,
  ref?: string,
): Promise<string | null> {
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const url = `https://api.github.com/repos/${slug}/contents/${COMPLIANCE_PATH}${query}`;
  const response = await fetchImpl(url, {
    headers: githubHeaders(token, "application/vnd.github.raw+json"),
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) return null;
  throwUnlessOk(response, slug);
  return response.text();
}

/**
 * Lists the default-branch commits that touched sdk-compliance.yaml, newest
 * first. `limit` stops after that many, so `1` asks for the latest only.
 */
export async function fetchComplianceCommits(
  slug: string,
  token: string,
  fetchImpl: FetchLike = fetch,
  limit = Infinity,
): Promise<ComplianceCommit[]> {
  const perPage = Math.min(limit, 100);
  const commits: ComplianceCommit[] = [];
  for (let page = 1; commits.length < limit; page++) {
    const url = `https://api.github.com/repos/${slug}/commits?path=${COMPLIANCE_PATH}&per_page=${perPage}&page=${page}`;
    const response = await fetchImpl(url, {
      headers: githubHeaders(token, "application/vnd.github+json"),
      signal: AbortSignal.timeout(10_000),
    });
    throwUnlessOk(response, slug);
    const batch = (await response.json()) as {
      sha: string;
      commit: { committer: { date: string } };
    }[];
    for (const c of batch) {
      commits.push({ sha: c.sha, date: c.commit.committer.date });
    }
    if (batch.length < perPage) break;
  }
  return commits.slice(0, limit);
}

function throwUnlessOk(response: Response, slug: string): void {
  if (isRateLimited(response)) {
    throw new Error(
      `GitHub API rate limit exhausted for ${slug}. Anonymous requests are limited to 60 per hour per IP address; retry with GITHUB_TOKEN=$(gh auth token) npm run aggregate`,
    );
  }
  if (!response.ok)
    throw new Error(`GitHub API ${response.status} for ${slug}`);
}

function isRateLimited(response: Response): boolean {
  if (response.status !== 403 && response.status !== 429) return false;
  return response.headers.get("x-ratelimit-remaining") === "0";
}
