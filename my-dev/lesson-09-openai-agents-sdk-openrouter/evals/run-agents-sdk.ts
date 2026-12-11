import { evaluateAgentsSdkCases } from "./evaluate-agents-sdk.js";

const results = await evaluateAgentsSdkCases();
const passed = results.filter((result) => result.passed).length;
const totalLatencyMs = results.reduce((sum, result) => sum + result.latencyMs, 0);
const totalTokens = results.reduce((sum, result) => sum + result.totalTokens, 0);
const successRate = results.length === 0 ? 0 : passed / results.length;

for (const result of results) {
  console.log(
    `${result.passed ? "PASS" : "FAIL"} ${result.id} – ` +
      `latency=${result.latencyMs}ms, tokens=${result.totalTokens}`,
  );

  if (!result.passed) {
    console.log(`  ${result.details}`);
  }
}

console.log(`Result: ${passed}/${results.length}`);
console.log(`Success rate: ${(successRate * 100).toFixed(1)}%`);
console.log(`Recorded total latency: ${totalLatencyMs}ms`);
console.log(`Recorded total tokens: ${totalTokens}`);
console.log("Estimated cost: pricing unavailable for the scripted offline model.");
console.log(
  "Known limits: MemorySession and pending approvals are process-local; durable storage is out of scope.",
);

if (passed !== results.length) {
  process.exitCode = 1;
}
