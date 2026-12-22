import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const repoRoot = process.cwd();

const forbiddenPackages = [
	"@huggingface/transformers",
	"onnxruntime-node",
	"onnxruntime-web",
	"sharp",
	"umap-js",
];

function formatBytes(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB (${bytes} B)`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes} B)`;
}

function gzipSize(filePath) {
	if (!fs.existsSync(filePath)) return 0;
	const data = fs.readFileSync(filePath);
	return zlib.gzipSync(data, { level: 9 }).length;
}

function walkFiles(dirPath) {
	if (!fs.existsSync(dirPath)) return [];
	const results = [];
	const entries = fs.readdirSync(dirPath, { withFileTypes: true });
	for (const entry of entries) {
		const fullPath = path.join(dirPath, entry.name);
		if (entry.isDirectory()) {
			results.push(...walkFiles(fullPath));
		} else if (entry.isFile()) {
			const size = fs.statSync(fullPath).size;
			results.push({ path: path.relative(repoRoot, fullPath).replace(/\\/g, "/"), size });
		}
	}
	return results.sort((a, b) => a.path.localeCompare(b.path));
}

function getDirTotalBytes(dirPath) {
	if (!fs.existsSync(dirPath)) return { files: 0, bytes: 0 };
	let files = 0;
	let bytes = 0;
	const stack = [dirPath];
	while (stack.length > 0) {
		const current = stack.pop();
		const entries = fs.readdirSync(current, { withFileTypes: true });
		for (const entry of entries) {
			const fullPath = path.join(current, entry.name);
			if (entry.isDirectory()) {
				stack.push(fullPath);
			} else if (entry.isFile()) {
				files += 1;
				bytes += fs.statSync(fullPath).size;
			}
		}
	}
	return { files, bytes };
}

function listGitFiles(args) {
	const raw = execFileSync("git", args, { cwd: repoRoot, encoding: "buffer" });
	const relPaths = raw.toString("utf8").split("\0").filter(Boolean);
	const files = [];
	let missingCount = 0;
	for (const relPath of relPaths) {
		const fullPath = path.join(repoRoot, relPath);
		if (!fs.existsSync(fullPath)) {
			missingCount += 1;
			continue;
		}
		const stat = fs.statSync(fullPath);
		if (stat.isFile()) {
			files.push({ path: relPath, size: stat.size });
		}
	}
	return { files, missingCount };
}

function extractReadmeDocsImageLinks(readmeContent) {
	const links = [];
	const htmlSrcPattern = /src\s*=\s*["'](docs\/[^"'#?]+)["']/gi;
	const mdLinkPattern = /!\[[^\]]*\]\(\s*(docs\/[^)\s#?]+)\s*\)/gi;
	let match;
	while ((match = htmlSrcPattern.exec(readmeContent)) !== null) {
		links.push(match[1]);
	}
	while ((match = mdLinkPattern.exec(readmeContent)) !== null) {
		links.push(match[1]);
	}
	return links;
}

const { files: trackedFiles, missingCount } = listGitFiles(["ls-files", "-z"]);
const { files: untrackedFiles } = listGitFiles(["ls-files", "--others", "--exclude-standard", "-z"]);
const trackedTotalBytes = trackedFiles.reduce((sum, item) => sum + item.size, 0);
const untrackedTotalBytes = untrackedFiles.reduce((sum, item) => sum + item.size, 0);
const combinedFiles = [...trackedFiles, ...untrackedFiles];
const combinedTotalBytes = trackedTotalBytes + untrackedTotalBytes;
const topTenCombined = [...combinedFiles].sort((a, b) => b.size - a.size).slice(0, 10);

console.log("=== Git Tracked Files (existing on disk) ===");
console.log(`Count: ${trackedFiles.length} (tracked but deleted on disk: ${missingCount})`);
console.log(`Total: ${formatBytes(trackedTotalBytes)}`);

console.log("\n=== Untracked Non-Ignored New Repo Assets ===");
console.log(`Count: ${untrackedFiles.length}`);
console.log(`Total: ${formatBytes(untrackedTotalBytes)}`);
for (const item of untrackedFiles) {
	console.log(`  ${item.path}: ${formatBytes(item.size)}`);
}

console.log("\n=== Future Tracked Repo Total (tracked + untracked non-ignored) ===");
console.log(`Count: ${combinedFiles.length}`);
console.log(`Total: ${formatBytes(combinedTotalBytes)}`);
console.log("Top 10 largest:");
for (const item of topTenCombined) {
	console.log(`  ${item.path}: ${formatBytes(item.size)}`);
}

const mainJsPath = path.join(repoRoot, "main.js");
const mainJsExists = fs.existsSync(mainJsPath);
const mainJsBytes = mainJsExists ? fs.statSync(mainJsPath).size : 0;
const mainJsGzipBytes = gzipSize(mainJsPath);

const tokenizerJsPath = path.join(repoRoot, "local_tokenizer.js");
const tokenizerJsExists = fs.existsSync(tokenizerJsPath);
const tokenizerJsBytes = tokenizerJsExists ? fs.statSync(tokenizerJsPath).size : 0;
const tokenizerJsGzipBytes = gzipSize(tokenizerJsPath);

const runnerJsPath = path.join(repoRoot, "local_runner.js");
const runnerJsExists = fs.existsSync(runnerJsPath);
const runnerJsBytes = runnerJsExists ? fs.statSync(runnerJsPath).size : 0;
const runnerJsGzipBytes = gzipSize(runnerJsPath);

const plotlyPath = path.join(repoRoot, "plotly.min.js");
const plotlyExists = fs.existsSync(plotlyPath);
const plotlyBytes = plotlyExists ? fs.statSync(plotlyPath).size : 0;

const wasmDir = path.join(repoRoot, "wasm");
const wasmExists = fs.existsSync(wasmDir);
const wasmFiles = walkFiles(wasmDir);
const wasmBytes = wasmFiles.reduce((sum, item) => sum + item.size, 0);

console.log("\n=== Key Artifacts ===");
console.log(`main.js: exists=${mainJsExists}, raw=${formatBytes(mainJsBytes)}, gzip=${formatBytes(mainJsGzipBytes)}`);
console.log(`local_tokenizer.js: exists=${tokenizerJsExists}, raw=${formatBytes(tokenizerJsBytes)}, gzip=${formatBytes(tokenizerJsGzipBytes)}`);
console.log(`local_runner.js: exists=${runnerJsExists}, raw=${formatBytes(runnerJsBytes)}, gzip=${formatBytes(runnerJsGzipBytes)}`);
console.log(`plotly.min.js: exists=${plotlyExists}, size=${formatBytes(plotlyBytes)}`);
console.log(`wasm/: exists=${wasmExists}, files=${wasmFiles.length}, size=${formatBytes(wasmBytes)}`);

const packageJsonPath = path.join(repoRoot, "package.json");
const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
const prodDeps = Object.keys(packageJson.dependencies || {});
const devDeps = Object.keys(packageJson.devDependencies || {});
const nodeModulesDir = path.join(repoRoot, "node_modules");
const nodeModulesStats = getDirTotalBytes(nodeModulesDir);
const presentForbidden = forbiddenPackages.filter((pkg) => {
	const inDeps = Object.prototype.hasOwnProperty.call(packageJson.dependencies || {}, pkg);
	const inDevDeps = Object.prototype.hasOwnProperty.call(packageJson.devDependencies || {}, pkg);
	const inNodeModules = fs.existsSync(path.join(nodeModulesDir, ...pkg.split("/")));
	return inDeps || inDevDeps || inNodeModules;
});

console.log("\n=== Dependencies & node_modules ===");
console.log(`Production dependencies: ${prodDeps.length}${prodDeps.length ? ` (${prodDeps.join(", ")})` : ""}`);
console.log(`Dev dependencies: ${devDeps.length} (${devDeps.join(", ")})`);
console.log(`node_modules/: files=${nodeModulesStats.files}, total=${formatBytes(nodeModulesStats.bytes)}`);
console.log(`Forbidden heavy packages present: ${presentForbidden.length === 0 ? "none" : presentForbidden.join(", ")}`);

const docsDir = path.join(repoRoot, "docs");
const docsFiles = walkFiles(docsDir);
const docsTotalBytes = docsFiles.reduce((sum, item) => sum + item.size, 0);

console.log("\n=== docs/ Assets ===");
console.log(`Total: ${formatBytes(docsTotalBytes)} (${docsFiles.length} files)`);
for (const item of docsFiles) {
	console.log(`  ${item.path}: ${formatBytes(item.size)}`);
}

const readmePath = path.join(repoRoot, "README.md");
const readmeContent = fs.existsSync(readmePath) ? fs.readFileSync(readmePath, "utf8") : "";
const readmeLinks = extractReadmeDocsImageLinks(readmeContent);
const missingLinks = [];
for (const link of readmeLinks) {
	const fullPath = path.join(repoRoot, link);
	if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
		missingLinks.push(link);
	}
}

console.log("\n=== README.md Image Link Validation ===");
console.log(`Checked links: ${readmeLinks.length} (${new Set(readmeLinks).size} unique)`);
if (missingLinks.length > 0) {
	console.error("Missing links:");
	for (const link of missingLinks) {
		console.error(`  ${link}`);
	}
	process.exitCode = 1;
} else {
	console.log("All README.md docs image links exist on disk.");
}

if (presentForbidden.length > 0) {
	process.exitCode = 1;
}
