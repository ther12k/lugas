import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sha256Hex, verifyBinding } from "../../scripts/release/verify-candidate-artifact";

const beta = join(import.meta.dir, "../../docs/releases/beta");
const provenance = () => JSON.parse(readFileSync(join(beta, "provenance.json"), "utf8"));
const evidence = () => JSON.parse(readFileSync(join(beta, "release-evidence.json"), "utf8"));

describe("candidate artifact binding (#516)", () => {
  test("real packet metadata binds source/version/sha", () => {
    const b = verifyBinding(provenance(), evidence());
    expect(b.sourceCommit).toBe("684344648b79e4656b507936343e288bb6486779");
    expect(b.packageVersion).toBe("0.1.0-beta.9");
    expect(b.tarballSha256).toBe("57398034295aeabbd58ba9b66a9c90a383ac76a98d975a596395d1d5bbd6745c");
  });
  test("tarball bytes mismatch rejected", () => {
    expect(() => verifyBinding(provenance(), evidence(), new TextEncoder().encode("not the tarball"))).toThrow("mismatch");
  });
  test("matching fixture bytes accepted when evidence sha is fixture", () => {
    const bytes = new TextEncoder().encode("fixture");
    const ev = evidence(); ev.tarballSha256 = sha256Hex(bytes);
    expect(verifyBinding(provenance(), ev, bytes).tarballSha256).toBe(ev.tarballSha256);
  });
  test("wrong source / version / drift rejected", () => {
    const ev = evidence(); ev.packageSourceCommit = "0".repeat(40);
    expect(() => verifyBinding(provenance(), ev)).toThrow("source");
    const p = provenance(); p.packageVersion = "0.1.0";
    expect(() => verifyBinding(p, evidence())).toThrow("packageVersion");
    const ev2 = evidence(); ev2.alerts = 1;
    expect(() => verifyBinding(provenance(), ev2)).toThrow("0 blocking");
    const p2 = provenance(); p2.publishedToRegistry = true;
    expect(() => verifyBinding(p2, evidence())).toThrow("unpublished");
  });
});
