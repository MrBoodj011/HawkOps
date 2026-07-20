import assert from "node:assert/strict";
import test from "node:test";

import {
  analyzeLanguageReachability,
  languageReachabilityContract
} from "./language-reachability.mjs";

const fixtures = [
  {
    content:
      'import com.acme.vulnerable.Client;\nclass Main { public static void main(String[] args) { dangerousCall(); } }',
    language: "java",
    packageName: "com.acme",
    path: "src/Main.java"
  },
  {
    content:
      "using Acme.Security;\nclass Program { static void Main() { DangerousCall(); } }",
    language: "csharp",
    packageName: "acme.security",
    path: "Program.cs"
  },
  {
    content:
      'package main\nimport "github.com/acme/vulnerable"\nfunc main() { dangerousCall() }',
    language: "go",
    packageName: "github.com/acme/vulnerable",
    path: "cmd/main.go"
  },
  {
    content:
      "use vulnerable_crate::Client;\nfn main() { dangerousCall(); }",
    language: "rust",
    packageName: "vulnerable_crate",
    path: "src/main.rs"
  },
  {
    content:
      'require "vulnerable_gem"\ndef main\n  dangerousCall()\nend\nmain()',
    language: "ruby",
    packageName: "vulnerable_gem",
    path: "bin/main.rb"
  },
  {
    content:
      "import com.acme.vulnerable.Client\nfun main() { dangerousCall() }",
    language: "kotlin",
    packageName: "com.acme",
    path: "src/Main.kt"
  }
];

for (const fixture of fixtures) {
  test(`${fixture.language} proves an entrypoint-to-vulnerable-symbol trace`, () => {
    const result = analyzeLanguageReachability({
      files: [fixture],
      packages: [fixture.packageName],
      vulnerableSymbols: {
        [fixture.packageName]: ["dangerousCall", "DangerousCall"]
      }
    });
    assert.equal(result.packages[fixture.packageName].status, "reachable");
    assert.equal(result.traces[0].reachableFromEntrypoint, true);
    assert.ok(result.languages.includes(fixture.language));
  });
}

test("transitive function calls are followed without claiming unreachable", () => {
  const result = analyzeLanguageReachability({
    files: [
      {
        content: [
          'from risky import vulnerable',
          "def helper():",
          "    dangerous_call()",
          "def main():",
          "    helper()",
          "main()"
        ].join("\n"),
        path: "app/main.py"
      }
    ],
    packages: ["risky"],
    vulnerableSymbols: { risky: ["dangerous_call"] }
  });
  assert.equal(result.packages.risky.status, "reachable");
  assert.deepEqual(result.traces[0].entrypointPath, [
    "app/main.py#main",
    "app/main.py#helper"
  ]);
});

test("same-name functions in different files do not create a false call path", () => {
  const result = analyzeLanguageReachability({
    files: [
      {
        content: [
          "def helper():",
          "    return 1",
          "def main():",
          "    helper()",
          "main()"
        ].join("\n"),
        path: "app/main.py"
      },
      {
        content: [
          "from risky import vulnerable",
          "def helper():",
          "    dangerous_call()"
        ].join("\n"),
        path: "lib/worker.py"
      }
    ],
    packages: ["risky"],
    vulnerableSymbols: { risky: ["dangerous_call"] }
  });
  assert.equal(result.packages.risky.status, "possible");
  assert.equal(result.traces[0].reachableFromEntrypoint, false);
  assert.deepEqual(result.traces[0].entrypointPath, []);
});

test("an import without symbol evidence is likely, not definitively reachable", () => {
  const result = analyzeLanguageReachability({
    files: [
      {
        content: 'import client from "example-sdk";\nexport const value = 1;',
        path: "src/library.ts"
      }
    ],
    packages: ["example-sdk"]
  });
  assert.equal(result.packages["example-sdk"].status, "likely");
});

test("missing bounded evidence remains unknown", () => {
  const result = analyzeLanguageReachability({
    files: [{ content: "fn main() {}", path: "src/main.rs" }],
    packages: ["missing-crate"],
    vulnerableSymbols: { "missing-crate": ["dangerous_call"] }
  });
  assert.equal(result.packages["missing-crate"].status, "unknown");
  assert.equal(
    languageReachabilityContract.languages.includes("kotlin"),
    true
  );
});
