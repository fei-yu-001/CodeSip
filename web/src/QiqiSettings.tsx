import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Bot, Camera, ChevronDown, RefreshCw, Upload } from 'lucide-react';
import { useCombobox } from '../../shared/ui';
import {
  fetchQiqiModels,
  validateQiqiConfig,
  type QiqiConfig,
  type QiqiReasoningEffort,
} from './qiqiChat';
import { assistantConfigDocument, parseAssistantConfig } from './assistantConfig';
import { assistantModels } from './qiqiProviders';
import { saveDocument } from './mobile/nativeFiles';
import { useUpdateGuard } from './useUpdateGuard';
import {
  buildDailyUsageBars,
  clearQiqiUsage,
  formatTokenCount,
  loadQiqiUsage,
  type QiqiUsageEntry,
} from './qiqiUsage';

const EFFORT_OPTIONS: Array<{ value: QiqiReasoningEffort; label: string }> = [
  { value: '', label: '默认' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
];

const CONTEXT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: '自动压缩' },
  { value: 6, label: '6 轮' },
  { value: 12, label: '12 轮' },
  { value: 24, label: '24 轮' },
];

export default function QiqiSettings({
  initial,
  save,
  back,
}: {
  initial: QiqiConfig;
  save: (config: QiqiConfig) => void;
  back: () => void;
}) {
  const [draft, setDraft] = useState<QiqiConfig>(initial);
  const [error, setError] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const [fetchingModels, setFetchingModels] = useState(false);
  const [showModelDropdown, setShowModelDropdown] = useState(false);
  const [showModelChevron, setShowModelChevron] = useState(false);
  const [activeModelIndex, setActiveModelIndex] = useState(0);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [usage, setUsage] = useState<QiqiUsageEntry[]>(loadQiqiUsage);
  const [includeKey, setIncludeKey] = useState(false);
  const configInput = useRef<HTMLInputElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const personaInput = useRef<HTMLInputElement>(null);
  const modelFieldRef = useRef<HTMLDivElement>(null);
  useUpdateGuard(
    JSON.stringify(draft) !== JSON.stringify(initial) ? '请先保存或关闭阅读助手设置' : undefined,
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    try {
      validateQiqiConfig(draft);
      save({
        ...draft,
        baseUrl: draft.baseUrl.trim(),
        model: draft.model.trim(),
        apiKey: draft.apiKey.trim(),
        name: draft.name?.trim() || '阅读助手',
        avatar: draft.avatar || '',
        persona: draft.persona || '',
        models: assistantModels(draft.models || []),
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '配置未能保存');
    }
  };
  const exportConfig = () => {
    try {
      validateQiqiConfig(draft);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '请检查助手配置');
      return;
    }
    const blob = new Blob([JSON.stringify(assistantConfigDocument(draft, includeKey), null, 2)], {
      type: 'application/json',
    });
    const filename = `codesip-assistant-${(draft.name || '阅读助手').replace(/[\\/:*?"<>|]/g, '-')}.json`;
    void saveDocument(filename, blob);
  };
  const importConfig = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 512 * 1024) throw new Error('配置文件过大');
      const parsed = parseAssistantConfig(await file.text());
      setDraft(parsed);
      setShowModelChevron(Boolean(parsed.models?.length));
      setIncludeKey(false);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取助手配置');
    }
  };
  const importAvatar = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 220 * 1024) throw new Error('头像图片不能超过 220 KB');
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type))
        throw new Error('请选择 PNG、JPEG、WebP 或 GIF 图片');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
      setDraft({ ...draft, avatar: `data:${file.type};base64,${btoa(binary)}` });
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取头像');
    }
  };
  const importPersona = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 64 * 1024) throw new Error('角色设定文件不能超过 64 KB');
      if (!/\.(txt|md|markdown)$/i.test(file.name)) throw new Error('请选择 .txt 或 .md 文本文件');
      const text = (await file.text()).replace(/^\uFEFF/, '').trim();
      if (!text) throw new Error('文件内容为空');
      const sliced = text.slice(0, 12000);
      setDraft((prev) => ({ ...prev, persona: sliced }));
      setError('');
      setStatusNote(
        text.length > 12000
          ? `已载入前 12000 字角色设定`
          : `已载入「${file.name}」（${sliced.length} 字）`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取角色设定文件');
    }
  };
  const loadRemoteModels = async () => {
    if (fetchingModels) return;
    setFetchingModels(true);
    setError('');
    setStatusNote('');
    try {
      const models = await fetchQiqiModels(draft.baseUrl, draft.apiKey);
      setDraft((prev) => ({
        ...prev,
        models,
        model: prev.model.trim() || models[0] || '',
      }));
      setShowModelChevron(true);
      setActiveModelIndex(0);
      setShowModelDropdown(true);
      setStatusNote(`已获取 ${models.length} 个模型，请下拉选择`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '获取模型列表失败');
    } finally {
      setFetchingModels(false);
    }
  };
  const availableModels = [...new Set((draft.models || []).map((item) => item.trim()).filter(Boolean))];
  const modelListboxOpen = showModelDropdown && availableModels.length > 0;
  const openModelDropdown = (nextOpen: boolean) => {
    if (nextOpen && availableModels.length > 0) {
      const currentIdx = availableModels.indexOf(draft.model.trim());
      setActiveModelIndex(currentIdx >= 0 ? currentIdx : 0);
      setShowModelDropdown(true);
    } else {
      setShowModelDropdown(false);
    }
  };
  useEffect(() => {
    if (!modelListboxOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!modelFieldRef.current?.contains(event.target as Node)) {
        setShowModelDropdown(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [modelListboxOpen]);
  const modelCombobox = useCombobox({
    items: availableModels,
    open: modelListboxOpen,
    onOpenChange: openModelDropdown,
    activeIndex: availableModels.length > 0 ? Math.min(activeModelIndex, availableModels.length - 1) : -1,
    onActiveIndexChange: setActiveModelIndex,
    onSelect: (model) => {
      setDraft((prev) => ({ ...prev, model }));
      setShowModelDropdown(false);
      setShowModelChevron(false);
    },
  });
  const effortLabel =
    EFFORT_OPTIONS.find((item) => item.value === (draft.reasoningEffort || ''))?.label || '默认';
  const contextLabel =
    CONTEXT_OPTIONS.find((item) => item.value === (draft.contextRounds || 0))?.label || '自动压缩';
  const totalTokens = usage.reduce(
    (sum, item) => sum + Math.max(0, item.promptTokens + item.completionTokens),
    0,
  );
  const avgTtft = usage.length
    ? usage.reduce((sum, item) => sum + item.ttftMs, 0) / usage.length
    : 0;
  const dailyBars = buildDailyUsageBars(usage, 7);
  const weekTokens = dailyBars.reduce((sum, item) => sum + item.tokens, 0);

  return (
    <form className="qiqi-settings" onSubmit={submit}>
      <div className="qiqi-profile-hero">
        <button
          type="button"
          className="qiqi-avatar-picker"
          aria-label="选择头像"
          title="更换头像"
          onClick={() => avatarInput.current?.click()}
        >
          {draft.avatar ? (
            <img src={draft.avatar} alt="" />
          ) : (
            <Bot size={28} aria-hidden="true" />
          )}
          <span className="qiqi-avatar-badge" aria-hidden="true">
            <Camera size={12} />
          </span>
        </button>
        <input
          ref={avatarInput}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          aria-label="选择助手头像文件"
          hidden
          onChange={(event) => void importAvatar(event)}
        />
        <input
          className="qiqi-name-input"
          aria-label="助手昵称"
          maxLength={24}
          placeholder="阅读助手"
          value={draft.name ?? ''}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
      </div>

      <div className="qiqi-settings-group">
        <p className="qiqi-settings-group-title">接口与模型</p>
        <div className="qiqi-settings-card">
          <label>
            API 地址
            <input
              aria-label="API 地址"
              type="url"
              required
              placeholder="https://your-provider.example/v1"
              value={draft.baseUrl}
              onChange={(event) => {
                const baseUrl = event.target.value;
                let sameOrigin = false;
                try {
                  sameOrigin = new URL(baseUrl).origin === new URL(draft.baseUrl).origin;
                } catch {
                  /* An incomplete address must not carry a key to another service. */
                }
                setDraft({
                  ...draft,
                  baseUrl,
                  apiKey: sameOrigin ? draft.apiKey : '',
                  rememberKey: sameOrigin && draft.rememberKey,
                });
              }}
              autoComplete="off"
            />
          </label>
          <div className="qiqi-field" ref={modelFieldRef}>
            <div className="qiqi-field-head">
              <span>模型</span>
              <button
                type="button"
                className="qiqi-inline-action"
                disabled={fetchingModels}
                onClick={() => void loadRemoteModels()}
              >
                <RefreshCw
                  size={13}
                  className={fetchingModels ? 'spin-icon' : undefined}
                  aria-hidden="true"
                />
                <span>{fetchingModels ? '获取中…' : '获取模型'}</span>
              </button>
            </div>
            <div
              className={`qiqi-model-input-wrap${showModelChevron && availableModels.length > 0 ? ' has-chevron' : ''}`}
            >
              <input
                {...modelCombobox.getInputProps({
                  'aria-label': '模型',
                  required: true,
                  placeholder: '填写或点击上方获取模型',
                  value: draft.model,
                  onChange: (event) => setDraft({ ...draft, model: event.target.value }),
                  maxLength: 200,
                })}
              />
              {showModelChevron && availableModels.length > 0 && (
                <button
                  {...modelCombobox.getToggleProps({
                    className: 'qiqi-model-chevron',
                    'aria-label': '展开模型列表',
                  })}
                >
                  <ChevronDown
                    size={15}
                    className={modelListboxOpen ? 'open' : undefined}
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>
            {modelListboxOpen && (
              <div
                {...modelCombobox.getListboxProps({
                  className: 'qiqi-model-dropdown',
                  'aria-label': '可用模型',
                })}
              >
                {availableModels.map((model, index) => (
                  <button
                    key={model}
                    {...modelCombobox.getOptionProps(model, index, {
                      className: `qiqi-model-option${index === activeModelIndex ? ' active' : ''}`,
                    })}
                  >
                    {model}
                  </button>
                ))}
              </div>
            )}
          </div>
          <label>
            API Key
            <input
              aria-label="API Key"
              type="password"
              placeholder="本机免密服务可留空"
              autoComplete="off"
              spellCheck={false}
              value={draft.apiKey}
              onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
              maxLength={4096}
            />
          </label>
          <button
            type="button"
            className="qiqi-advanced-toggle"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((prev) => !prev)}
          >
            <span>高级参数</span>
            <span className="qiqi-advanced-summary">
              <span>
                {effortLabel} · {contextLabel}
              </span>
              <ChevronDown size={15} className={showAdvanced ? 'open' : undefined} aria-hidden="true" />
            </span>
          </button>
          {showAdvanced && (
            <div className="qiqi-advanced-panel">
              <div className="qiqi-seg-row">
                <span>思考强度</span>
                <div className="qiqi-seg-group" role="group" aria-label="思考强度">
                  {EFFORT_OPTIONS.map((option) => (
                    <button
                      key={option.label}
                      type="button"
                      className={`qiqi-seg-btn${(draft.reasoningEffort || '') === option.value ? ' active' : ''}`}
                      aria-pressed={(draft.reasoningEffort || '') === option.value}
                      onClick={() => setDraft({ ...draft, reasoningEffort: option.value })}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="qiqi-seg-row">
                <span>上下文策略</span>
                <div className="qiqi-seg-group" role="group" aria-label="上下文策略">
                  {CONTEXT_OPTIONS.map((option) => (
                    <button
                      key={option.label}
                      type="button"
                      className={`qiqi-seg-btn${(draft.contextRounds || 0) === option.value ? ' active' : ''}`}
                      aria-pressed={(draft.contextRounds || 0) === option.value}
                      onClick={() => setDraft({ ...draft, contextRounds: option.value })}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
          <label className="qiqi-check">
            <input
              type="checkbox"
              checked={draft.rememberKey}
              onChange={(event) => setDraft({ ...draft, rememberKey: event.target.checked })}
            />
            在此设备记住密钥
          </label>
        </div>
      </div>

      <div className="qiqi-settings-group">
        <p className="qiqi-settings-group-title">个性与偏好</p>
        <div className="qiqi-settings-card">
          <div className="qiqi-field">
            <div className="qiqi-field-head">
              <span>附加角色设定</span>
              <button
                type="button"
                className="qiqi-inline-action"
                aria-label="上传角色设定文件"
                onClick={() => personaInput.current?.click()}
              >
                <Upload size={13} aria-hidden="true" />
                <span>上传 TXT / MD</span>
              </button>
              <input
                ref={personaInput}
                type="file"
                accept=".txt,.md,.markdown,text/plain,text/markdown"
                aria-label="选择角色设定文件"
                hidden
                onChange={(event) => void importPersona(event)}
              />
            </div>
            <textarea
              aria-label="附加角色设定"
              maxLength={12000}
              rows={4}
              placeholder="可选：补充助手的语气、身份或导入 .txt / .md 设定文档"
              value={draft.persona || ''}
              onChange={(event) => setDraft({ ...draft, persona: event.target.value })}
            />
          </div>
        </div>
      </div>

      <div className="qiqi-settings-group">
        <div className="qiqi-field-head">
          <p className="qiqi-settings-group-title">模型用量</p>
          {usage.length > 0 && (
            <button
              type="button"
              className="qiqi-inline-clear"
              onClick={() => {
                clearQiqiUsage();
                setUsage([]);
              }}
            >
              清空
            </button>
          )}
        </div>
        <div className="qiqi-settings-card qiqi-usage-card">
          <div className="qiqi-usage-stats">
            <div className="qiqi-usage-stat">
              <span>总请求</span>
              <strong>{usage.length}</strong>
            </div>
            <div className="qiqi-usage-stat">
              <span>Tokens</span>
              <strong>{formatTokenCount(totalTokens)}</strong>
            </div>
            <div className="qiqi-usage-stat">
              <span>平均首字</span>
              <strong>{avgTtft ? `${(avgTtft / 1000).toFixed(1)}s` : '—'}</strong>
            </div>
          </div>
          <div className="qiqi-usage-chart" aria-label="近 7 天用量趋势">
            <div className="qiqi-usage-chart-head">
              <span>近 7 天用量</span>
              <span>合计 {formatTokenCount(weekTokens)} Tokens</span>
            </div>
            <div className="qiqi-usage-bars">
              {dailyBars.map((bar) => (
                <div
                  key={bar.date}
                  className="qiqi-bar-col"
                  title={`${bar.date} · ${bar.count} 次 · ${formatTokenCount(bar.tokens)} Tokens`}
                >
                  <div className="qiqi-bar-track">
                    <span
                      className="qiqi-bar-fill"
                      data-active={bar.count > 0 ? 'true' : 'false'}
                      style={{ height: `${bar.percent}%` }}
                    />
                  </div>
                  <span className="qiqi-bar-label">{bar.label}</span>
                </div>
              ))}
            </div>
          </div>
          {usage.length > 0 ? (
            <div className="qiqi-usage-log">
              {usage.slice(0, 5).map((item) => {
                const time = new Date(item.timestamp);
                const hhmm = `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
                return (
                  <div key={item.id} className="qiqi-usage-row">
                    <span className="qiqi-usage-time">{hhmm}</span>
                    <span className="qiqi-usage-model">{item.model}</span>
                    <span className="qiqi-usage-tokens">
                      {formatTokenCount(item.promptTokens + item.completionTokens)}
                    </span>
                    <span className="qiqi-usage-ttft">
                      {(item.ttftMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="qiqi-usage-empty">发送消息后，这里会自动统计真实用量</p>
          )}
        </div>
      </div>

      <div className="qiqi-settings-group">
        <p className="qiqi-settings-group-title">配置备份</p>
        <div className="qiqi-settings-card">
          <div className="qiqi-config-io-row">
            <button
              type="button"
              className="button secondary"
              onClick={() => configInput.current?.click()}
            >
              导入助手配置
            </button>
            <button type="button" className="button secondary" onClick={exportConfig}>
              导出助手配置
            </button>
            <input
              ref={configInput}
              type="file"
              accept="application/json,.json"
              aria-label="选择助手配置文件"
              hidden
              onChange={(event) => void importConfig(event)}
            />
          </div>
          <label className="qiqi-check">
            <input
              type="checkbox"
              checked={includeKey}
              onChange={(event) => setIncludeKey(event.target.checked)}
            />
            导出时包含 API Key
          </label>
        </div>
      </div>

      {statusNote && (
        <p className="qiqi-settings-note" role="status">
          {statusNote}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="qiqi-actions">
        <button type="button" className="button secondary" onClick={back}>
          返回对话
        </button>
        <button className="button primary">保存 API 设置</button>
      </div>
    </form>
  );
}
