import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Save, RefreshCw, AlertTriangle, CheckCircle2, LockKeyhole, RotateCcw, Info } from 'lucide-react';
import { adminToken, api } from '../../lib/api';
import { useFetch } from '../../lib/hooks';
import { toast } from '../../lib/toast';
import AdminPageHeader from '../../components/AdminPageHeader';
import { ErrorBlock, LoadingBlock, Spinner } from '../../components/ui';

type SettingValue = string | number | boolean;
type FieldType = 'string' | 'textarea' | 'number' | 'boolean' | 'select' | 'secret' | 'list';

interface SettingField {
  path: string;
  group: string;
  label: string;
  type: FieldType;
  options?: { value: string; label: string }[];
  help?: string;
  placeholder?: string;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  restart?: boolean;
  required?: boolean;
  multiline?: boolean;
}

interface SettingGroup { key: string; label: string; description?: string }
interface SecretState { configured: boolean; source: 'admin' | 'env' | 'none' }
interface SettingsResponse {
  groups: SettingGroup[];
  fields: SettingField[];
  values: Record<string, SettingValue>;
  secrets: Record<string, SecretState>;
  bootstrapNote: string;
  warnings?: string[];
  restartRequired?: string[];
  changedFields?: string[];
}

const WIDE_FIELDS = new Set([
  'publicBaseUrl', 'ai.baseUrl', 'bot.webhookUrl', 'release.privateKeyPath', 'release.projectPath',
  'corsOrigins', 'priceSourceLabel', 'wecomBot.wsUrl', 'wecom.toUser', 'wecomBot.ownerUserId', 'wecomBot.ownerOpenUserId',
]);

export default function AdminSettings() {
  const feed = useFetch<SettingsResponse>(() => api('/admin/settings', { token: adminToken() }), []);
  const data = feed.data;
  const [searchParams] = useSearchParams();
  const requestedGroup = searchParams.get('group') || '';
  const [activeGroup, setActiveGroup] = useState(requestedGroup || 'store');
  const [initialValues, setInitialValues] = useState<Record<string, SettingValue>>({});
  const [values, setValues] = useState<Record<string, SettingValue>>({});
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});
  const [clearedSecrets, setClearedSecrets] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [resultInfo, setResultInfo] = useState<{ warnings: string[]; restartRequired: string[] } | null>(null);

  // 支持从其他页面深链接到指定设置分组，例如 /admin/settings?group=ops
  useEffect(() => {
    if (requestedGroup && data?.groups?.some((group) => group.key === requestedGroup)) setActiveGroup(requestedGroup);
  }, [requestedGroup, data]);

  useEffect(() => {
    if (!data) return;
    setInitialValues(data.values || {});
    setValues(data.values || {});
    setSecretInputs({});
    setClearedSecrets(new Set());
  }, [data]);

  const fieldsByGroup = useMemo(() => {
    const map: Record<string, SettingField[]> = {};
    for (const field of data?.fields || []) {
      if (!map[field.group]) map[field.group] = [];
      map[field.group].push(field);
    }
    return map;
  }, [data?.fields]);

  const activeFields = fieldsByGroup[activeGroup] || [];

  const setValue = (path: string, value: SettingValue) => {
    setValues((prev) => ({ ...prev, [path]: value }));
  };

  const setSecret = (path: string, value: string) => {
    setSecretInputs((prev) => ({ ...prev, [path]: value }));
    if (value) {
      setClearedSecrets((prev) => {
        if (!prev.has(path)) return prev;
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
    }
  };

  const markSecretClear = (path: string) => {
    setSecretInputs((prev) => ({ ...prev, [path]: '' }));
    setClearedSecrets((prev) => new Set(prev).add(path));
  };

  const undoSecretClear = (path: string) => {
    setClearedSecrets((prev) => {
      const next = new Set(prev);
      next.delete(path);
      return next;
    });
  };

  const pendingChanges = useMemo(() => {
    const fieldValues: Record<string, SettingValue> = {};
    for (const field of data?.fields || []) {
      if (field.type === 'secret') continue;
      const before = String(initialValues[field.path] ?? '');
      const after = String(values[field.path] ?? '');
      if (before !== after) fieldValues[field.path] = values[field.path];
    }
    const secretValues: Record<string, string> = {};
    for (const [path, value] of Object.entries(secretInputs)) {
      if (value !== '') secretValues[path] = value;
    }
    for (const path of clearedSecrets) {
      if (!(path in secretValues)) secretValues[path] = '';
    }
    return { fieldValues, secretValues, count: Object.keys(fieldValues).length + Object.keys(secretValues).length };
  }, [data?.fields, initialValues, values, secretInputs, clearedSecrets]);

  const save = async () => {
    if (saving || !data) return;
    if (!pendingChanges.count) { toast('没有需要保存的修改', 'info'); return; }
    setSaving(true);
    try {
      const result = await api<SettingsResponse & { ok: boolean }>('/admin/settings', {
        method: 'POST', token: adminToken(),
        body: { values: pendingChanges.fieldValues, secrets: pendingChanges.secretValues },
      });
      feed.setData(result);
      setResultInfo({ warnings: result.warnings || [], restartRequired: result.restartRequired || [] });
      toast(result.warnings?.length ? '设置已保存，但有需要留意的配置提示' : '设置已保存并已应用到运行时', 'success');
    } catch (error: any) {
      toast(error?.message || '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (feed.loading && !data) return <div className="admin-page"><AdminPageHeader kicker="SYSTEM SETTINGS" title="系统设置" subtitle="运费、AI、小程序、微信 Bot、支付相关与运维参数统一在后台配置。" /><LoadingBlock label="正在读取系统配置…" /></div>;
  if (feed.error && !data) return <div className="admin-page"><AdminPageHeader kicker="SYSTEM SETTINGS" title="系统设置" /><ErrorBlock message={feed.error} onRetry={feed.reload} /></div>;
  if (!data) return null;

  return (
    <div className="admin-page settings-page">
      <AdminPageHeader kicker="SYSTEM SETTINGS" title="系统设置" subtitle="所有运行、业务与集成参数都在这里配置并写入数据库；环境变量只作为初始默认值，不再需要改代码或反复编辑 .env。">
        <button type="button" className="btn btn-ghost" onClick={() => feed.reload()} disabled={feed.loading || saving}>
          {feed.loading ? <Spinner size={15} /> : <RefreshCw size={15} />} 重新读取
        </button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving || feed.loading || pendingChanges.count === 0}>
          {saving ? <Spinner light size={15} /> : <Save size={15} />} 保存设置{pendingChanges.count ? `（${pendingChanges.count} 项）` : ''}
        </button>
      </AdminPageHeader>

      <div className="settings-topnote">
        <Info size={15} />
        <span>{data.bootstrapNote} 密钥字段只写不读；保存后不会在页面或接口中回显明文。</span>
      </div>

      {resultInfo && (resultInfo.warnings.length > 0 || resultInfo.restartRequired.length > 0) ? (
        <div className="settings-result" role="status">
          <CheckCircle2 size={16} />
          <div>
            <strong>设置已保存</strong>
            {resultInfo.warnings.length ? (
              <ul>{resultInfo.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
            ) : null}
            {resultInfo.restartRequired.length ? (
              <p><AlertTriangle size={13} /> 以下字段需重启 Node 进程后生效：{resultInfo.restartRequired.join('、')}</p>
            ) : null}
          </div>
          <button type="button" className="settings-result__close" aria-label="关闭提示" onClick={() => setResultInfo(null)}>×</button>
        </div>
      ) : null}

      <div className="settings-layout">
        <nav className="settings-tabs" aria-label="设置分组">
          {data.groups.map((group) => {
            const count = (fieldsByGroup[group.key] || []).length;
            return (
              <button
                type="button" key={group.key}
                className={`settings-tab ${activeGroup === group.key ? 'is-active' : ''}`}
                onClick={() => setActiveGroup(group.key)}
              >
                <strong>{group.label}</strong>
                <span>{count} 项</span>
              </button>
            );
          })}
        </nav>

        <section className="panel settings-panel">
          {(() => {
            const group = data.groups.find((item) => item.key === activeGroup);
            return (
              <div className="settings-panel__head">
                <div>
                  <p className="panel-kicker">PARAMETERS</p>
                  <h2>{group?.label || '设置'}</h2>
                  {group?.description ? <p>{group.description}</p> : null}
                </div>
              </div>
            );
          })()}

          <div className="settings-grid">
            {activeFields.map((field) => {
              const wide = field.type === 'textarea' || field.type === 'list' || WIDE_FIELDS.has(field.path);
              const secretMeta = field.type === 'secret' ? data.secrets[field.path] : null;
              const cleared = clearedSecrets.has(field.path);
              const typedSecret = Boolean(secretInputs[field.path]);
              return (
                <div className={`settings-field ${wide ? 'settings-field--wide' : ''}`} key={field.path} data-setting={field.path}>
                  <div className="settings-field__head">
                    <label htmlFor={`setting-${field.path}`}>{field.label}</label>
                    {field.restart ? <span className="settings-badge settings-badge--warn">需重启</span> : null}
                    {field.type === 'secret' ? <span className="settings-badge settings-badge--lock"><LockKeyhole size={11} /> 密钥</span> : null}
                  </div>

                  {field.type === 'boolean' ? (
                    <label className="settings-switch">
                      <input
                        id={`setting-${field.path}`}
                        type="checkbox"
                        checked={Boolean(values[field.path])}
                        onChange={(event) => setValue(field.path, event.target.checked)}
                      />
                      <span className="settings-switch__track"><span className="settings-switch__dot" /></span>
                      <span className="settings-switch__text">{Boolean(values[field.path]) ? '已开启' : '已关闭'}</span>
                    </label>
                  ) : field.type === 'select' ? (
                    <select
                      id={`setting-${field.path}`}
                      className="input settings-control"
                      value={String(values[field.path] ?? '')}
                      onChange={(event) => setValue(field.path, event.target.value)}
                    >
                      {(field.options || []).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  ) : field.type === 'secret' ? (
                    <div className="settings-secret">
                      {field.multiline ? (
                        <textarea
                          id={`setting-${field.path}`}
                          className="input settings-control settings-control--area settings-secret__pem"
                          rows={4}
                          autoComplete="off"
                          spellCheck={false}
                          value={secretInputs[field.path] || ''}
                          onChange={(event) => setSecret(field.path, event.target.value)}
                          placeholder={cleared
                            ? '保存后将清除后台值并回退到环境变量'
                            : secretMeta?.configured
                              ? `已配置（${secretMeta.source === 'admin' ? '后台' : '环境变量'}），留空保持不变；可直接粘贴新的 PEM`
                              : '粘贴 PEM 内容后保存'}
                        />
                      ) : (
                        <input
                          id={`setting-${field.path}`}
                          type="password"
                          autoComplete="new-password"
                          className="input settings-control"
                          value={secretInputs[field.path] || ''}
                          onChange={(event) => setSecret(field.path, event.target.value)}
                          placeholder={cleared
                            ? '保存后将清除后台值并回退到环境变量'
                            : secretMeta?.configured
                              ? `已配置（${secretMeta.source === 'admin' ? '后台' : '环境变量'}），留空保持不变`
                              : '未配置，输入后保存'}
                        />
                      )}
                      {secretMeta?.configured && !cleared ? (
                        <button type="button" className="btn btn-ghost btn-sm settings-secret__clear" onClick={() => markSecretClear(field.path)}>清除</button>
                      ) : null}
                      {cleared ? (
                        <button type="button" className="btn btn-ghost btn-sm settings-secret__clear" onClick={() => undoSecretClear(field.path)}><RotateCcw size={12} /> 撤销</button>
                      ) : null}
                      {typedSecret ? <span className="settings-secret__hint">保存后更新</span> : null}
                    </div>
                  ) : field.type === 'textarea' || field.type === 'list' ? (
                    <textarea
                      id={`setting-${field.path}`}
                      className="input settings-control settings-control--area"
                      rows={field.type === 'list' ? 2 : 3}
                      value={String(values[field.path] ?? '')}
                      onChange={(event) => setValue(field.path, event.target.value)}
                      placeholder={field.placeholder || ''}
                    />
                  ) : (
                    <div className="settings-input-row">
                      <input
                        id={`setting-${field.path}`}
                        type={field.type === 'number' ? 'number' : 'text'}
                        className="input settings-control"
                        value={String(values[field.path] ?? '')}
                        min={field.min}
                        max={field.max}
                        step={field.step}
                        onChange={(event) => setValue(field.path, event.target.value)}
                        placeholder={field.placeholder || ''}
                      />
                      {field.unit ? <span className="settings-unit">{field.unit}</span> : null}
                    </div>
                  )}

                  {field.help ? <p className="settings-field__help">{field.help}</p> : null}
                  {field.type === 'secret' && secretMeta?.configured ? (
                    <p className="settings-field__source">当前来源：{secretMeta.source === 'admin' ? '后台设置（优先）' : '环境变量默认值'}</p>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="settings-panel__foot">
            <span><AlertTriangle size={13} /> 参数保存后立即应用（标注“需重启”的除外）；长连接凭据变化会自动重连；修改 JWT 密钥会使现有登录失效。</span>
            <button type="button" className="btn btn-primary" onClick={save} disabled={saving || feed.loading || pendingChanges.count === 0}>
              {saving ? <Spinner light size={15} /> : <Save size={15} />} 保存设置{pendingChanges.count ? `（${pendingChanges.count} 项）` : ''}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
