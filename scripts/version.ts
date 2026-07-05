const version = Bun.argv[2];
if (!version || !/^\d+\.\d+\.\d+/.test(version)) {
	console.error("Usage: bun scripts/version.ts <semver>");
	process.exit(1);
}

const packageJsonPath = "package.json";
const tauriConfigPath = "src-tauri/tauri.conf.json";
const cargoTomlPath = "src-tauri/Cargo.toml";

const packageJson = await Bun.file(packageJsonPath).json();
packageJson.version = version;
await Bun.write(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);

const tauriConfig = await Bun.file(tauriConfigPath).json();
tauriConfig.version = version;
await Bun.write(tauriConfigPath, `${JSON.stringify(tauriConfig, null, 2)}\n`);

const cargoToml = await Bun.file(cargoTomlPath).text();
await Bun.write(cargoTomlPath, cargoToml.replace(/^version = ".*"$/m, `version = "${version}"`));
