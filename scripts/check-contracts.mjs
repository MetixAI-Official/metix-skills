#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const defaultBlueprintPath = path.join(repoRoot, "../mira-api/app/contracts/current/api-blueprint.json");
const args = process.argv.slice(2);
const blueprintOptional = args.includes("--no-blueprint");
const blueprintPath = path.resolve(args.find((arg) => !arg.startsWith("--")) ?? defaultBlueprintPath);
const blueprintRequired = !blueprintOptional;
const facts = JSON.parse(fs.readFileSync(path.join(scriptDir, "contract-facts.json"), "utf8"));
const errors = [];

const EXPECTED_SKILL_COUNT = Object.keys(facts.skills).length;

function fail(message) {
  errors.push(message);
}

let checkedBlueprint = false;
if (fs.existsSync(blueprintPath)) {
  checkedBlueprint = true;
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, "utf8"));
  const byPath = new Map(blueprint.endpoints.map((endpoint) => [endpoint.path, endpoint]));
  for (const [endpointPath, expected] of Object.entries(facts.endpoints)) {
    const endpoint = byPath.get(endpointPath);
    if (!endpoint) {
      fail(`${endpointPath}: missing from blueprint`);
      continue;
    }
    if (expected.formula && endpoint.quota?.dynamicCost?.formula !== expected.formula) {
      fail(`${endpointPath}: formula is ${JSON.stringify(endpoint.quota?.dynamicCost?.formula)}, expected ${JSON.stringify(expected.formula)}`);
    }
    for (const key of ["chargeOn", "resultPath"]) {
      if (expected[key] !== undefined && endpoint.quota?.[key] !== expected[key]) {
        fail(`${endpointPath}: ${key} is ${JSON.stringify(endpoint.quota?.[key])}, expected ${JSON.stringify(expected[key])}`);
      }
    }
    if (expected.priceVersion !== false && endpoint.quota?.priceVersion !== facts.priceVersion) {
      fail(`${endpointPath}: priceVersion is ${JSON.stringify(endpoint.quota?.priceVersion)}, expected ${JSON.stringify(facts.priceVersion)}`);
    }
  }
} else if (blueprintRequired) {
  fail(`explicit blueprint not found: ${blueprintPath}`);
}

const skillDirs = fs.readdirSync(path.join(repoRoot, "skills"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => path.join(repoRoot, "skills", entry.name));

if (skillDirs.length !== EXPECTED_SKILL_COUNT) {
  fail(`expected ${EXPECTED_SKILL_COUNT} skills, found ${skillDirs.length}`);
}

const POINTER_NEEDLES = [
  "https://mira-api.metix.ai",
  "/version",
  "/contract",
  "GET /docs",
  "/mcp",
  "/docs/api/jobs.md",
  "/docs/api/people.md",
  "/docs/api/contact.md",
  "/docs/api/companies.md",
  "/docs/api/query-spec.md",
  "/docs/reference/errors.md",
  "/docs/credits.md",
  "https://platform.metix.ai/llms.txt",
  "error_code",
  "docs_url",
  "the contract wins",
  "Never print the key",
  // Was "Do not invent a contact-email route", which held while there was no
  // route to invent. There is one now, so the needle is the route itself: every
  // skill has to name it, whether it teaches it or points at the skill that
  // does. An agent that has read the real path is the one that does not guess.
  "/v1/contact/unlock",
];

for (const skillDir of skillDirs) {
  const skill = fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8");
  const skillName = path.basename(skillDir);
  const requiredFacts = facts.skills[skillName];
  if (!requiredFacts) {
    fail(`${skillName}: missing direct Skill contract facts`);
  } else {
    for (const fact of requiredFacts) {
      if (!skill.includes(fact)) fail(`${skillName}: direct Skill fact missing: ${fact}`);
    }
  }
  for (const needle of POINTER_NEEDLES) {
    if (!skill.includes(needle)) fail(`${skillName}: pointer fact missing: ${needle}`);
  }
  if (/\bcreated_at\b/.test(skill) && skillName === "metix-job-search") {
    fail(`${skillName}: still names job created_at; recency lives on posted in the live contract`);
  }
  if (skillName === "metix-job-search" && !skill.includes("_source")) {
    fail(`${skillName}: must say company_id is requested through _source; the default detail record does not carry it`);
  }
}

// A public package names only public production hosts. A staging host or a
// machine-local address in any published file is a leak, so this fails on every
// host outside the allowlist instead of on a list of known bad ones.
const ALLOWED_HOSTS = new Set(["metix.ai", "mira-api.metix.ai", "platform.metix.ai"]);
const publishedFiles = [
  path.join(repoRoot, "README.md"),
  ...fs.readdirSync(path.join(repoRoot, "references")).map((name) => path.join(repoRoot, "references", name)),
  ...skillDirs.map((skillDir) => path.join(skillDir, "SKILL.md")),
];
for (const file of publishedFiles) {
  const text = fs.readFileSync(file, "utf8");
  const relative = path.relative(repoRoot, file);
  for (const match of text.matchAll(/\b(?:[a-z0-9-]+\.)+(?:ai|com|dev|io|net|org|app|cloud)\b/gi)) {
    const host = match[0].toLowerCase();
    if (!ALLOWED_HOSTS.has(host)) fail(`${relative}: names ${host}, which is not a public production host`);
  }
  if (/\blocalhost\b|\b127\.0\.0\.1\b/.test(text)) fail(`${relative}: names a machine-local address`);
}

// No skill may deny a tool the server actually serves. Two public skills told
// agents the contact routes were "REST only" and had "no MCP tool for either",
// while metix_probe_contacts and metix_unlock_contacts were both in the live
// tools/list. The cost of that one is high and silent: it sends an MCP-only
// agent to raw HTTP, so it handles the key itself, for the two most expensive
// routes on the API, and it is phrased as a prohibition, so the agent will not
// try the tool it already holds.
const mcpPublishedPath = path.join(repoRoot, "../mira-api/app/mcp_server/published.py");
if (fs.existsSync(mcpPublishedPath)) {
  const config = fs.readFileSync(mcpPublishedPath, "utf8");
  const allowlist = /PUBLIC_MCP_OPERATION_IDS\s*=\s*\(([\s\S]*?)\n\)/.exec(config);
  if (!allowlist) {
    fail("mcp_server/published.py no longer names PUBLIC_MCP_OPERATION_IDS, so tool claims were not checked");
  } else {
    const served = new Set([...allowlist[1].matchAll(/"(metix_[a-z_]+)"/g)].map((m) => m[1]));
    // A skill that teaches routes the MCP server already exposes (people, jobs,
    // companies, contact) must never tell an agent there are no MCP tools for
    // them; a skill whose routes are genuinely REST only (such as the
    // Experimental research datasets while their tools are off the allowlist)
    // is checked against its own routes instead.
    const pairs = [
      ["/v1/contact/unlock", "metix_unlock_contacts"],
      ["/v1/contact/probe", "metix_probe_contacts"],
    ];
    const researcherTools = [
      "metix_query_researchers",
      "metix_get_researchers",
      "metix_query_papers",
      "metix_get_papers",
      "metix_query_institutions",
      "metix_get_institutions",
    ];
    const denials = [/no MCP tool/i, /REST[- ]only/i, /reach them over HTTP/i];
    for (const skillDir of skillDirs) {
      const file = path.join(skillDir, "SKILL.md");
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, "utf8");
      const relative = path.relative(repoRoot, file);
      const skillName = path.basename(skillDir);
      // Skills that talk about the Experimental research routes may accurately
      // note they are REST only while none of the six research tools is served.
      const researchRestOnly =
        (skillName === "metix-researcher-search" || skillName === "metix-platform-assistant") &&
        researcherTools.every((tool) => !served.has(tool));
      if (!researchRestOnly) {
        for (const denial of denials) {
          if (denial.test(text)) fail(`${relative}: says ${denial}, and the server serves a tool for every published route here`);
        }
      }
      const teaches = pairs.every(([route]) => text.includes(route));
      if (!teaches) continue;
      for (const [route, tool] of pairs) {
        if (!served.has(tool)) continue;
        if (!text.includes(tool)) {
          fail(`${relative}: teaches ${route} but never names ${tool}, the tool the server serves for it`);
        }
      }
    }
  }
}

// The server's registration name. It is what a reader sees in their own client, and in a client
// that namespaces tools by server it is the only thing separating this service from metix.ai,
// which is a different product with different prices and a different Credit. The name is written
// in the README's setup command and again in the plugin manifest, which is how it came to be
// renamed in one and not the other, so both are held to one spelling here.
const SERVER_NAME = "metix-ai-platform";
for (const relative of ["README.md", ".claude-plugin/plugin.json"]) {
  const full = path.join(repoRoot, relative);
  if (!fs.existsSync(full)) continue;
  const text = fs.readFileSync(full, "utf8");
  // Only the two forms that can only be a registration. A bare `metix` anywhere else is a tool
  // name, a hostname or the org, and all three are correct.
  if (/mcp add[^\n]*?\bmetix\b(?![-_.])/.test(text)) {
    fail(`${relative}: an mcp add command still registers the server as "metix"; it is "${SERVER_NAME}"`);
  }
  if (/"metix"\s*:/.test(text)) {
    fail(`${relative}: an mcpServers key still registers the server as "metix"; it is "${SERVER_NAME}"`);
  }
  if (!text.includes(SERVER_NAME)) {
    fail(`${relative}: names no server registration; it should register "${SERVER_NAME}"`);
  }
}

if (errors.length) {
  console.error("Contract check failed:\n" + errors.map((error) => `  - ${error}`).join("\n"));
  process.exit(1);
}
const crossRepo = checkedBlueprint
  ? `; endpoint prices match ${path.basename(blueprintPath)}`
  : "; blueprint SKIPPED by --no-blueprint, so prices were not checked against the running API";
console.log(`OK — ${skillDirs.length} pointer skills match ${facts.priceVersion}${crossRepo}.`);
