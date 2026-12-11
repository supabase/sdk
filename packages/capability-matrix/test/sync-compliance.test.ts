import { describe, it, expect } from "bun:test";
import { syncCompliance } from "../src/sync-compliance";

const known = new Set([
  "auth.sign_in.password",
  "auth.sign_in.otp",
  "storage.buckets.create",
  "storage.buckets.delete",
  "functions.invoke.invoke",
]);

const file = `sdk: python
features:
  # auth
  auth.sign_in.password: implemented
  # storage
  storage.buckets.create: implemented
  storage.buckets.delete:
    status: partially_implemented
    note: No force option
`;

describe("syncCompliance", () => {
  it("leaves a file that is already in sync untouched", () => {
    const text =
      file.replace(
        "  auth.sign_in.password: implemented\n",
        "  auth.sign_in.password: implemented\n  auth.sign_in.otp: implemented\n",
      ) + "  functions.invoke.invoke: implemented\n";
    expect(syncCompliance(text, known)).toEqual({
      text,
      added: [],
      orphans: [],
      removed: [],
    });
  });

  it("inserts missing ids next to their siblings and appends orphans", () => {
    const result = syncCompliance(file, known);
    expect(result.added).toEqual([
      "auth.sign_in.otp",
      "functions.invoke.invoke",
    ]);
    expect(result.orphans).toEqual(["functions.invoke.invoke"]);
    expect(result.removed).toEqual([]);
    expect(result.text).toBe(`sdk: python
features:
  # auth
  auth.sign_in.password: implemented
  auth.sign_in.otp: not_implemented
  # storage
  storage.buckets.create: implemented
  storage.buckets.delete:
    status: partially_implemented
    note: No force option
  # Newly synced from the canonical spec; no local group yet, place manually.
  functions.invoke.invoke: not_implemented
`);
  });

  it("removes ids the registry no longer has", () => {
    const text = `sdk: python
features:
  # auth
  auth.sign_in.password: implemented
  auth.sign_in.otp: implemented
  # storage iceberg
  storage.iceberg.create: implemented
  storage.iceberg.drop:
    status: implemented
    symbols:
      - Iceberg.drop
  # storage
  storage.buckets.create: implemented
  storage.buckets.delete: implemented
  functions.invoke.invoke: implemented
`;
    const result = syncCompliance(text, known);
    expect(result.added).toEqual([]);
    expect(result.removed).toEqual([
      "storage.iceberg.create",
      "storage.iceberg.drop",
    ]);
    expect(result.text).toBe(`sdk: python
features:
  # auth
  auth.sign_in.password: implemented
  auth.sign_in.otp: implemented
  # storage
  storage.buckets.create: implemented
  storage.buckets.delete: implemented
  functions.invoke.invoke: implemented
`);
  });

  it("keeps the section comment of a removed first entry", () => {
    const text = `sdk: python
features:
  # auth
  auth.sign_in.magic_link: implemented
  auth.sign_in.password: implemented
  auth.sign_in.otp: implemented
  storage.buckets.create: implemented
  storage.buckets.delete: implemented
  functions.invoke.invoke: implemented
`;
    const result = syncCompliance(text, known);
    expect(result.removed).toEqual(["auth.sign_in.magic_link"]);
    expect(result.text).toBe(
      text.replace("  auth.sign_in.magic_link: implemented\n", ""),
    );
  });

  it("drops the comment of a removed group instead of moving it to another", () => {
    const text = `sdk: python
features:
  auth.sign_in.password: implemented
  auth.sign_in.otp: implemented
  storage.buckets.create: implemented
  storage.buckets.delete: implemented
  # storage iceberg
  storage.iceberg.create: implemented
  functions.invoke.invoke: implemented
`;
    expect(syncCompliance(text, known).text).toBe(
      text.replace(
        "  # storage iceberg\n  storage.iceberg.create: implemented\n",
        "",
      ),
    );
  });

  it("rejects invalid YAML", () => {
    expect(() => syncCompliance("features: [", known)).toThrow(
      "YAML parse error",
    );
  });
});
