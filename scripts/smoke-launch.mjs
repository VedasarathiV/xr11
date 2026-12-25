import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const executable = process.argv[2];
if (!executable) {
  console.error("usage: node scripts/smoke-launch.mjs <installed-xr11-executable>");
  process.exit(2);
}

const dataDir = mkdtempSync(join(tmpdir(), "xr11-launch-smoke-"));
const child = spawn(executable, [], {
  env: { ...process.env, PRISM_DATA_DIR: dataDir },
  stdio: "ignore",
});

let exit = null;
let resolveExit;
const exited = new Promise((resolve) => {
  resolveExit = resolve;
});
child.once("exit", (code, signal) => {
  exit = { code, signal };
  resolveExit();
});

try {
  await new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });

  await Promise.race([
    new Promise((resolve) => setTimeout(resolve, 8_000)),
    exited,
  ]);
  if (exit) {
    const duplicateHint = exit.code === 0 ? "; another same-identifier xr11 instance may already be running" : "";
    throw new Error(`xr11 exited during startup (code=${exit.code}, signal=${exit.signal})${duplicateHint}`);
  }

  child.kill("SIGTERM");
  await Promise.race([
    exited,
    new Promise((resolve) => setTimeout(resolve, 5_000)),
  ]);
  if (!exit) {
    child.kill("SIGKILL");
    await exited;
  }
  console.log(`Launch smoke passed: ${executable}`);
} catch (error) {
  if (!exit) child.kill("SIGKILL");
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
