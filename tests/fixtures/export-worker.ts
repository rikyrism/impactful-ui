import { parentPort } from "node:worker_threads";
import { iuiServeExports } from "../../src/export/index.ts";
import { exportScenes } from "./export-scenes.ts";

iuiServeExports(exportScenes, parentPort!);
