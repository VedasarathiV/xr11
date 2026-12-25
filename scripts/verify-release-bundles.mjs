import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function fail(message) {
  console.error(`release artifact check failed: ${message}`);
  process.exit(1);
}

function filesUnder(path) {
  if (!existsSync(path)) return [];
  const result = [];
  for (const name of readdirSync(path)) {
    const entry = join(path, name);
    const info = statSync(entry);
    if (info.isDirectory()) result.push(...filesUnder(entry));
    else if (info.isFile() && info.size > 0) result.push(entry);
  }
  return result;
}

const target = argument("--target", "");
const requested = argument("--bundles", "").split(",").filter(Boolean);
const releaseDir = resolve(argument("--release-dir", join("target", target, "release")));
const updater = argument("--updater", "false") === "true";
const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

if (!target || requested.length === 0) fail("--target and --bundles are required");
if (!existsSync(releaseDir)) fail(`release directory does not exist: ${releaseDir}`);

const bundleRoot = join(releaseDir, "bundle");
const extensions = {
  nsis: [".exe"],
  msi: [".msi"],
  deb: [".deb"],
  rpm: [".rpm"],
  appimage: [".AppImage"],
  dmg: [".dmg"],
};

for (const bundle of requested) {
  if (bundle === "app") {
    const app = join(bundleRoot, "macos", "xr11.app");
    const executable = join(app, "Contents", "MacOS", "xr11");
    if (!existsSync(executable) || statSync(executable).size === 0) {
      fail(`macOS app executable missing or empty: ${executable}`);
    }
    continue;
  }

  const allowed = extensions[bundle];
  if (!allowed) fail(`unknown bundle type: ${bundle}`);
  const files = filesUnder(bundleRoot).filter((path) =>
    path.includes(`${join(bundleRoot, bundle)}${process.platform === "win32" ? "\\" : "/"}`)
      && allowed.some((extension) => basename(path).endsWith(extension)),
  );
  if (files.length === 0) fail(`no non-empty ${bundle} installer found under ${bundleRoot}`);
  console.log(`${bundle}: ${files.map((path) => basename(path)).join(", ")}`);
}

const sidecarName = `prism-native-host-${target}${target.includes("windows") ? ".exe" : ""}`;
const sidecar = join(root, "app", "src-tauri", "binaries", sidecarName);
if (!existsSync(sidecar) || statSync(sidecar).size === 0) fail(`native host sidecar missing or empty: ${sidecar}`);
console.log(`sidecar: ${sidecarName}`);

if (updater) {
  const updateBundleSuffix = target.includes("windows")
    ? "_x64-setup.exe"
    : target.includes("apple-darwin")
      ? target.startsWith("aarch64-") ? "_aarch64.app.tar.gz" : "_x64.app.tar.gz"
      : "_amd64.AppImage";
  const updaterFiles = filesUnder(bundleRoot).filter((path) =>
    basename(path).startsWith("xr11_") && basename(path).endsWith(updateBundleSuffix),
  );
  if (updaterFiles.length === 0) fail(`signed updater bundle ending in ${updateBundleSuffix} not found`);
  for (const file of updaterFiles) {
    const signature = `${file}.sig`;
    if (!existsSync(signature) || statSync(signature).size === 0) fail(`updater signature missing or empty: ${signature}`);
    console.log(`updater: ${basename(file)} + signature`);
  }
}

if (target.includes("windows")) {
  const portableDir = join(root, "packaging", "out");
  const portable = filesUnder(portableDir).find((path) => /xr11-.+-windows-x64-portable\.zip$/i.test(basename(path)));
  if (!portable) fail(`Windows portable zip missing under ${portableDir}`);
  console.log(`portable: ${basename(portable)}`);
}

console.log(`verified ${requested.join(", ")} for ${target}`);
