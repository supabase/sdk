import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { TrustedRoot } from "@sigstore/protobuf-specs";
import { TypegenError } from "../src/index.ts";
import {
  RELEASE_SIGNER,
  releaseBinary,
  releaseDependencies,
  ReleaseUnavailableError,
  verifyAttestation,
} from "../src/languages/swift-release.ts";
import { createFakeHost, rejection, temporaryFolder } from "./helpers.ts";
import {
  ATTESTED_COMMIT,
  type FakeNetwork,
  fakeNetwork,
  sha256,
  signedStatement,
  tarGz,
} from "./release-fakes.ts";

const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(
      join(import.meta.dir, "fixtures", "swift-release", name),
      "utf8",
    ),
  );

/** The attestation `gh attestation download` returns for both v3.0.0-alpha.4 archives. */
const ALPHA_4_BUNDLE = fixture("v3.0.0-alpha.4.sigstore.json");
/** The Sigstore public-good trust root, from its TUF repository. */
const TRUSTED_ROOT = TrustedRoot.fromJSON(fixture("trusted_root.json"));
/** The commit `refs/tags/v3.0.0-alpha.4` points at, which its certificate names. */
const ALPHA_4_COMMIT = "263c2945f98dbcb526f053ace3533a9488b4922c";
const MACOS = {
  url: "https://github.com/supabase/supabase-swift/releases/download/v3.0.0-alpha.4/supabase-typegen-macos-universal.tar.gz",
  name: "supabase-typegen-macos-universal.tar.gz",
  digest: "6c1a8aa3b0b54d354adc235525f465393cb6671ca343002c872b98368e08b8b8",
  commit: ALPHA_4_COMMIT,
};
const LINUX = {
  url: "https://github.com/supabase/supabase-swift/releases/download/v3.0.0-alpha.4/supabase-typegen-linux-x86_64.tar.gz",
  name: "supabase-typegen-linux-x86_64.tar.gz",
  digest: "32eca1bd9c0dd7d7d213463d790ee587662d81c7d20faa9c9a701ca3a27d3f89",
  commit: ALPHA_4_COMMIT,
};

const failure = async (run: () => unknown): Promise<string> => {
  const caught = await rejection(Promise.resolve().then(run));
  expect(caught).toBeInstanceOf(TypegenError);
  return (caught as Error).message;
};

const fail = (): never => {
  throw new Error("the fake host has no spawn");
};

describe("verifyAttestation with the real v3.0.0-alpha.4 attestation", () => {
  test("reads the signer from the certificate", () => {
    const { signer, statement } = releaseDependencies(
      "/unused",
    ).verifySignature(ALPHA_4_BUNDLE, TRUSTED_ROOT);
    expect(signer).toEqual({
      issuer: RELEASE_SIGNER.issuer,
      workflow: RELEASE_SIGNER.workflow,
      repository: RELEASE_SIGNER.repository,
      commit: ALPHA_4_COMMIT,
    });
    expect(statement).toMatchObject({
      predicateType: "https://slsa.dev/provenance/v1",
    });
  });

  test("accepts both archives it covers", () => {
    verifyAttestation(ALPHA_4_BUNDLE, TRUSTED_ROOT, MACOS);
    verifyAttestation(ALPHA_4_BUNDLE, TRUSTED_ROOT, LINUX);
  });

  test("declines an attestation made from another commit, as unavailable", async () => {
    const commit = "f".repeat(40);
    const caught = await rejection(
      Promise.resolve().then(() =>
        verifyAttestation(ALPHA_4_BUNDLE, TRUSTED_ROOT, { ...MACOS, commit }),
      ),
    );
    expect(caught).toBeInstanceOf(ReleaseUnavailableError);
    expect((caught as Error).message).toBe(
      `The attestation of ${MACOS.url} was made from supabase-swift commit ${ALPHA_4_COMMIT}, not ${commit}, so it is not the build of that commit.`,
    );
  });

  test("rejects a changed archive", async () => {
    const digest = "0".repeat(64);
    const message = await failure(() =>
      verifyAttestation(ALPHA_4_BUNDLE, TRUSTED_ROOT, { ...MACOS, digest }),
    );
    expect(message).toContain(MACOS.url);
    expect(message).toContain(`expected ${MACOS.name} sha256 ${digest}`);
    expect(message).toContain(`${MACOS.name} sha256 ${MACOS.digest}`);
  });

  test("rejects one archive's digest under the other's name", async () => {
    const message = await failure(() =>
      verifyAttestation(ALPHA_4_BUNDLE, TRUSTED_ROOT, {
        ...MACOS,
        digest: LINUX.digest,
      }),
    );
    expect(message).toContain("does not cover the downloaded archive");
  });

  test.each([
    [
      "ref",
      "https://github.com/supabase/supabase-swift/.github/workflows/typegen-binaries.yml@refs/tags/v3.0.0-alpha.4",
    ],
    [
      "workflow",
      "https://github.com/supabase/supabase-swift/.github/workflows/release.yml@refs/heads/main",
    ],
  ])("rejects a signer with another %s", async (_kind, workflow) => {
    const message = await failure(() =>
      verifyAttestation(ALPHA_4_BUNDLE, TRUSTED_ROOT, MACOS, {
        ...RELEASE_SIGNER,
        workflow,
      }),
    );
    expect(message).toBe(
      `The attestation of ${MACOS.url} has the wrong signer workflow: expected ${workflow}, got ${RELEASE_SIGNER.workflow}.`,
    );
  });

  test("rejects another source repository and issuer", async () => {
    expect(
      await failure(() =>
        verifyAttestation(ALPHA_4_BUNDLE, TRUSTED_ROOT, MACOS, {
          ...RELEASE_SIGNER,
          repository: "https://github.com/someone/supabase-swift",
        }),
      ),
    ).toContain(
      `wrong source repository: expected https://github.com/someone/supabase-swift, got ${RELEASE_SIGNER.repository}`,
    );
    expect(
      await failure(() =>
        verifyAttestation(ALPHA_4_BUNDLE, TRUSTED_ROOT, MACOS, {
          ...RELEASE_SIGNER,
          issuer: "https://issuer.example",
        }),
      ),
    ).toContain("wrong certificate issuer");
  });

  test("rejects a statement changed after it was signed", async () => {
    const bundle = structuredClone(ALPHA_4_BUNDLE) as {
      dsseEnvelope: { payload: string };
    };
    const statement = Buffer.from(bundle.dsseEnvelope.payload, "base64")
      .toString("utf8")
      .replace(MACOS.digest, "0".repeat(64));
    bundle.dsseEnvelope.payload = Buffer.from(statement).toString("base64");
    const message = await failure(() =>
      verifyAttestation(bundle, TRUSTED_ROOT, {
        ...MACOS,
        digest: "0".repeat(64),
      }),
    );
    expect(message).toContain("did not verify against the Sigstore trust root");
  });

  test("rejects a bundle that is not one", async () => {
    expect(
      await failure(() => verifyAttestation("nope", TRUSTED_ROOT, MACOS)),
    ).toContain("did not verify");
  });
});

const VERSION = "3.0.0-alpha.9";
const ASSET = "supabase-typegen-linux-x86_64.tar.gz";
const URL = `https://github.com/supabase/supabase-swift/releases/download/v${VERSION}/${ASSET}`;
const API = "https://api.github.com/repos/supabase/supabase-swift/attestations";
const BINARY = new TextEncoder().encode(
  "#!/bin/sh\necho fake supabase-typegen\n",
);

const ARCHIVE = tarGz("supabase-typegen", BINARY);

const signed = (overrides: Parameters<typeof signedStatement>[2] = {}) =>
  signedStatement(ASSET, ARCHIVE, overrides);

describe("releaseBinary", () => {
  let cache: string;
  let path: string;

  beforeEach(() => {
    cache = temporaryFolder("typegen-release-");
    path = join(cache, VERSION, "supabase-typegen");
  });

  afterEach(() => {
    rmSync(cache, { recursive: true, force: true });
  });

  const host = (version = VERSION, env: Record<string, string> = {}) =>
    createFakeHost(
      (request) => ({
        exitCode: 0,
        stdout: request.args.join(" ") === "--version" ? `${version}\n` : "",
        stderr: "",
      }),
      { env: { HOME: "/home/dev", ...env } },
    );

  const install = (
    network: FakeNetwork,
    fakeHost: ReturnType<typeof host> = host(),
  ) =>
    releaseBinary({
      host: fakeHost,
      spawn: async (request) => (await fakeHost.spawn?.(request)) ?? fail(),
      version: VERSION,
      asset: ASSET,
      commit: ATTESTED_COMMIT,
      path,
      dependencies: network.dependencies,
    });

  /** Every file left in the cache, so a failed install can be shown to leave nothing. */
  const cached = () =>
    existsSync(join(cache, VERSION)) ? readdirSync(join(cache, VERSION)) : [];

  test("installs a verified archive and runs it from the cache afterwards", async () => {
    const network = fakeNetwork({
      [URL]: ARCHIVE,
      [`${URL}.sigstore.json`]: signed(),
    });
    const fakeHost = host();
    expect(await install(network, fakeHost)).toBe(path);
    expect(readFileSync(path)).toEqual(Buffer.from(BINARY));
    expect(readFileSync(`${path}.sha256`, "utf8")).toBe(`${sha256(BINARY)}\n`);
    expect(cached().sort()).toEqual([
      "supabase-typegen",
      "supabase-typegen.sha256",
    ]);
    expect(network.requests.map((request) => request.url)).toEqual([
      URL,
      `${URL}.sigstore.json`,
    ]);
    // The version check ran the partial file, before it was moved into the cache.
    expect(fakeHost.requests).toHaveLength(1);
    expect(fakeHost.requests[0]?.command).toStartWith(`${path}.`);
    expect(fakeHost.requests[0]?.command).toEndWith(".partial");
    expect(fakeHost.requests[0]?.args).toEqual(["--version"]);

    // A second run checks the cached binary and downloads nothing.
    expect(await install(network, fakeHost)).toBe(path);
    expect(network.requests).toHaveLength(2);
  });

  test("falls back to GitHub's attestations API, with GITHUB_TOKEN", async () => {
    const api = `${API}/sha256:${sha256(ARCHIVE)}`;
    const network = fakeNetwork({
      [URL]: ARCHIVE,
      [api]: {
        attestations: [
          {
            bundle: signed({
              workflow: "https://example.com/other.yml@refs/heads/main",
            }),
          },
          { bundle: signed() },
        ],
      },
    });
    await install(network, host(VERSION, { GITHUB_TOKEN: "test-token" }));
    expect(network.requests.map((request) => request.url)).toEqual([
      URL,
      `${URL}.sigstore.json`,
      api,
    ]);
    expect(network.requests[2]?.headers.authorization).toBe(
      "Bearer test-token",
    );
    expect(existsSync(path)).toBe(true);
  });

  test("rejects a changed archive and leaves nothing in the cache", async () => {
    const attested = "1".repeat(64);
    const network = fakeNetwork({
      [URL]: ARCHIVE,
      [`${URL}.sigstore.json`]: signed({ digest: attested }),
    });
    const message = await failure(() => install(network));
    expect(message).toContain(URL);
    expect(message).toContain(`expected ${ASSET} sha256 ${sha256(ARCHIVE)}`);
    expect(message).toContain(`got ${ASSET} sha256 ${attested}`);
    expect(cached()).toEqual([]);
    // A failed check is not "unavailable", so the Swift entry never builds around it.
    expect(await rejection(install(network))).not.toBeInstanceOf(
      ReleaseUnavailableError,
    );
  });

  test("rejects an archive without an attestation", async () => {
    const network = fakeNetwork({ [URL]: ARCHIVE });
    expect(await rejection(install(network))).toBeInstanceOf(
      ReleaseUnavailableError,
    );
    const message = await failure(() => install(network));
    expect(message).toBe(
      `${URL} has no attestation: neither ${URL}.sigstore.json nor ${API}/sha256:${sha256(ARCHIVE)} has one for sha256 ${sha256(ARCHIVE)}. The archive is not run unverified.`,
    );
    expect(cached()).toEqual([]);
  });

  test("declines an attestation of another commit before running anything", async () => {
    const network = fakeNetwork({
      [URL]: ARCHIVE,
      [`${URL}.sigstore.json`]: signed({ commit: "f".repeat(40) }),
    });
    const fakeHost = host();
    expect(await rejection(install(network, fakeHost))).toBeInstanceOf(
      ReleaseUnavailableError,
    );
    expect(fakeHost.requests).toEqual([]);
    expect(cached()).toEqual([]);
  });

  test.each([
    [
      "no attestations list",
      { message: "Not Found" },
      "returned no `attestations` list",
    ],
    [
      "an attestation without an inline bundle",
      { attestations: [{ bundle: null, bundle_url: "https://example.com/b" }] },
      "returned 1 of 1 attestations without an inline bundle",
    ],
  ])(
    "fails, not declines, on an API response with %s",
    async (_case, body, fragment) => {
      const network = fakeNetwork({
        [URL]: ARCHIVE,
        [`${API}/sha256:${sha256(ARCHIVE)}`]: body,
      });
      const caught = await rejection(install(network));
      expect(caught).toBeInstanceOf(TypegenError);
      expect(caught).not.toBeInstanceOf(ReleaseUnavailableError);
      expect((caught as Error).message).toContain(fragment);
    },
  );

  test("rejects an empty attestation list from the API", async () => {
    const network = fakeNetwork({
      [URL]: ARCHIVE,
      [`${API}/sha256:${sha256(ARCHIVE)}`]: { attestations: [] },
    });
    expect(await failure(() => install(network))).toContain(
      "has no attestation",
    );
  });

  test("rejects an attestation from another signer workflow or ref", async () => {
    const workflow =
      "https://github.com/supabase/supabase-swift/.github/workflows/typegen-binaries.yml@refs/heads/feature";
    const network = fakeNetwork({
      [URL]: ARCHIVE,
      [`${URL}.sigstore.json`]: signed({ workflow }),
    });
    expect(await failure(() => install(network))).toBe(
      `The attestation of ${URL} has the wrong signer workflow: expected ${RELEASE_SIGNER.workflow}, got ${workflow}.`,
    );
    expect(cached()).toEqual([]);
  });

  test("rejects a binary that reports another version", async () => {
    const network = fakeNetwork({
      [URL]: ARCHIVE,
      [`${URL}.sigstore.json`]: signed(),
    });
    const message = await failure(() =>
      install(network, host("3.0.0-alpha.4")),
    );
    expect(message).toBe(
      `The \`supabase-typegen\` in ${URL} reports version "3.0.0-alpha.4", expected ${VERSION}. A binary of another release is not run.`,
    );
    expect(cached()).toEqual([]);
  });

  test("rejects a cached binary changed after it was installed", async () => {
    const network = fakeNetwork({
      [URL]: ARCHIVE,
      [`${URL}.sigstore.json`]: signed(),
    });
    await install(network);
    writeFileSync(path, "#!/bin/sh\necho changed\n");
    const message = await failure(() => install(network));
    expect(message).toContain(`The cached \`supabase-typegen\` at ${path}`);
    expect(message).toContain(`expected sha256 ${sha256(BINARY)}`);
    expect(message).toContain(`Delete ${join(cache, VERSION)}`);
  });

  test("rejects a cached binary without a stored digest", async () => {
    const network = fakeNetwork({
      [URL]: ARCHIVE,
      [`${URL}.sigstore.json`]: signed(),
    });
    await install(network);
    rmSync(`${path}.sha256`);
    expect(await failure(() => install(network))).toContain("(none stored)");
  });

  test("a release without the asset is a ReleaseUnavailableError", async () => {
    const caught = await rejection(install(fakeNetwork({})));
    expect(caught).toBeInstanceOf(ReleaseUnavailableError);
    expect((caught as Error).message).toContain(URL);
  });

  test("an archive without the binary is refused", async () => {
    const network = fakeNetwork({
      [URL]: tarGz("README.md", BINARY),
      [`${URL}.sigstore.json`]: signed({
        digest: sha256(tarGz("README.md", BINARY)),
      }),
    });
    expect(await failure(() => install(network))).toBe(
      `${URL} does not contain \`supabase-typegen\`.`,
    );
  });
});
