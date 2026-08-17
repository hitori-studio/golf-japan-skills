// Optional TTL cache for normalized results, backed by bun:sqlite. Keyed by a
// caller-supplied string (e.g. "gora:playDate=2026-09-15&areaCode=13"). Values
// are the JSON array of NormalizedTeeTime emitted by a provider. Disabled
// unless a cache path is provided, so providers run statelessly by default.
//
// Default TTL is shorter than kakaku-jp's (30min vs 1h): tee-time inventory
// and pricing changes faster than e-commerce catalog prices.

import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { assertNormalizedTeeTime, type NormalizedTeeTime } from "./types.ts";

export const DEFAULT_TTL_SEC = 1800;

export function defaultCachePath(): string {
	return join(homedir(), ".cache", "golf-jp", "cache.db");
}

/**
 * Build a deterministic cache key from every result-affecting option. Keys are
 * sorted so flag order never changes the key; undefined values are dropped.
 */
export function makeCacheKey(
	source: string,
	parts: Record<string, string | number | boolean | undefined>,
): string {
	const body = Object.keys(parts)
		.sort()
		.filter((k) => parts[k] !== undefined && parts[k] !== "")
		.map((k) => `${k}=${parts[k]}`)
		.join("&");
	return `${source}?${body}`;
}

export class ResultCache {
	#db: Database;

	constructor(path: string) {
		mkdirSync(dirname(path), { recursive: true });
		this.#db = new Database(path);
		this.#db.exec("PRAGMA journal_mode = WAL;");
		this.#db.exec(
			`CREATE TABLE IF NOT EXISTS results (
				key        TEXT PRIMARY KEY,
				payload    TEXT NOT NULL,
				fetched_at INTEGER NOT NULL
			);`,
		);
	}

	/** Return cached rows if present and younger than ttlSec, else null. */
	get(key: string, ttlSec: number): NormalizedTeeTime[] | null {
		const row = this.#db
			.query<{ payload: string; fetched_at: number }, [string]>(
				"SELECT payload, fetched_at FROM results WHERE key = ?",
			)
			.get(key);
		if (!row) return null;
		if (Date.now() - row.fetched_at > ttlSec * 1000) return null;
		try {
			const parsed = JSON.parse(row.payload) as unknown;
			if (!Array.isArray(parsed)) return null;
			for (let i = 0; i < parsed.length; i++) {
				assertNormalizedTeeTime(parsed[i], `cache ${key} row ${i}`);
			}
			return parsed;
		} catch {
			return null;
		}
	}

	put(key: string, rows: NormalizedTeeTime[]): void {
		this.#db
			.query("INSERT OR REPLACE INTO results (key, payload, fetched_at) VALUES (?, ?, ?)")
			.run(key, JSON.stringify(rows), Date.now());
	}

	close(): void {
		this.#db.close();
	}
}
