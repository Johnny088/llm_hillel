import {
  printLiveSecurityResult,
  runLiveSecurityEvaluation,
  sanitizeLiveErrorMessage,
} from "../evals/run-security-live.js";

try {
  const result = await runLiveSecurityEvaluation();
  printLiveSecurityResult(result);
  if (!result.passed) process.exitCode = 1;
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : "Lesson 12 live demo failed.";
  console.error(`Lesson 12 OpenRouter live demo failed: ${sanitizeLiveErrorMessage(message)}`);
  process.exitCode = 1;
}
