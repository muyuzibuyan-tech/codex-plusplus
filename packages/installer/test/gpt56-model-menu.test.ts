import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  GPT56_MENU_GATE_PATCHED,
  GPT56_MENU_GATE_SOURCE,
  GPT56_POWER_CALL_PATCHED,
  GPT56_POWER_CALL_SOURCE,
  GPT56_POWER_RESOLVER_PATCHED,
  GPT56_POWER_RESOLVER_SOURCE,
  patchGpt56ModelMenuGate,
} from "../src/gpt56-model-menu";

const PRISTINE_FILES = {
  "model-selector.js":
    `before:${GPT56_MENU_GATE_SOURCE},isElectron:!0;` +
    `let M=yh(d,m),${GPT56_POWER_CALL_SOURCE},F=o_(efforts,M);after`,
  "power-resolver.js": `before:${GPT56_POWER_RESOLVER_SOURCE};after`,
  "other-feature.js": "const other=je(`824038554`);",
};

test("patches all GPT-5.6 menu inputs and is idempotent", () => {
  withFixture(PRISTINE_FILES, ({ root, assets }) => {
    const first = patchGpt56ModelMenuGate(root);
    assert.equal(first.changed, true);
    assert.deepEqual(first.relativePaths.sort(), [
      join("webview", "assets", "model-selector.js"),
      join("webview", "assets", "power-resolver.js"),
    ]);
    assert.equal(first.patches.every((patch) => patch.changed), true);
    assert.equal(
      readFileSync(join(assets, "model-selector.js"), "utf8"),
      `before:${GPT56_MENU_GATE_PATCHED},isElectron:!0;` +
        `let M=yh(d,m),${GPT56_POWER_CALL_PATCHED},F=o_(efforts,M);after`,
    );
    assert.equal(
      readFileSync(join(assets, "power-resolver.js"), "utf8"),
      `before:${GPT56_POWER_RESOLVER_PATCHED};after`,
    );
    assert.equal(
      readFileSync(join(assets, "other-feature.js"), "utf8"),
      "const other=je(`824038554`);",
    );

    const second = patchGpt56ModelMenuGate(root);
    assert.equal(second.changed, false);
    assert.equal(second.patches.every((patch) => patch.markerMatches === 1), true);
  });
});

test("upgrades an earlier gate-only patch", () => {
  withFixture(
    {
      ...PRISTINE_FILES,
      "model-selector.js":
        `before:${GPT56_MENU_GATE_PATCHED},isElectron:!0;` +
        `let M=yh(d,m),${GPT56_POWER_CALL_SOURCE},F=o_(efforts,M);after`,
    },
    ({ root, assets }) => {
      const result = patchGpt56ModelMenuGate(root);
      assert.equal(result.changed, true);
      assert.deepEqual(
        result.patches.map(({ id, changed }) => ({ id, changed })),
        [
          { id: "menu-gate", changed: false },
          { id: "power-resolver", changed: true },
          { id: "resolver-call", changed: true },
        ],
      );
      assert.match(readFileSync(join(assets, "model-selector.js"), "utf8"), /gpt56-current-model/);
      assert.match(readFileSync(join(assets, "power-resolver.js"), "utf8"), /gpt56-power-fallback/);
    },
  );
});

test("fails closed before writing when one signature is absent", () => {
  const files = { ...PRISTINE_FILES };
  delete (files as Partial<typeof PRISTINE_FILES>)["power-resolver.js"];
  withFixture(files, ({ root, assets }) => {
    const original = readFileSync(join(assets, "model-selector.js"), "utf8");
    assert.throws(
      () => patchGpt56ModelMenuGate(root),
      /power-resolver[\s\S]*source=0, marker=0/,
    );
    assert.equal(readFileSync(join(assets, "model-selector.js"), "utf8"), original);
  });
});

test("fails closed before writing when one signature is ambiguous", () => {
  withFixture(
    {
      ...PRISTINE_FILES,
      "power-resolver.js": `${GPT56_POWER_RESOLVER_SOURCE};${GPT56_POWER_RESOLVER_SOURCE}`,
    },
    ({ root, assets }) => {
      const original = readFileSync(join(assets, "model-selector.js"), "utf8");
      assert.throws(
        () => patchGpt56ModelMenuGate(root),
        /power-resolver[\s\S]*source=2, marker=0/,
      );
      assert.equal(readFileSync(join(assets, "model-selector.js"), "utf8"), original);
    },
  );
});

test("fails closed when source and marker for one patch coexist", () => {
  withFixture(
    {
      ...PRISTINE_FILES,
      "patched-resolver.js": GPT56_POWER_RESOLVER_PATCHED,
    },
    ({ root, assets }) => {
      const original = readFileSync(join(assets, "model-selector.js"), "utf8");
      assert.throws(
        () => patchGpt56ModelMenuGate(root),
        /power-resolver[\s\S]*source=1, marker=1/,
      );
      assert.equal(readFileSync(join(assets, "model-selector.js"), "utf8"), original);
    },
  );
});

test("uses bundled selections only for an already configured GPT-5.6 model", () => {
  const solSelections = ["sol-low", "sol-medium", "sol-high", "sol-xhigh", "sol-ultra"];
  const terraSelections = ["terra-low", "terra-medium", "terra-high", "terra-xhigh"];
  let filteredSol: string[] = [];
  let filteredTerra: string[] = [];
  const filter = (selections: string[]) =>
    selections === solSelections ? filteredSol : filteredTerra;
  const resolve = new Function(
    "FRe",
    "IRe",
    "PRe",
    `${GPT56_POWER_RESOLVER_PATCHED};return ARe;`,
  )(solSelections, terraSelections, filter) as (models: unknown, currentModel?: string) => string[];

  assert.equal(resolve([], "gpt-5.6-sol"), solSelections);
  assert.equal(resolve([], "gpt-5.6-terra"), terraSelections);
  assert.deepEqual(resolve([], "custom-provider-model"), []);

  filteredSol = solSelections.slice(0, 4);
  assert.equal(resolve([], "gpt-5.6-terra"), filteredSol);

  filteredSol = [];
  filteredTerra = terraSelections;
  assert.equal(resolve([], "gpt-5.6-sol"), filteredTerra);
});

function withFixture(
  files: Record<string, string>,
  run: (paths: { root: string; assets: string }) => void,
): void {
  const root = mkdtempSync(join(tmpdir(), "codexpp-gpt56-menu-"));
  const assets = join(root, "webview", "assets");
  mkdirSync(assets, { recursive: true });
  try {
    for (const [name, source] of Object.entries(files)) {
      writeFileSync(join(assets, name), source);
    }
    run({ root, assets });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
