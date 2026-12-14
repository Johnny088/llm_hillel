import { evaluateContentReviewCases } from "./evaluate-content-review.js";

const results = await evaluateContentReviewCases();
const passed = results.filter((result) => result.passed).length;
const totalDurationMs = results.reduce(
  (sum, result) => sum + result.observation.metrics.durationMs,
  0,
);
const totalModelCalls = results.reduce(
  (sum, result) => sum + result.observation.metrics.modelCallCount,
  0,
);

for (const result of results) {
  const observation = result.observation;
  console.log(
    `${result.passed ? "PASS" : "FAIL"} ${result.id} – ` +
      `trace=${observation.trace.join(" -> ") || "none"}, ` +
      `modelCalls=${observation.metrics.modelCallCount}, ` +
      `durationMs=${observation.metrics.durationMs}, ` +
      "actualApiCalls=0, tokens=unavailable, cost=unavailable",
  );

  for (const failure of result.failures) {
    console.log(`  ${failure}`);
  }
}

console.log(`Result: ${passed}/${results.length}`);
console.log(`Measured local duration: ${totalDurationMs}ms`);
console.log(`Scripted generation calls: ${totalModelCalls}`);
console.log("Actual provider calls: 0");
console.log("Token usage: unavailable in scripted offline replay");
console.log("Estimated cost: unavailable in scripted offline replay");

if (results.length === 0 || passed !== results.length) {
  process.exitCode = 1;
}
