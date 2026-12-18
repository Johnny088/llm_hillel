import { runLiveScenario } from "../evals/run-agents-sdk-live.js";

const { passed } = await runLiveScenario();

if (!passed) {
  process.exitCode = 1;
}
