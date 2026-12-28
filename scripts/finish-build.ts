import { chmod, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";

// The compiler puts scripts next to a second copy of the sources. Only the command line
// tool is shipped, and it uses the library that is already in the package.
const FILES = ["cli.js", "commands.js", "page-start.js", "choose.js", "choose-data.js", "choose-page.js", "choose-server.js", "chrome.js", "check-script.js", "check-page.js"];
await mkdir("dist/scripts", { recursive: true });
for (const file of FILES) {
  const code = (await readFile(`dist/.tmp/scripts/${file}`, "utf8")).replaceAll('"../src/', '"../esm/');
  await writeFile(`dist/scripts/${file}`, file === "cli.js" ? `#!/usr/bin/env node\n${code}` : code);
}
await chmod("dist/scripts/cli.js", 0o755);
await rm("dist/.tmp", { recursive: true });
await writeFile("dist/cjs/package.json", `${JSON.stringify({ type: "commonjs" })}\n`);

// Bundlers look for the client marker in the first lines of a file.
for (const format of ["esm", "cjs"]) {
  for (const file of await readdir(`dist/${format}/react`)) {
    if (!file.endsWith(".js")) continue;
    const path = `dist/${format}/react/${file}`;
    const code = await readFile(path, "utf8");
    if (!/^(?:"use strict";\s*)?"use client";/.test(code)) await writeFile(path, `"use client";\n${code}`);
  }
}
