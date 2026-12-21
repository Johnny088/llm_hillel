import {
  formatLiveErrorMessage,
  runLiveScenario,
} from "../scripts/run-content-review-live-demo.js";

try {
  const { passed } = await runLiveScenario();
  if (!passed) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error(formatLiveErrorMessage(error));
  process.exitCode = 1;
}
