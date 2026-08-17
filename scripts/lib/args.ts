// Minimal argv parser: --flag value, --flag=value, --bool, and positionals.

import { assertNormalizedTeeTime, type NormalizedTeeTime } from "./types.ts";

export interface ParsedArgs {
	positionals: string[];
	flags: Record<string, string>;
	bools: Set<string>;
}

export function parseArgs(argv: string[]): ParsedArgs {
	const positionals: string[] = [];
	const flags: Record<string, string> = {};
	const bools = new Set<string>();

	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith("--")) {
			positionals.push(a);
			continue;
		}
		const body = a.slice(2);
		const eq = body.indexOf("=");
		if (eq !== -1) {
			flags[body.slice(0, eq)] = body.slice(eq + 1);
			continue;
		}
		const next = argv[i + 1];
		if (next !== undefined && !next.startsWith("--")) {
			flags[body] = next;
			i++;
		} else {
			bools.add(body);
		}
	}
	return { positionals, flags, bools };
}

export function intFlag(args: ParsedArgs, name: string): number | undefined {
	const v = args.flags[name];
	if (v === undefined) return undefined;
	const n = Number(v);
	if (!Number.isInteger(n)) throw new Error(`--${name} must be an integer, got "${v}"`);
	return n;
}

/** Read all of stdin as a string (empty if it's a TTY / nothing piped). */
export async function readStdin(): Promise<string> {
	if (process.stdin.isTTY) return "";
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString("utf8");
}

/** Emit normalized rows (or any JSON) to stdout as pretty JSON. */
export function emit(value: unknown): void {
	process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/** Assert every row, then emit. Providers should use this, not raw `emit`. */
export function emitNormalized(rows: NormalizedTeeTime[]): void {
	rows.forEach((r, i) => assertNormalizedTeeTime(r, `row ${i}`));
	emit(rows);
}

/** Print an error and exit non-zero. */
export function die(message: string): never {
	process.stderr.write(`error: ${message}\n`);
	process.exit(1);
}

/** Run an async entrypoint, printing any thrown error as a clean message. */
export async function run(main: () => Promise<void>): Promise<void> {
	try {
		await main();
	} catch (err) {
		die(err instanceof Error ? err.message : String(err));
	}
}
