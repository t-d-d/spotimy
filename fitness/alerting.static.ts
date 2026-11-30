import { describe, expect, it } from "vitest";
import {
  deployPath,
  readRepoFile,
  readWorkflow,
  type Job,
} from "../test/repo.ts";
import { serverless } from "./serverless.ts";

const capitalised = (name: string) =>
  `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

describe("fitness: every function's error lines are counted (alerting.md)", () => {
  it("has an error-lines metric filter on each function's log group", () => {
    const { functions, resources } = serverless();
    const filtered = Object.values(resources.Resources)
      .filter((resource) => resource.Type === "AWS::Logs::MetricFilter")
      .map((resource) => JSON.stringify(resource.Properties?.LogGroupName));
    for (const name of Object.keys(functions)) {
      expect(filtered).toContain(
        JSON.stringify({ Ref: `${capitalised(name)}LogGroup` }),
      );
    }
  });

  it("has the three alarms", () => {
    const alarms = Object.values(serverless().resources.Resources)
      .filter((resource) => resource.Type === "AWS::CloudWatch::Alarm")
      .map((resource) => resource.Properties?.AlarmName);
    expect(alarms.sort()).toEqual([
      "spotimy-error-lines",
      "spotimy-function-failures",
      "spotimy-spend",
    ]);
  });

  it("sends each alarm to AlertTopic, which emails the owner", () => {
    const resources = Object.values(serverless().resources.Resources);
    const alarms = resources.filter(
      (resource) => resource.Type === "AWS::CloudWatch::Alarm",
    );
    expect(alarms).toHaveLength(3);
    for (const alarm of alarms)
      expect(
        alarm.Properties?.AlarmActions,
        String(alarm.Properties?.AlarmName),
      ).toEqual([{ Ref: "AlertTopic" }]);
    const emails = resources.filter(
      (resource) =>
        resource.Type === "AWS::SNS::Subscription" &&
        resource.Properties?.Protocol === "email",
    );
    expect(emails.map((email) => email.Properties?.TopicArn)).toEqual([
      { Ref: "AlertTopic" },
    ]);
  });
});

// Governor's alarm hook, applied from the deploy (alerting.md). The pin is a
// full commit, with the tag it carries in a comment beside it.
const hookAction =
  /^\s*-?\s*uses: (t-d-d\/gh-governor\/\.github\/actions\/alarm-hook)@([0-9a-f]{40}) # v\d+\.\d+\.\d+$/mu;
const hookUses = (uses: string | undefined): boolean =>
  uses?.startsWith("t-d-d/gh-governor/.github/actions/alarm-hook") ?? false;
const callsHook = (job: Job | undefined): boolean =>
  (job?.steps ?? []).some((step) => hookUses(step.uses));
const needs = (job: Job | undefined): string[] => {
  const value = job?.needs ?? [];
  return typeof value === "string" ? [value] : value;
};

describe("fitness: each alarm also fires governor's operator hook (alerting.md)", () => {
  const { jobs } = readWorkflow(deployPath);
  const hookJobs = Object.entries(jobs).filter(([, job]) => callsHook(job));

  it("calls the action in one job of its own, after a green deploy", () => {
    expect(hookJobs.map(([name]) => name)).toHaveLength(1);
    const [name, job] = hookJobs[0] ?? ["", undefined];
    expect(name).not.toBe("deploy");
    expect(needs(job)).toContain("deploy");
    expect(job?.if).toBeUndefined();
  });

  it("pins the action to a full commit, with its tag in a comment", () => {
    const steps = hookJobs.flatMap(([, job]) =>
      (job.steps ?? []).filter((step) => hookUses(step.uses)),
    );
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps)
      expect(step.uses).toMatch(
        /^t-d-d\/gh-governor\/\.github\/actions\/alarm-hook@[0-9a-f]{40}$/u,
      );
    const pinned = readRepoFile(deployPath).match(
      new RegExp(hookAction.source, "gmu"),
    );
    expect(pinned ?? []).toHaveLength(steps.length);
  });

  it("names the topic serverless.yml makes", () => {
    const topic = serverless().resources.Resources.AlertTopic;
    const name = String(topic?.Properties?.TopicName);
    expect(name).toBe("spotimy-alerts");
    const [, job] = hookJobs[0] ?? ["", undefined];
    const run = job?.steps?.find((step) => step.id === "topic")?.run ?? "";
    expect(run).toContain(`:$account:${name}"`);
  });

  it("passes the two parameter names and no secret", () => {
    const [, job] = hookJobs[0] ?? ["", undefined];
    const step = job?.steps?.find((candidate) => hookUses(candidate.uses));
    expect(step?.with).toMatchObject({
      "hook-url-parameter": "/spotimy/governor/hook-url",
      "hook-key-parameter": "/spotimy/governor/hook-key",
      label: "spotimy",
    });
    expect(step?.with).not.toHaveProperty("hook-url");
    expect(step?.with).not.toHaveProperty("hook-key");
    expect(JSON.stringify(step)).not.toMatch(/secrets\./u);
    expect(JSON.stringify(job)).not.toMatch(/secrets\./u);
  });

  it("masks the account id before the step that passes the topic's ARN", () => {
    const [, job] = hookJobs[0] ?? ["", undefined];
    const steps = job?.steps ?? [];
    const hookAt = steps.findIndex((step) => hookUses(step.uses));
    const arn = String(steps[hookAt]?.with?.["topic-arn"]);
    const from = /^\$\{\{ steps\.([\w-]+)\.outputs\.arn \}\}$/u.exec(arn)?.[1];
    const topicAt = steps.findIndex((step) => step.id === from);
    expect(topicAt).toBeGreaterThan(-1);
    expect(topicAt).toBeLessThan(hookAt);
    const run = steps[topicAt]?.run ?? "";
    const maskAt = run.indexOf("::add-mask::");
    expect(maskAt).toBeGreaterThan(-1);
    expect(maskAt).toBeLessThan(run.indexOf("GITHUB_OUTPUT"));
  });

  it("leaves the rollback alone: find-live-ok reads no job that calls it, and no rollback job calls it", () => {
    const [name] = hookJobs[0] ?? [""];
    const findLiveOk = jobs["find-live-ok"];
    expect(findLiveOk).toBeDefined();
    for (const read of needs(findLiveOk))
      expect(callsHook(jobs[read])).toBe(false);
    expect(name).not.toBe("");
    expect(findLiveOk?.if ?? "").not.toContain(`needs.${name}.`);
    for (const rollback of ["find-live-ok", "rollback", "rollback-live"])
      expect(callsHook(jobs[rollback]), rollback).toBe(false);
  });
});
