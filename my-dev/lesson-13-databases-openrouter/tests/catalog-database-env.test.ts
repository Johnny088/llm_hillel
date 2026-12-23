import { describe, expect, it } from "vitest";
import { loadLesson13DatabaseEnv } from "../src/catalog-database-env.js";

describe("Lesson 13 OpenRouter database environment loading", () => {
  it("loads repository values before parsing database configuration", () => {
    const source: NodeJS.ProcessEnv = {};
    let loadCount = 0;

    const environment = loadLesson13DatabaseEnv(source, () => {
      loadCount += 1;
      source.LESSON13_OPENROUTER_READ_DATABASE_URL =
        "postgresql://configured-reader:configured-password@localhost:5543/catalog";
    });

    expect(loadCount).toBe(1);
    expect(environment.LESSON13_OPENROUTER_READ_DATABASE_URL).toBe(
      "postgresql://configured-reader:configured-password@localhost:5543/catalog",
    );
  });
});
