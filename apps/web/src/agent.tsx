import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bot,
  Check,
  GitCompare,
  Play,
  Plus,
  Save,
  Send,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import type { Role } from "../../../packages/domain/workbench";
import {
  defaultWorkflowGraph,
  diffWorkflowGraphs,
  nodeKindLabels,
  type NodeKind,
  type WorkflowGraph,
} from "../../../packages/domain/agent";
import type {
  AgentMessageRecord,
  AgentRunRecord,
  AgentThreadRecord,
  RunEventRecord,
  ToolCallRecord,
  WorkflowRecord,
} from "../../../packages/db/agent";
import { Picker } from "./ui";

type ApiFn = <T>(path: string, payload?: object) => Promise<T>;

const quickPrompts = [
  "总结本店近 28 天经营情况和缺成本订单",
  "试算售价 29.9 采购 11.5 物流 5.5 其他 4 的毛利压力",
  "巡检本店缺成本与低毛利商品，并生成站内待办告警",
];

const toolLabels: Record<string, string> = {
  shop_summary: "店铺经营摘要",
  profit_quote: "单件利润压力试算",
  rule_audit: "经营异常规则巡检",
  raise_alert: "写入站内待办告警",
};

export function AgentWorkbenchPage({
  path,
  shopName,
  access,
  api,
}: {
  path: string;
  shopName: string;
  access: Role;
  api: ApiFn;
}) {
  const canUse = ["owner", "operator", "finance"].includes(access);
  const canApprove = ["owner", "operator"].includes(access);
  const [threadId, setThreadId] = useState<string>("");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [activeRun, setActiveRun] = useState<{
    run: AgentRunRecord;
    toolCalls: ToolCallRecord[];
    events: RunEventRecord[];
  } | null>(null);

  const threadsQuery = useQuery({
    queryKey: ["agent-threads", path],
    queryFn: () => api<AgentThreadRecord[]>(path + "/agent/threads"),
  });

  const activeThreadId = threadId || threadsQuery.data?.[0]?.id || "";
  const messagesQuery = useQuery({
    queryKey: ["agent-messages", path, activeThreadId],
    enabled: Boolean(activeThreadId),
    queryFn: () =>
      api<AgentMessageRecord[]>(
        path + "/agent/threads/" + activeThreadId + "/messages",
      ),
  });

  async function sendPrompt(text?: string) {
    const content = (text ?? prompt).trim();
    if (!content || !canUse) return;
    setBusy(true);
    setErr("");
    try {
      const res = await api<{
        threadId: string;
        run: AgentRunRecord;
        toolCalls: ToolCallRecord[];
        events: RunEventRecord[];
      }>(path + "/agent/runs", {
        threadId: activeThreadId || undefined,
        prompt: content,
      });
      setThreadId(res.threadId);
      setActiveRun({
        run: res.run,
        toolCalls: res.toolCalls,
        events: res.events,
      });
      setPrompt("");
      await Promise.all([threadsQuery.refetch(), messagesQuery.refetch()]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function decide(tc: ToolCallRecord, decision: "approve" | "reject") {
    setBusy(true);
    setErr("");
    try {
      await api(path + "/agent/tool-calls/" + tc.callId + "/decision", {
        decision,
        argsDigest: tc.argsDigest,
      });
      if (activeRun) {
        const refreshed = await api<{
          run: AgentRunRecord;
          toolCalls: ToolCallRecord[];
          events: RunEventRecord[];
        }>(path + "/agent/runs/" + activeRun.run.id);
        setActiveRun(refreshed);
      }
      await messagesQuery.refetch();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <div className="between gap-3 flex-wrap">
        <h1>Agent 工作台</h1>
        <div className="toolbar">
          <span className="badge">{shopName} · 店铺隔离上下文</span>
          {canUse && (
            <button
              className="btn"
              onClick={async () => {
                const t = await api<AgentThreadRecord>(path + "/agent/threads", {
                  title: "新对话 · " + new Date().toTimeString().slice(0, 5),
                });
                setThreadId(t.id);
                setActiveRun(null);
                await threadsQuery.refetch();
              }}
            >
              <Plus size={14} />
              新建会话
            </button>
          )}
        </div>
      </div>
      <p className="sub">
        只读工具自动执行并展示结构化卡片；涉及写入的工具必须经人工核对参数摘要后放行，绝不静默执行外部操作。
      </p>
      {err && (
        <div className="notice amber" role="status">
          {err}
        </div>
      )}

      <div className="grid lg:grid-cols-[240px_minmax(0,1fr)] gap-4">
        <article>
          <h2 className="mb-3">历史会话</h2>
          <div className="grid gap-1.5">
            {threadsQuery.data?.length ? (
              threadsQuery.data.map((t) => (
                <button
                  key={t.id}
                  className="btn justify-start text-left"
                  style={
                    t.id === activeThreadId
                      ? { background: "var(--tint)", color: "var(--accent)" }
                      : undefined
                  }
                  onClick={() => {
                    setThreadId(t.id);
                    setActiveRun(null);
                  }}
                >
                  <Bot size={14} />
                  <span className="truncate">{t.title}</span>
                </button>
              ))
            ) : (
              <small>发送首条消息自动创建会话</small>
            )}
          </div>
          <div className="mt-5 pt-4 border-t grid gap-2">
            <small>快捷指令</small>
            {quickPrompts.map((q) => (
              <button
                key={q}
                className="btn text-left h-auto py-2"
                disabled={busy || !canUse}
                onClick={() => sendPrompt(q)}
              >
                <span className="whitespace-normal text-xs leading-5">{q}</span>
              </button>
            ))}
          </div>
        </article>

        <div className="grid gap-4 content-start">
          <article>
            <div className="between mb-3">
              <h2>对话与工具执行流</h2>
              {activeRun && (
                <span
                  className={
                    activeRun.run.status === "AWAITING_APPROVAL" ? "tag" : "badge"
                  }
                >
                  {activeRun.run.status}
                </span>
              )}
            </div>

            <div className="grid gap-3 max-h-[380px] overflow-y-auto pr-1">
              {messagesQuery.data?.length ? (
                messagesQuery.data.map((m) => (
                  <div
                    key={m.id}
                    className="p-3.5 rounded-2xl border"
                    style={{
                      background:
                        m.role === "user" ? "var(--tint)" : "var(--soft)",
                    }}
                  >
                    <div className="between mb-1">
                      <small>{m.role === "user" ? "我" : "TK Agent"}</small>
                      <small>{m.createdAt.slice(11, 19)}</small>
                    </div>
                    {m.parts.map((part: any, idx: number) =>
                      part.type === "text" ? (
                        <p key={idx} className="whitespace-pre-line text-sm">
                          {part.text}
                        </p>
                      ) : part.type === "run" ? (
                        <button
                          key={idx}
                          className="link mt-2 text-xs"
                          onClick={async () => {
                            const snap = await api<{
                              run: AgentRunRecord;
                              toolCalls: ToolCallRecord[];
                              events: RunEventRecord[];
                            }>(path + "/agent/runs/" + part.runId);
                            setActiveRun(snap);
                          }}
                        >
                          查看本次运行工具与事件 ({part.runId.slice(0, 8)})
                        </button>
                      ) : null,
                    )}
                  </div>
                ))
              ) : (
                <div className="empty">
                  <p>输入指令或点击左侧快捷指令，开始在本店上下文中分析与巡检。</p>
                </div>
              )}
            </div>

            {canUse && (
              <form
                className="flex gap-2 mt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  sendPrompt();
                }}
              >
                <input
                  className="flex-1"
                  placeholder="例如：分析近28天经营并巡检缺成本，或输入售价/采购/物流试算毛利…"
                  value={prompt}
                  disabled={busy}
                  onChange={(e) => setPrompt(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn primary"
                  disabled={busy || !prompt.trim()}
                >
                  <Send size={14} />
                  发送
                </button>
              </form>
            )}
          </article>

          {activeRun && (
            <article>
              <div className="between mb-3">
                <h2>已注册工具卡片与审批</h2>
                <small>Run {activeRun.run.id.slice(0, 8)}</small>
              </div>
              <div className="grid gap-3">
                {activeRun.toolCalls.map((tc) => (
                  <div
                    key={tc.callId}
                    className="p-3.5 rounded-2xl border"
                    style={{ background: "var(--soft)" }}
                  >
                    <div className="between flex-wrap gap-2">
                      <b>
                        {toolLabels[tc.toolName] ?? tc.toolName}{" "}
                        <small>({tc.callId})</small>
                      </b>
                      <span
                        className={
                          tc.state === "AWAITING_APPROVAL" ? "tag" : "badge"
                        }
                      >
                        {tc.state}
                      </span>
                    </div>
                    <pre
                      className="mt-2 p-2.5 rounded-xl text-xs overflow-x-auto"
                      style={{ background: "var(--bg)" }}
                    >
                      {JSON.stringify(
                        tc.result ? { args: tc.args, result: tc.result } : tc.args,
                        null,
                        2,
                      )}
                    </pre>
                    {tc.state === "AWAITING_APPROVAL" && (
                      <div className="between flex-wrap gap-2 mt-3 pt-2 border-t">
                        <small className="flex items-center gap-1.5">
                          <ShieldAlert size={14} />
                          参数摘要：{tc.argsDigest.slice(0, 14)}…（防篡改单次审批）
                        </small>
                        {canApprove ? (
                          <div className="toolbar">
                            <button
                              className="btn primary"
                              disabled={busy}
                              onClick={() => decide(tc, "approve")}
                            >
                              <Check size={14} />
                              批准执行
                            </button>
                            <button
                              className="btn"
                              disabled={busy}
                              onClick={() => decide(tc, "reject")}
                            >
                              <X size={14} />
                              拒绝
                            </button>
                          </div>
                        ) : (
                          <small>仅店主或运营可审批写入操作</small>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <details className="mt-4">
                <summary className="cursor-pointer text-xs text-[var(--muted)]">
                  展开执行事件流（SSE 序号 1–{activeRun.events.length}）
                </summary>
                <div className="mt-2 grid gap-1 text-xs font-mono">
                  {activeRun.events.map((ev) => (
                    <div key={ev.id} className="opacity-85">
                      #{ev.seq} [{ev.kind}] {JSON.stringify(ev.payload)}
                    </div>
                  ))}
                </div>
              </details>
            </article>
          )}
        </div>
      </div>
    </main>
  );
}

export function WorkflowStudioPage({
  path,
  shopName,
  access,
  api,
}: {
  path: string;
  shopName: string;
  access: Role;
  api: ApiFn;
}) {
  const canEdit = ["owner", "operator"].includes(access);
  const workflowsQuery = useQuery({
    queryKey: ["workflows", path],
    queryFn: () => api<WorkflowRecord[]>(path + "/workflows"),
  });

  const [selectedId, setSelectedId] = useState<string>("");
  const [name, setName] = useState("选品到审批标准流程");
  const [graph, setGraph] = useState<WorkflowGraph>(() => defaultWorkflowGraph());
  const [newNodeKind, setNewNodeKind] = useState<NodeKind>("generate_draft");
  const [newNodeLabel, setNewNodeLabel] = useState("生成待审英文草稿");
  const [sim, setSim] = useState<{
    steps: {
      nodeId: string;
      kind: string;
      label: string;
      status: string;
      output: string;
      durationMs: number;
    }[];
    logs: string[];
  } | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const selectedWf = workflowsQuery.data?.find((w) => w.id === selectedId);
  const diffs =
    selectedWf && selectedWf.versions.length >= 2
      ? diffWorkflowGraphs(
          selectedWf.versions[1].graph,
          selectedWf.versions[0].graph,
        )
      : [];

  const stepStatusMap = new Map(
    (sim?.steps ?? []).map((s) => [s.nodeId, s.status]),
  );

  function addNode() {
    const nextNum = graph.nodes.length + 1;
    const id = "n" + Date.now().toString(36).slice(-4) + nextNum;
    const prev = graph.nodes[graph.nodes.length - 1];
    const x = prev ? Math.min(700, prev.x + 170) : 60;
    const y = prev ? (prev.y > 180 ? 80 : prev.y + 85) : 90;
    setGraph({
      nodes: [
        ...graph.nodes,
        { id, kind: newNodeKind, label: newNodeLabel.trim() || nodeKindLabels[newNodeKind], x, y, config: {} },
      ],
      edges: prev
        ? [...graph.edges, { id: "e_" + id, source: prev.id, target: id }]
        : graph.edges,
    });
  }

  function removeNode(id: string) {
    if (graph.nodes.length <= 1) return;
    setGraph({
      nodes: graph.nodes.filter((n) => n.id !== id),
      edges: graph.edges.filter((e) => e.source !== id && e.target !== id),
    });
  }

  return (
    <main>
      <div className="between gap-3 flex-wrap">
        <h1>工作流编排</h1>
        <div className="toolbar">
          <span className="badge">{shopName} · DAG 校验</span>
          <button
            className="btn"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setErr("");
              try {
                const res = await api<NonNullable<typeof sim>>(
                  path + "/workflows/simulate",
                  { graph },
                );
                setSim(res);
                setMsg("模拟执行完成（0 外部写入）");
              } catch (e) {
                setErr((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Play size={14} />
            模拟运行
          </button>
          {canEdit && (
            <button
              className="btn primary"
              disabled={busy || !name.trim()}
              onClick={async () => {
                setBusy(true);
                setErr("");
                try {
                  const res = await api<{
                    workflowId: string;
                    version: { revision: number };
                  }>(path + "/workflows", {
                    workflowId: selectedId || undefined,
                    name,
                    graph,
                  });
                  setSelectedId(res.workflowId);
                  setMsg(`已保存新版本 v${res.version.revision}`);
                  await workflowsQuery.refetch();
                } catch (e) {
                  setErr((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Save size={14} />
              保存不可变版本
            </button>
          )}
        </div>
      </div>
      <p className="sub">
        服务端强制校验节点白名单与有向无环图（DAG），保存生成只读版本；模拟运行严禁实际发布、采购或发货。
      </p>
      {err && <div className="notice amber">{err}</div>}
      {msg && <div className="notice good">{msg}</div>}

      <div className="grid lg:grid-cols-[240px_minmax(0,1fr)] gap-4">
        <article>
          <h2 className="mb-3">已保存流程</h2>
          <div className="grid gap-1.5">
            <button
              className="btn justify-start"
              onClick={() => {
                setSelectedId("");
                setName("选品到审批标准流程");
                setGraph(defaultWorkflowGraph());
                setSim(null);
              }}
            >
              <Plus size={14} />
              默认模板流程
            </button>
            {workflowsQuery.data?.map((w) => (
              <button
                key={w.id}
                className="btn justify-between"
                style={
                  w.id === selectedId
                    ? { background: "var(--tint)", color: "var(--accent)" }
                    : undefined
                }
                onClick={() => {
                  setSelectedId(w.id);
                  setName(w.name);
                  if (w.versions[0]?.graph) setGraph(w.versions[0].graph);
                  setSim(null);
                }}
              >
                <span className="truncate">{w.name}</span>
                <small>v{w.versions[0]?.revision ?? 1}</small>
              </button>
            ))}
          </div>

          {canEdit && (
            <div className="mt-5 pt-4 border-t fields">
              <label>
                流程名称
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                追加节点类型
                <Picker
                  label="节点类型"
                  value={newNodeKind}
                  onChange={(v) => {
                    const k = v as NodeKind;
                    setNewNodeKind(k);
                    setNewNodeLabel(nodeKindLabels[k]);
                  }}
                  items={Object.entries(nodeKindLabels)}
                />
              </label>
              <label>
                节点名称
                <input
                  value={newNodeLabel}
                  onChange={(e) => setNewNodeLabel(e.target.value)}
                />
              </label>
              <button className="btn" onClick={addNode}>
                <Plus size={14} />
                添加节点并连线
              </button>
            </div>
          )}
        </article>

        <div className="grid gap-4 content-start">
          <article>
            <div className="between mb-3">
              <h2>可视化流程画布（{graph.nodes.length} 节点 · {graph.edges.length} 连线）</h2>
              <small>按拓扑顺序执行</small>
            </div>
            <div
              className="relative overflow-auto rounded-2xl border"
              style={{ height: 340, background: "var(--soft)" }}
            >
              <svg
                width="860"
                height="330"
                className="absolute inset-0 pointer-events-none"
              >
                {graph.edges.map((e) => {
                  const s = graph.nodes.find((n) => n.id === e.source);
                  const t = graph.nodes.find((n) => n.id === e.target);
                  if (!s || !t) return null;
                  const x1 = s.x + 152;
                  const y1 = s.y + 34;
                  const x2 = t.x;
                  const y2 = t.y + 34;
                  const mx = (x1 + x2) / 2;
                  return (
                    <path
                      key={e.id}
                      d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke="var(--accent)"
                      strokeOpacity="0.65"
                      strokeWidth="2"
                    />
                  );
                })}
              </svg>
              {graph.nodes.map((n) => {
                const st = stepStatusMap.get(n.id);
                return (
                  <div
                    key={n.id}
                    className="absolute rounded-2xl border p-2.5 shadow-sm"
                    style={{
                      left: n.x,
                      top: n.y,
                      width: 156,
                      background: "var(--menu)",
                      borderColor:
                        st === "PAUSED_FOR_APPROVAL"
                          ? "var(--warn)"
                          : st === "OK"
                            ? "var(--good)"
                            : "var(--edge)",
                    }}
                  >
                    <div className="between gap-1">
                      <small className="text-[11px]">{nodeKindLabels[n.kind]}</small>
                      {canEdit && graph.nodes.length > 1 && (
                        <button
                          aria-label="移除节点"
                          className="opacity-60 hover:opacity-100"
                          onClick={() => removeNode(n.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                    <b className="block text-xs mt-1 truncate">{n.label}</b>
                    {st && (
                      <small className={st === "OK" ? "good" : "amber"}>
                        {st === "OK" ? "模拟通过" : "等待审批"}
                      </small>
                    )}
                  </div>
                );
              })}
            </div>
          </article>

          {selectedWf && selectedWf.versions.length >= 2 && (
            <article>
              <div className="between mb-2">
                <h2 className="flex items-center gap-2">
                  <GitCompare size={15} />
                  版本差异对比（v{selectedWf.versions[1].revision} → v
                  {selectedWf.versions[0].revision}）
                </h2>
                <small>共 {diffs.length} 处变更</small>
              </div>
              {diffs.length ? (
                <div className="grid gap-1.5 text-xs">
                  {diffs.map((d, i) => (
                    <div
                      key={i}
                      className="between px-3 py-2 rounded-xl"
                      style={{ background: "var(--soft)" }}
                    >
                      <span>
                        <b
                          className={
                            d.kind === "added"
                              ? "good"
                              : d.kind === "removed"
                                ? "amber"
                                : ""
                          }
                        >
                          {d.kind === "added" ? "+" : d.kind === "removed" ? "-" : "~"}{" "}
                          {d.target}
                        </b>
                      </span>
                      <span>{d.detail}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <small>两个版本结构一致。</small>
              )}
            </article>
          )}

          {sim && (
            <article>
              <div className="between mb-2">
                <h2 className="flex items-center gap-2">
                  <Terminal size={15} />
                  只读脱敏日志回显（禁用命令输入）
                </h2>
                <small>{sim.steps.length} 步</small>
              </div>
              <pre
                className="p-3.5 rounded-2xl text-xs font-mono overflow-x-auto leading-6"
                style={{ background: "var(--app)", border: "1px solid var(--line)" }}
              >
                {sim.logs.join("\n")}
              </pre>
            </article>
          )}
        </div>
      </div>
    </main>
  );
}
