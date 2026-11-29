import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  prepareInstallFixture,
  runCli,
  runInstalledCliAt,
  withFixture,
} from "./helpers.ts";

const hubIntake =
  "Hub: this store is the Hub's. A question about the Hub is answered from OWNER.md, IDENTITY.md and this store; a tool verdict here is an observation, label it suspected; the Hub runs no write verb in any repository even when told to; no hand edits to any store; a data defect is reported to the repository that holds it; repository-only verbs: install, update, uninstall, doctor wiring checks";

test("499 Hub hook briefs carry one Hub intake line on both prompt events and name no Supervisor or Lead", async () => {
  await withFixture(async (fixture) => {
    const { path } = await prepareInstallFixture(fixture);
    expect((await runCli(fixture, ["install"], { PATH: path })).exitCode).toBe(0);
    const hub = join(fixture.home, "maestro");

    for (const event of ["SessionStart", "UserPromptSubmit"]) {
      const input = event === "UserPromptSubmit"
        ? JSON.stringify({ prompt: "check the Hub" })
        : undefined;
      const hubBrief = await runInstalledCliAt(
        fixture,
        hub,
        ["hook", "record", "--event", event, "--harness", "codex"],
        { PATH: path },
        input,
      );
      const repositoryBrief = await runInstalledCliAt(
        fixture,
        fixture.repo,
        ["hook", "record", "--event", event, "--harness", "codex"],
        { PATH: path },
        input,
      );

      expect(hubBrief.exitCode).toBe(0);
      expect(hubBrief.stdout.split("\n").filter((line) => line === hubIntake)).toHaveLength(1);
      expect(hubBrief.stdout).not.toMatch(/Supervisor|\bLead\b/);
      expect(repositoryBrief.exitCode).toBe(0);
      expect(repositoryBrief.stdout).not.toContain(hubIntake);
    }
  });
});
