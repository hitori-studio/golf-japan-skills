// Credential loading. Reads ~/.local/secrets/golf-jp.env (KEY=VALUE lines),
// then ~/.local/secrets/kakaku-jp.env as a fallback (the same Rakuten
// developer account's Ichiba credentials often also work for the GORA API),
// merging both into process.env without overriding already-set vars — so a
// golf-jp-specific override always wins, and ambient env vars win over both
// files. Loaded once per process; exposes a strict accessor that fails with
// an actionable message.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

let loaded = false;

function loadFile(path: string): void {
	if (!existsSync(path)) return;
	for (const rawLine of readFileSync(path, "utf8").split("\n")) {
		const line = rawLine.trim();
		if (!line || line.startsWith("#")) continue;
		const eq = line.indexOf("=");
		if (eq === -1) continue;
		const key = line.slice(0, eq).trim();
		let val = line.slice(eq + 1).trim();
		if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
			val = val.slice(1, -1);
		}
		if (key && process.env[key] === undefined) process.env[key] = val;
	}
}

export function loadSecrets(): void {
	if (loaded) return;
	loaded = true;
	loadFile(join(homedir(), ".local", "secrets", "golf-jp.env"));
	loadFile(join(homedir(), ".local", "secrets", "kakaku-jp.env"));
}

export function requireEnv(name: string, hint: string): string {
	loadSecrets();
	const v = process.env[name];
	if (!v) {
		throw new Error(
			`Missing credential ${name}. ${hint}\n` +
				`Set it in ~/.local/secrets/golf-jp.env (KEY=VALUE), ` +
				`~/.local/secrets/kakaku-jp.env (reused if present), or the environment.`,
		);
	}
	return v;
}

export function optionalEnv(name: string): string | undefined {
	loadSecrets();
	return process.env[name] || undefined;
}
