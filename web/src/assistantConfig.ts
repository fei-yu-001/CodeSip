import { validateQiqiConfig, type QiqiConfig } from './qiqiChat';
import { assistantModels } from './qiqiProviders';

const MAX_CONFIG_BYTES = 512 * 1024;
const validAvatar = (value: string) =>
  /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]*={0,2}$/.test(value);

export function assistantAvatar(config: QiqiConfig): string {
  const value = config.avatar || '';
  return value.length <= 300 * 1024 && validAvatar(value) ? value : '';
}

export function assistantConfigDocument(config: QiqiConfig, includeKey = false) {
  return {
    version: 1,
    name: config.name || '阅读助手',
    avatar: config.avatar || '',
    persona: config.persona || '',
    baseUrl: config.baseUrl,
    model: config.model,
    models: assistantModels(config.models || []),
    ...(config.reasoningEffort ? { reasoningEffort: config.reasoningEffort } : {}),
    ...(config.contextRounds && config.contextRounds > 0
      ? { contextRounds: config.contextRounds }
      : {}),
    rememberKey: includeKey ? Boolean(config.rememberKey || config.apiKey) : false,
    ...(includeKey && config.apiKey ? { apiKey: config.apiKey } : {}),
  };
}

export function parseAssistantConfig(text: string): QiqiConfig {
  if (new TextEncoder().encode(text).byteLength > MAX_CONFIG_BYTES) throw new Error('配置文件过大');
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error('配置文件不是有效的 JSON');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('配置文件无效');
  const value = input as Record<string, unknown>;
  if (value.version !== 1) throw new Error('不支持的助手配置版本');
  if (
    typeof value.name !== 'string' ||
    typeof value.baseUrl !== 'string' ||
    typeof value.model !== 'string' ||
    (value.avatar !== undefined && typeof value.avatar !== 'string') ||
    (value.persona !== undefined && typeof value.persona !== 'string') ||
    (value.models !== undefined &&
      (!Array.isArray(value.models) || value.models.some((model) => typeof model !== 'string'))) ||
    (value.apiKey !== undefined && typeof value.apiKey !== 'string')
  )
    throw new Error('配置文件字段无效');
  const avatar = typeof value.avatar === 'string' ? value.avatar : '';
  if (avatar && (!validAvatar(avatar) || avatar.length > 300 * 1024))
    throw new Error('头像仅支持不超过 300 KB 的 PNG、JPEG、WebP 或 GIF Data URL');
  const config: QiqiConfig = {
    baseUrl: value.baseUrl,
    model: value.model,
    apiKey: value.rememberKey === true && typeof value.apiKey === 'string' ? value.apiKey : '',
    rememberKey: value.rememberKey === true && typeof value.apiKey === 'string',
    name: value.name,
    avatar,
    persona: typeof value.persona === 'string' ? value.persona : '',
    models: Array.isArray(value.models) ? assistantModels(value.models as string[]) : [],
    reasoningEffort:
      value.reasoningEffort === 'low' ||
      value.reasoningEffort === 'medium' ||
      value.reasoningEffort === 'high'
        ? value.reasoningEffort
        : '',
    contextRounds:
      typeof value.contextRounds === 'number' &&
      Number.isInteger(value.contextRounds) &&
      value.contextRounds > 0 &&
      value.contextRounds <= 100
        ? value.contextRounds
        : 0,
  };
  validateQiqiConfig(config);
  return config;
}
