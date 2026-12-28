import { describe, it, expect, mock } from "bun:test";
import {
  DEPLOYED_HISTORY_URL,
  resolveHistory,
} from "../src/history/export-cli";
import { encodeHistory } from "../src/history/encode";

const history = encodeHistory(
  {
    languages: [],
    features: [],
    registry: [],
    cells: [],
    carried: [],
    backfilled_until: null,
    last_day: null,
  },
  { areas: [], core: [], generatedAt: "2026-11-30T02:00:00.000Z" },
);

const deployed = (body: unknown, status = 200) =>
  mock(async (_url: string) => new Response(JSON.stringify(body), { status }));

describe("resolveHistory", () => {
  it("uses the database when it answers, without fetching the deployed copy", async () => {
    const fetchImpl = deployed(history);
    const warn = mock();
    const result = await resolveHistory(async () => history, fetchImpl, warn);
    expect(result).toEqual({ history, source: "the database" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("falls back to the deployed copy when the database fails, and warns", async () => {
    const fetchImpl = deployed(history);
    const warn = mock();
    const result = await resolveHistory(
      () => Promise.reject(new Error("connection refused")),
      fetchImpl,
      warn,
    );
    expect(result).toEqual({ history, source: DEPLOYED_HISTORY_URL });
    expect(fetchImpl).toHaveBeenCalledWith(DEPLOYED_HISTORY_URL);
    expect(warn).toHaveBeenCalledWith(
      "History export failed: connection refused",
    );
  });

  it("goes straight to the deployed copy when there is no database", async () => {
    const warn = mock();
    const result = await resolveHistory(null, deployed(history), warn);
    expect(result?.source).toBe(DEPLOYED_HISTORY_URL);
    expect(warn).not.toHaveBeenCalled();
  });

  it("publishes nothing when the deployed copy is missing", async () => {
    const warn = mock();
    const result = await resolveHistory(null, deployed("Not Found", 404), warn);
    expect(result).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      "No history published, deployed copy unavailable: HTTP 404",
    );
  });

  it("rejects a deployed copy in a format this page can't read", async () => {
    const warn = mock();
    const result = await resolveHistory(
      null,
      deployed({ ...history, version: 2 }),
      warn,
    );
    expect(result).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      "No history published, deployed copy unavailable: unknown format version 2",
    );
  });

  it("publishes nothing when the deployed copy isn't JSON", async () => {
    const warn = mock();
    const fetchImpl = mock(
      async (_url: string) => new Response("<html>", { status: 200 }),
    );
    expect(await resolveHistory(null, fetchImpl, warn)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
