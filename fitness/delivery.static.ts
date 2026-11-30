import { describe, expect, it } from "vitest";
import { deployPath, readWorkflow } from "../test/repo.ts";

describe("fitness: only main deploys (repo-and-delivery.md)", () => {
  it("deploys on a push to main, or by hand, after the gate", () => {
    const deploy = readWorkflow(deployPath);
    expect(deploy.on).toEqual({
      push: { branches: ["main"] },
      workflow_dispatch: null,
    });
    expect(deploy.jobs.deploy?.needs).toBe("gate");
    expect(deploy.jobs.gate?.uses).toBe("./.github/workflows/gate.yml");
  });

  it("deploys nothing from a run started on another branch", () => {
    const { jobs } = readWorkflow(deployPath);
    expect(jobs.deploy?.if).toBe("${{ github.ref == 'refs/heads/main' }}");
    // Every job that reaches AWS or moves live-ok waits on the deploy job,
    // directly or through a job that does, so the one condition covers them.
    const waitsOnDeploy = (name: string): boolean => {
      const needs = [jobs[name]?.needs ?? []].flat();
      return needs.includes("deploy") || needs.some(waitsOnDeploy);
    };
    for (const name of Object.keys(jobs)) {
      if (name === "gate" || name === "deploy") continue;
      expect(waitsOnDeploy(name), name).toBe(true);
    }
  });
});
