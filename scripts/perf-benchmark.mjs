#!/usr/bin/env node
/**
 * Manual performance benchmark for the custom dashboard data pipeline.
 *
 * Not part of `npm test`. Loads TypeScript sources through jiti with the unit
 * test Obsidian stub, builds deterministic S1/S2/S3 inputs and reports the
 * metrics listed in Plan-20261216-093637 step 1.
 *
 * Usage:
 *   node scripts/perf-benchmark.mjs [--store <data.json>] [--json] [--save <path>]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(scriptDir, "..");
const vaultRoot = path.resolve(pluginRoot, "../../..");
const defaultStore = path.join(
	vaultRoot,
	"0-辅助/Temp/dashboard-perf/data-2.9.0.json",
);

function parseArgs(argv) {
	const args = { store: defaultStore, json: false, save: null };
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (arg === "--store") args.store = argv[++i];
		else if (arg === "--json") args.json = true;
		else if (arg === "--save") args.save = argv[++i];
		else if (arg === "--help" || arg === "-h") args.help = true;
	}
	return args;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
	console.log(
		"usage: node scripts/perf-benchmark.mjs [--store <data.json>] [--json] [--save <path>]",
	);
	process.exit(0);
}
if (!fs.existsSync(args.store)) {
	console.error(`store not found: ${args.store}`);
	process.exit(1);
}

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: path.join(pluginRoot, "tests/stubs/obsidian.mjs"),
		"ui/": path.join(pluginRoot, "src/ui/"),
	},
});

const { TFile } = await jiti.import("obsidian");
const { DataHub } = await jiti.import("../src/dashboard/data-hub.ts");
const { VaultIndex } = await jiti.import("../src/data/vault-index.ts");
const { createComponentRegistry } = await jiti.import(
	"../src/dashboard/components/index.ts",
);
const { walkComponents } = await jiti.import("../src/dashboard/hierarchy.ts");
const { dashboardRenderSignature } = await jiti.import(
	"../src/dashboard/render-signature.ts",
);
const { metricKey } = await jiti.import("../src/metrics/types.ts");
const { datasetKey } = await jiti.import(
	"../src/dashboard/dataset/types.ts",
);
const { QueryRepository } = await jiti.import("../src/query/repository.ts");

let collectPageRequests = null;
try {
	const mod = await jiti.import("../src/dashboard/request-plan.ts");
	collectPageRequests = mod.collectPageRequests ?? null;
} catch {
	collectPageRequests = null;
}

const HEADINGS = {
	task: ["任务"],
	input: ["输入 LEARN"],
	output: ["输出 THINK"],
	outcome: ["成果 DO"],
	goal: ["目标"],
	review: ["复盘"],
};

const FIXED_NOW = new Date(2026, 11, 16, 10, 0, 0).getTime();
const BASE_TIME = new Date(2026, 11, 16, 8, 0, 0).getTime();

function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	if (sorted.length === 0) return 0;
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 0
		? (sorted[mid - 1] + sorted[mid]) / 2
		: sorted[mid];
}

function round(value, digits = 3) {
	const factor = 10 ** digits;
	return Math.round(value * factor) / factor;
}

function makeFolder(pathName, children = []) {
	return { path: pathName, children };
}

function makeFile(pathName, content, frontmatter = {}, timeOffsetDays = 0) {
	const file = new TFile();
	file.path = pathName;
	file.basename = pathName.split("/").pop().replace(/\.[^.]+$/, "");
	file.extension = pathName.split(".").pop();
	file.stat = {
		ctime: BASE_TIME - timeOffsetDays * 86_400_000,
		mtime: BASE_TIME - timeOffsetDays * 86_400_000,
		size: content.length,
	};
	file.content = content;
	file.frontmatter = frontmatter;
	return file;
}

function makeApp(tree) {
	const nodes = new Map();
	const visit = (folder) => {
		nodes.set(folder.path, folder);
		for (const child of folder.children) {
			if ("children" in child) visit(child);
			else nodes.set(child.path, child);
		}
	};
	for (const folder of Object.values(tree)) visit(folder);
	return {
		vault: {
			getAbstractFileByPath: (target) => nodes.get(target) ?? null,
			cachedRead: async (file) => file.content,
			on: () => ({}),
			offref: () => {},
		},
		metadataCache: {
			getFileCache: (file) => ({ frontmatter: file.frontmatter ?? {} }),
			on: () => ({}),
		},
		nodes,
	};
}

function makeRandom(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state * 1_664_525 + 1_013_904_223) >>> 0;
		return state / 4_294_967_296;
	};
}

const FILLER = [
	"IOTO",
	"知识管理",
	"输入",
	"输出",
	"成果",
	"任务",
	"项目",
	"复盘",
	"研究",
	"计划",
	"模块",
	"数据",
	"笔记",
	"结构",
];

function paragraph(random, lines = 3) {
	let text = "";
	for (let line = 0; line < lines; line += 1) {
		for (let word = 0; word < 14; word += 1) {
			text += FILLER[Math.floor(random() * FILLER.length)];
			text += word === 13 ? "。\n" : " ";
		}
	}
	return text;
}

function buildVault(spec) {
	const random = makeRandom(spec.seed);
	const input = makeFolder("1-输入");
	const output = makeFolder("2-输出");
	const task = makeFolder("3-任务");
	const outcome = makeFolder("4-成果");
	const people = makeFolder("5-人物");
	const aux = makeFolder("0-辅助");
	const auxIoto = makeFolder("0-辅助/IOTO");
	const auxSub = makeFolder("0-辅助/IOTO/sub");
	aux.children.push(auxIoto);
	auxIoto.children.push(auxSub);

	const mutable = [];
	let day = 0;

	for (let i = 0; i < spec.input; i += 1) {
		const content = `---\nProject: ${spec.projectNames[i % spec.projectNames.length]}\nStatus: active\n---\n# 输入 LEARN\n\n## 摘要\n${paragraph(random)}`;
		input.children.push(
			makeFile(
				`1-输入/输入笔记-${i}.md`,
				content,
				{ Project: spec.projectNames[i % spec.projectNames.length] },
				day++ % 240,
			),
		);
	}
	for (let i = 0; i < spec.output; i += 1) {
		const content = `---\nProject: ${spec.projectNames[i % spec.projectNames.length]}\nStatus: active\n---\n# 输出 THINK\n\n## 思考\n${paragraph(random)}`;
		output.children.push(
			makeFile(
				`2-输出/输出笔记-${i}.md`,
				content,
				{ Project: spec.projectNames[i % spec.projectNames.length] },
				day++ % 240,
			),
		);
	}
	for (let i = 0; i < spec.outcome; i += 1) {
		const content = `---\nProject: ${spec.projectNames[i % spec.projectNames.length]}\nStatus: done\n---\n# 成果 DO\n\n## 交付\n${paragraph(random)}`;
		outcome.children.push(
			makeFile(
				`4-成果/成果笔记-${i}.md`,
				content,
				{ Project: spec.projectNames[i % spec.projectNames.length] },
				day++ % 240,
			),
		);
	}
	for (let i = 0; i < spec.extraPeople; i += 1) {
		people.children.push(
			makeFile(
				`5-人物/人物-${i}.md`,
				`---\nStatus: active\n---\n# 输入 LEARN\n\n${paragraph(random, 1)}`,
				{},
				day++ % 240,
			),
		);
	}
	for (let i = 0; i < spec.auxJs; i += 1) {
		auxSub.children.push(
			makeFile(
				`0-辅助/IOTO/sub/script-${i}.js`,
				`export const script${i} = ${i};\n`,
				{},
				day++ % 240,
			),
		);
	}
	for (let i = 0; i < spec.auxMd; i += 1) {
		auxIoto.children.push(
			makeFile(
				`0-辅助/IOTO/辅助笔记-${i}.md`,
				`# 输入 LEARN\n\n${paragraph(random, 1)}`,
				{},
				day++ % 240,
			),
		);
	}

	const projectFolders = new Map();
	spec.projectNames.forEach((name, index) => {
		const folder = makeFolder(`3-任务/${name}`);
		projectFolders.set(index, folder);
		folder.children.push(
			makeFile(
				`3-任务/${name}/_project.md`,
				"---\nIOTOProject:\n  category: IOTO\n  startDate: 2026-01-01\n  status: active\n---\n",
				{
					IOTOProject: {
						category: "IOTO",
						startDate: "2026-01-01",
						status: "active",
					},
				},
				day++ % 240,
			),
		);
		task.children.push(folder);
	});

	for (let i = 0; i < spec.taskNotes; i += 1) {
		const projectIndex = i % spec.projectNames.length;
		const projectName = spec.projectNames[projectIndex];
		let content = `---\nProject: ${projectName}\nStatus: active\n---\n# 任务\n\n`;
		for (let t = 0; t < spec.taskPerNote; t += 1) {
			const done = (i + t) % 3 === 0;
			const marker = done ? "x" : " ";
			content += `- [${marker}] 任务 ${i}-${t} ${FILLER[(i + t) % FILLER.length]}\n`;
		}
		const file = makeFile(
			`3-任务/${projectName}/任务清单-${i}.md`,
			content,
			{ Project: projectName },
			day++ % 240,
		);
		projectFolders.get(projectIndex).children.push(file);
		if (mutable.length < 16) mutable.push(file);
	}

	return {
		tree: { input, output, task, outcome, people, aux },
		mutable,
	};
}

function loadStore(storePath) {
	const raw = JSON.parse(fs.readFileSync(storePath, "utf8"));
	const store = raw.dashboardStore ?? raw;
	const settings = raw;
	return { raw, store, settings };
}

function makeIndexConfig(settings) {
	return {
		inputFolder: settings.inputFolder ?? "1-输入",
		outputFolder: settings.outputFolder ?? "2-输出",
		taskFolder: settings.taskFolder ?? "3-任务",
		outcomeFolder: settings.outcomeFolder ?? "4-成果",
		headings: HEADINGS,
	};
}

function makeQueries(raw, store) {
	return new QueryRepository(raw.savedQueries ?? [], store.queries ?? [], {
		inputFolder: raw.inputFolder ?? "1-输入",
		outputFolder: raw.outputFolder ?? "2-输出",
		taskFolder: raw.taskFolder ?? "3-任务",
		outcomeFolder: raw.outcomeFolder ?? "4-成果",
	});
}

function collectLegacyFull(store, registry, queries) {
	const metricRequests = [];
	const seenMetrics = new Set();
	for (const dashboard of store.dashboards) {
		for (const page of dashboard.pages) {
			for (const location of walkComponents(page.components)) {
				const config = location.config;
				const definition = registry.get(config.type);
				if (!definition?.toMetricRequest) continue;
				const request = definition.toMetricRequest(
					config,
					queries.get(config.queryId),
				);
				const key = metricKey(request);
				if (seenMetrics.has(key)) continue;
				seenMetrics.add(key);
				metricRequests.push(request);
			}
		}
	}
	const datasetRequests = [];
	const seenDatasets = new Set();
	for (const dashboard of store.dashboards) {
		for (const page of dashboard.pages) {
			for (const location of walkComponents(page.components)) {
				const config = location.config;
				const definition = registry.get(config.type);
				if (!definition?.toDatasetRequest) continue;
				const request = definition.toDatasetRequest(
					config,
					queries.get(config.queryId),
				);
				const key = datasetKey(request);
				if (seenDatasets.has(key)) continue;
				seenDatasets.add(key);
				datasetRequests.push(request);
			}
		}
	}
	return { metricRequests, datasetRequests };
}

function collectActiveFallback(page, registry, queries) {
	const metricRequests = [];
	const seenMetrics = new Set();
	const datasetRequests = [];
	const seenDatasets = new Set();
	if (!page?.components) return { metricRequests, datasetRequests };
	for (const location of walkComponents(page.components)) {
		const config = location.config;
		const definition = registry.get(config.type);
		if (definition?.toMetricRequest) {
			const request = definition.toMetricRequest(
				config,
				queries.get(config.queryId),
			);
			const key = metricKey(request);
			if (!seenMetrics.has(key)) {
				seenMetrics.add(key);
				metricRequests.push(request);
			}
		}
		if (definition?.toDatasetRequest) {
			const request = definition.toDatasetRequest(
				config,
				queries.get(config.queryId),
			);
			const key = datasetKey(request);
			if (!seenDatasets.has(key)) {
				seenDatasets.add(key);
				datasetRequests.push(request);
			}
		}
	}
	return { metricRequests, datasetRequests };
}

function collectActive(page, registry, queries) {
	if (collectPageRequests) {
		const plan = collectPageRequests(page, registry, queries);
		return {
			metricRequests: plan.metricRequests,
			datasetRequests: plan.datasetRequests,
		};
	}
	return collectActiveFallback(page, registry, queries);
}

function planForHub(store, activePage, registry, queries) {
	// Before request-plan.ts exists the view publishes the whole store; after it
	// lands the production path only publishes the active page.
	if (collectPageRequests) {
		return collectActive(activePage, registry, queries);
	}
	return collectLegacyFull(store, registry, queries);
}

function benchSync(fn, iterations = 300) {
	for (let i = 0; i < 20; i += 1) fn();
	const samples = [];
	for (let i = 0; i < iterations; i += 1) {
		const start = performance.now();
		fn();
		samples.push(performance.now() - start);
	}
	return {
		medianMs: median(samples),
		minMs: Math.min(...samples),
		maxMs: Math.max(...samples),
	};
}

async function measureRefresh(index, raw, store, config, plan, reps = 3) {
	const samples = [];
	let firstResult = null;
	for (let rep = 0; rep < reps; rep += 1) {
		const calls = [];
		const facade = {
			getSnapshot: async (options = {}) => {
				calls.push(options);
				return index.getSnapshot(options);
			},
		};
		if (typeof index.getRevision === "function") {
			facade.getRevision = () => index.getRevision();
		}
		const hub = new DataHub({
			index: facade,
			getQueries: () => makeQueries(raw, store),
			getIndexConfig: () => config,
			getCustomFilters: () => raw.customFilters ?? [],
			getDisplayOptions: () => ({ useFirstAliasAsNoteName: false }),
			now: () => FIXED_NOW,
			retryDelaysMs: [],
		});
		hub.setRequests(plan.metricRequests);
		hub.setDatasetRequests(plan.datasetRequests);
		const start = performance.now();
		await hub.refresh();
		const elapsed = performance.now() - start;
		samples.push(elapsed);
		const summary = {
			ms: elapsed,
			snapshotCalls: calls.length,
			callOptions: calls.map((options) => ({
				withTree: Boolean(options.withTree),
				extraRoots: (options.extraRoots ?? []).length,
			})),
			results: hub.getResults().size,
			datasets: hub.getDatasets().size,
			loading: hub.isLoading(),
		};
		if (!firstResult) firstResult = summary;
		hub.destroy();
	}
	return {
		medianMs: median(samples),
		samples,
		snapshotCalls: firstResult.snapshotCalls,
		callOptions: firstResult.callOptions,
		extraRootsCount:
			firstResult.callOptions[0]?.extraRoots ?? 0,
		withTree: firstResult.callOptions[0]?.withTree ?? false,
		results: firstResult.results,
		datasets: firstResult.datasets,
	};
}

async function measureSwitchBack(
	index,
	raw,
	store,
	config,
	planA,
	planB,
) {
	const calls = [];
	const facade = {
		getSnapshot: async (options = {}) => {
			calls.push(options);
			return index.getSnapshot(options);
		},
	};
	if (typeof index.getRevision === "function") {
		facade.getRevision = () => index.getRevision();
	}
	const hub = new DataHub({
		index: facade,
		getQueries: () => makeQueries(raw, store),
		getIndexConfig: () => config,
		getCustomFilters: () => raw.customFilters ?? [],
		getDisplayOptions: () => ({ useFirstAliasAsNoteName: false }),
		now: () => FIXED_NOW,
		retryDelaysMs: [],
	});
	hub.setRequests(planA.metricRequests);
	hub.setDatasetRequests(planA.datasetRequests);
	await hub.refresh();
	hub.setRequests(planB.metricRequests);
	hub.setDatasetRequests(planB.datasetRequests);
	await hub.refresh();

	calls.length = 0;
	hub.setRequests(planA.metricRequests);
	hub.setDatasetRequests(planA.datasetRequests);
	const datasetKeys = planA.datasetRequests.map((request) =>
		datasetKey(request),
	);
	const metricKeys = planA.metricRequests.map((request) => metricKey(request));
	const cachedImmediately =
		datasetKeys.every((key) => hub.getDataset(key) !== undefined) &&
		metricKeys.every((key) => hub.getResults().get(key) !== undefined);
	const start = performance.now();
	await hub.refresh();
	const elapsed = performance.now() - start;
	const result = {
		ms: elapsed,
		snapshotCalls: calls.length,
		loading: hub.isLoading(),
		cachedImmediately,
	};
	hub.destroy();
	return result;
}

async function measureIndexCold(tree, config, reps = 3) {
	const app = makeApp(tree);
	const samples = [];
	let stats = null;
	for (let rep = 0; rep < reps; rep += 1) {
		const index = new VaultIndex(app, () => config);
		const start = performance.now();
		const snapshot = await index.getSnapshot();
		samples.push(performance.now() - start);
		if (!stats) {
			stats = {
				notes: snapshot.notes.length,
				tasks: snapshot.tasks.length,
				projects: snapshot.projects.length,
				outcomes: snapshot.notes.filter((note) =>
					note.path.startsWith("4-成果/"),
				).length,
			};
		}
	}
	return { medianMs: median(samples), samples: samples.map((v) => round(v)), stats };
}

async function measureIndexIncremental(tree, config, mutable, reps = 3) {
	const app = makeApp(tree);
	const index = new VaultIndex(app, () => config);
	await index.getSnapshot();
	const noTree = [];
	const withTree = [];
	for (let rep = 0; rep < reps; rep += 1) {
		const first = mutable[rep * 2 % mutable.length];
		first.content = `${first.content}- [ ] incremental no-tree ${rep}\n`;
		first.stat = {
			...first.stat,
			mtime: first.stat.mtime + 1000 * (rep + 1),
			size: first.content.length,
		};
		index.invalidate(first.path);
		let start = performance.now();
		await index.getSnapshot();
		noTree.push(performance.now() - start);

		const second = mutable[(rep * 2 + 1) % mutable.length];
		second.content = `${second.content}- [x] incremental with-tree ${rep}\n`;
		second.stat = {
			...second.stat,
			mtime: second.stat.mtime + 2000 * (rep + 1),
			size: second.content.length,
		};
		index.invalidate(second.path);
		start = performance.now();
		await index.getSnapshot({ withTree: true });
		withTree.push(performance.now() - start);
	}
	return {
		noTreeMedianMs: median(noTree),
		withTreeMedianMs: median(withTree),
		samples: {
			noTree: noTree.map((v) => round(v)),
			withTree: withTree.map((v) => round(v)),
		},
	};
}

function amplifiedStore(baseStore) {
	const clone = structuredClone(baseStore);
	const dashboard = clone.dashboards[0];
	const queryIds = clone.queries.map((query) => query.id);
	const pages = [];
	for (let pageIndex = 0; pageIndex < 8; pageIndex += 1) {
		const components = [];
		for (let index = 0; index < 80; index += 1) {
			components.push({
				id: `component:amp-${pageIndex}-${index}`,
				type: "note-list",
				queryId: queryIds[index % queryIds.length] ?? "",
				title: `Card ${pageIndex}-${index}`,
				limit: 20,
				x: (index % 4) * 3,
				y: Math.floor(index / 4) * 2,
				w: 3,
				h: 2,
				options: {
					accent: index % 2 === 0 ? "blue" : "red",
					compact: index % 3 === 0,
					page: pageIndex,
				},
			});
		}
		pages.push({
			id: `page:amp-${pageIndex}`,
			name: `Amplified ${pageIndex + 1}`,
			columns: 12,
			rowHeight: 72,
			gap: 12,
			components,
		});
	}
	dashboard.pages = pages;
	clone.dashboards = [dashboard];
	return clone;
}

function signatureStats(store, iterations = 300) {
	const single = benchSync(() => dashboardRenderSignature(store), iterations);
	const chars = dashboardRenderSignature(store).length;
	const components = store.dashboards.reduce(
		(total, dashboard) =>
			total +
			dashboard.pages.reduce(
				(sum, page) => sum + walkComponents(page.components).length,
				0,
			),
		0,
	);
	return {
		singleMs: single.medianMs,
		twoCallMs: single.medianMs * 2,
		minMs: single.minMs,
		maxMs: single.maxMs,
		chars,
		components,
	};
}

const { raw, store } = loadStore(args.store);
const registry = createComponentRegistry();
const config = makeIndexConfig(raw);
const queries = makeQueries(raw, store);

const activePageA = (() => {
	const dashboard = store.dashboards[1] ?? store.dashboards[0];
	return (
		dashboard.pages.find((page) => page.id === dashboard.lastPageId) ??
		dashboard.pages[0]
	);
})();
const activePageB = (() => {
	const dashboard = store.dashboards[1] ?? store.dashboards[0];
	return (
		dashboard.pages.find(
			(page) =>
				page.id !== activePageA?.id &&
				page.components.some((component) => component.type !== "markdown"),
		) ?? dashboard.pages[0]
	);
})();

const fullPlan = collectLegacyFull(store, registry, queries);
const activePlanA = collectActive(activePageA, registry, queries);
const activePlanB = collectActive(activePageB, registry, queries);
const collectionIterations = 200;
const fullTiming = benchSync(
	() => collectLegacyFull(store, registry, queries),
	collectionIterations,
);
const activeTiming = benchSync(
	() => collectActive(activePageA, registry, queries),
	collectionIterations,
);

// ---- S1: store-scale input (small vault) ----
const smallVault = buildVault({
	seed: 11,
	projectNames: [
		"IOTO Dashboard",
		"IOTO Task Center",
		"Project-03",
		"Project-04",
		"Project-05",
		"Project-06",
		"Project-07",
		"Project-08",
		"Project-09",
		"Project-10",
	],
	input: 160,
	output: 100,
	taskNotes: 70,
	taskPerNote: 8,
	outcome: 200,
	extraPeople: 15,
	auxJs: 20,
	auxMd: 10,
});
const smallApp = makeApp(smallVault.tree);
const smallIndex = new VaultIndex(smallApp, () => config);
await smallIndex.getSnapshot();
const s1Plan = planForHub(store, activePageA, registry, queries);
const s1Refresh = await measureRefresh(smallIndex, raw, store, config, s1Plan);
const s1Switch = await measureSwitchBack(
	smallIndex,
	raw,
	store,
	config,
	activePlanA,
	activePlanB,
);
const s1Signature = signatureStats(store);

// ---- S2: synthetic large vault (2000+ tasks / 800+ outcomes) ----
const largeVault = buildVault({
	seed: 29,
	projectNames: [
		"IOTO Dashboard",
		"IOTO Task Center",
		...Array.from({ length: 48 }, (_, i) => `Project-${String(i + 3).padStart(2, "0")}`),
	],
	input: 800,
	output: 500,
	taskNotes: 700,
	taskPerNote: 4,
	outcome: 850,
	extraPeople: 40,
	auxJs: 50,
	auxMd: 20,
});
const s2Cold = await measureIndexCold(largeVault.tree, config, 3);
const s2Incremental = await measureIndexIncremental(
	largeVault.tree,
	config,
	largeVault.mutable,
	3,
);
const s2Index = new VaultIndex(makeApp(largeVault.tree), () => config);
await s2Index.getSnapshot();
const s2Plan = planForHub(store, activePageA, registry, queries);
const s2Refresh = await measureRefresh(s2Index, raw, store, config, s2Plan);
const s2Switch = await measureSwitchBack(
	s2Index,
	raw,
	store,
	config,
	activePlanA,
	activePlanB,
);
const s2Signature = signatureStats(store);

// ---- S3: amplified store (8 pages x 80 components) ----
const s3Store = amplifiedStore(store);
const s3Signature = signatureStats(s3Store);

const results = {
	generatedAt: new Date().toISOString(),
	environment: {
		node: process.version,
		platform: process.platform,
		arch: process.arch,
		cpus: os.cpus().length,
	},
	storePath: args.store,
	activePages: {
		a: activePageA?.id ?? null,
		b: activePageB?.id ?? null,
		pageCount: store.dashboards.reduce(
			(total, dashboard) => total + dashboard.pages.length,
			0,
		),
		dashboardCount: store.dashboards.length,
		queryCount: store.queries.length,
	},
	requests: {
		full: {
			metric: fullPlan.metricRequests.length,
			dataset: fullPlan.datasetRequests.length,
			medianMs: fullTiming.medianMs,
		},
		activePageA: {
			pageId: activePageA?.id ?? null,
			metric: activePlanA.metricRequests.length,
			dataset: activePlanA.datasetRequests.length,
			medianMs: activeTiming.medianMs,
		},
		activePageB: {
			pageId: activePageB?.id ?? null,
			metric: activePlanB.metricRequests.length,
			dataset: activePlanB.datasetRequests.length,
		},
		productionMode: collectPageRequests ? "request-plan" : "legacy-full",
	},
	s1: {
		refresh: s1Refresh,
		switchBack: s1Switch,
		signature: s1Signature,
	},
	s2: {
		indexCold: s2Cold,
		indexIncremental: s2Incremental,
		refresh: s2Refresh,
		switchBack: s2Switch,
		signature: s2Signature,
	},
	s3: {
		signature: s3Signature,
	},
	gui: {
		firstScreen: "待真机补测（Obsidian GUI 不可在 Node 基准中测量）",
		pageSwitch: "待真机补测（Obsidian GUI 不可在 Node 基准中测量）",
	},
};

const output = args.json ? JSON.stringify(results, null, 2) : renderMarkdown(results);
console.log(output);
if (args.save) {
	fs.writeFileSync(args.save, JSON.stringify(results, null, 2));
	console.error(`saved: ${args.save}`);
}

function fmt(value, digits = 3) {
	return typeof value === "number" ? String(round(value, digits)) : String(value);
}

function renderMarkdown(data) {
	const lines = [];
	lines.push(`# Dashboard perf benchmark`);
	lines.push("");
	lines.push(`- generated: ${data.generatedAt}`);
	lines.push(`- node: ${data.environment.node} (${data.environment.arch})`);
	lines.push(`- store: ${data.storePath}`);
	lines.push(
		`- store scope: ${data.activePages.dashboardCount} dashboards / ${data.activePages.pageCount} pages / ${data.activePages.queryCount} queries`,
	);
	lines.push(`- production request mode: ${data.requests.productionMode}`);
	lines.push("");
	lines.push("| Scenario | Metric | Value |");
	lines.push("| --- | --- | --- |");
	lines.push(
		`| Requests | 全库 metric / dataset | ${data.requests.full.metric} / ${data.requests.full.dataset} |`,
	);
	lines.push(
		`| Requests | activePage(${data.requests.activePageA.pageId}) metric / dataset | ${data.requests.activePageA.metric} / ${data.requests.activePageA.dataset} |`,
	);
	lines.push(
		`| Requests | publishRequests 全库遍历耗时 | ${fmt(data.requests.full.medianMs, 4)} ms |`,
	);
	lines.push(
		`| Requests | publishRequests activePage 收集耗时 | ${fmt(data.requests.activePageA.medianMs, 4)} ms |`,
	);
	lines.push(
		`| S1 | DataHub.refresh 耗时（中位数） | ${fmt(data.s1.refresh.medianMs)} ms |`,
	);
	lines.push(
		`| S1 | refresh getSnapshot 调用次数 | ${data.s1.refresh.snapshotCalls} |`,
	);
	lines.push(
		`| S1 | refresh extraRoots 数 / withTree | ${data.s1.refresh.extraRootsCount} / ${data.s1.refresh.withTree} |`,
	);
	lines.push(
		`| S1 | 切回 A 耗时 / getSnapshot 次数 / cachedImmediately / loading | ${fmt(data.s1.switchBack.ms)} ms / ${data.s1.switchBack.snapshotCalls} / ${data.s1.switchBack.cachedImmediately} / ${data.s1.switchBack.loading} |`,
	);
	lines.push(
		`| S1 | 签名单次 / 两次合计 / chars | ${fmt(data.s1.signature.singleMs * 1000, 2)} µs / ${fmt(data.s1.signature.twoCallMs * 1000, 2)} µs / ${data.s1.signature.chars} |`,
	);
	lines.push(
		`| S2 | 索引初始构建（notes / tasks / outcomes） | ${fmt(data.s2.indexCold.medianMs)} ms（${data.s2.indexCold.stats.notes} / ${data.s2.indexCold.stats.tasks} / ${data.s2.indexCold.stats.outcomes}） |`,
	);
	lines.push(
		`| S2 | 增量刷新 noTree / withTree | ${fmt(data.s2.indexIncremental.noTreeMedianMs)} ms / ${fmt(data.s2.indexIncremental.withTreeMedianMs)} ms |`,
	);
	lines.push(
		`| S2 | DataHub.refresh 耗时 / getSnapshot / extraRoots | ${fmt(data.s2.refresh.medianMs)} ms / ${data.s2.refresh.snapshotCalls} / ${data.s2.refresh.extraRootsCount} |`,
	);
	lines.push(
		`| S2 | 切回 A 耗时 / getSnapshot 次数 / cachedImmediately / loading | ${fmt(data.s2.switchBack.ms)} ms / ${data.s2.switchBack.snapshotCalls} / ${data.s2.switchBack.cachedImmediately} / ${data.s2.switchBack.loading} |`,
	);
	lines.push(
		`| S2 | 签名单次 / 两次合计 / chars | ${fmt(data.s2.signature.singleMs * 1000, 2)} µs / ${fmt(data.s2.signature.twoCallMs * 1000, 2)} µs / ${data.s2.signature.chars} |`,
	);
	lines.push(
		`| S3 | 签名单次 / 两次合计 / chars / components | ${fmt(data.s3.signature.singleMs * 1000, 2)} µs / ${fmt(data.s3.signature.twoCallMs * 1000, 2)} µs / ${data.s3.signature.chars} / ${data.s3.signature.components} |`,
	);
	lines.push("");
	lines.push(`- 首屏渲染：${data.gui.firstScreen}`);
	lines.push(`- 切页耗时：${data.gui.pageSwitch}`);
	return lines.join("\n");
}
