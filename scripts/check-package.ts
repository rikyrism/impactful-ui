import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** Unpacks the package the way people get it and uses it from both module systems. */
const folder = mkdtempSync(join(tmpdir(), "iui-package-"));
const run = (command: string, args: string[], cwd = folder) => execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
try {
  const [packed] = JSON.parse(run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", folder], resolve("."))) as { filename: string; files: { path: string }[] }[];
  const target = join(folder, "node_modules/impactful-ui");
  mkdirSync(target, { recursive: true });
  run("tar", ["-xzf", join(folder, packed!.filename), "-C", target, "--strip-components=1"]);
  for (const name of ["react", "react-dom", "scheduler", "typescript", "csstype", "@types", "@typescript"]) symlinkSync(resolve("node_modules", name), join(folder, "node_modules", name), "junction");
  const modules = ["core", "physics", "timeline", "scene2d", "spatial3d", "vector", "math-anim", "export", "craft", "dom", "react"];
  const use = `
if (Math.abs(all.iuiResolveEase("linear")(0.5) - 0.5) > 1e-9) throw new Error("wrong result");
const stage = new all.IuiStage({ width: 4, height: 4 });
stage.add(new parts[3].IuiRect({ width: 4, height: 4, fill: "#f00" }));
if (stage.toPixels().data[0] !== 255) throw new Error("wrong pixel");
if (typeof parts[10].useIuiSpring !== "function") throw new Error("no hooks");
console.log(Object.keys(all).length);`;
  writeFileSync(join(folder, "use.mjs"), `import * as all from "impactful-ui";\n${modules.map((name, i) => `import * as m${i} from "impactful-ui/${name}";`).join("\n")}\nconst parts = [${modules.map((_, i) => `m${i}`)}];${use}`);
  writeFileSync(join(folder, "use.cjs"), `const all = require("impactful-ui");\nconst parts = [${modules.map((name) => `require("impactful-ui/${name}")`)}];${use}`);
  const [esm, cjs] = [run(process.execPath, ["use.mjs"]).trim(), run(process.execPath, ["use.cjs"]).trim()];
  if (esm !== cjs) throw new Error(`the two formats differ: ${esm} and ${cjs} exports`);
  run(process.execPath, [join(target, "dist/scripts/cli.js"), "physics", "spring", "snappy"]);
  writeFileSync(join(folder, "use.tsx"), `import { IuiTimeline, iuiAudit } from "impactful-ui";\nimport { IuiStage, useIuiSpring } from "impactful-ui/react";\nexport const a: number = new IuiTimeline().duration;\nexport const b = iuiAudit([]).findings;\nexport const C = () => <IuiStage width={1} height={useIuiSpring(1).value} setup={(stage) => void stage.width} />;\n`);
  for (const [module, resolution] of [["nodenext", "nodenext"], ["esnext", "bundler"]] as const) {
    run(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit", "--strict", "--jsx", "react-jsx", "--lib", "es2023,dom", "--types", "react", "--module", module, "--moduleResolution", resolution, "use.tsx"]);
  }
  const strange = packed!.files.filter(({ path }) => !/^(?:dist|commands|references|assets)\/|^(?:SKILL|README|CHANGELOG)\.md$|^LICENSE$|^package\.json$/.test(path));
  if (strange.length > 0) throw new Error(`unexpected files: ${strange.map(({ path }) => path).join(", ")}`);
  console.log(`${packed!.files.length} files, ${esm} exports; both module formats, types and the command work`);
} catch (error) {
  const { stdout = "", stderr = "", message } = error as Error & { stdout?: string; stderr?: string };
  console.error(message, stdout, stderr);
  process.exitCode = 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}
