import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const WEBVIEW_ASSETS = join("webview", "assets");
export const GPT56_MENU_GATE_SOURCE = "harborEnabled:je(`824038554`)";
export const GPT56_MENU_GATE_PATCHED =
  "harborEnabled:!0/*codexpp:gpt56-menu-gate:824038554*/";
export const GPT56_POWER_RESOLVER_SOURCE =
  "function ARe(e){let t=PRe(FRe,e);if(t.length>=4)return t;let n=PRe(IRe,e);return n.length>=4?n:[]}";
export const GPT56_POWER_RESOLVER_PATCHED =
  "function ARe(e,t/*codexpp:gpt56-power-fallback*/){let n=PRe(FRe,e);if(n.length>=4)return n;let r=PRe(IRe,e);return r.length>=4?r:t===`gpt-5.6-sol`?FRe:t===`gpt-5.6-terra`?IRe:[]}";
export const GPT56_POWER_CALL_SOURCE = "N=n_(d),P=lg(d)";
export const GPT56_POWER_CALL_PATCHED =
  "N=n_(d,m/*codexpp:gpt56-current-model*/),P=lg(d)";

interface PatchDefinition {
  id: "menu-gate" | "power-resolver" | "resolver-call";
  source: string;
  patched: string;
}

export interface Gpt56ModelMenuPatchDetail {
  id: PatchDefinition["id"];
  changed: boolean;
  relativePath: string;
  sourceMatches: number;
  markerMatches: number;
}

export interface Gpt56ModelMenuPatchResult {
  changed: boolean;
  relativePaths: string[];
  patches: Gpt56ModelMenuPatchDetail[];
}

const PATCHES: PatchDefinition[] = [
  {
    id: "menu-gate",
    source: GPT56_MENU_GATE_SOURCE,
    patched: GPT56_MENU_GATE_PATCHED,
  },
  {
    id: "power-resolver",
    source: GPT56_POWER_RESOLVER_SOURCE,
    patched: GPT56_POWER_RESOLVER_PATCHED,
  },
  {
    id: "resolver-call",
    source: GPT56_POWER_CALL_SOURCE,
    patched: GPT56_POWER_CALL_PATCHED,
  },
];

/**
 * Enable the GPT-5.6 model menu only for an already configured GPT-5.6 model.
 * Every minified signature is intentionally build-specific and fails closed.
 */
export function patchGpt56ModelMenuGate(appDir: string): Gpt56ModelMenuPatchResult {
  const assetsDir = join(appDir, WEBVIEW_ASSETS);
  if (!existsSync(assetsDir)) {
    throw new Error(
      `GPT-5.6 model-menu patch aborted: ${WEBVIEW_ASSETS} was not found in app.asar.`,
    );
  }

  const files = collectJavaScriptFiles(assetsDir);
  const sources = new Map(files.map((file) => [file, readFileSync(file, "utf8")]));
  const located = PATCHES.map((patch) => locatePatch(appDir, sources, patch));

  // Validate every build-specific signature before changing any file.
  for (const detail of located) {
    const validSource = detail.sourceMatches === 1 && detail.markerMatches === 0;
    const validPatched = detail.sourceMatches === 0 && detail.markerMatches === 1;
    if (!validSource && !validPatched) {
      throw new Error(
        `GPT-5.6 model-menu patch aborted at ${detail.id}: expected exactly one source ` +
          `signature or one existing Codex++ marker, found source=${detail.sourceMatches}, ` +
          `marker=${detail.markerMatches}. Codex's renderer bundle may have changed; ` +
          "app.asar was not modified.",
      );
    }
  }

  const writes = new Map<string, string>();
  for (const [index, detail] of located.entries()) {
    if (!detail.changed) continue;
    const patch = PATCHES[index];
    const file = detail.absolutePath;
    const source = writes.get(file) ?? sources.get(file);
    if (source == null) {
      throw new Error(`GPT-5.6 model-menu patch aborted: could not read ${file}.`);
    }
    writes.set(file, source.replace(patch.source, patch.patched));
  }

  for (const [file, source] of writes) writeFileSync(file, source);

  const patches = located.map(({ absolutePath: _absolutePath, ...detail }) => detail);
  return {
    changed: patches.some((patch) => patch.changed),
    relativePaths: [...new Set(patches.map((patch) => patch.relativePath))],
    patches,
  };
}

interface LocatedPatch extends Gpt56ModelMenuPatchDetail {
  absolutePath: string;
}

function locatePatch(
  appDir: string,
  sources: Map<string, string>,
  patch: PatchDefinition,
): LocatedPatch {
  let sourceMatches = 0;
  let markerMatches = 0;
  let sourceFile: string | null = null;
  let markerFile: string | null = null;

  for (const [file, source] of sources) {
    const fileSourceMatches = countOccurrences(source, patch.source);
    const fileMarkerMatches = countOccurrences(source, patch.patched);
    sourceMatches += fileSourceMatches;
    markerMatches += fileMarkerMatches;
    if (fileSourceMatches > 0) sourceFile = file;
    if (fileMarkerMatches > 0) markerFile = file;
  }

  const absolutePath = sourceFile ?? markerFile ?? appDir;
  return {
    id: patch.id,
    changed: sourceMatches === 1 && markerMatches === 0,
    relativePath: relative(appDir, absolutePath),
    absolutePath,
    sourceMatches,
    markerMatches,
  };
}

function collectJavaScriptFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const target = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectJavaScriptFiles(target));
    if (entry.isFile() && entry.name.endsWith(".js")) out.push(target);
  }
  return out;
}

function countOccurrences(source: string, needle: string): number {
  let count = 0;
  let offset = 0;
  while ((offset = source.indexOf(needle, offset)) !== -1) {
    count += 1;
    offset += needle.length;
  }
  return count;
}
