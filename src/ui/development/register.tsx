import { host } from "./host.ts";
import { shaped, type BlockType } from "./shapes.ts";
import { translate } from "./text.ts";
import { CasesBlock } from "./cases.tsx";
import { ChangeBlock, MergeBlock } from "./change.tsx";
import { FindingsBlock } from "./findings.tsx";
import { IssueBlock } from "./issue.tsx";
import { registerPlan } from "./plan.tsx";
import { PipelineBlock } from "./pipeline.tsx";
import { QualityBlock } from "./quality.tsx";
import { ReviewBlock } from "./review.tsx";
import { SecurityView } from "./security.tsx";
import { StagesBlock } from "./stages.tsx";
import { TasksBlock } from "./tasks.tsx";

const React: typeof import("react") = host.React;

export const VIEWS: Record<BlockType, any> = {
  issue: IssueBlock,
  change: ChangeBlock,
  review: ReviewBlock,
  pipeline: PipelineBlock,
  merge: MergeBlock,
  cases: CasesBlock,
  findings: FindingsBlock,
  quality: QualityBlock,
  stages: StagesBlock,
  tasks: TasksBlock,
};

export const FILLS: BlockType[] = ["review", "cases"];

export const SCREEN = "security";

function viewOf(View: any) {
  return function Declared({ block }: { block: any }) {
    return <View block={shaped(block)} />;
  };
}

export function register(): void {
  for (const [type, View] of Object.entries(VIEWS)) host.block(type, viewOf(View), { fills: FILLS.includes(type as BlockType) });
  registerPlan();
  host.screen({ id: SCREEN, icon: "hSecurityCheck", label: (language: string) => translate(language, "app.security"), view: SecurityView });
}
