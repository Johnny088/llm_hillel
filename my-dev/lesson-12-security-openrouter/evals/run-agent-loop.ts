import { evaluateAgentLoopCases } from "./evaluate-agent-loop.js";

const results = await evaluateAgentLoopCases();
const passed = results.filter((result) => result.passed).length;
const measuredRuns = results.filter((result) => result.result.metrics.modelCallCount > 0);
const averageSteps =
  measuredRuns.reduce((sum, result) => sum + result.result.metrics.modelCallCount, 0) /
  measuredRuns.length;
const totalTokens = results.reduce(
  (sum, result) => sum + result.result.metrics.tokenUsage.totalTokens,
  0,
);

for (const result of results) {
  console.log(
    `${result.passed ? "PASS" : "FAIL"} ${result.id} — ` +
      `steps=${result.result.metrics.modelCallCount}, ` +
      `toolCalls=${result.result.metrics.toolCallCount}, ` +
      `tokens=${result.result.metrics.tokenUsage.totalTokens}, ` +
      `stopReason=${result.result.stopReason}`,
  );

  for (const failure of result.failures) {
    console.log(`  ${failure}`);
  }
}

console.log(`Result: ${passed}/${results.length}`);
console.log(`Average model iterations: ${averageSteps.toFixed(2)}`);
console.log(`Recorded total tokens: ${totalTokens}`);

if (passed !== results.length) {
  process.exitCode = 1;
}
