import { randomUUID } from "node:crypto";
import type { Actor, Query } from "./index.ts";
import { day, forecast, totals, usd, type Order } from "../domain/index.ts";
import { simulateRule } from "../domain/growth.ts";
import {
  defaultWorkflowGraph,
  planAgentTurn,
  validateWorkflowGraph,
  type WorkflowGraph,
} from "../domain/agent.ts";
import { stableHash } from "./runtime.ts";

export type AgentThreadRecord = {
  id: string;
  title: string;
  ownerSubject: string;
  createdAt: string;
};

export type AgentMessageRecord = {
  id: string;
  threadId: string;
  seq: number;
  role: "user" | "assistant" | "system";
  parts: any[];
  createdAt: string;
};

export type RunEventRecord = {
  id: string;
  runId: string;
  seq: number;
  kind: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type ToolCallRecord = {
  id: string;
  runId: string;
  callId: string;
  toolName: string;
  args: Record<string, unknown>;
  argsDigest: string;
  requiresApproval: boolean;
  state: string;
  commandKey: string | null;
  result: Record<string, unknown> | null;
  createdAt: string;
};

export type AgentRunRecord = {
  id: string;
  threadId: string | null;
  workflowVersionId: string | null;
  actorSubject: string;
  status: string;
  prompt: string;
  summary: string;
  createdAt: string;
  finishedAt: string | null;
};

export type WorkflowVersionRecord = {
  id: string;
  workflowId: string;
  revision: number;
  graph: WorkflowGraph;
  publishedBy: string;
  createdAt: string;
};

export type WorkflowRecord = {
  id: string;
  name: string;
  state: string;
  createdAt: string;
  versions: WorkflowVersionRecord[];
};

export function createAgentStore(
  scoped: <T>(
    actor: Actor,
    org: string,
    shop: string,
    fn: (
      q: Query,
      write: boolean,
      role: import("../domain/workbench.ts").Role,
    ) => Promise<T>,
  ) => Promise<T>,
) {
  async function appendEvent(
    q: Query,
    org: string,
    shop: string,
    runId: string,
    kind: string,
    payload: Record<string, unknown>,
  ): Promise<RunEventRecord> {
    const [{ next_seq }] = await q(
      "SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM run_events WHERE run_id = $1",
      [runId],
    );
    const id = randomUUID();
    const [row] = await q(
      `INSERT INTO run_events (id, org, shop, run_id, seq, kind, safe_payload)
       VALUES ($1, $2, $3, $4, $5::integer, $6, $7::jsonb)
       RETURNING *`,
      [id, org, shop, runId, String(next_seq), kind, JSON.stringify(payload)],
    );
    return {
      id: row.id,
      runId: row.run_id,
      seq: Number(row.seq),
      kind: row.kind,
      payload: row.safe_payload ?? {},
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  async function appendMessage(
    q: Query,
    org: string,
    shop: string,
    threadId: string,
    role: "user" | "assistant" | "system",
    parts: any[],
  ): Promise<AgentMessageRecord> {
    const [{ next_seq }] = await q(
      "SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM agent_messages WHERE thread_id = $1",
      [threadId],
    );
    const id = randomUUID();
    const [row] = await q(
      `INSERT INTO agent_messages (id, org, shop, thread_id, seq, role, parts)
       VALUES ($1, $2, $3, $4, $5::integer, $6, $7::jsonb)
       RETURNING *`,
      [id, org, shop, threadId, String(next_seq), role, JSON.stringify(parts)],
    );
    return {
      id: row.id,
      threadId: row.thread_id,
      seq: Number(row.seq),
      role: row.role,
      parts: row.parts ?? [],
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  function mapTool(r: any): ToolCallRecord {
    return {
      id: r.id,
      runId: r.run_id,
      callId: r.call_id,
      toolName: r.tool_name,
      args: r.args_json ?? {},
      argsDigest: r.args_digest,
      requiresApproval: Boolean(r.requires_approval),
      state: r.state,
      commandKey: r.command_key ?? null,
      result: r.result_json ?? null,
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  function mapRun(r: any): AgentRunRecord {
    return {
      id: r.id,
      threadId: r.thread_id ?? null,
      workflowVersionId: r.workflow_version_id ?? null,
      actorSubject: r.actor_subject,
      status: r.status,
      prompt: r.prompt,
      summary: r.summary,
      createdAt: new Date(r.created_at).toISOString(),
      finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
    };
  }

  const threads = {
    list: (actor: Actor, org: string, shop: string) =>
      scoped(actor, org, shop, async (q): Promise<AgentThreadRecord[]> => {
        const rows = await q(
          "SELECT * FROM agent_threads WHERE archived_at IS NULL ORDER BY created_at DESC LIMIT 50",
        );
        return rows.map((r) => ({
          id: r.id,
          title: r.title,
          ownerSubject: r.owner_subject,
          createdAt: new Date(r.created_at).toISOString(),
        }));
      }),
    create: (actor: Actor, org: string, shop: string, title: string) =>
      scoped(actor, org, shop, async (q, _w, role): Promise<AgentThreadRecord> => {
        if (!["owner", "operator", "finance"].includes(role))
          throw new Error("FORBIDDEN");
        const id = randomUUID();
        const [r] = await q(
          `INSERT INTO agent_threads (id, org, shop, owner_subject, title)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [id, org, shop, actor.subject, title.trim().slice(0, 80) || "新会话"],
        );
        return {
          id: r.id,
          title: r.title,
          ownerSubject: r.owner_subject,
          createdAt: new Date(r.created_at).toISOString(),
        };
      }),
    messages: (actor: Actor, org: string, shop: string, threadId: string) =>
      scoped(actor, org, shop, async (q): Promise<AgentMessageRecord[]> => {
        const rows = await q(
          "SELECT * FROM agent_messages WHERE thread_id = $1 ORDER BY seq ASC LIMIT 200",
          [threadId],
        );
        return rows.map((r) => ({
          id: r.id,
          threadId: r.thread_id,
          seq: Number(r.seq),
          role: r.role,
          parts: r.parts ?? [],
          createdAt: new Date(r.created_at).toISOString(),
        }));
      }),
  };

  const runs = {
    start: (
      actor: Actor,
      org: string,
      shop: string,
      input: { threadId?: string; prompt: string },
    ) =>
      scoped(actor, org, shop, async (q, _w, role) => {
        if (!["owner", "operator", "finance"].includes(role))
          throw new Error("FORBIDDEN");
        let threadId = input.threadId;
        if (!threadId) {
          threadId = randomUUID();
          await q(
            `INSERT INTO agent_threads (id, org, shop, owner_subject, title)
             VALUES ($1, $2, $3, $4, $5)`,
            [threadId, org, shop, actor.subject, input.prompt.trim().slice(0, 36) || "工作台对话"],
          );
        }
        await appendMessage(q, org, shop, threadId, "user", [
          { type: "text", text: input.prompt },
        ]);

        const runId = randomUUID();
        const plan = planAgentTurn(input.prompt);
        await q(
          `INSERT INTO agent_runs (id, org, shop, thread_id, actor_subject, status, prompt, summary)
           VALUES ($1, $2, $3, $4, $5, 'RUNNING', $6, $7)`,
          [runId, org, shop, threadId, actor.subject, input.prompt, plan.intent],
        );

        await appendEvent(q, org, shop, runId, "step.updated", {
          step: "plan",
          intent: plan.intent,
          toolCount: plan.tools.length,
        });

        const orders = (
          await q("SELECT data FROM orders ORDER BY data->>'day' DESC, id DESC")
        ).map((x) => x.data as Order);

        const executedSummaries: string[] = [];
        const toolResults: ToolCallRecord[] = [];
        let awaitingApproval = false;

        for (const planned of plan.tools) {
          const callId = "call_" + randomUUID().slice(0, 12);
          const digest = stableHash({ toolName: planned.toolName, args: planned.args });
          await appendEvent(q, org, shop, runId, "tool.requested", {
            callId,
            toolName: planned.toolName,
            requiresApproval: planned.requiresApproval,
          });

          if (planned.requiresApproval) {
            awaitingApproval = true;
            const [tc] = await q(
              `INSERT INTO tool_calls (id, org, shop, run_id, call_id, tool_name, args_json, args_digest, requires_approval, state, command_key)
               VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, true, 'AWAITING_APPROVAL', $9)
               RETURNING *`,
              [
                randomUUID(),
                org,
                shop,
                runId,
                callId,
                planned.toolName,
                JSON.stringify(planned.args),
                digest,
                "agent:" + callId,
              ],
            );
            toolResults.push(mapTool(tc));
            await appendEvent(q, org, shop, runId, "approval.required", {
              callId,
              toolName: planned.toolName,
              args: planned.args,
              argsDigest: digest,
            });
            continue;
          }

          // Execute registered read-only tool
          let result: Record<string, unknown> = {};
          if (planned.toolName === "shop_summary") {
            const win = Number(planned.args.windowDays) || 28;
            const end = orders[0]?.day || new Date().toISOString().slice(0, 10);
            const start = day(end, 1 - win);
            const recent = orders.filter((o) => o.day >= start && o.day <= end);
            const m = totals(recent);
            result = {
              window: `${start} ~ ${end}`,
              gmv: usd(m.gmv),
              orders: m.count,
              contribution: usd(m.contribution),
              missingCostOrders: m.missing,
              refundRate: m.count ? ((m.refunds * 100) / m.count).toFixed(2) + "%" : "0%",
            };
            executedSummaries.push(
              `近 ${win} 天共 ${m.count} 单，GMV ${usd(m.gmv)}，已知贡献 ${usd(m.contribution)}，缺成本 ${m.missing} 单。`,
            );
          } else if (planned.toolName === "profit_quote") {
            const price = Number(planned.args.priceCents) || 2990;
            const cost = Number(planned.args.costCents) || 1150;
            const shipping = Number(planned.args.shippingCents) || 550;
            const other = Number(planned.args.otherCents) || 400;
            const f = forecast({ price, cost, shipping, other });
            const marginPct = ((f.normal / price) * 100).toFixed(1) + "%";
            result = {
              price: usd(price),
              normalContribution: usd(f.normal),
              marginPct,
              stressedContribution: usd(f.stressed),
              pass: f.pass,
            };
            executedSummaries.push(
              `利润试算：售价 ${usd(price)}，正常贡献 ${usd(f.normal)}（${marginPct}），降价10%+运费涨20%后 ${usd(f.stressed)}，${f.pass ? "通过初筛" : "未通过初筛"}。`,
            );
          } else if (planned.toolName === "rule_audit") {
            const miss = simulateRule(
              { name: "缺成本巡检", trigger: "missing_cost", threshold: 0, action: "raise_alert" },
              orders,
            );
            const low = simulateRule(
              { name: "低毛利巡检", trigger: "margin_drop", threshold: 25, action: "raise_alert" },
              orders,
            );
            const ref = simulateRule(
              { name: "退款率巡检", trigger: "refund_spike", threshold: 5, action: "raise_alert" },
              orders,
            );
            result = {
              missingCost: { matched: miss.matched, summary: miss.summary, count: miss.hits.length },
              lowMargin: { matched: low.matched, summary: low.summary, count: low.hits.length },
              refundSpike: { matched: ref.matched, summary: ref.summary, count: ref.hits.length },
            };
            executedSummaries.push(
              `规则巡检：${miss.summary} ${low.summary}`,
            );
          }

          const [tc] = await q(
            `INSERT INTO tool_calls (id, org, shop, run_id, call_id, tool_name, args_json, args_digest, requires_approval, state, result_json)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, false, 'DONE', $9::jsonb)
             RETURNING *`,
            [
              randomUUID(),
              org,
              shop,
              runId,
              callId,
              planned.toolName,
              JSON.stringify(planned.args),
              digest,
              JSON.stringify(result),
            ],
          );
          toolResults.push(mapTool(tc));
          await appendEvent(q, org, shop, runId, "tool.finished", {
            callId,
            toolName: planned.toolName,
            result,
          });
        }

        const replyText =
          executedSummaries.join("\n") +
          (awaitingApproval
            ? "\n已生成待审批写入操作，请核对下方工具卡片参数后点击「批准执行」或「拒绝」。"
            : "");

        await appendEvent(q, org, shop, runId, "text.delta", { text: replyText });
        const finalStatus = awaitingApproval ? "AWAITING_APPROVAL" : "COMPLETED";
        await q(
          `UPDATE agent_runs SET status = $2, summary = $3, finished_at = CASE WHEN $2 = 'COMPLETED' THEN now() ELSE NULL END
           WHERE id = $1`,
          [runId, finalStatus, replyText],
        );
        await appendEvent(
          q,
          org,
          shop,
          runId,
          awaitingApproval ? "step.updated" : "run.finished",
          { status: finalStatus },
        );

        await appendMessage(q, org, shop, threadId, "assistant", [
          { type: "text", text: replyText },
          { type: "run", runId, status: finalStatus },
        ]);

        const [runRow] = await q("SELECT * FROM agent_runs WHERE id = $1", [runId]);
        const events = (
          await q("SELECT * FROM run_events WHERE run_id = $1 ORDER BY seq ASC", [runId])
        ).map((e) => ({
          id: e.id,
          runId: e.run_id,
          seq: Number(e.seq),
          kind: e.kind,
          payload: e.safe_payload ?? {},
          createdAt: new Date(e.created_at).toISOString(),
        }));

        return {
          threadId,
          run: mapRun(runRow),
          toolCalls: toolResults,
          events,
        };
      }),

    get: (actor: Actor, org: string, shop: string, runId: string) =>
      scoped(actor, org, shop, async (q) => {
        const [runRow] = await q("SELECT * FROM agent_runs WHERE id = $1", [runId]);
        if (!runRow) throw new Error("MISSING");
        const toolCalls = (
          await q("SELECT * FROM tool_calls WHERE run_id = $1 ORDER BY created_at ASC", [runId])
        ).map(mapTool);
        const events = (
          await q("SELECT * FROM run_events WHERE run_id = $1 ORDER BY seq ASC", [runId])
        ).map((e) => ({
          id: e.id,
          runId: e.run_id,
          seq: Number(e.seq),
          kind: e.kind,
          payload: e.safe_payload ?? {},
          createdAt: new Date(e.created_at).toISOString(),
        }));
        return { run: mapRun(runRow), toolCalls, events };
      }),

    eventsAfter: (
      actor: Actor,
      org: string,
      shop: string,
      runId: string,
      afterSeq: number,
    ) =>
      scoped(actor, org, shop, async (q): Promise<{ status: string; events: RunEventRecord[] }> => {
        const [runRow] = await q("SELECT status FROM agent_runs WHERE id = $1", [runId]);
        if (!runRow) throw new Error("MISSING");
        const rows = await q(
          "SELECT * FROM run_events WHERE run_id = $1 AND seq > $2::integer ORDER BY seq ASC",
          [runId, String(afterSeq)],
        );
        return {
          status: runRow.status,
          events: rows.map((e) => ({
            id: e.id,
            runId: e.run_id,
            seq: Number(e.seq),
            kind: e.kind,
            payload: e.safe_payload ?? {},
            createdAt: new Date(e.created_at).toISOString(),
          })),
        };
      }),

    decideTool: (
      actor: Actor,
      org: string,
      shop: string,
      callId: string,
      input: { decision: "approve" | "reject"; argsDigest: string },
    ) =>
      scoped(actor, org, shop, async (q, _w, role) => {
        if (!["owner", "operator"].includes(role)) throw new Error("FORBIDDEN");
        const [tc] = await q(
          "SELECT * FROM tool_calls WHERE call_id = $1 FOR UPDATE",
          [callId],
        );
        if (!tc) throw new Error("MISSING");
        if (tc.state !== "AWAITING_APPROVAL") throw new Error("LOCKED");
        if (tc.args_digest !== input.argsDigest) throw new Error("STALE");

        // Record single-use approval bound to args_digest (unique constraint prevents duplicate execution)
        await q(
          `INSERT INTO tool_approvals (id, org, shop, call_id, actor_subject, args_digest, decision)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [randomUUID(), org, shop, callId, actor.subject, input.argsDigest, input.decision],
        );

        let result: Record<string, unknown> = { rejected: true };
        let nextState = "REJECTED";

        if (input.decision === "approve") {
          const args = tc.args_json ?? {};
          if (tc.tool_name === "raise_alert") {
            const alertId = randomUUID();
            await q(
              `INSERT INTO alerts (id, org, shop, severity, category, title, reason, target_ref)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [
                alertId,
                org,
                shop,
                args.severity || "warn",
                args.category || "agent",
                args.title || "Agent 待办",
                args.reason || "由 Agent 工作台批准写入",
                callId,
              ],
            );
            await q(
              "INSERT INTO audit(org,shop,actor,action) VALUES ($1,$2,$3,$4)",
              [org, shop, actor.subject, "agent.approve:" + tc.tool_name],
            );
            result = { alertId, created: true };
            nextState = "DONE";
          } else {
            nextState = "DONE";
            result = { executed: true };
          }
        }

        const [updatedTc] = await q(
          `UPDATE tool_calls SET state = $2, result_json = $3::jsonb, updated_at = now()
           WHERE call_id = $1 RETURNING *`,
          [callId, nextState, JSON.stringify(result)],
        );

        await appendEvent(q, org, shop, tc.run_id, "tool.finished", {
          callId,
          toolName: tc.tool_name,
          decision: input.decision,
          result,
        });

        const pending = await q(
          "SELECT id FROM tool_calls WHERE run_id = $1 AND state = 'AWAITING_APPROVAL'",
          [tc.run_id],
        );
        if (!pending.length) {
          await q(
            "UPDATE agent_runs SET status = 'COMPLETED', finished_at = now() WHERE id = $1",
            [tc.run_id],
          );
          await appendEvent(q, org, shop, tc.run_id, "run.finished", {
            status: "COMPLETED",
          });
        }

        return mapTool(updatedTc);
      }),

    cancel: (actor: Actor, org: string, shop: string, runId: string) =>
      scoped(actor, org, shop, async (q, _w, role) => {
        if (!["owner", "operator", "finance"].includes(role))
          throw new Error("FORBIDDEN");
        const rows = await q(
          `UPDATE agent_runs SET status = 'CANCELLED', finished_at = now()
           WHERE id = $1 AND status IN ('RUNNING','AWAITING_APPROVAL') RETURNING id`,
          [runId],
        );
        if (rows.length) {
          await q(
            `UPDATE tool_calls SET state = 'REJECTED', updated_at = now()
             WHERE run_id = $1 AND state = 'AWAITING_APPROVAL'`,
            [runId],
          );
          await appendEvent(q, org, shop, runId, "run.failed", {
            reason: "CANCELLED",
          });
        }
        return rows.length > 0;
      }),
  };

  const workflows = {
    list: (actor: Actor, org: string, shop: string) =>
      scoped(actor, org, shop, async (q): Promise<WorkflowRecord[]> => {
        const wfRows = await q(
          "SELECT * FROM workflows ORDER BY created_at DESC LIMIT 30",
        );
        const verRows = await q(
          "SELECT * FROM workflow_versions ORDER BY revision DESC LIMIT 200",
        );
        const byWf = new Map<string, WorkflowVersionRecord[]>();
        for (const v of verRows) {
          const list = byWf.get(v.workflow_id) ?? [];
          list.push({
            id: v.id,
            workflowId: v.workflow_id,
            revision: Number(v.revision),
            graph: v.graph_json,
            publishedBy: v.published_by,
            createdAt: new Date(v.created_at).toISOString(),
          });
          byWf.set(v.workflow_id, list);
        }
        return wfRows.map((w) => ({
          id: w.id,
          name: w.name,
          state: w.state,
          createdAt: new Date(w.created_at).toISOString(),
          versions: byWf.get(w.id) ?? [],
        }));
      }),

    saveVersion: (
      actor: Actor,
      org: string,
      shop: string,
      input: { workflowId?: string; name: string; graph: unknown },
    ) =>
      scoped(actor, org, shop, async (q, _w, role) => {
        if (!["owner", "operator"].includes(role)) throw new Error("FORBIDDEN");
        const { graph } = validateWorkflowGraph(input.graph);
        let workflowId = input.workflowId;
        if (!workflowId) {
          workflowId = randomUUID();
          await q(
            "INSERT INTO workflows (id, org, shop, name, state) VALUES ($1, $2, $3, $4, 'PUBLISHED')",
            [workflowId, org, shop, input.name.trim().slice(0, 80)],
          );
        } else {
          await q("UPDATE workflows SET name = $2 WHERE id = $1", [
            workflowId,
            input.name.trim().slice(0, 80),
          ]);
        }
        const [{ next_rev }] = await q(
          "SELECT COALESCE(MAX(revision), 0) + 1 AS next_rev FROM workflow_versions WHERE workflow_id = $1",
          [workflowId],
        );
        const versionId = randomUUID();
        const [v] = await q(
          `INSERT INTO workflow_versions (id, org, shop, workflow_id, revision, graph_json, published_by)
           VALUES ($1, $2, $3, $4, $5::integer, $6::jsonb, $7) RETURNING *`,
          [
            versionId,
            org,
            shop,
            workflowId,
            String(next_rev),
            JSON.stringify(graph),
            actor.subject,
          ],
        );
        await q(
          "INSERT INTO audit(org,shop,actor,action) VALUES ($1,$2,$3,$4)",
          [org, shop, actor.subject, `workflow.save:${input.name}@v${next_rev}`],
        );
        return {
          workflowId,
          version: {
            id: v.id,
            workflowId: v.workflow_id,
            revision: Number(v.revision),
            graph: v.graph_json as WorkflowGraph,
            publishedBy: v.published_by,
            createdAt: new Date(v.created_at).toISOString(),
          },
        };
      }),

    simulate: (
      actor: Actor,
      org: string,
      shop: string,
      input: { workflowId?: string; graph?: unknown },
    ) =>
      scoped(actor, org, shop, async (q) => {
        let graphData = input.graph;
        if (!graphData && input.workflowId) {
          const [v] = await q(
            "SELECT graph_json FROM workflow_versions WHERE workflow_id = $1 ORDER BY revision DESC LIMIT 1",
            [input.workflowId],
          );
          if (!v) throw new Error("MISSING");
          graphData = v.graph_json;
        }
        const { order } = validateWorkflowGraph(graphData ?? defaultWorkflowGraph());
        const orders = (
          await q("SELECT data FROM orders ORDER BY data->>'day' DESC, id DESC")
        ).map((x) => x.data as Order);
        const m = totals(orders.slice(0, 200));

        const steps: {
          nodeId: string;
          kind: string;
          label: string;
          status: "OK" | "PAUSED_FOR_APPROVAL";
          output: string;
          durationMs: number;
        }[] = [];
        const logs: string[] = [
          `[SIM] 启动只读模拟 · 店铺 ${org}/${shop} · 共 ${order.length} 个拓扑节点（严禁外部写入）`,
        ];

        for (const node of order) {
          const startMs = Date.now();
          let output = "";
          let status: "OK" | "PAUSED_FOR_APPROVAL" = "OK";
          if (node.kind === "trigger") {
            output = `已就绪，触发配置 ${JSON.stringify(node.config)}`;
          } else if (node.kind === "search_candidates") {
            output = `扫描选品池，筛选评分 >= ${node.config.minScore ?? 75} 的候选商品`;
          } else if (node.kind === "profit_filter") {
            output = `校验目标毛利率 >= ${node.config.minMarginPct ?? 20}% 且压力情景盈利`;
          } else if (node.kind === "rule_check") {
            output = `抽检近 ${orders.length} 笔订单：已知贡献 ${usd(m.contribution)}，缺成本 ${m.missing} 单`;
          } else if (node.kind === "generate_draft") {
            output = "模拟生成待审英文草稿（仅预览，未写入草稿箱或外部平台）";
          } else if (node.kind === "human_approval") {
            status = "PAUSED_FOR_APPROVAL";
            output = `等待角色 ${node.config.requiredRole ?? "owner"} 人工审批后继续`;
          }
          const durationMs = Math.max(1, Date.now() - startMs);
          steps.push({
            nodeId: node.id,
            kind: node.kind,
            label: node.label,
            status,
            output,
            durationMs,
          });
          logs.push(`[${status}] (${node.id}:${node.kind}) ${node.label} — ${output}`);
        }
        logs.push("[SIM] 模拟完成：0 次外部写入，0 费用产生。");
        return { steps, logs };
      }),
  };

  return { threads, runs, workflows };
}
