export type DeployMode = 'cloud_control_only' | 'self_hosted';

export interface Capabilities {
  deploy_mode: DeployMode;
  modules: {
    devices: boolean;
    ai_hub: boolean;
    theme: boolean;
    reader: boolean;
    conflicts: boolean;
    share: boolean;
  };
  storage: string;
  version: string;
  demo: boolean;
}

export function modulesFor(mode: DeployMode) {
  const dataPlane = mode === 'self_hosted';
  return {
    devices: true,
    ai_hub: true,
    theme: true,
    reader: dataPlane,
    conflicts: dataPlane,
    share: dataPlane,
  };
}

export function demoCapabilities(): Capabilities {
  const params = new URLSearchParams(window.location.search);
  const mode: DeployMode =
    params.get('mode') === 'cloud' ? 'cloud_control_only' : 'self_hosted';
  return {
    deploy_mode: mode,
    modules: modulesFor(mode),
    storage: mode === 'self_hosted' ? 'sqlite + cas' : 'control-plane only',
    version: 'prototype',
    demo: true,
  };
}

export function parseCapabilities(raw: unknown): Capabilities | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const mode = value.deploy_mode;
  if (mode !== 'cloud_control_only' && mode !== 'self_hosted') return null;
  const modules = modulesFor(mode);
  if (value.modules && typeof value.modules === 'object') {
    for (const key of Object.keys(modules) as (keyof typeof modules)[]) {
      const flag = (value.modules as Record<string, unknown>)[key];
      if (typeof flag === 'boolean') modules[key] = flag;
    }
  }
  return {
    deploy_mode: mode,
    modules,
    storage: typeof value.storage === 'string' ? value.storage : 'unknown',
    version: typeof value.version === 'string' ? value.version : 'unknown',
    demo: false,
  };
}

// Runtime capability probe: the same static bundle runs in both deployment
// modes. Without a backend the prototype falls back to local demo data.
export async function loadCapabilities(): Promise<Capabilities> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1500);
    try {
      const response = await fetch('/api/v1/system/capabilities', {
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (response.ok) {
        const parsed = parseCapabilities(await response.json());
        if (parsed) return parsed;
      }
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    /* No backend: prototype mode. */
  }
  return demoCapabilities();
}
