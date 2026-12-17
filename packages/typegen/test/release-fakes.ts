import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { TrustedRoot } from "@sigstore/protobuf-specs";
import {
  RELEASE_SIGNER,
  type ReleaseDependencies,
  type SignedStatement,
} from "../src/languages/swift-release.ts";

/** The commit the fake attestations name; also `REVISION` in `swift.test.ts`. */
export const ATTESTED_COMMIT = "0123456789abcdef0123456789abcdef01234567";

export const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** A gzipped ustar archive holding one regular file. */
export function tarGz(name: string, contents: Uint8Array): Uint8Array {
  const header = new Uint8Array(512);
  const write = (offset: number, value: string) =>
    header.set(new TextEncoder().encode(value), offset);
  write(0, name);
  write(100, "0000755\0");
  write(124, `${contents.length.toString(8).padStart(11, "0")}\0`);
  write(156, "0");
  write(257, "ustar\0");
  write(148, "        ");
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  write(148, `${checksum.toString(8).padStart(6, "0")}\0 `);
  const padded = new Uint8Array(Math.ceil(contents.length / 512) * 512);
  padded.set(contents);
  return gzipSync(Buffer.concat([header, padded, new Uint8Array(1024)]));
}

/**
 * A bundle stand-in that the fake `verifySignature` returns as-is: the
 * signature check itself is covered by the real v3.0.0-alpha.4 attestation in
 * `swift-release.test.ts`, so these fakes cover what the install does with
 * its result.
 */
export const signedStatement = (
  asset: string,
  archive: Uint8Array,
  overrides: {
    readonly digest?: string;
    readonly workflow?: string;
    readonly commit?: string;
  } = {},
): SignedStatement => ({
  statement: {
    _type: "https://in-toto.io/Statement/v1",
    predicateType: "https://slsa.dev/provenance/v1",
    subject: [
      { name: asset, digest: { sha256: overrides.digest ?? sha256(archive) } },
    ],
  },
  signer: {
    issuer: RELEASE_SIGNER.issuer,
    workflow: overrides.workflow ?? RELEASE_SIGNER.workflow,
    repository: RELEASE_SIGNER.repository,
    commit: overrides.commit ?? ATTESTED_COMMIT,
  },
});

export interface FakeNetwork {
  readonly requests: { url: string; headers: Record<string, string> }[];
  readonly dependencies: ReleaseDependencies;
}

/** Serves `routes` (bytes, JSON or a status code) and 404 for every other URL. */
export function fakeNetwork(
  routes: Record<string, Uint8Array | object | number>,
): FakeNetwork {
  const requests: FakeNetwork["requests"] = [];
  return {
    requests,
    dependencies: {
      async fetch(url, init) {
        requests.push({
          url,
          headers: (init?.headers ?? {}) as Record<string, string>,
        });
        const route = routes[url] ?? 404;
        if (typeof route === "number") {
          return new Response("", { status: route });
        }
        return new Response(
          route instanceof Uint8Array ? route : JSON.stringify(route),
        );
      },
      trustedRoot: async () => TrustedRoot.fromJSON({}),
      verifySignature: (bundle) => bundle as SignedStatement,
    },
  };
}
