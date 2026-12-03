import { describe, test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

function collectFiles(dir: string, ext: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, ext));
    } else if (entry.name.endsWith(ext)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("Source Hygiene & Release Guard", () => {
  const rootDir = process.cwd();

  test("src/**/*.ts contains zero AST comments", () => {
    const files = collectFiles(path.join(rootDir, "src"), ".ts");
    const violations: string[] = [];

    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      const seen = new Set<string>();

      const visit = (node: ts.Node) => {
        if (node.getChildCount(sourceFile) === 0) {
          const ranges = [
            ...(ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []),
            ...(ts.getTrailingCommentRanges(text, node.getEnd()) ?? [])
          ];
          for (const range of ranges) {
            const key = `${range.pos}:${range.end}`;
            if (!seen.has(key)) {
              seen.add(key);
              const loc = sourceFile.getLineAndCharacterOfPosition(range.pos);
              violations.push(`${path.relative(rootDir, file)}:${loc.line + 1}`);
            }
          }
        } else {
          for (const child of node.getChildren(sourceFile)) {
            visit(child);
          }
        }
      };

      visit(sourceFile);
    }

    assert.deepStrictEqual(violations, [], `Found forbidden comments in src/: ${violations.join(", ")}`);
  });

  test("styles.css contains zero CSS comments", () => {
    const cssPath = path.join(rootDir, "styles.css");
    const css = fs.readFileSync(cssPath, "utf8");
    const matches = css.match(/\/\*[\s\S]*?\*\//g) ?? [];
    assert.strictEqual(matches.length, 0, "styles.css must not contain CSS comments");
  });

  test("src/**/*.ts contains no @ts-ignore, @ts-nocheck, or console.log", () => {
    const files = collectFiles(path.join(rootDir, "src"), ".ts");
    const violations: string[] = [];

    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      if (/@ts-ignore|@ts-nocheck/.test(text) || /\bconsole\.log\s*\(/.test(text)) {
        violations.push(path.relative(rootDir, file));
      }
    }

    assert.deepStrictEqual(violations, [], `Found forbidden directives/logs in: ${violations.join(", ")}`);
  });

  test("manifest.json, package.json, and docs/index.html versions stay in sync", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8")) as { version: string };
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")) as { version: string };
    const indexHtml = fs.readFileSync(path.join(rootDir, "docs", "index.html"), "utf8");

    assert.strictEqual(pkg.version, manifest.version);
    assert.ok(
      indexHtml.includes(`>v${manifest.version}<`),
      `docs/index.html must display v${manifest.version}`
    );
  });

  test("GitHub Issue Templates and CI workflow exist", () => {
    const requiredFiles = [
      ".github/ISSUE_TEMPLATE/bug_report.yml",
      ".github/ISSUE_TEMPLATE/stylus_compatibility.yml",
      ".github/ISSUE_TEMPLATE/feature_request.yml",
      ".github/ISSUE_TEMPLATE/config.yml",
      ".github/workflows/ci.yml"
    ];
    for (const relPath of requiredFiles) {
      assert.ok(fs.existsSync(path.join(rootDir, relPath)), `Missing ${relPath}`);
    }
  });
});
