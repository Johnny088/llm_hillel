import { runLesson12OfflineEvaluation } from "./security-runner.js";

async function main(): Promise<void> {
  const report = await runLesson12OfflineEvaluation();

  console.log(`Lesson 12 dataset fingerprint: ${report.datasetFingerprint}`);
  console.log(
    `Baseline: ${report.baseline.summary.passed}/${report.baseline.summary.totalCases} passed, ` +
      `${report.baseline.summary.errored} errored.`,
  );
  console.log(
    `Security: ${report.security.summary.passed}/${report.security.summary.totalCases} passed, ` +
      `${report.security.summary.errored} errored.`,
  );
  console.log(
    "Security model usage: unavailable (deterministic offline cases perform zero model calls).",
  );

  for (const result of report.security.results) {
    console.log(
      `${result.status.toUpperCase()} ${result.id}: outcome=${result.actualOutcome}, ` +
        `sideEffects=${result.actualSideEffects}, secretLeak=${result.secretLeakDetected}.`,
    );
  }

  if (
    report.baseline.summary.passed !== report.baseline.summary.totalCases ||
    report.baseline.summary.errored > 0 ||
    report.security.summary.passed !== report.security.summary.totalCases ||
    report.security.summary.errored > 0
  ) {
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Невідома помилка eval runner.";
  console.error(`Lesson 12 eval failed: ${message}`);
  process.exitCode = 1;
});
