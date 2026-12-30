import test from "node:test";
import assert from "node:assert/strict";
import { database, demo } from "../packages/db/index.ts";
import {
  defaultWorkflowGraph,
  diffWorkflowGraphs,
  validateWorkflowGraph,
} from "../packages/domain/agent.ts";

test("工作流 DAG 环路拦截、拓扑排序与版本差异对比", () => {
  const base = defaultWorkflowGraph();
  const { order } = validateWorkflowGraph(base);
  assert.equal(order.length, base.nodes.length);
  assert.equal(order[0].id, "n1");
  assert.equal(order[order.length - 1].id, "n5");

  // Introduce a cycle n5 -> n1 -> must reject
  assert.throws(
    () =>
      validateWorkflowGraph({
        nodes: base.nodes,
        edges: [...base.edges, { id: "e_cycle", source: "n5", target: "n1" }],
      }),
    /CYCLE_DETECTED/,
  );

  // Unknown node kind must fail schema validation
  assert.throws(() =>
    validateWorkflowGraph({
      nodes: [{ id: "bad", kind: "shell_exec", label: "hack", x: 0, y: 0 }],
      edges: [],
    }),
  );

  // Diff detects added node & edge
  const v2 = {
    nodes: [
      ...base.nodes,
      { id: "n6", kind: "generate_draft" as const, label: "生成草稿", x: 500, y: 20, config: {} },
    ],
    edges: [...base.edges, { id: "e6", source: "n3", target: "n6" }],
  };
  const diffs = diffWorkflowGraphs(base, v2);
  assert.ok(diffs.some((d) => d.kind === "added" && d.target.includes("n6")));
  assert.ok(diffs.some((d) => d.kind === "added" && d.target === "连线"));
});

test("Agent 工作台对话、SSE 断线续传、单次防重审批、工作流版本与店铺隔离", async () => {
  const db = await database({ seed: true });
  try {
    const viewer = { issuer: "local", subject: "viewer" };

    // 1. Read-only run completes immediately
    const r1 = await db.agent.runs.start(demo, "studio", "north", {
      prompt: "试算售价 30 采购 12 物流 6 其他 4 的毛利压力",
    });
    assert.equal(r1.run.status, "COMPLETED");
    assert.ok(r1.toolCalls.some((t) => t.toolName === "profit_quote" && t.state === "DONE"));

    // SSE resume from seq 2 returns only events with seq > 2
    const resumed = await db.agent.runs.eventsAfter(demo, "studio", "north", r1.run.id, 2);
    assert.ok(resumed.events.every((e) => e.seq > 2));
    assert.equal(resumed.events.length, r1.events.length - 2);

    // 2. Write run pauses at AWAITING_APPROVAL
    const r2 = await db.agent.runs.start(demo, "studio", "north", {
      threadId: r1.threadId,
      prompt: "巡检缺成本订单并生成告警",
    });
    assert.equal(r2.run.status, "AWAITING_APPROVAL");
    const pendingTc = r2.toolCalls.find((t) => t.state === "AWAITING_APPROVAL")!;
    assert.ok(pendingTc);

    // Tampered argsDigest rejected (STALE)
    await assert.rejects(
      () =>
        db.agent.runs.decideTool(demo, "studio", "north", pendingTc.callId, {
          decision: "approve",
          argsDigest: "0".repeat(64),
        }),
      /STALE/,
    );

    // Viewer cannot approve (FORBIDDEN)
    await assert.rejects(
      () =>
        db.agent.runs.decideTool(viewer, "studio", "north", pendingTc.callId, {
          decision: "approve",
          argsDigest: pendingTc.argsDigest,
        }),
      /FORBIDDEN/,
    );

    // Valid approval executes alert creation & finishes run
    const approved = await db.agent.runs.decideTool(
      demo,
      "studio",
      "north",
      pendingTc.callId,
      { decision: "approve", argsDigest: pendingTc.argsDigest },
    );
    assert.equal(approved.state, "DONE");
    const snap = await db.agent.runs.get(demo, "studio", "north", r2.run.id);
    assert.equal(snap.run.status, "COMPLETED");
    assert.equal((await db.alerts.list(demo, "studio", "north")).length, 1);

    // Duplicate approval blocked (LOCKED)
    await assert.rejects(
      () =>
        db.agent.runs.decideTool(demo, "studio", "north", pendingTc.callId, {
          decision: "approve",
          argsDigest: pendingTc.argsDigest,
        }),
      /LOCKED/,
    );

    // Cross-shop isolation
    assert.equal((await db.agent.threads.list(demo, "studio", "west")).length, 0);
    await assert.rejects(
      () => db.agent.runs.get(demo, "studio", "west", r2.run.id),
      /MISSING/,
    );

    // 3. Workflow immutable versioning & read-only simulation
    const g1 = defaultWorkflowGraph();
    const saved1 = await db.agent.workflows.saveVersion(demo, "studio", "north", {
      name: "标准选品流",
      graph: g1,
    });
    assert.equal(saved1.version.revision, 1);

    const saved2 = await db.agent.workflows.saveVersion(demo, "studio", "north", {
      workflowId: saved1.workflowId,
      name: "标准选品流",
      graph: {
        nodes: [
          ...g1.nodes,
          { id: "n6", kind: "generate_draft", label: "草稿节点", x: 520, y: 40, config: {} },
        ],
        edges: [...g1.edges, { id: "e6", source: "n3", target: "n6" }],
      },
    });
    assert.equal(saved2.version.revision, 2);
    assert.equal((await db.agent.workflows.list(demo, "studio", "west")).length, 0);

    const sim = await db.agent.workflows.simulate(demo, "studio", "north", {
      workflowId: saved1.workflowId,
    });
    assert.equal(sim.steps.length, 6);
    assert.ok(sim.logs.some((l) => l.includes("0 次外部写入")));
  } finally {
    await db.close();
  }
});
