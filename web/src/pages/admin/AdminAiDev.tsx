import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowRight, Ban, CheckCircle2, CircleDashed, Clock3, Code2, Cpu, FileText,
  FolderGit2, Info, ListChecks, Play, RefreshCw, Rocket, RotateCcw, ShieldCheck, Sparkles,
  Wand2, XCircle,
} from 'lucide-react';
import { ApiError, adminToken, api } from '../../lib/api';
import { usePolling } from '../../lib/hooks';
import { fmtDateTime } from '../../lib/format';
import { toast } from '../../lib/toast';
import AdminPageHeader from '../../components/AdminPageHeader';
import { EmptyState, ErrorBlock, LoadingBlock, Modal, Spinner } from '../../components/ui';

/* --------------------------------------------------------------------------
 * 后端契约（详见 server/src/routes/ai-dev.js）
 * GET  /api/admin/ai-dev/status           → { configured, model, targetRoot, tasks }
 * GET  /api/admin/ai-dev/tasks            → { tasks }
 * POST /api/admin/ai-dev/tasks            → { task }
 * POST /api/admin/ai-dev/tasks/:id/approve-plan / cancel(/reject) / publish / rollback → { task }
 * -------------------------------------------------------------------------- */

type TaskTone = 'pending' | 'info' | 'ok' | 'error' | 'muted';
type ActionKind = 'approve' | 'cancel' | 'publish' | 'rollback';

interface AiDevTask {
  id: string | number;
  requirement?: string | null;
  title?: string | null;
  status: string;
  plan?: unknown;
  summary?: string | null;
  changedFiles?: unknown;
  changed_files?: unknown;
  diff?: string | null;
  validation?: unknown;
  error?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  publishedAt?: string | null;
  rolledBackAt?: string | null;
  canApprove?: boolean;
  canPublish?: boolean;
  canRollback?: boolean;
}

interface AiDevStatusPayload {
  configured?: boolean;
  model?: string;
  targetRoot?: string;
  tasks?: AiDevTask[];
}

interface StatusMeta { label: string; tone: TaskTone; hint: string }

const STATUS_META: Record<string, StatusMeta> = {
  awaiting_plan_approval: { label: '待确认计划', tone: 'pending', hint: '确认计划后才会开始实施' },
  implementing: { label: '实施中', tone: 'info', hint: 'AI 正在隔离副本中改代码' },
  validating: { label: '验证中', tone: 'info', hint: '正在隔离副本中运行测试与构建' },
  ready_for_review: { label: '待确认发布', tone: 'ok', hint: '改动已通过验证，等待你确认发布' },
  published: { label: '已发布', tone: 'ok', hint: '改动已写入项目源码，可回滚' },
  rolled_back: { label: '已回滚', tone: 'muted', hint: '已恢复到发布前版本' },
  failed: { label: '失败', tone: 'error', hint: '实施或验证未通过，线上代码未被改动' },
  cancelled: { label: '已取消', tone: 'muted', hint: '任务已取消，不会发布' },
};

function statusMeta(status?: string | null): StatusMeta {
  const key = String(status || '');
  return STATUS_META[key] || { label: key || '未知状态', tone: 'muted', hint: '' };
}

const MAX_REQUIREMENT = 4000;

/* --------------------------------------------------------------------------
 * 错误/数据兼容小工具
 * -------------------------------------------------------------------------- */

/** 从接口错误中提取可读信息：{error,code} → Error.message → fallback。 */
function errorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; data?: unknown };
    const data = record.data && typeof record.data === 'object' ? record.data as { error?: unknown; message?: unknown } : null;
    const detail = data && typeof data.error === 'string' ? data.error.trim() : '';
    if (detail) return detail;
    const dataMessage = data && typeof data.message === 'string' ? data.message.trim() : '';
    if (dataMessage) return dataMessage;
    const message = typeof record.message === 'string' ? record.message.trim() : '';
    if (message) return message;
  }
  if (typeof error === 'string' && error.trim()) return error.trim();
  return fallback;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** 后端有时会把 JSON 字段作为字符串返回；是合法 JSON 才解析，否则原样返回。 */
function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text) return null;
  if (!text.startsWith('{') && !text.startsWith('[') && !text.startsWith('"')) return value;
  try { return JSON.parse(text); } catch { return value; }
}

function safeStringify(value: unknown): string {
  try { return JSON.stringify(value, null, 2) ?? ''; } catch { return String(value); }
}

function scalarText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function pickText(...values: unknown[]): string {
  for (const value of values) {
    const text = scalarText(value);
    if (text) return text;
  }
  return '';
}

function pickFrom(obj: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return undefined;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function formatDuration(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes} 分 ${seconds} 秒`;
}

function taskCreatedAt(task: AiDevTask): string | null {
  return task.createdAt || task.created_at || null;
}

function taskUpdatedAt(task: AiDevTask): string | null {
  return task.updatedAt || task.updated_at || null;
}

function taskLabel(task: AiDevTask | null | undefined): string {
  if (!task) return '';
  const title = (task.title || '').trim();
  if (title) return title;
  const requirement = (task.requirement || '').trim();
  if (requirement) return requirement.length > 42 ? `${requirement.slice(0, 42)}…` : requirement;
  return `任务 #${task.id}`;
}

function hasPlanContent(plan: unknown): boolean {
  if (plan === null || plan === undefined) return false;
  if (typeof plan === 'string') return plan.trim().length > 0;
  if (typeof plan === 'object') return Object.keys(plan as object).length > 0;
  return true;
}

/* --------------------------------------------------------------------------
 * 计划（plan）解析：兼容对象 / JSON 字符串 / 纯文本
 * -------------------------------------------------------------------------- */

function planItemText(item: unknown): string {
  const text = scalarText(item);
  if (text) return text;
  const obj = asRecord(item);
  if (!obj) return item === null || item === undefined ? '' : safeStringify(item);
  const head = pickText(obj.title, obj.step, obj.name, obj.label, obj.action, obj.path, obj.file);
  const body = pickText(obj.description, obj.detail, obj.details, obj.summary, obj.reason, obj.change, obj.content, obj.acceptance);
  if (head && body && head !== body) return `${head} — ${body}`;
  if (head) return head;
  if (body) return body;
  return safeStringify(obj);
}

function planText(value: unknown): string {
  const parsed = parseMaybeJson(value);
  const text = scalarText(parsed);
  if (text) return text;
  if (Array.isArray(parsed)) return parsed.map(planItemText).filter(Boolean).join('\n');
  const obj = asRecord(parsed);
  if (obj) return Object.entries(obj).map(([key, item]) => `${key}: ${typeof item === 'string' ? item : safeStringify(item)}`).join('\n');
  return '';
}

function planList(value: unknown): string[] {
  const parsed = parseMaybeJson(value);
  if (Array.isArray(parsed)) return parsed.map(planItemText).map((item) => item.trim()).filter(Boolean);
  if (typeof parsed === 'string') {
    return parsed.split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*•]|\d+[.、)])\s*/, '').trim()).filter(Boolean);
  }
  if (parsed === null || parsed === undefined) return [];
  return [planItemText(parsed)].filter(Boolean);
}

function PlanView({ plan }: { plan: unknown }) {
  const raw = parseMaybeJson(plan);
  const obj = asRecord(raw);
  if (!obj) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text) return <pre className="ai-dev-pre ai-dev-pre--plan">{text}</pre>;
    return <p className="muted-text">暂未获取到改动计划内容，请刷新任务后重试。</p>;
  }
  const understanding = planText(obj.understanding ?? obj.understand ?? obj.summary);
  const steps = planList(obj.steps ?? obj.step);
  const files = planList(obj.files ?? obj.file ?? obj.touchedFiles);
  const acceptance = planList(obj.acceptance ?? obj.acceptanceCriteria ?? obj.verify ?? obj.tests);
  const risks = planList(obj.risks ?? obj.risk);
  const hasKnown = Boolean(understanding) || steps.length > 0 || files.length > 0 || acceptance.length > 0 || risks.length > 0;
  if (!hasKnown) return <pre className="ai-dev-pre ai-dev-pre--plan">{safeStringify(obj)}</pre>;
  return (
    <div className="ai-dev-plan">
      {understanding ? (
        <div className="ai-dev-plan__block">
          <h5><Info size={12} /> 需求理解</h5>
          <p>{understanding}</p>
        </div>
      ) : null}
      {steps.length ? (
        <div className="ai-dev-plan__block">
          <h5><ListChecks size={12} /> 实施步骤</h5>
          <ol>{steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
        </div>
      ) : null}
      {files.length ? (
        <div className="ai-dev-plan__block">
          <h5><Code2 size={12} /> 涉及文件</h5>
          <ul>{files.map((file, index) => <li key={index}><code>{file}</code></li>)}</ul>
        </div>
      ) : null}
      {acceptance.length || risks.length ? (
        <div className="ai-dev-plan__cols">
          {acceptance.length ? (
            <div className="ai-dev-plan__block ai-dev-plan__block--accept">
              <h5><CheckCircle2 size={12} /> 验收标准</h5>
              <ul>{acceptance.map((item, index) => <li key={index}>{item}</li>)}</ul>
            </div>
          ) : null}
          {risks.length ? (
            <div className="ai-dev-plan__block ai-dev-plan__block--risk">
              <h5><AlertTriangle size={12} /> 风险提示</h5>
              <ul>{risks.map((item, index) => <li key={index}>{item}</li>)}</ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------------------
 * 改动文件（changedFiles）
 * -------------------------------------------------------------------------- */

interface ChangedFileRow { path: string; additions: number | null; deletions: number | null; preview: string }

function normalizeChangedFiles(raw: unknown): ChangedFileRow[] {
  const parsed = parseMaybeJson(raw);
  if (!Array.isArray(parsed)) return [];
  const rows: ChangedFileRow[] = [];
  for (const item of parsed) {
    const text = scalarText(item);
    if (text) {
      rows.push({ path: text, additions: null, deletions: null, preview: '' });
      continue;
    }
    const obj = asRecord(item);
    if (!obj) continue;
    const path = pickText(obj.path, obj.file, obj.filename, obj.name) || safeStringify(obj);
    if (!path.trim()) continue;
    rows.push({
      path,
      additions: toNumber(obj.additions ?? obj.added ?? obj.add),
      deletions: toNumber(obj.deletions ?? obj.deleted ?? obj.del),
      preview: pickText(obj.preview, obj.patch, obj.diff),
    });
  }
  return rows;
}

function ChangedFilesBlock({ files }: { files: ChangedFileRow[] }) {
  if (!files.length) return null;
  const totalAdd = files.reduce((sum, file) => sum + (file.additions ?? 0), 0);
  const totalDel = files.reduce((sum, file) => sum + (file.deletions ?? 0), 0);
  const hasStats = files.some((file) => file.additions !== null || file.deletions !== null);
  return (
    <section className="ai-dev-section">
      <h4 className="ai-dev-section__title">
        <FileText size={15} /> 改动文件 <span className="ai-dev-count">{files.length} 个</span>
        {hasStats ? <span className="ai-dev-totalstat"><span className="add">+{totalAdd}</span><span className="del">-{totalDel}</span></span> : null}
      </h4>
      <div className="ai-dev-files">
        {files.map((file, index) => (
          <div className="ai-dev-file" key={`${file.path}-${index}`}>
            <div className="ai-dev-file__row">
              <span className="ai-dev-file__path">{file.path}</span>
              {file.additions !== null ? <span className="ai-dev-file__stat add">+{file.additions}</span> : null}
              {file.deletions !== null ? <span className="ai-dev-file__stat del">-{file.deletions}</span> : null}
            </div>
            {file.preview ? (
              <details className="ai-dev-file__preview">
                <summary>查看文件改动预览</summary>
                <pre className="ai-dev-pre ai-dev-pre--log">{file.preview}</pre>
              </details>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------------
 * 验证结果（validation）：同时兼容 steps / checks 两种结构
 * -------------------------------------------------------------------------- */

interface ValidationStepRow {
  key: string;
  label: string;
  command: string;
  exitCode: number | null;
  durationMs: number | null;
  summary: string;
  stdout: string;
  stderr: string;
  output: string;
  passed: boolean | null;
  timedOut: boolean;
  truncated: boolean;
}

interface ValidationView {
  passed: boolean | null;
  steps: ValidationStepRow[];
  /** 后端 validation.files 里的逐文件 +/− 与预览（Task.changedFiles 只有路径时用来补齐展示）。 */
  files: ChangedFileRow[];
  rawText: string;
  error: string;
  ranAt: string;
  driftFailed: boolean;
  driftChanged: string[];
}

function emptyValidation(): ValidationView {
  return { passed: null, steps: [], files: [], rawText: '', error: '', ranAt: '', driftFailed: false, driftChanged: [] };
}

function normalizeValidation(raw: unknown): ValidationView {
  const parsed = parseMaybeJson(raw);
  if (parsed === null || parsed === undefined) return emptyValidation();
  if (typeof parsed === 'boolean') return { ...emptyValidation(), passed: parsed };
  if (typeof parsed === 'string') return { ...emptyValidation(), rawText: parsed.trim() };

  const obj = asRecord(parsed);
  const rawSteps: unknown[] = Array.isArray(parsed)
    ? parsed
    : obj
      ? (Array.isArray(obj.steps) ? obj.steps : Array.isArray(obj.checks) ? obj.checks : [])
      : [];

  const steps: ValidationStepRow[] = rawSteps.map((item, index) => {
    const step = asRecord(item) || {};
    const exitCode = toNumber(pickFrom(step, ['exitCode', 'exit_code', 'code']));
    const explicitPassed = typeof step.passed === 'boolean'
      ? step.passed
      : typeof step.ok === 'boolean'
        ? step.ok
        : typeof step.success === 'boolean'
          ? step.success
          : null;
    const passed = explicitPassed ?? (exitCode === null ? null : exitCode === 0);
    const name = pickText(step.name, step.step, step.command, step.label) || `步骤 ${index + 1}`;
    const label = pickText(step.label) || name;
    const command = pickText(step.command);
    const timedOut = step.timedOut === true || step.timed_out === true;
    const summary = pickText(step.summary, step.message)
      || (passed === true ? '执行通过' : passed === false ? (timedOut ? '执行超时' : '执行失败') : '');
    return {
      key: `${index}-${name}`,
      label,
      command: command && command !== label ? command : '',
      exitCode,
      durationMs: toNumber(pickFrom(step, ['durationMs', 'duration_ms', 'duration'])),
      summary,
      stdout: typeof step.stdout === 'string' ? step.stdout : '',
      stderr: typeof step.stderr === 'string' ? step.stderr : '',
      output: typeof step.output === 'string' ? step.output : (typeof step.outputTail === 'string' ? step.outputTail : ''),
      passed,
      timedOut,
      truncated: step.truncated === true || step.truncatedOutput === true,
    };
  });

  let passed: boolean | null = null;
  if (obj) {
    if (typeof obj.passed === 'boolean') passed = obj.passed;
    else if (typeof obj.ok === 'boolean') passed = obj.ok;
    else if (typeof obj.success === 'boolean') passed = obj.success;
  }
  if (passed === null && steps.length) passed = steps.every((step) => step.passed !== false);

  const drift = obj ? asRecord(obj.drift) : null;
  const driftFailed = Boolean(drift && drift.ok === false);
  if (passed === null && driftFailed) passed = false;
  const driftChanged = drift ? planList(drift.changed ?? drift.files ?? drift.paths) : [];
  const errorRaw = obj ? obj.error : null;
  const error = typeof errorRaw === 'string' ? errorRaw.trim() : errorRaw ? safeStringify(errorRaw) : '';

  return {
    passed,
    steps,
    files: obj ? normalizeChangedFiles(obj.files) : [],
    rawText: '',
    error,
    ranAt: obj ? pickText(obj.ranAt, obj.ran_at) : '',
    driftFailed,
    driftChanged,
  };
}

function hasValidationContent(view: ValidationView): boolean {
  return view.steps.length > 0 || view.passed !== null || Boolean(view.rawText) || Boolean(view.error);
}

/**
 * 合并两份文件信息：Task.changedFiles 通常是路径字符串数组，而 +/- 统计与 preview 在
 * validation.files（部分实现也会直接塞进 changedFiles 的好对象数组）。按路径合并后展示。
 */
function mergeChangedFiles(task: AiDevTask, validation?: ValidationView): ChangedFileRow[] {
  const paths = normalizeChangedFiles(task.changedFiles ?? task.changed_files);
  const view = validation || normalizeValidation(task.validation);
  const stats = view.files;
  if (!stats.length) return paths;
  if (!paths.length) return stats;
  const byPath = new Map(stats.map((file) => [file.path, file]));
  const merged = paths.map((file) => {
    const stat = byPath.get(file.path);
    if (!stat) return file;
    return {
      ...file,
      additions: file.additions ?? stat.additions,
      deletions: file.deletions ?? stat.deletions,
      preview: file.preview || stat.preview,
    };
  });
  const known = new Set(paths.map((file) => file.path));
  for (const stat of stats) if (!known.has(stat.path)) merged.push(stat);
  return merged;
}

function ValidationBlock({ view }: { view: ValidationView }) {
  if (!hasValidationContent(view)) return null;
  return (
    <section className="ai-dev-section">
      <h4 className="ai-dev-section__title">
        <ShieldCheck size={15} /> 验证结果
        {view.ranAt ? <span className="ai-dev-count">运行于 {fmtDateTime(view.ranAt)}</span> : null}
      </h4>
      <div className={`ai-dev-validation ${view.passed === false ? 'is-fail' : view.passed === true ? 'is-ok' : ''}`}>
        <div className="ai-dev-validation__head">
          {view.passed === true ? <CheckCircle2 size={15} /> : view.passed === false ? <XCircle size={15} /> : <Info size={15} />}
          <strong>{view.passed === true ? '验证通过' : view.passed === false ? '验证未通过' : '验证结果'}</strong>
          {view.steps.length ? <span className="ai-dev-validation__meta">{view.steps.length} 个步骤</span> : null}
        </div>
        {view.rawText ? <pre className="ai-dev-pre ai-dev-pre--log">{view.rawText}</pre> : null}
        {view.error ? <p className="form-error" role="alert">{view.error}</p> : null}
        {view.driftFailed ? (
          <div className="ai-dev-note ai-dev-note--warn">
            <AlertTriangle size={15} />
            <div>
              <strong>线上文件在隔离验证期间发生了变化</strong>
              <p>
                验证用的隔离副本与当前项目源码不一致，发布前需要重新校验。
                {view.driftChanged.length ? ` 发生变化的文件：${view.driftChanged.join('、')}` : ''}
              </p>
            </div>
          </div>
        ) : null}
        {view.steps.map((step) => (
          <div className="ai-dev-step" key={step.key}>
            <div className="ai-dev-step__row">
              <span className={`ai-dev-step__icon ${step.passed === true ? 'is-ok' : step.passed === false ? 'is-fail' : ''}`} aria-hidden="true">
                {step.passed === true ? <CheckCircle2 size={15} /> : step.passed === false ? <XCircle size={15} /> : <CircleDashed size={15} />}
              </span>
              <div className="ai-dev-step__main">
                <div className="ai-dev-step__head">
                  <strong className="ai-dev-step__label">{step.label}</strong>
                  {step.command ? <code className="ai-dev-step__command">{step.command}</code> : null}
                  <span className="ai-dev-badge">exitCode {step.exitCode === null ? '—' : step.exitCode}</span>
                  <span className="ai-dev-badge">耗时 {formatDuration(step.durationMs)}</span>
                  {step.timedOut ? <span className="ai-dev-badge ai-dev-badge--warn">超时</span> : null}
                  {step.truncated ? <span className="ai-dev-badge">输出已截断</span> : null}
                </div>
                {step.summary ? <p className="ai-dev-step__summary">{step.summary}</p> : null}
                {step.output || step.stdout || step.stderr ? (
                  <div className="ai-dev-step__logs">
                    {/* 后端同时给出合并 output 与真实分流 stdout/stderr 时，优先展示分流，避免重复。 */}
                    {!step.stdout && !step.stderr && step.output ? (
                      <details>
                        <summary>查看命令输出（{step.output.split('\n').length} 行）</summary>
                        <pre className="ai-dev-pre ai-dev-pre--log">{step.output}</pre>
                      </details>
                    ) : null}
                    {step.stdout ? (
                      <details>
                        <summary>查看 stdout（{step.stdout.split('\n').length} 行）</summary>
                        <pre className="ai-dev-pre ai-dev-pre--log">{step.stdout}</pre>
                      </details>
                    ) : null}
                    {step.stderr ? (
                      <details>
                        <summary>查看 stderr（{step.stderr.split('\n').length} 行）</summary>
                        <pre className="ai-dev-pre ai-dev-pre--log">{step.stderr}</pre>
                      </details>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------------
 * Diff 与综合证据
 * -------------------------------------------------------------------------- */

function DiffBlock({ diff }: { diff: string }) {
  if (!diff.trim()) return null;
  const lines = diff.split('\n').length;
  return (
    <section className="ai-dev-section">
      <h4 className="ai-dev-section__title">
        <Code2 size={15} /> 代码改动 Diff <span className="ai-dev-count">{lines} 行</span>
      </h4>
      <pre className="ai-dev-pre ai-dev-pre--diff">{diff}</pre>
    </section>
  );
}

function TaskEvidence({ task }: { task: AiDevTask }) {
  const validation = normalizeValidation(task.validation);
  const files = mergeChangedFiles(task, validation);
  const diff = typeof task.diff === 'string' ? task.diff : '';
  const hasEvidence = files.length > 0 || hasValidationContent(validation) || Boolean(diff.trim());
  if (!hasEvidence) return <p className="muted-text">暂无可展示的改动文件、验证结果或 Diff。</p>;
  return (
    <>
      {files.length ? <ChangedFilesBlock files={files} /> : null}
      {hasValidationContent(validation) ? <ValidationBlock view={validation} /> : null}
      {diff.trim() ? <DiffBlock diff={diff} /> : null}
    </>
  );
}

function StatusPill({ status }: { status: string }) {
  const meta = statusMeta(status);
  let icon: ReactNode = null;
  if (status === 'awaiting_plan_approval') icon = <FileText size={12} />;
  else if (status === 'implementing' || status === 'validating') icon = <Spinner size={12} />;
  else if (status === 'ready_for_review') icon = <ShieldCheck size={12} />;
  else if (status === 'published') icon = <CheckCircle2 size={12} />;
  else if (status === 'failed') icon = <XCircle size={12} />;
  else if (status === 'rolled_back') icon = <RotateCcw size={12} />;
  else if (status === 'cancelled') icon = <Ban size={12} />;
  return <span className={`ai-dev-pill ai-dev-pill--${meta.tone}`}>{icon}{meta.label}</span>;
}

/* --------------------------------------------------------------------------
 * 页面
 * -------------------------------------------------------------------------- */

export default function AdminAiDev() {
  const [status, setStatus] = useState<AiDevStatusPayload | null>(null);
  const [tasks, setTasks] = useState<AiDevTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [requirement, setRequirement] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const [busy, setBusy] = useState<{ id: string; kind: ActionKind } | null>(null);
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});

  const [confirmState, setConfirmState] = useState<{ kind: 'publish' | 'rollback'; taskId: string } | null>(null);
  const [confirmError, setConfirmError] = useState('');

  const requestSeq = useRef(0);
  const mountedRef = useRef(true);
  const actionLock = useRef(false);
  const createLock = useRef(false);

  const configured = Boolean(status?.configured);

  const load = useCallback(async (silent = false) => {
    const seq = ++requestSeq.current;
    if (!silent) setRefreshing(true);
    try {
      const res = await api<AiDevStatusPayload>('/admin/ai-dev/status', { token: adminToken() });
      let list: AiDevTask[] | null = Array.isArray(res?.tasks) ? res.tasks : null;
      // 兜底：如果 status 未携带任务列表，再单独拉取 /tasks。
      if (!list) {
        const fallback = await api<{ tasks?: AiDevTask[] }>('/admin/ai-dev/tasks', { token: adminToken() });
        list = Array.isArray(fallback?.tasks) ? fallback.tasks : [];
      }
      if (seq !== requestSeq.current || !mountedRef.current) return;
      setStatus(res && typeof res === 'object' ? res : { configured: false });
      setTasks(list);
      setLoadError('');
    } catch (error) {
      if (seq !== requestSeq.current || !mountedRef.current) return;
      setLoadError(errorMessage(error, '加载 AI 定制开发任务失败，请稍后重试'));
    } finally {
      if (seq === requestSeq.current && mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void load(false);
    return () => { mountedRef.current = false; };
  }, [load]);

  // 从「系统设置」配置完 AI 回到本页时自动同步一次状态（不是输入触发，也不会高频请求）。
  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === 'visible') void load(true); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [load]);

  const upsertTask = useCallback((nextTask: AiDevTask | null | undefined) => {
    if (!nextTask || nextTask.id === undefined || nextTask.id === null) return;
    setTasks((prev) => {
      const key = String(nextTask.id);
      if (!prev.some((item) => String(item.id) === key)) return [nextTask, ...prev];
      return prev.map((item) => (String(item.id) === key ? { ...item, ...nextTask } : item));
    });
  }, []);

  const clearTaskError = useCallback((id: string) => {
    setActionErrors((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const setTaskError = useCallback((id: string, message: string) => {
    setActionErrors((prev) => ({ ...prev, [id]: message }));
  }, []);

  const orderedTasks = useMemo(() => {
    const time = (value?: string | null) => {
      const parsed = value ? new Date(value).getTime() : NaN;
      return Number.isFinite(parsed) ? parsed : 0;
    };
    return [...tasks].sort((a, b) => time(taskCreatedAt(b)) - time(taskCreatedAt(a)));
  }, [tasks]);

  const hasActiveTask = tasks.some((task) => task.status === 'implementing' || task.status === 'validating');
  // approve-plan 是同步长请求：等待响应期间也保持轮询，展示 implementing → validating 的进度。
  const polling = hasActiveTask || (busy !== null && busy.kind === 'approve');
  usePolling(() => { void load(true); }, 2800, polling);

  const createTask = async () => {
    if (createLock.current || creating) return;
    setCreateError('');
    const text = requirement.trim();
    if (!configured) {
      setCreateError('尚未配置 AI 模型，请先到「系统设置 → AI 与比价」完成配置。');
      return;
    }
    if (!text) {
      setCreateError('请先填写定制需求，说明要改什么、期望达到什么效果。');
      return;
    }
    createLock.current = true;
    setCreating(true);
    try {
      const res = await api<{ task: AiDevTask }>('/admin/ai-dev/tasks', {
        method: 'POST', token: adminToken(), body: { requirement: text },
      });
      upsertTask(res?.task);
      setRequirement('');
      toast('改动计划已生成，请确认后再开始实施', 'success');
      await load(true);
    } catch (error) {
      if (error instanceof ApiError && error.data?.code === 'AI_NOT_CONFIGURED') {
        setCreateError(errorMessage(error, '尚未配置 AI 模型，请先到「系统设置 → AI 与比价」完成配置。'));
        void load(true);
      } else {
        setCreateError(errorMessage(error, '生成改动计划失败，请稍后重试'));
      }
    } finally {
      createLock.current = false;
      setCreating(false);
    }
  };

  const approveTask = async (task: AiDevTask) => {
    if (actionLock.current) return;
    const id = String(task.id);
    actionLock.current = true;
    clearTaskError(id);
    setBusy({ id, kind: 'approve' });
    try {
      const res = await api<{ task: AiDevTask }>(`/admin/ai-dev/tasks/${encodeURIComponent(id)}/approve-plan`, {
        method: 'POST', token: adminToken(), body: {},
      });
      if (res?.task) upsertTask(res.task);
      const nextStatus = res?.task?.status;
      if (nextStatus === 'failed') toast('实施或验证失败，请查看任务详情与验证输出', 'error');
      else if (nextStatus === 'ready_for_review') toast('实施与验证已完成，请确认是否发布', 'success');
      else toast('已确认计划，AI 正在隔离副本中改代码并验证', 'success');
      await load(true);
    } catch (error) {
      const message = errorMessage(error, '确认计划请求未完成，请刷新任务查看最新状态');
      setTaskError(id, message);
      toast(message, 'error');
      await load(true);
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  };

  const cancelTask = async (task: AiDevTask) => {
    if (actionLock.current) return;
    const id = String(task.id);
    actionLock.current = true;
    clearTaskError(id);
    setBusy({ id, kind: 'cancel' });
    try {
      let res: { task: AiDevTask };
      try {
        res = await api<{ task: AiDevTask }>(`/admin/ai-dev/tasks/${encodeURIComponent(id)}/cancel`, {
          method: 'POST', token: adminToken(), body: {},
        });
      } catch (error) {
        // 兼容只挂载了 /reject 的旧实现。
        if (error instanceof ApiError && (error.status === 404 || error.status === 405)) {
          res = await api<{ task: AiDevTask }>(`/admin/ai-dev/tasks/${encodeURIComponent(id)}/reject`, {
            method: 'POST', token: adminToken(), body: {},
          });
        } else {
          throw error;
        }
      }
      if (res?.task) upsertTask(res.task);
      toast('任务已取消，不会发布任何改动', 'success');
      await load(true);
    } catch (error) {
      const message = errorMessage(error, '取消任务失败，请稍后重试');
      setTaskError(id, message);
      toast(message, 'error');
      await load(true);
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  };

  const openConfirm = (kind: 'publish' | 'rollback', task: AiDevTask) => {
    if (actionLock.current) return;
    setConfirmError('');
    setConfirmState({ kind, taskId: String(task.id) });
  };

  const confirmBusy = Boolean(confirmState && busy && busy.id === confirmState.taskId && (busy.kind === 'publish' || busy.kind === 'rollback'));

  const closeConfirm = () => {
    if (confirmBusy) return;
    setConfirmState(null);
    setConfirmError('');
  };

  const confirmTask = confirmState ? tasks.find((task) => String(task.id) === confirmState.taskId) || null : null;
  const confirmValidation = confirmTask ? normalizeValidation(confirmTask.validation) : null;
  const confirmFiles = confirmTask ? mergeChangedFiles(confirmTask, confirmValidation || undefined) : [];

  useEffect(() => {
    if (confirmState && !tasks.some((task) => String(task.id) === confirmState.taskId)) {
      setConfirmState(null);
      setConfirmError('');
    }
  }, [tasks, confirmState]);

  const submitConfirm = async () => {
    if (!confirmState || actionLock.current) return;
    const { kind, taskId } = confirmState;
    actionLock.current = true;
    clearTaskError(taskId);
    setConfirmError('');
    setBusy({ id: taskId, kind });
    try {
      const res = await api<{ task: AiDevTask }>(`/admin/ai-dev/tasks/${encodeURIComponent(taskId)}/${kind}`, {
        method: 'POST', token: adminToken(), body: { confirm: true },
      });
      if (res?.task) upsertTask(res.task);
      setConfirmState(null);
      toast(kind === 'publish' ? '发布成功，改动已写入项目源码' : '已回滚到发布前版本', 'success');
      await load(true);
    } catch (error) {
      const message = errorMessage(error, kind === 'publish' ? '发布失败，请稍后重试' : '回滚失败，请稍后重试');
      setConfirmError(message);
      setTaskError(taskId, message);
      await load(true);
    } finally {
      actionLock.current = false;
      setBusy(null);
    }
  };

  return (
    <div className="admin-page ai-dev-page">
      <style>{AI_DEV_STYLES}</style>
      <AdminPageHeader
        kicker="AI CUSTOM DEV"
        title="AI 定制开发"
        subtitle="用自然语言描述定制需求：AI 先生成改动计划，经你确认后在隔离副本中改代码、运行测试与构建；验证通过后再确认发布，发布后仍可一键回滚。"
      >
        {status ? (
          <span className={`admin-chip ${configured ? 'admin-chip--green' : 'admin-chip--warm'}`}>
            {configured ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
            {configured ? 'AI 模型已配置' : 'AI 模型未配置'}
          </span>
        ) : null}
        <button type="button" className="btn btn-ghost" onClick={() => { void load(false); }} disabled={refreshing || loading}>
          {refreshing ? <Spinner size={15} /> : <RefreshCw size={15} />} 刷新任务
        </button>
      </AdminPageHeader>

      {loading && !status ? (
        <LoadingBlock label="正在读取 AI 定制开发状态与任务…" minHeight={320} />
      ) : loadError && !status ? (
        <ErrorBlock message={loadError} onRetry={() => { void load(false); }} minHeight={280} />
      ) : (
        <>
          {configured ? (
            <div className="ai-dev-status ai-dev-status--ok" role="status">
              <span className="ai-dev-status__icon"><ShieldCheck size={20} /></span>
              <div className="ai-dev-status__body">
                <strong>AI 模型已配置，可以生成改动计划</strong>
                <p>生成计划只读取你的需求，不会修改任何代码。只有你确认计划后，AI 才会在隔离副本中实施并验证；发布前还会再次征得你的确认。</p>
                <div className="ai-dev-status__meta">
                  <span className="ai-dev-status__tag"><Cpu size={12} /> 模型 <code>{status?.model || '未返回模型名'}</code></span>
                  <span className="ai-dev-status__tag"><FolderGit2 size={12} /> 发布目标 <code>{status?.targetRoot || '当前项目根目录'}</code></span>
                </div>
              </div>
            </div>
          ) : (
            <div className="ai-dev-status ai-dev-status--warn" role="status">
              <span className="ai-dev-status__icon"><AlertTriangle size={20} /></span>
              <div className="ai-dev-status__body">
                <strong>尚未配置 AI 模型，暂时无法生成改动计划</strong>
                <p>请先到「系统设置 → AI 与比价」填写 OpenAI 兼容的 API Key、Base URL 与模型名称；保存后回到本页刷新即可开始使用。</p>
              </div>
              <Link to="/admin/settings?group=ai" className="btn btn-primary btn-sm ai-dev-status__link">
                前往系统设置 <ArrowRight size={14} />
              </Link>
            </div>
          )}
          {loadError && status ? <p className="form-error" role="alert">刷新任务失败：{loadError}</p> : null}

          <section className="panel ai-dev-create" aria-labelledby="ai-dev-create-title">
            <div className="panel-head">
              <div>
                <p className="panel-kicker">STEP 01</p>
                <h2 id="ai-dev-create-title"><Sparkles size={18} /> 描述你的定制需求</h2>
              </div>
            </div>
            <div className="ai-dev-flow" aria-hidden="true">
              <span className="is-active"><i>1</i>描述需求</span>
              <ArrowRight size={13} />
              <span><i>2</i>确认改动计划</span>
              <ArrowRight size={13} />
              <span><i>3</i>隔离副本实施与验证</span>
              <ArrowRight size={13} />
              <span><i>4</i>确认发布 / 回滚</span>
            </div>
            <label className="field field--full">
              <span>定制需求 <em>写清页面、功能、范围与期望的验收标准，越具体越好</em></span>
              <textarea
                rows={4}
                maxLength={MAX_REQUIREMENT}
                value={requirement}
                onChange={(event) => setRequirement(event.target.value)}
                disabled={!configured || creating}
                aria-label="定制需求描述"
                placeholder={configured
                  ? '例如：在商城的「我的」页面增加一个邀请好友入口，展示专属邀请码，并在后台补充对应的配置说明与验收步骤…'
                  : '请先到「系统设置 → AI 与比价」配置 AI 模型，保存后回到本页刷新即可填写需求。'}
              />
            </label>
            <div className="ai-dev-create__foot">
              <div className="ai-dev-create__left">
                {!configured ? (
                  <span className="ai-dev-create__hint"><AlertTriangle size={13} /> 请先在「系统设置 → AI 与比价」配置 AI 模型</span>
                ) : (
                  <span className="ai-dev-create__hint"><Info size={13} /> 生成计划不会修改代码；确认计划后才会在隔离副本中实施并验证。</span>
                )}
                <span className="ai-dev-count">{requirement.length}/{MAX_REQUIREMENT}</span>
              </div>
              <div className="ai-dev-create__buttons">
                {requirement && configured && !creating ? (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRequirement('')}>清空</button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => { void createTask(); }}
                  disabled={creating || !configured || !requirement.trim()}
                >
                  {creating ? <><Spinner light size={16} /> 正在生成改动计划…</> : <><Sparkles size={16} /> 生成改动计划</>}
                </button>
              </div>
            </div>
            {createError ? <p className="form-error" role="alert">{createError}</p> : null}
          </section>

          <div className="ai-dev-list-head">
            <div>
              <p className="panel-kicker">TASK LIST</p>
              <h2>定制任务 <small>{orderedTasks.length} 个</small></h2>
            </div>
            {polling ? (
              <span className="ai-dev-live" role="status"><Spinner size={13} /> 任务进行中，自动刷新进度…</span>
            ) : (
              <span className="ai-dev-list-head__hint">操作完成后会自动刷新任务状态</span>
            )}
          </div>

          {orderedTasks.length === 0 ? (
            <div className="panel">
              <EmptyState
                icon={<Wand2 size={26} />}
                title="还没有定制任务"
                description="在上方描述你的定制需求，AI 会先生成改动计划，经你确认后才在隔离副本中改代码、运行测试与构建，全程不会直接改动线上代码。"
              />
            </div>
          ) : (
            <div className="ai-dev-tasks">
              {orderedTasks.map((task) => {
                const id = String(task.id);
                const meta = statusMeta(task.status);
                const createdAt = taskCreatedAt(task);
                const updatedAt = taskUpdatedAt(task);
                const busyKind = busy && busy.id === id ? busy.kind : null;
                const approveWorking = busyKind === 'approve' || task.status === 'implementing' || task.status === 'validating';
                const actionError = actionErrors[id];
                const title = (task.title || '').trim();
                const requirementText = (task.requirement || '').trim();
                const summary = (task.summary || '').trim();
                const planAvailable = hasPlanContent(task.plan);
                const validation = normalizeValidation(task.validation);
                const files = mergeChangedFiles(task, validation);
                const hasEvidence = files.length > 0 || hasValidationContent(validation) || Boolean((task.diff || '').trim());
                const validationPassed = validation.passed;
                const publishBlocked = task.canPublish === false || validationPassed === false;
                const rollbackBlocked = task.canRollback === false;
                const approveBlocked = task.canApprove === false;

                return (
                  <article
                    key={id}
                    className={`panel ai-dev-task ai-dev-task--${meta.tone}`}
                    aria-busy={approveWorking || undefined}
                    aria-label={`${meta.label} · ${taskLabel(task)}`}
                  >
                    <header className="ai-dev-task__head">
                      <div className="ai-dev-task__title">
                        <div className="ai-dev-task__badges">
                          <StatusPill status={task.status} />
                          <span className="ai-dev-task__id mono">#{id}</span>
                        </div>
                        {title ? <h3>{title}</h3> : null}
                        <div className="ai-dev-task__meta">
                          <span><Clock3 size={12} /> 创建于 {fmtDateTime(createdAt)}</span>
                          {updatedAt && updatedAt !== createdAt ? <span>更新于 {fmtDateTime(updatedAt)}</span> : null}
                          {meta.hint ? <span className="ai-dev-task__hint">{meta.hint}</span> : null}
                        </div>
                      </div>
                    </header>

                    <div className="ai-dev-req">
                      <span>需求描述</span>
                      <p>{requirementText || '（未填写需求描述）'}</p>
                    </div>

                    {summary ? <p className="ai-dev-summary">{summary}</p> : null}

                    {approveWorking ? (
                      <div className="ai-dev-working" role="status" aria-live="polite">
                        <Spinner size={18} />
                        <div>
                          <strong>正在隔离副本改代码/测试/构建…</strong>
                          <p>
                            {task.status === 'validating'
                              ? 'AI 已在隔离副本中完成改码，正在运行测试与构建；任务完成并验证通过后，你就可以确认发布。线上代码尚未改动。'
                              : 'AI 正在独立的沙箱副本中按计划实施改动并验证，不会动到当前线上代码。该过程可能需要几分钟，页面会自动刷新进度，请保持打开。'}
                          </p>
                        </div>
                      </div>
                    ) : null}

                    {task.status === 'awaiting_plan_approval' ? (
                      <>
                        <div className="ai-dev-section">
                          <h4 className="ai-dev-section__title">
                            <FileText size={15} /> 改动计划
                            <span className="ai-dev-count">确认后才会开始实施</span>
                          </h4>
                          <PlanView plan={task.plan} />
                        </div>
                        {actionError ? <p className="form-error" role="alert">{actionError}</p> : null}
                        <div className="ai-dev-actions">
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => { void approveTask(task); }}
                            disabled={Boolean(busy) || approveBlocked}
                          >
                            {approveWorking ? <Spinner light size={16} /> : <Play size={16} />}
                            {approveWorking ? '正在实施与验证…' : '确认计划，开始实施'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => { void cancelTask(task); }}
                            disabled={Boolean(busy)}
                          >
                            {busyKind === 'cancel' ? <Spinner size={15} /> : <Ban size={15} />}
                            {busyKind === 'cancel' ? '正在取消…' : '取消'}
                          </button>
                          <span className="ai-dev-actions__note">
                            确认后 AI 会在隔离副本中改代码，并运行 <code>npm test</code> 与 <code>npm run build</code>；不会直接改动线上代码。
                          </span>
                        </div>
                      </>
                    ) : null}

                    {task.status === 'ready_for_review' ? (
                      <>
                        <TaskEvidence task={task} />
                        {validationPassed === false ? (
                          <div className="ai-dev-note ai-dev-note--error" role="alert">
                            <XCircle size={16} />
                            <div>
                              <strong>验证未通过，当前不能发布</strong>
                              <p>请查看上方验证步骤的输出；可以取消本任务后重新生成计划并实施。</p>
                            </div>
                          </div>
                        ) : null}
                        {actionError ? <p className="form-error" role="alert">{actionError}</p> : null}
                        <div className="ai-dev-actions">
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => openConfirm('publish', task)}
                            disabled={Boolean(busy) || publishBlocked}
                          >
                            <Rocket size={16} /> 确认发布
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => { void cancelTask(task); }}
                            disabled={Boolean(busy)}
                          >
                            {busyKind === 'cancel' ? <Spinner size={15} /> : <Ban size={15} />}
                            {busyKind === 'cancel' ? '正在取消…' : '取消'}
                          </button>
                          <span className="ai-dev-actions__note">
                            确认发布会把这批改动写入项目源码；发布前会再次校验，发布后仍可回滚到发布前。
                          </span>
                        </div>
                      </>
                    ) : null}

                    {task.status === 'published' ? (
                      <>
                        <div className="ai-dev-note ai-dev-note--ok">
                          <CheckCircle2 size={16} />
                          <div>
                            <strong>改动已发布到项目源码{task.publishedAt ? `（${fmtDateTime(task.publishedAt)}）` : ''}</strong>
                            <p>发布前备份已保留，可以回滚到本次发布前的版本。如页面尚未生效，请按部署流程重启或重新构建对应服务。</p>
                          </div>
                        </div>
                        {hasEvidence ? (
                          <details className="ai-dev-details">
                            <summary><FileText size={13} /> 查看已发布的改动与验证详情</summary>
                            <div className="ai-dev-details__body"><TaskEvidence task={task} /></div>
                          </details>
                        ) : null}
                        {actionError ? <p className="form-error" role="alert">{actionError}</p> : null}
                        <div className="ai-dev-actions">
                          <button
                            type="button"
                            className="btn btn-ghost ai-dev-btn-danger"
                            onClick={() => openConfirm('rollback', task)}
                            disabled={Boolean(busy) || rollbackBlocked}
                          >
                            {busyKind === 'rollback' ? <Spinner size={15} /> : <RotateCcw size={15} />}
                            {busyKind === 'rollback' ? '正在回滚…' : '回滚到发布前'}
                          </button>
                          <span className="ai-dev-actions__note">
                            {rollbackBlocked
                              ? '只有最新一次已发布任务可以回滚；当前任务已不是最新发布，无法回滚。'
                              : '回滚会用发布前的文件备份恢复本次改动；只有最新一次已发布任务可以回滚。'}
                          </span>
                        </div>
                      </>
                    ) : null}

                    {task.status === 'failed' ? (
                      <>
                        <div className="ai-dev-note ai-dev-note--error" role="alert">
                          <XCircle size={16} />
                          <div>
                            <strong>任务未完成，线上代码未被改动</strong>
                            <p>{task.error?.trim() ? task.error : '实施或验证失败，接口未返回具体错误信息。请查看下方验证输出，或取消后重新生成计划。'}</p>
                          </div>
                        </div>
                        {hasEvidence ? (
                          <details className="ai-dev-details">
                            <summary><FileText size={13} /> 查看失败前的改动与验证输出</summary>
                            <div className="ai-dev-details__body"><TaskEvidence task={task} /></div>
                          </details>
                        ) : null}
                      </>
                    ) : null}

                    {task.status === 'cancelled' ? (
                      <div className="ai-dev-note ai-dev-note--muted">
                        <Ban size={16} />
                        <div>
                          <strong>任务已取消</strong>
                          <p>本任务已停止，不会实施或发布任何改动。</p>
                        </div>
                      </div>
                    ) : null}

                    {task.status === 'rolled_back' ? (
                      <div className="ai-dev-note ai-dev-note--muted">
                        <RotateCcw size={16} />
                        <div>
                          <strong>已回滚到发布前{task.rolledBackAt ? `（${fmtDateTime(task.rolledBackAt)}）` : ''}</strong>
                          <p>本次发布的改动已被撤销，相关文件已从发布前的备份恢复。</p>
                        </div>
                      </div>
                    ) : null}

                    {task.status !== 'awaiting_plan_approval' && planAvailable ? (
                      <details className="ai-dev-details">
                        <summary><FileText size={13} /> 查看改动计划</summary>
                        <div className="ai-dev-details__body"><PlanView plan={task.plan} /></div>
                      </details>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      <Modal
        open={Boolean(confirmState && confirmTask)}
        onClose={closeConfirm}
        title={confirmState?.kind === 'rollback' ? '确认回滚到发布前' : '确认发布改动'}
        size="md"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={closeConfirm} disabled={confirmBusy}>取消</button>
            <button
              type="button"
              className={`btn ${confirmState?.kind === 'rollback' ? 'btn-danger' : 'btn-primary'}`}
              onClick={() => { void submitConfirm(); }}
              disabled={confirmBusy}
            >
              {confirmBusy ? <Spinner light size={16} /> : confirmState?.kind === 'rollback' ? <RotateCcw size={15} /> : <Rocket size={15} />}
              {confirmState?.kind === 'rollback'
                ? (confirmBusy ? '正在回滚…' : '确认回滚')
                : (confirmBusy ? '正在发布…' : '确认发布')}
            </button>
          </>
        )}
      >
        {confirmTask && confirmState ? (
          confirmState.kind === 'publish' ? (
            <div className="ai-dev-confirm">
              <p>即将把任务「<strong>{taskLabel(confirmTask)}</strong>」的改动发布到当前项目源码：</p>
              <p className="ai-dev-confirm__path"><FolderGit2 size={14} /> <code>{status?.targetRoot || '当前项目根目录'}</code></p>
              <ul className="ai-dev-confirm__list">
                <li>改动文件：{confirmFiles.length} 个</li>
                <li>
                  验证结果：{confirmValidation?.passed === true
                    ? `通过（${confirmValidation.steps.length} 个步骤）`
                    : confirmValidation?.passed === false ? '未通过，服务端会拒绝发布' : '暂无结论（发布前由服务端再次校验）'}
                </li>
                <li>发布会写入项目源码；发布前会自动备份被修改的文件。</li>
              </ul>
              <div className="ai-dev-note ai-dev-note--warn">
                <AlertTriangle size={15} />
                <div>
                  <strong>请再次确认这是你要发布的改动</strong>
                  <p>发布后可在该任务卡片中点击「回滚到发布前」恢复。发布不会自动重启服务，如页面未生效请按部署流程重启或重新构建。</p>
                </div>
              </div>
              {confirmError ? <p className="form-error" role="alert">{confirmError}</p> : null}
            </div>
          ) : (
            <div className="ai-dev-confirm">
              <p>确定要把任务「<strong>{taskLabel(confirmTask)}</strong>」回滚到发布前的版本吗？</p>
              <ul className="ai-dev-confirm__list">
                <li>将用发布前的备份恢复本次发布修改过的文件。</li>
                <li>任务状态会变为「已回滚」，本次已发布的改动被撤销。</li>
                <li>只有最新一次已发布任务可以回滚；其它任务的改动不受影响。</li>
              </ul>
              <div className="ai-dev-note ai-dev-note--warn">
                <AlertTriangle size={15} />
                <div>
                  <strong>回滚会撤销本次已发布的改动</strong>
                  <p>该操作不可撤销；如果仍需要这项能力，请重新生成计划、实施并发布。</p>
                </div>
              </div>
              {confirmError ? <p className="form-error" role="alert">{confirmError}</p> : null}
            </div>
          )
        ) : null}
      </Modal>
    </div>
  );
}

/* --------------------------------------------------------------------------
 * 页面级样式（仅作用于 ai-dev-* 类名；不修改全局样式表，避免影响已有页面）
 * -------------------------------------------------------------------------- */
const AI_DEV_STYLES = `
.ai-dev-page .btn svg { flex-shrink: 0; }
.ai-dev-status { display: flex; align-items: flex-start; gap: 12px; flex-wrap: wrap; padding: 14px 16px; border: 1px solid; border-radius: 18px; margin-bottom: 15px; }
.ai-dev-status__icon { width: 40px; height: 40px; border-radius: 13px; display: grid; place-items: center; flex-shrink: 0; }
.ai-dev-status__body { flex: 1 1 300px; min-width: 0; }
.ai-dev-status__body strong { display: block; font-size: 13.5px; font-weight: 750; line-height: 1.5; margin-bottom: 3px; }
.ai-dev-status__body p { font-size: 11.5px; line-height: 1.75; }
.ai-dev-status--ok { background: linear-gradient(135deg, #ecfaf5, #f8fffc); border-color: #c8ecdf; }
.ai-dev-status--ok .ai-dev-status__icon { background: #fff; color: #178066; box-shadow: 0 5px 12px rgba(23, 128, 102, 0.12); }
.ai-dev-status--ok strong { color: #1a5d4b; }
.ai-dev-status--ok p { color: #5e8a7e; }
.ai-dev-status--warn { background: #fffaf0; border-color: #f2dfb8; }
.ai-dev-status--warn .ai-dev-status__icon { background: #fff; color: #b77a26; box-shadow: 0 5px 12px rgba(183, 122, 38, 0.12); }
.ai-dev-status--warn strong { color: #7c5516; }
.ai-dev-status--warn p { color: #8a6a38; }
.ai-dev-status__meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 9px; }
.ai-dev-status__tag { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; max-width: 100%; padding: 4px 8px; border-radius: 9px; background: rgba(255, 255, 255, 0.72); border: 1px solid rgba(23, 128, 102, 0.12); font-size: 10.5px; color: #3e6d61; line-height: 1.5; }
.ai-dev-status__tag code { font-family: var(--font-mono); font-size: 10.5px; color: #1a5d4b; overflow-wrap: anywhere; word-break: break-all; }
.ai-dev-status__link { flex-shrink: 0; align-self: center; }
.ai-dev-flow { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; font-size: 10.5px; color: var(--muted); font-weight: 600; }
.ai-dev-flow > span { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border-radius: 999px; background: #f8f5f0; white-space: nowrap; }
.ai-dev-flow > span i { font-style: normal; width: 16px; height: 16px; border-radius: 50%; background: #fff; display: grid; place-items: center; font-size: 9.5px; color: #a6988c; font-weight: 700; }
.ai-dev-flow > span.is-active { background: var(--coral-soft); color: var(--coral-deep); }
.ai-dev-flow > span.is-active i { background: var(--coral); color: #fff; }
.ai-dev-flow > svg { color: #cdbfae; flex-shrink: 0; }
.ai-dev-create { margin-bottom: 16px; }
.ai-dev-create textarea { min-height: 112px; }
.ai-dev-create__foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: 10px; }
.ai-dev-create__left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex: 1 1 240px; min-width: 0; }
.ai-dev-create__hint { display: inline-flex; align-items: flex-start; gap: 5px; font-size: 11px; line-height: 1.6; color: var(--muted); }
.ai-dev-create__hint svg { flex-shrink: 0; margin-top: 2px; }
.ai-dev-create__buttons { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; margin-left: auto; }
.ai-dev-count { font-size: 10.5px; color: var(--muted); font-weight: 500; white-space: nowrap; }
.ai-dev-list-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin: 20px 2px 12px; }
.ai-dev-list-head h2 { font-family: var(--font-display); font-size: 20px; font-weight: 700; color: var(--ink); line-height: 1.3; }
.ai-dev-list-head h2 small { font-family: var(--font-sans); font-size: 11px; font-weight: 600; color: var(--muted); margin-left: 4px; }
.ai-dev-list-head__hint { font-size: 10.5px; color: var(--muted); }
.ai-dev-live { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 650; color: #375fbd; background: #eaf1ff; border: 1px solid #d5e2fb; border-radius: 999px; padding: 4px 10px; }
.ai-dev-tasks { display: grid; gap: 14px; }
.ai-dev-task { padding: 18px 20px; overflow: hidden; min-width: 0; }
.ai-dev-task--pending { border-color: #f0e1c8; }
.ai-dev-task--ok { border-color: #d8eee7; }
.ai-dev-task--error { border-color: #f1d3d3; }
.ai-dev-task__title { min-width: 0; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
.ai-dev-task__badges { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ai-dev-task__id { font-size: 10.5px; color: var(--muted); background: #f8f5f0; border-radius: 6px; padding: 1px 5px; }
.ai-dev-task__title h3 { font-family: var(--font-display); font-size: 18px; font-weight: 700; color: var(--ink); line-height: 1.45; overflow-wrap: anywhere; }
.ai-dev-task__meta { display: flex; flex-wrap: wrap; gap: 2px 12px; font-size: 10.5px; color: var(--muted); line-height: 1.65; }
.ai-dev-task__meta > span { display: inline-flex; align-items: center; gap: 4px; overflow-wrap: anywhere; }
.ai-dev-task__hint { color: #9a8b7d; }
.ai-dev-pill { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 9px; border-radius: 999px; font-size: 11px; font-weight: 700; white-space: nowrap; }
.ai-dev-pill--pending { background: #fff4dd; color: #94601c; }
.ai-dev-pill--info { background: #eaf1ff; color: #375fbd; }
.ai-dev-pill--ok { background: #e7f8f2; color: #15765c; }
.ai-dev-pill--error { background: #fdecec; color: #b43333; }
.ai-dev-pill--muted { background: #f1eeea; color: #776f81; }
.ai-dev-req { margin-top: 11px; padding: 10px 12px; border-radius: 13px; background: #fbf7f2; border: 1px solid var(--line-soft); min-width: 0; }
.ai-dev-req > span { display: block; font-size: 9.5px; letter-spacing: 0.12em; font-weight: 750; color: #b3a391; margin-bottom: 3px; }
.ai-dev-req p { font-size: 12.5px; line-height: 1.75; color: var(--ink-2); white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.ai-dev-summary { margin-top: 11px; font-size: 12.5px; line-height: 1.75; color: var(--ink-soft); white-space: pre-wrap; overflow-wrap: anywhere; }
.ai-dev-working { display: flex; align-items: flex-start; gap: 10px; margin-top: 12px; padding: 11px 12px; border-radius: 13px; background: #eef4ff; border: 1px solid #d5e2fb; color: #375fbd; min-width: 0; }
.ai-dev-working > svg { flex-shrink: 0; margin-top: 2px; color: #3b7bff; }
.ai-dev-working > div { min-width: 0; }
.ai-dev-working strong { display: block; font-size: 12.5px; font-weight: 750; line-height: 1.6; }
.ai-dev-working p { margin-top: 2px; font-size: 11px; line-height: 1.7; color: #5b74a8; overflow-wrap: anywhere; }
.ai-dev-section { margin-top: 16px; min-width: 0; }
.ai-dev-section__title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; font-size: 12.5px; font-weight: 750; color: var(--ink); line-height: 1.5; }
.ai-dev-section__title > svg { color: var(--coral); flex-shrink: 0; }
.ai-dev-totalstat { display: inline-flex; gap: 4px; font-family: var(--font-mono); font-size: 10.5px; font-weight: 700; margin-left: 2px; }
.ai-dev-totalstat .add { color: #178066; }
.ai-dev-totalstat .del { color: #c4573e; }
.ai-dev-plan { display: grid; gap: 12px; padding: 13px; border: 1px solid var(--line-soft); border-radius: 15px; background: #fdfbf8; min-width: 0; }
.ai-dev-plan__cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.ai-dev-plan__block { min-width: 0; }
.ai-dev-plan__block h5 { display: flex; align-items: center; gap: 4px; margin-bottom: 5px; font-size: 10.5px; letter-spacing: 0.04em; font-weight: 750; color: #a9785a; }
.ai-dev-plan__block h5 svg { flex-shrink: 0; }
.ai-dev-plan__block p { font-size: 12px; line-height: 1.75; color: var(--ink-2); white-space: pre-wrap; overflow-wrap: anywhere; }
.ai-dev-plan__block ol { list-style: decimal; padding-left: 17px; display: grid; gap: 4px; }
.ai-dev-plan__block ul { list-style: disc; padding-left: 17px; display: grid; gap: 4px; }
.ai-dev-plan__block li { font-size: 12px; line-height: 1.7; color: var(--ink-2); overflow-wrap: anywhere; }
.ai-dev-plan__block li::marker { color: #c79b7c; }
.ai-dev-plan__block code { font-size: 11px; background: #f3eee8; padding: 1px 4px; border-radius: 4px; overflow-wrap: anywhere; word-break: break-all; }
.ai-dev-plan__block--risk h5 { color: #a7672a; }
.ai-dev-files { display: grid; gap: 7px; }
.ai-dev-file { border: 1px solid var(--line-soft); border-radius: 12px; background: #fff; padding: 8px 10px; min-width: 0; }
.ai-dev-file__row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.ai-dev-file__path { flex: 1 1 180px; min-width: 0; font-family: var(--font-mono); font-size: 11.5px; font-weight: 650; color: var(--ink); overflow-wrap: anywhere; word-break: break-all; line-height: 1.55; }
.ai-dev-file__stat { font-family: var(--font-mono); font-size: 10.5px; font-weight: 700; white-space: nowrap; }
.ai-dev-file__stat.add { color: #178066; }
.ai-dev-file__stat.del { color: #c4573e; }
.ai-dev-file__preview { margin-top: 6px; }
.ai-dev-file__preview > summary { cursor: pointer; font-size: 10.5px; font-weight: 600; color: var(--muted); }
.ai-dev-validation { border: 1px solid var(--line-soft); border-radius: 14px; background: #fff; overflow: hidden; min-width: 0; }
.ai-dev-validation__head { display: flex; align-items: center; gap: 6px; padding: 9px 12px; background: #f6fbf9; font-size: 12px; color: #276b5a; }
.ai-dev-validation.is-fail .ai-dev-validation__head { background: #fdf1f1; color: #a23b3b; }
.ai-dev-validation__head strong { font-weight: 750; }
.ai-dev-validation__meta { margin-left: auto; font-size: 10.5px; font-weight: 600; opacity: 0.75; }
.ai-dev-validation .form-error { margin: 10px 12px; }
.ai-dev-validation > .ai-dev-note { margin: 10px 12px; }
.ai-dev-validation > .ai-dev-pre { margin: 10px 12px; }
.ai-dev-step { padding: 10px 12px; border-top: 1px solid var(--line-soft); min-width: 0; }
.ai-dev-step__row { display: flex; align-items: flex-start; gap: 8px; min-width: 0; }
.ai-dev-step__icon { flex-shrink: 0; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 8px; background: #f5f1ec; color: #8a7e90; margin-top: 1px; }
.ai-dev-step__icon.is-ok { background: #e7f8f2; color: #178066; }
.ai-dev-step__icon.is-fail { background: #fdeeee; color: #c03939; }
.ai-dev-step__main { flex: 1; min-width: 0; }
.ai-dev-step__head { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.ai-dev-step__label { font-size: 12px; font-weight: 750; color: var(--ink); overflow-wrap: anywhere; }
.ai-dev-step__command { font-family: var(--font-mono); font-size: 10.5px; color: var(--ink-soft); background: #f7f3ee; border-radius: 5px; padding: 1px 5px; overflow-wrap: anywhere; word-break: break-all; }
.ai-dev-badge { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; font-family: var(--font-mono); font-size: 10px; font-weight: 600; color: var(--ink-soft); background: #f7f3ee; border: 1px solid var(--line-soft); border-radius: 6px; padding: 1px 5px; }
.ai-dev-badge--warn { color: #94601c; background: #fff4dd; border-color: #f0e1c8; }
.ai-dev-step__summary { margin-top: 5px; font-size: 11.5px; line-height: 1.65; color: var(--ink-soft); white-space: pre-wrap; overflow-wrap: anywhere; }
.ai-dev-step__logs { display: grid; gap: 4px; margin-top: 5px; min-width: 0; }
.ai-dev-step__logs details { min-width: 0; }
.ai-dev-step__logs details > summary { cursor: pointer; font-size: 10.5px; font-weight: 600; color: var(--muted); }
.ai-dev-step__logs details[open] > summary { margin-bottom: 2px; }
.ai-dev-pre { margin: 8px 0 0; padding: 10px 12px; border-radius: 11px; background: #1d1726; color: #f1e9f6; font-family: var(--font-mono); font-size: 11px; line-height: 1.65; overflow: auto; max-width: 100%; white-space: pre; tab-size: 2; -webkit-overflow-scrolling: touch; }
.ai-dev-pre--log { max-height: 240px; }
.ai-dev-pre--diff { max-height: 480px; }
.ai-dev-pre--plan { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 360px; }
.ai-dev-details { margin-top: 14px; border-top: 1px solid var(--line-soft); padding-top: 11px; min-width: 0; }
.ai-dev-details > summary { display: flex; align-items: center; gap: 5px; cursor: pointer; font-size: 11.5px; font-weight: 650; color: var(--ink-soft); list-style: none; }
.ai-dev-details > summary::-webkit-details-marker { display: none; }
.ai-dev-details > summary::before { content: "\\25B8"; font-size: 10px; color: #b3a391; display: inline-block; transition: transform 0.15s ease; }
.ai-dev-details[open] > summary::before { transform: rotate(90deg); }
.ai-dev-details__body { margin-top: 2px; min-width: 0; }
.ai-dev-note { display: flex; align-items: flex-start; gap: 8px; margin-top: 12px; padding: 10px 12px; border-radius: 13px; font-size: 12px; line-height: 1.7; border: 1px solid; min-width: 0; }
.ai-dev-note > svg { flex-shrink: 0; margin-top: 2px; }
.ai-dev-note > div { min-width: 0; }
.ai-dev-note strong { display: block; font-size: 12.5px; font-weight: 750; margin-bottom: 1px; }
.ai-dev-note p { overflow-wrap: anywhere; }
.ai-dev-note--ok { background: #ecfaf5; border-color: #c8ecdf; color: #276b5a; }
.ai-dev-note--ok strong { color: #1a5d4b; }
.ai-dev-note--error { background: #fdeeee; border-color: #f7d5d5; color: #a23b3b; }
.ai-dev-note--error strong { color: #8f2828; }
.ai-dev-note--muted { background: #f6f3ef; border-color: var(--line-soft); color: #6d6477; }
.ai-dev-note--muted strong { color: #4f4859; }
.ai-dev-note--warn { background: #fffaf0; border-color: #f2dfb8; color: #805a1a; }
.ai-dev-note--warn strong { color: #6f4c12; }
.ai-dev-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line-soft); }
.ai-dev-actions .btn { flex-shrink: 0; }
.ai-dev-actions__note { flex: 1 1 220px; min-width: 0; font-size: 10.5px; line-height: 1.65; color: var(--muted); }
.ai-dev-actions__note code { background: #f5f0ea; padding: 1px 4px; border-radius: 4px; }
.ai-dev-btn-danger { color: #b43333; border-color: #f0cfcf; }
.ai-dev-btn-danger:hover { color: #9e2c2c; border-color: #e0aaaa; background: #fff8f8; }
.ai-dev-confirm { font-size: 12.5px; line-height: 1.8; color: var(--ink-2); }
.ai-dev-confirm > p strong { color: var(--ink); overflow-wrap: anywhere; }
.ai-dev-confirm__path { display: flex; align-items: flex-start; gap: 5px; margin-top: 8px; padding: 8px 10px; border-radius: 10px; background: #fbf7f2; font-size: 11px; color: var(--ink-soft); }
.ai-dev-confirm__path svg { flex-shrink: 0; margin-top: 3px; color: var(--coral); }
.ai-dev-confirm__path code { overflow-wrap: anywhere; word-break: break-all; font-size: 11px; }
.ai-dev-confirm__list { display: grid; gap: 4px; margin-top: 10px; padding: 10px 12px; border-radius: 11px; background: #fbf7f2; border: 1px solid var(--line-soft); }
.ai-dev-confirm__list li { position: relative; padding-left: 12px; font-size: 11.5px; line-height: 1.7; color: var(--ink-soft); overflow-wrap: anywhere; }
.ai-dev-confirm__list li::before { content: "·"; position: absolute; left: 2px; top: 0; font-weight: 800; color: var(--coral); }
.ai-dev-confirm .ai-dev-note { font-size: 11.5px; }
.ai-dev-confirm .form-error { margin-bottom: 0; }
@media (max-width: 720px) {
  .ai-dev-task { padding: 15px; }
  .ai-dev-status { padding: 13px; }
  .ai-dev-status__icon { width: 34px; height: 34px; border-radius: 11px; }
  .ai-dev-status__link { flex: 1 1 100%; }
  .ai-dev-plan__cols { grid-template-columns: 1fr; }
  .ai-dev-task__title h3 { font-size: 16.5px; }
  .ai-dev-actions .btn { flex: 1 1 100%; }
  .ai-dev-create__buttons { width: 100%; }
  .ai-dev-create__buttons .btn { flex: 1 1 auto; }
  .ai-dev-list-head { align-items: flex-start; }
  .ai-dev-pre { font-size: 10.5px; }
  .ai-dev-pre--diff { max-height: 360px; }
  .ai-dev-file__path { flex-basis: 100%; }
  .ai-dev-flow > svg { display: none; }
  .ai-dev-status__tag { font-size: 10px; }
}
`;
