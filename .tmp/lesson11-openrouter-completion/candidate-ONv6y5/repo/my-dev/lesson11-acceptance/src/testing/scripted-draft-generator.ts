import type { DraftGenerator, DraftGeneratorInput } from "../services/content-review-graph.js";

export class ScriptedDraftGenerator implements DraftGenerator {
  public readonly calls: DraftGeneratorInput[] = [];
  private nextDraftIndex = 0;

  public constructor(private readonly drafts: readonly string[]) {
    if (drafts.length === 0) {
      throw new RangeError("ScriptedDraftGenerator потребує хоча б одну чернетку.");
    }
  }

  public async generate(input: DraftGeneratorInput): Promise<string> {
    const draft = this.drafts[this.nextDraftIndex];

    if (draft === undefined) {
      throw new Error("ScriptedDraftGenerator не має наступної записаної відповіді.");
    }

    this.calls.push({ ...input });
    this.nextDraftIndex += 1;
    return draft;
  }
}
