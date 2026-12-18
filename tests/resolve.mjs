import { readFileSync } from "node:fs";

const {
	compilerOptions: { paths },
} = JSON.parse(readFileSync(new URL("../tsconfig.json", import.meta.url), "utf8"));
const aliases = new Map();
for (const [name, [file]] of Object.entries(paths)) {
	if (name.startsWith("moddablue/")) aliases.set(name, new URL(`../${file}.ts`, import.meta.url).href);
}

export function initialize(substitutes = {}) {
	for (const [name, path] of Object.entries(substitutes)) aliases.set(name, new URL(path, import.meta.url).href);
}

export function resolve(specifier, context, nextResolve) {
	return nextResolve(aliases.get(specifier) ?? specifier, context);
}
