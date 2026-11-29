import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const directory = path.dirname(fileURLToPath(import.meta.url));
const hash = (value) => createHash("sha256").update(value).digest("hex");

export function preserveSiteCompatibility({
  nextDirectory = path.resolve(directory, "../../apps/site/.next"),
  manifestPath = path.join(directory, "site-compatibility.json"),
  encryptionKey = process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY,
} = {}) {
  const prior = JSON.parse(readFileSync(manifestPath, "utf8"));
  const references = JSON.parse(
    readFileSync(
      path.join(nextDirectory, "server/server-reference-manifest.json"),
      "utf8",
    ),
  );
  if (
    !encryptionKey ||
    Buffer.from(encryptionKey, "base64").length !== 32 ||
    references.encryptionKey !== encryptionKey
  )
    throw Error("The retained production form key is required");
  const actual = Object.keys(references.node ?? {});
  const missing = prior.actionIds.filter((id) => !actual.includes(id));
  if (missing.length)
    throw Error(`Existing server actions missing: ${missing.length}`);

  const archive = path.join(path.dirname(manifestPath), prior.archive);
  if (hash(readFileSync(archive)) !== prior.archiveSha256)
    throw Error("Legacy static archive checksum mismatch");
  const temporary = mkdtempSync(path.join(tmpdir(), "stonegate-static-"));
  let copied = 0;
  try {
    execFileSync("tar", ["-xzf", archive, "-C", temporary]);
    for (const asset of prior.assets) {
      if (
        !asset.key ||
        path.isAbsolute(asset.key) ||
        asset.key.split("/").includes("..")
      )
        throw Error("Invalid static path");
      const source = path.join(temporary, asset.key);
      const target = path.join(nextDirectory, "static", asset.key);
      const data = readFileSync(source);
      if (data.length !== asset.bytes || hash(data) !== asset.sha256)
        throw Error("Legacy static file checksum mismatch");
      if (existsSync(target)) {
        if (hash(readFileSync(target)) !== asset.sha256)
          throw Error("Immutable static path has conflicting contents");
      } else {
        mkdirSync(path.dirname(target), { recursive: true });
        copyFileSync(source, target);
        copied++;
      }
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  const receipt = {
    ok: true,
    priorBuildId: prior.priorBuildId,
    buildId: readFileSync(path.join(nextDirectory, "BUILD_ID"), "utf8").trim(),
    preservedActions: prior.actionIds.length,
    preservedAssets: prior.assets.length,
    copiedAssets: copied,
    encryptionKeyMatches: true,
  };
  writeFileSync(
    path.join(nextDirectory, "stonegate-compatibility.json"),
    JSON.stringify(receipt),
  );
  return receipt;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.env.STONEGATE_PRESERVE_SITE_COMPATIBILITY === "1")
    console.log(JSON.stringify(preserveSiteCompatibility()));
}
