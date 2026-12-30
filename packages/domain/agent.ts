import { z } from "zod";

export const nodeKindSchema = z.enum([
  "trigger",
  "search_candidates",
  "profit_filter",
  "rule_check",
  "generate_draft",
  "human_approval",
]);
export type NodeKind = z.infer<typeof nodeKindSchema>;

export const workflowNodeSchema = z.object({
  id: z.string().min(1).max(48),
  kind: nodeKindSchema,
  label: z.string().trim().min(1).max(80),
  x: z.number().min(0).max(2000),
  y: z.number().min(0).max(2000),
  config: z.record(z.string(), z.unknown()).default({}),
});
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;

export const workflowEdgeSchema = z.object({
  id: z.string().min(1).max(64),
  source: z.string().min(1).max(48),
  target: z.string().min(1).max(48),
});
export type WorkflowEdge = z.infer<typeof workflowEdgeSchema>;

export const workflowGraphSchema = z.object({
  nodes: z.array(workflowNodeSchema).min(1).max(30),
  edges: z.array(workflowEdgeSchema).max(60),
});
export type WorkflowGraph = z.infer<typeof workflowGraphSchema>;

export const nodeKindLabels: Record<NodeKind, string> = {
  trigger: "定时/手动触发",
  search_candidates: "候选池筛选",
  profit_filter: "利润与压力过滤",
  rule_check: "经营异常巡检",
  generate_draft: "生成待审草稿",
  human_approval: "人工审批节点",
};

export function defaultWorkflowGraph(): WorkflowGraph {
  return {
    nodes: [
      { id: "n1", kind: "trigger", label: "每日巡检触发", x: 40, y: 90, config: { schedule: "09:00 PT" } },
      { id: "n2", kind: "search_candidates", label: "筛选高潜候选", x: 240, y: 90, config: { minScore: 75 } },
      { id: "n3", kind: "profit_filter", label: "利润压力测试", x: 440, y: 90, config: { minMarginPct: 20 } },
      { id: "n4", kind: "rule_check", label: "缺成本与退款巡检", x: 440, y: 230, config: { maxMissing: 5 } },
      { id: "n5", kind: "human_approval", label: "店主审批放行", x: 650, y: 150, config: { requiredRole: "owner" } },
    ],
    edges: [
      { id: "e1", source: "n1", target: "n2" },
      { id: "e2", source: "n2", target: "n3" },
      { id: "e3", source: "n1", target: "n4" },
      { id: "e4", source: "n3", target: "n5" },
      { id: "e5", source: "n4", target: "n5" },
    ],
  };
}

/**
 * Validates a workflow graph: unique node IDs, valid edge endpoints,
 * whitelisted node kinds, and strict DAG (no cycles) via Kahn's algorithm.
 */
export function validateWorkflowGraph(raw: unknown): {
  graph: WorkflowGraph;
  order: WorkflowNode[];
} {
  const graph = workflowGraphSchema.parse(raw);
  const byId = new Map<string, WorkflowNode>();
  for (const n of graph.nodes) {
    if (byId.has(n.id)) throw new Error("DUPLICATE_NODE:" + n.id);
    byId.set(n.id, n);
  }
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const id of byId.keys()) {
    indeg.set(id, 0);
    adj.set(id, []);
  }
  const edgeSeen = new Set<string>();
  for (const e of graph.edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) {
      throw new Error("INVALID_EDGE:" + e.id);
    }
    if (e.source === e.target) throw new Error("CYCLE_DETECTED");
    const pair = e.source + "->" + e.target;
    if (edgeSeen.has(pair)) continue;
    edgeSeen.add(pair);
    adj.get(e.source)!.push(e.target);
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
  }
  const queue = Array.from(indeg.entries())
    .filter(([, d]) => d === 0)
    .map(([id]) => id);
  const order: WorkflowNode[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(byId.get(id)!);
    for (const next of adj.get(id) ?? []) {
      const d = (indeg.get(next) ?? 0) - 1;
      indeg.set(next, d);
      if (d === 0) queue.push(next);
    }
  }
  if (order.length !== graph.nodes.length) {
    throw new Error("CYCLE_DETECTED");
  }
  return { graph, order };
}

export type GraphDiffItem = {
  kind: "added" | "removed" | "changed";
  target: string;
  detail: string;
};

/**
 * Computes human-readable structured differences between two workflow versions.
 */
export function diffWorkflowGraphs(
  before: WorkflowGraph,
  after: WorkflowGraph,
): GraphDiffItem[] {
  const diffs: GraphDiffItem[] = [];
  const oldNodes = new Map(before.nodes.map((n) => [n.id, n]));
  const newNodes = new Map(after.nodes.map((n) => [n.id, n]));
  for (const [id, n] of newNodes) {
    const prev = oldNodes.get(id);
    if (!prev) {
      diffs.push({ kind: "added", target: `节点 ${id}`, detail: `${n.label} (${nodeKindLabels[n.kind]})` });
    } else if (
      prev.label !== n.label ||
      prev.kind !== n.kind ||
      JSON.stringify(prev.config) !== JSON.stringify(n.config)
    ) {
      diffs.push({
        kind: "changed",
        target: `节点 ${id}`,
        detail: `${prev.label} → ${n.label}`,
      });
    }
  }
  for (const [id, prev] of oldNodes) {
    if (!newNodes.has(id)) {
      diffs.push({ kind: "removed", target: `节点 ${id}`, detail: prev.label });
    }
  }
  const oldEdges = new Set(before.edges.map((e) => `${e.source} → ${e.target}`));
  const newEdges = new Set(after.edges.map((e) => `${e.source} → ${e.target}`));
  for (const e of newEdges) {
    if (!oldEdges.has(e)) diffs.push({ kind: "added", target: "连线", detail: e });
  }
  for (const e of oldEdges) {
    if (!newEdges.has(e)) diffs.push({ kind: "removed", target: "连线", detail: e });
  }
  return diffs;
}

export type PlannedToolCall = {
  toolName:
    | "shop_summary"
    | "profit_quote"
    | "rule_audit"
    | "raise_alert";
  args: Record<string, unknown>;
  requiresApproval: boolean;
};

/**
 * Deterministic local planner so the Agent Workbench works without external
 * LLM keys while respecting the exact registered tool & approval contract.
 */
export function planAgentTurn(prompt: string): {
  tools: PlannedToolCall[];
  intent: string;
} {
  const p = prompt.trim();
  const tools: PlannedToolCall[] = [];

  // Detect profit calculator numbers in prompt (e.g. "售价 30 采购 12 物流 6")
  const priceMatch = p.match(/售价[^\d]*(\d+(?:\.\d{1,2})?)/);
  const costMatch = p.match(/采购[^\d]*(\d+(?:\.\d{1,2})?)/);
  const shipMatch = p.match(/(?:物流|运费)[^\d]*(\d+(?:\.\d{1,2})?)/);
  const otherMatch = p.match(/(?:其他|佣金)[^\d]*(\d+(?:\.\d{1,2})?)/);

  if (priceMatch || /试算|毛利|利润|压力/.test(p)) {
    tools.push({
      toolName: "profit_quote",
      args: {
        priceCents: Math.round(Number(priceMatch?.[1] ?? 29.9) * 100),
        costCents: Math.round(Number(costMatch?.[1] ?? 11.5) * 100),
        shippingCents: Math.round(Number(shipMatch?.[1] ?? 5.5) * 100),
        otherCents: Math.round(Number(otherMatch?.[1] ?? 4.0) * 100),
      },
      requiresApproval: false,
    });
  }

  if (/巡检|异常|缺成本|退款|规则/.test(p)) {
    tools.push({
      toolName: "rule_audit",
      args: { windowDays: 28 },
      requiresApproval: false,
    });
  }

  if (!tools.length || /概览|经营|销量|订单|总结|分析/.test(p)) {
    tools.unshift({
      toolName: "shop_summary",
      args: { windowDays: 28 },
      requiresApproval: false,
    });
  }

  if (/告警|待办|提醒|记录|写入|生成告警/.test(p)) {
    tools.push({
      toolName: "raise_alert",
      args: {
        severity: /严重|紧急/.test(p) ? "critical" : "warn",
        category: "agent",
        title: "Agent 巡检建议待办",
        reason: `由对话指令「${p.slice(0, 60)}」触发，请复核缺成本与低毛利商品。`,
      },
      requiresApproval: true,
    });
  }

  const intent = tools.some((t) => t.requiresApproval)
    ? "分析并准备写入待办（需人工确认）"
    : "只读分析与工具核验";
  return { tools, intent };
}
