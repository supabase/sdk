import { createHash, randomUUID } from "node:crypto";
import {
  access,
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";
import { gunzipSync } from "node:zlib";
import { bundleFromJSON, isBundleWithDsseEnvelope } from "@sigstore/bundle";
import { getTrustedRoot } from "@sigstore/tuf";
import { toSignedEntity, toTrustMaterial, Verifier } from "@sigstore/verify";
import type { Host } from "../contract.ts";
import { TypegenError } from "../errors.ts";
import { spawnTool } from "./external.ts";

const BINARY = "supabase-typegen";
const RELEASES = "https://github.com/supabase/supabase-swift/releases";
const ATTESTATIONS =
  "https://api.github.com/repos/supabase/supabase-swift/attestations";
const IN_TOTO = "application/vnd.in-toto+json";
const PROVENANCE = "https://slsa.dev/provenance/v1";
/** Fulcio's Source Repository URI certificate extension. */
const SOURCE_REPOSITORY_OID = "1.3.6.1.4.1.57264.1.12";
/** Fulcio's Source Repository Digest certificate extension: the commit the workflow ran on. */
const SOURCE_COMMIT_OID = "1.3.6.1.4.1.57264.1.13";
const DIGEST = /^[0-9a-f]{64}$/;

type TrustedRoot = Awaited<ReturnType<typeof getTrustedRoot>>;
type Spawn = NonNullable<Host["spawn"]>;

/** Who must have signed a release attestation. */
export interface ReleaseSigner {
  /** The OIDC issuer of the signing certificate. */
  readonly issuer: string;
  /** The certificate identity: the workflow file and the ref it ran from. */
  readonly workflow: string;
  /** The repository the workflow ran in, as a URL. */
  readonly repository: string;
}

/**
 * supabase-swift's `release.yml` runs on `workflow_run` and calls the
 * reusable `typegen-binaries.yml`, so the certificate names that workflow at
 * the default branch, never at the release tag. Pinning `main` also rejects a
 * changed copy of the workflow run from another branch. Confirmed on
 * `v3.0.0-alpha.4` with `gh attestation verify --signer-workflow`.
 */
export const RELEASE_SIGNER: ReleaseSigner = {
  issuer: "https://token.actions.githubusercontent.com",
  workflow:
    "https://github.com/supabase/supabase-swift/.github/workflows/typegen-binaries.yml@refs/heads/main",
  repository: "https://github.com/supabase/supabase-swift",
};

/** What a bundle's signature vouches for, before the policy is applied. */
export interface SignedStatement {
  /** The in-toto statement in the DSSE envelope, parsed but not checked. */
  readonly statement: unknown;
  readonly signer: {
    readonly issuer?: string;
    readonly workflow?: string;
    readonly repository?: string;
    /** The commit the signing workflow ran on. */
    readonly commit?: string;
  };
}

export interface ReleaseDependencies {
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** The Sigstore public-good trust root. */
  readonly trustedRoot: () => Promise<TrustedRoot>;
  /** Checks the bundle's signature, certificate chain and log entries. */
  readonly verifySignature: (
    bundle: unknown,
    trustedRoot: TrustedRoot,
  ) => SignedStatement;
}

/** The real network, with the trust root's TUF metadata cached in `tufCache`. */
export const releaseDependencies = (tufCache: string): ReleaseDependencies => ({
  fetch: (url, init) => fetch(url, init),
  trustedRoot: () => getTrustedRoot({ cachePath: tufCache }),
  verifySignature,
});

/**
 * The release has nothing that can be verified for this commit: no archive
 * for this platform, no attestation for it, or an attestation made from
 * another commit than the one expected. Unlike a failed check, this proves
 * nothing was changed, so the Swift entry builds from source instead.
 */
export class ReleaseUnavailableError extends TypegenError {
  constructor(message: string) {
    super({ language: "swift", message });
    this.name = "ReleaseUnavailableError";
  }
}

/** Release asset names, keyed by `process.platform` and `process.arch`. */
const ASSETS: Readonly<Record<string, string>> = {
  "darwin-arm64": "supabase-typegen-macos-universal.tar.gz",
  "darwin-x64": "supabase-typegen-macos-universal.tar.gz",
  "linux-x64": "supabase-typegen-linux-x86_64.tar.gz",
};

/** The prebuilt archive for this platform, or `undefined` when releases have none. */
export const releaseAsset = (
  platform: string,
  arch: string,
): string | undefined => ASSETS[`${platform}-${arch}`];

const releaseError = (message: string, cause?: unknown) =>
  new TypegenError({ language: "swift", message, cause });

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** Where the verified digest of the binary at `path` is kept. */
const digestFile = (path: string) => `${path}.sha256`;

export interface ReleaseBinary {
  readonly host: Host;
  readonly spawn: Spawn;
  /** The supabase-swift version, without the leading `v` of its tag. */
  readonly version: string;
  /** The release asset for this platform, such as `supabase-typegen-linux-x86_64.tar.gz`. */
  readonly asset: string;
  /**
   * The supabase-swift commit the release must have been built from: the
   * lockfile's pinned revision, or the commit the version's tag points at.
   * Checked against the certificate before the binary is ever run.
   */
  readonly commit: string;
  /** Where the binary is cached, which should be specific to `commit`. */
  readonly path: string;
  readonly dependencies: ReleaseDependencies;
  readonly signer?: ReleaseSigner;
}

/**
 * The prebuilt `supabase-typegen` of supabase-swift `version` at `path`:
 * checked against its stored digest when cached, else downloaded and
 * installed by `installRelease`. A binary from `SUPABASE_TYPEGEN` or PATH is
 * the user's own choice and never comes through here.
 */
export async function releaseBinary(release: ReleaseBinary): Promise<string> {
  if (await exists(release.path)) {
    await checkCachedBinary(release.path);
  } else {
    await installRelease(release);
  }
  return release.path;
}

/**
 * Fails unless the binary at `path` still has the digest stored when it was
 * verified. This catches a cached binary changed after it was installed; it
 * cannot stop someone who can write to the cache from changing both files.
 */
async function checkCachedBinary(path: string): Promise<void> {
  const expected = (
    await readFile(digestFile(path), "utf8").catch(() => "")
  ).trim();
  const actual = sha256(await readFile(path));
  if (expected !== actual) {
    throw releaseError(
      `The cached \`${BINARY}\` at ${path} does not match the digest stored when it was verified (expected sha256 ${expected || "(none stored)"}, got ${actual}). It was changed after it was installed. Delete ${dirname(path)} to download and verify it again.`,
    );
  }
}

/**
 * Downloads the release archive, verifies it and caches the binary. In order:
 * the archive's SHA-256, its Sigstore bundle (the `<asset>.sigstore.json`
 * release asset, else GitHub's attestations API), the bundle's signature
 * against the Sigstore trust root, the signer (`signer`) and the subject
 * digest, then the binary's `--version`. Only then do the binary and its
 * digest move into the cache; on any failure the partial files are removed.
 */
async function installRelease({
  host,
  spawn,
  version,
  asset,
  commit,
  path,
  dependencies,
  signer = RELEASE_SIGNER,
}: ReleaseBinary): Promise<void> {
  const url = `${RELEASES}/download/v${version}/${asset}`;
  const archive = await download(url, version, host, dependencies);
  const digest = sha256(archive);
  const bundles = await fetchBundles(url, digest, host, dependencies);
  let trustedRoot: TrustedRoot;
  try {
    trustedRoot = await dependencies.trustedRoot();
  } catch (error) {
    throw releaseError(
      `Fetching the Sigstore trust root to verify ${url} failed: ${message(error)}`,
      error,
    );
  }
  verifyAny(bundles, (bundle) =>
    checkAttestation(
      dependencies.verifySignature(bundle, trustedRoot),
      { url, name: asset, digest, commit },
      signer,
    ),
  );
  const binary = extract(gunzip(archive, url), BINARY);
  if (binary === undefined) {
    throw releaseError(`${url} does not contain \`${BINARY}\`.`);
  }
  await mkdir(dirname(path), { recursive: true });
  const unique = `${process.pid}.${randomUUID()}.partial`;
  const partial = `${path}.${unique}`;
  const partialDigest = `${digestFile(path)}.${unique}`;
  try {
    await writeFile(partial, binary);
    await chmod(partial, 0o755);
    const result = await spawnTool(
      spawn,
      {
        command: partial,
        args: ["--version"],
        cwd: dirname(path),
        env: host.env,
        stdin: "",
        signal: host.signal,
      },
      {
        language: "swift",
        step: `Checking the version of ${url}`,
        installHint: "",
      },
    );
    const reported = result.stdout.trim();
    if (result.exitCode !== 0 || reported !== version) {
      throw releaseError(
        `The \`${BINARY}\` in ${url} reports version ${JSON.stringify(reported)}${result.exitCode === 0 ? "" : ` and exited with code ${result.exitCode}`}, expected ${version}. A binary of another release is not run.`,
      );
    }
    // The digest goes first, so a binary in the cache always has one to be checked against.
    await writeFile(partialDigest, `${sha256(binary)}\n`);
    await rename(partialDigest, digestFile(path));
    await rename(partial, path);
  } finally {
    await rm(partial, { force: true });
    await rm(partialDigest, { force: true });
  }
}

async function download(
  url: string,
  version: string,
  host: Host,
  { fetch }: ReleaseDependencies,
): Promise<Uint8Array> {
  const response = await get(fetch, url, host);
  if (response.status === 404) {
    throw new ReleaseUnavailableError(
      `supabase-swift ${version} has no \`${BINARY}\` release asset (${url}).`,
    );
  }
  if (!response.ok) {
    throw releaseError(
      `Downloading ${url} failed with HTTP ${response.status}.`,
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}

async function get(
  fetch: ReleaseDependencies["fetch"],
  url: string,
  host: Host,
  headers: Record<string, string> = {},
): Promise<Response> {
  try {
    return await fetch(url, { headers, signal: host.signal });
  } catch (error) {
    throw releaseError(`Downloading ${url} failed: ${message(error)}`, error);
  }
}

/**
 * The Sigstore bundles for the archive at `url`: the `<asset>.sigstore.json`
 * release asset, published from the release after `v3.0.0-alpha.4`, else
 * every attestation GitHub's API holds for `digest` (with `GITHUB_TOKEN`
 * when set, for the rate limit). Neither source needs to be trusted: a bundle
 * that was not signed by the release workflow fails verification.
 */
async function fetchBundles(
  url: string,
  digest: string,
  host: Host,
  { fetch }: ReleaseDependencies,
): Promise<unknown[]> {
  const assetURL = `${url}.sigstore.json`;
  const asset = await get(fetch, assetURL, host);
  if (asset.ok) {
    return [await json(asset, assetURL)];
  }
  if (asset.status !== 404) {
    throw releaseError(
      `Downloading the attestation ${assetURL} failed with HTTP ${asset.status}.`,
    );
  }
  const apiURL = `${ATTESTATIONS}/sha256:${digest}`;
  const token = host.env.GITHUB_TOKEN;
  const response = await get(fetch, apiURL, host, {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  });
  const missing = () =>
    new ReleaseUnavailableError(
      `${url} has no attestation: neither ${assetURL} nor ${apiURL} has one for sha256 ${digest}. The archive is not run unverified.`,
    );
  if (response.status === 404) {
    throw missing();
  }
  if (!response.ok) {
    throw releaseError(
      `Looking up the attestation of ${url} at ${apiURL} failed with HTTP ${response.status}.${token ? "" : " Set GITHUB_TOKEN if GitHub's rate limit was reached."}`,
    );
  }
  const body = await json(response, apiURL);
  const attestations = (body as { attestations?: unknown } | null)
    ?.attestations;
  // Only an empty list confirms there is no attestation; anything else that
  // yields no bundle is a response this client cannot read, not an absence.
  if (!Array.isArray(attestations)) {
    throw releaseError(
      `${apiURL} returned no \`attestations\` list, so ${url} cannot be verified.`,
    );
  }
  if (attestations.length === 0) {
    throw missing();
  }
  const bundles = attestations.flatMap((entry) => {
    const bundle = (entry as { bundle?: unknown } | null)?.bundle;
    return bundle ? [bundle] : [];
  });
  if (bundles.length < attestations.length) {
    throw releaseError(
      `${apiURL} returned ${attestations.length - bundles.length} of ${attestations.length} attestations without an inline bundle, so ${url} cannot be verified.`,
    );
  }
  return bundles;
}

async function json(response: Response, url: string): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    throw releaseError(`${url} is not JSON: ${message(error)}`, error);
  }
}

/** Passes when one bundle passes `check`; otherwise throws every bundle's failure. */
function verifyAny(
  bundles: readonly unknown[],
  check: (bundle: unknown) => void,
): void {
  const failures: unknown[] = [];
  for (const bundle of bundles) {
    try {
      check(bundle);
      return;
    } catch (error) {
      failures.push(error);
    }
  }
  const [only] = failures;
  if (failures.length === 1 && only instanceof TypegenError) {
    throw only;
  }
  const text = `None of the ${failures.length} attestations verified:\n${failures.map((failure) => `  ${message(failure)}`).join("\n")}`;
  // Only when every attestation is genuine but for another commit is the release unavailable.
  throw failures.every((failure) => failure instanceof ReleaseUnavailableError)
    ? new ReleaseUnavailableError(text)
    : releaseError(text);
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** The archive an attestation must cover. */
export interface AttestedArchive {
  /** Where it was downloaded, for error messages. */
  readonly url: string;
  /** Its release asset name, which the attestation's subject must carry. */
  readonly name: string;
  /** Its SHA-256, lowercase hex. */
  readonly digest: string;
  /** The supabase-swift commit it must have been built from. */
  readonly commit: string;
}

/**
 * Verifies a Sigstore bundle for `archive` against `trustedRoot`: the
 * signature, certificate chain and transparency log entries, then the signer
 * and the subject (`checkAttestation`). Throws a `TypegenError` naming the
 * URL and the expected and actual values.
 */
export function verifyAttestation(
  bundle: unknown,
  trustedRoot: TrustedRoot,
  archive: AttestedArchive,
  signer: ReleaseSigner = RELEASE_SIGNER,
): void {
  let signed: SignedStatement;
  try {
    signed = verifySignature(bundle, trustedRoot);
  } catch (error) {
    throw releaseError(
      `The attestation of ${archive.url} did not verify against the Sigstore trust root: ${message(error)}`,
      error,
    );
  }
  checkAttestation(signed, archive, signer);
}

function verifySignature(
  serialized: unknown,
  trustedRoot: TrustedRoot,
): SignedStatement {
  // bundleFromJSON reads fields off its argument, so anything else is refused first.
  if (typeof serialized !== "object" || serialized === null) {
    throw new TypeError("the bundle is not a JSON object");
  }
  const bundle = bundleFromJSON(serialized);
  if (!isBundleWithDsseEnvelope(bundle)) {
    throw new TypeError("the bundle holds no DSSE envelope");
  }
  const { payloadType, payload } = bundle.content.dsseEnvelope;
  if (payloadType !== IN_TOTO) {
    throw new TypeError(
      `the envelope's payload type is ${JSON.stringify(payloadType)}, not ${IN_TOTO}`,
    );
  }
  const verified = new Verifier(toTrustMaterial(trustedRoot)).verify(
    toSignedEntity(bundle),
  );
  const identity = verified.identity;
  const extension = (oid: string) => {
    const value = identity?.oids?.find(
      (entry) => entry.oid?.id.join(".") === oid,
    )?.value;
    return value && utf8String(value);
  };
  return {
    statement: JSON.parse(payload.toString("utf8")),
    signer: {
      issuer: identity?.extensions?.issuer,
      workflow: identity?.subjectAlternativeName,
      repository: extension(SOURCE_REPOSITORY_OID),
      commit: extension(SOURCE_COMMIT_OID),
    },
  };
}

/** The text of a DER UTF8String, as Fulcio encodes its newer extensions. */
function utf8String(der: Buffer): string | undefined {
  if (der[0] !== 0x0c || der.length < 2) {
    return undefined;
  }
  const first = der[1] ?? 0;
  if (first < 0x80) {
    return der.subarray(2, 2 + first).toString("utf8");
  }
  const lengthBytes = first & 0x7f;
  const length = der
    .subarray(2, 2 + lengthBytes)
    .reduce((sum, byte) => sum * 256 + byte, 0);
  const start = 2 + lengthBytes;
  return der.subarray(start, start + length).toString("utf8");
}

/** The signer and subject checks on a statement whose signature verified. */
function checkAttestation(
  { statement, signer: actual }: SignedStatement,
  { url, name, digest, commit }: AttestedArchive,
  signer: ReleaseSigner,
): void {
  const mismatch = (what: string, expected: string, got: string | undefined) =>
    releaseError(
      `The attestation of ${url} has the wrong ${what}: expected ${expected}, got ${got ?? "(none)"}.`,
    );
  if (actual.issuer !== signer.issuer) {
    throw mismatch("certificate issuer", signer.issuer, actual.issuer);
  }
  if (actual.workflow !== signer.workflow) {
    throw mismatch("signer workflow", signer.workflow, actual.workflow);
  }
  if (actual.repository !== signer.repository) {
    throw mismatch("source repository", signer.repository, actual.repository);
  }
  const { predicateType, subject } = (statement ?? {}) as {
    predicateType?: unknown;
    subject?: unknown;
  };
  if (predicateType !== PROVENANCE) {
    throw mismatch("predicate type", PROVENANCE, String(predicateType));
  }
  const subjects = (Array.isArray(subject) ? subject : []).flatMap((entry) => {
    const { name: subjectName, digest: digests } = (entry ?? {}) as {
      name?: unknown;
      digest?: { sha256?: unknown };
    };
    const sha = digests?.sha256;
    return typeof subjectName === "string" &&
      typeof sha === "string" &&
      DIGEST.test(sha)
      ? [{ name: subjectName, sha256: sha }]
      : [];
  });
  if (
    !subjects.some((entry) => entry.name === name && entry.sha256 === digest)
  ) {
    const listed = subjects.map(
      (entry) => `${entry.name} sha256 ${entry.sha256}`,
    );
    throw releaseError(
      `The attestation of ${url} does not cover the downloaded archive: expected ${name} sha256 ${digest}, got ${listed.length > 0 ? listed.join(", ") : "no subjects"}. The archive was changed after it was attested, or belongs to another release.`,
    );
  }
  // Checked last: by now the attestation is genuine and covers this archive,
  // so another commit means another build, never a changed one. The binary
  // has not run yet.
  if (actual.commit !== commit) {
    throw new ReleaseUnavailableError(
      `The attestation of ${url} was made from supabase-swift commit ${actual.commit ?? "(none)"}, not ${commit}, so it is not the build of that commit.`,
    );
  }
}

function gunzip(archive: Uint8Array, url: string): Uint8Array {
  try {
    return gunzipSync(archive);
  } catch (error) {
    throw releaseError(
      `${url} is not a gzip archive: ${message(error)}`,
      error,
    );
  }
}

/**
 * The regular file called `name` in an uncompressed tar archive. Enough of the
 * format for the release assets: 512-byte headers, the name at offset 0, the
 * size in octal at 124, the type at 156, data padded to 512 bytes.
 */
function extract(archive: Uint8Array, name: string): Uint8Array | undefined {
  const text = new TextDecoder();
  const field = (header: Uint8Array, start: number, end: number) =>
    text.decode(header.subarray(start, end)).replace(/\0.*$/s, "");
  for (let offset = 0; offset + 512 <= archive.length;) {
    const header = archive.subarray(offset, offset + 512);
    const entry = field(header, 0, 100);
    if (entry === "") {
      return undefined;
    }
    const size = Number.parseInt(field(header, 124, 136).trim() || "0", 8);
    if (!Number.isSafeInteger(size) || size < 0) {
      return undefined;
    }
    const type = header[156];
    const start = offset + 512;
    // Type "0" or NUL is a regular file; pax ("x", "g") and others are skipped.
    if ((type === 0x30 || type === 0) && entry.replace(/^\.\//, "") === name) {
      return start + size <= archive.length
        ? archive.slice(start, start + size)
        : undefined;
    }
    offset = start + Math.ceil(size / 512) * 512;
  }
  return undefined;
}
