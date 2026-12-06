import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { readRepoFile, readYaml, root } from "../test/repo.ts";

// Governor serves a repo only from .github/governor.json on the default
// branch. It no longer reads .github/dispatch.json, the older layout, and a
// repo with only that file is not served (docs/serving-a-repo.md in
// t-d-d/gh-governor).
const configPath = ".github/governor.json";
const oldConfigPath = ".github/dispatch.json";

// Just enough of the file for the checks to read. A section turns its
// feature on unless it sets "enabled": false, and a missing section is off.
const section = z.object({ enabled: z.boolean().optional() });
const governorSchema = z.object({
  $schema: z.string(),
  runsOn: z.object({ environment: z.string() }),
  pickup: section.extend({
    ready: z.array(z.string()),
    claim: z.string(),
  }),
  summons: section,
  prMessages: section,
  subscribeMessages: section,
  signOff: section,
  sessionRules: section,
  hooks: section
    .extend({
      sessions: z.record(
        z.string().regex(/^[a-z0-9-]{1,64}$/u),
        z.strictObject({
          keyVersion: z.number().int().positive().max(999_999_999),
          prompt: z.union([
            z.string().min(1),
            z.strictObject({ file: z.string().min(1) }),
          ]),
          perHour: z.number().int().positive().max(100).optional(),
          model: z.string().optional(),
          effort: z.string().optional(),
        }),
      ),
    })
    .optional(),
});

const config = () => governorSchema.parse(JSON.parse(readRepoFile(configPath)));

// The reusable workflow governor publishes to check a served repo's file
// with its own reader, and the commit of t-d-d/gh-governor each ref names.
const configCheckPath = ".github/workflows/config-check.yml";
const governorCheck =
  /^t-d-d\/gh-governor\/\.github\/workflows\/config-check\.yml@([0-9a-f]{40})$/u;
const schemaUrl =
  /^https:\/\/raw\.githubusercontent\.com\/t-d-d\/gh-governor\/([0-9a-f]{40})\/schema\/governor\.schema\.json$/u;

// The shared workflow schema leaves out a job's `with`.
const configCheckSchema = z.object({
  on: z.object({
    pull_request: z.object({ paths: z.array(z.string()) }),
  }),
  jobs: z.object({
    check: z.object({
      uses: z.string(),
      with: z.object({ commit: z.string() }),
    }),
  }),
});

describe("fitness: governor serves the repo from its config file (repo-and-delivery.md)", () => {
  it("holds governor.json and not the older dispatch.json", () => {
    expect(existsSync(join(root, configPath))).toBe(true);
    expect(existsSync(join(root, oldConfigPath))).toBe(false);
  });

  it("starts sessions in the infra environment, on the labels CLAUDE.md names", () => {
    const { runsOn, pickup } = config();
    expect(runsOn.environment).toBe("infra");
    expect(pickup.ready).toEqual(["mode: afk"]);
    expect(pickup.claim).toBe("claimed");
  });

  it("turns on pickup, summons, both kinds of message, sign-off and the session rules", () => {
    const sections = config();
    for (const name of [
      "pickup",
      "summons",
      "prMessages",
      "subscribeMessages",
      "signOff",
      "sessionRules",
    ] as const)
      expect(sections[name].enabled, name).not.toBe(false);
  });

  it("lists the operator hook, whose prompt file exists and runs the config check", () => {
    const operator = config().hooks?.sessions.operator;
    expect(operator).toBeDefined();
    const prompt = operator?.prompt;
    const file = typeof prompt === "object" ? prompt.file : undefined;
    expect(file).toBe(".github/hooks/operator.md");
    expect(existsSync(join(root, file ?? ""))).toBe(true);
    const { on } = readYaml(configCheckPath, configCheckSchema);
    expect(on.pull_request.paths).toContain(file);
  });

  it("checks the file with governor's own reader, at the commit its schema names", () => {
    const schemaCommit = schemaUrl.exec(config().$schema)?.[1];
    expect(schemaCommit).toBeDefined();
    const { on, jobs } = readYaml(configCheckPath, configCheckSchema);
    expect(governorCheck.exec(jobs.check.uses)?.[1]).toBe(schemaCommit);
    expect(jobs.check.with.commit).toBe(schemaCommit);
    expect(on.pull_request.paths).toContain(configPath);
    expect(on.pull_request.paths).toContain("CLAUDE.md");
  });

  it("gives a session a person starts governor's session rules, whole", () => {
    const text = readRepoFile("CLAUDE.md");
    const start = text.indexOf("<!-- governor:session-rules v1 -->");
    const end = text.indexOf("<!-- governor:session-rules-end -->");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = text.slice(start, end);
    expect(block).toContain("1. Sign everything you write on GitHub");
    expect(block).toContain(
      "2. Only an issue's or a PR's owner edits its body",
    );
    expect(block).toContain("3. To change an issue or a PR you do not own");
  });
});
