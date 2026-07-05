import { $ } from "bun";

const rustc = await $`rustc --version --verbose`.quiet().nothrow();
if (rustc.exitCode !== 0) {
	console.error("Rust is required for Tauri development. Install it with rustup: https://rustup.rs");
	process.exit(1);
}

const output = rustc.text();
if (!output.includes("release:")) {
	console.error("Unable to parse rustc --version --verbose output.");
	process.exit(1);
}

const rustup = await $`rustup show active-toolchain`.quiet().nothrow();
if (rustup.exitCode !== 0) {
	console.error(
		"Rust must be managed by rustup for Tauri target discovery. Install rustup and select a stable toolchain.",
	);
	process.exit(1);
}

console.log(`Using ${rustup.text().trim()}`);
