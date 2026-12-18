import { evaluateReportWorkflowCases } from "./evaluate-report-workflow.js";

const results = await evaluateReportWorkflowCases();
for (const result of results) {
  console.log(`${result.passed ? "PASS" : "FAIL"} ${result.id}`);
  if (result.failure !== undefined) console.log(`  ${result.failure}`);
}

const passed = results.filter((result) => result.passed).length;
console.log(`Result: ${passed}/${results.length}`);
if (passed !== results.length) process.exitCode = 1;
