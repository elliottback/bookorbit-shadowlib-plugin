import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("built plugin pins the release key and public update manifest", () => {
  const config = JSON.parse(
    readFileSync(new URL("../release.json", import.meta.url)),
  );
  const descriptor = JSON.parse(
    readFileSync(new URL("../dist/plugin.json", import.meta.url)),
  );
  assert.equal(descriptor.update.ed25519PublicKey, config.publicKey);
  assert.equal(
    descriptor.update.manifestUrl,
    `https://github.com/${config.repository}/releases/latest/download/${config.type}.json`,
  );
});
