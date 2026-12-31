import esbuild from "esbuild";

const production = process.argv[2] === "production";
const context = await esbuild.context({
	entryPoints: ["src/main.ts"],
	bundle: true,
	external: ["obsidian", "electron"],
	format: "cjs",
	target: "es2021",
	outfile: "main.js",
	treeShaking: true,
	minify: production,
	sourcemap: production ? false : "inline",
	logLevel: "info",
});
if (production) {
	await context.rebuild();
	await context.dispose();
} else {
	await context.watch();
}
