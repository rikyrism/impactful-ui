import { runCli } from "./commands.ts";

const { output, code, isError } = await runCli(process.argv.slice(2));
// The exit code is set instead of leaving at once, so that long output reaches a pipe in full.
process.exitCode = code;
(isError ? process.stderr : process.stdout).write(output === "" ? "" : `${output}\n`);
