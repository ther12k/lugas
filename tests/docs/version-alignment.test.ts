import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (path: string) => readFileSync(resolve(import.meta.dir, "../..", path), "utf8");
const editedDocs = {
  "version-alignment": read("docs/version-alignment.md"),
  "getting-started": read("docs/getting-started.md"),
  client: read("docs/client.md"),
  compression: read("docs/compression.md"),
  "api-reference": read("docs/api-reference.md"),
};
const alignment = editedDocs["version-alignment"];

function row(table: string, label: string): string[] {
  const line = table.split("\n").find((line) => line.startsWith(`| ${label} |`));
  expect(line).toBeDefined();
  return line!.split("|").slice(1, -1).map((cell) => cell.trim());
}

function section(doc: string, heading: string): string {
  const marker = `${heading}\n`;
  expect(doc).toContain(marker);
  return doc.slice(doc.indexOf(marker) + marker.length).split(/\n#{1,6} /, 1)[0]!;
}

describe("version-aligned documentation", () => {
  test("distinguishes published tags, the held candidate and unreleased main", () => {
    const intro = section(alignment, "## Which version do these docs describe?");
    expect(intro).toContain("`beta` tag points to `0.1.0-beta.8`");
    expect(intro).toContain("`latest` points to `0.1.0-beta.4`");
    expect(intro).toMatch(/`0\.1\.0-beta\.9` candidate is unpublished and on \*\*publish HOLD\*\*/);

    const versions = section(alignment, "## Version matrix");
    expect(versions.trimStart().split("\n", 1)[0]).toBe(
      "| Version | `0.1.0-beta.4` | `0.1.0-beta.8` | `0.1.0-beta.9` candidate | `main` |",
    );
    const [, latest, beta, candidate, main] = row(versions, "Status");
    expect(latest).toMatch(/Published.*`latest`/);
    expect(beta).toMatch(/Published.*`beta`/);
    expect(candidate).toMatch(/Unpublished.*HOLD/);
    expect(main).toMatch(/Unreleased/);
    const [, installLatest, installBeta, installCandidate] = row(versions, "Install (exact pin)");
    expect(installLatest).toContain("bun add --exact lugas@0.1.0-beta.4");
    expect(installBeta).toContain("bun add --exact lugas@0.1.0-beta.8");
    expect(installCandidate).toContain("lugas-0.1.0-beta.9.tgz");
    expect(alignment).not.toMatch(/bun add (?:--exact )?lugas@0\.1\.0-beta\.9\b/);
  });

  test("does not attribute candidate or main-only features to earlier versions", () => {
    const features = section(alignment, "## Feature availability");
    expect(features.trimStart().split("\n", 1)[0]).toBe(
      "| Feature | beta.4 (`latest`) | beta.8 (`beta`) | beta.9 candidate | `main` |",
    );
    for (const label of [
      "`csrfGuard()` and `websocketOriginGuard()`",
      "1 MiB default budget for framework-parsed bodies",
      "`serve()` defaults to `development: false`",
      "`routeTree()` in `lugas/client`",
      "Typed `tls`, `http1`, `http2`, `http3` options on `serve()`",
    ]) {
      expect(row(features, label).slice(1).map((cell) => cell.split(" ")[0])).toEqual([
        "No", "No", "Yes", "Yes",
      ]);
    }
    for (const label of ['Brotli (`"br"` in `compression.encodings`)', "`bunFetchSession()` in `lugas/client/bun`"]) {
      expect(row(features, label).slice(1).map((cell) => cell.split(" ")[0])).toEqual([
        "No", "No", "No", "Yes",
      ]);
    }
  });

  test("install guidance pins beta.8 and links to the warning about unreleased APIs", () => {
    const install = section(editedDocs["getting-started"], "## Install");
    expect(install).toContain("bun add --exact lugas@0.1.0-beta.8");
    expect(install).toMatch(/`main` may describe unreleased APIs/);
    expect(install).toContain("(./version-alignment.md)");
  });

  test("client guide scopes each optional API at its point of use", () => {
    const { client } = editedDocs;
    expect(client.split("## From app type to client")[0]).toMatch(/`routeTree\(\)`[^\n]*beta\.9 candidate[^\n]*not in beta\.8/);
    expect(section(client, "## Optional route tree")).toContain("beta.9 candidate and `main` only");
    const sessions = section(client, "## Bun server-side sessions (`lugas/client/bun`)");
    expect(sessions).toMatch(/`main` only \(unreleased\)[^\n]*absent from the beta\.9 candidate and beta\.8/);
  });

  test("compression guide separates published gzip/deflate from unreleased Brotli", () => {
    const intro = editedDocs.compression.split("## Compression\n")[0];
    expect(intro).toMatch(/gzip\/deflate[^\n]*published beta\.4 and beta\.8/);
    expect(intro).toMatch(/Brotli[^\n]*unreleased \(`main` only\)[^\n]*not in the beta\.9 candidate or beta\.8/);
  });

  test("API reference marks each origin guard and the Bun client transport", () => {
    const reference = editedDocs["api-reference"];
    for (const name of ["csrfGuard", "websocketOriginGuard"]) {
      const status = row(reference, `\`${name}({ trustedOrigins })\``)[2];
      expect(status).toMatch(/beta\.9 candidate and `main` only; not in beta\.8/);
    }
    expect(row(reference, "`bunFetchSession(options?)`")[2]).toMatch(/`main` only \(unreleased\)/);
  });

  test("README qualifies each mention of routeTree, bunFetchSession or Brotli", () => {
    const feature = /\b(?:routeTree|bunFetchSession|brotli)\b/i;
    const qualifier = /\b(?:unreleased|(?:not (?:yet )?(?:(?:available|included) )?in|absent from) (?:the )?(?:published )?(?:0\.1\.0-)?beta(?:\.\d+)?)\b/i;
    // A Markdown table row is one source line, so a separate status cell counts.
    const unqualified = read("README.md").split("\n").filter((line) => {
      const text = line.replace(/[`*_]/g, "");
      return feature.test(text) && !qualifier.test(text);
    });
    expect(unqualified).toEqual([]);
  });

  for (const [name, doc] of Object.entries(editedDocs)) {
    test(`${name}.md does not call beta.9 published`, () => {
      const text = doc.replace(/[`*_]/g, "");
      expect(text).not.toMatch(/\bbeta\.9(?:\s+candidate)?\s+(?:(?:is|was|has\s+been|has\s+already\s+been)\s+)?(?:(?:already|now)\s+)?published\b/i);
      expect(text).not.toMatch(/\bpublished\s+(?:the\s+)?(?:0\.1\.0-)?beta\.9\b/i);
    });
  }
});
