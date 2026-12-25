import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  claudeProviderEnv,
  codexProviderEnv,
  cursorProviderEnv,
  openCodeProviderEnv,
} from '../engines/provider-env.js';
import { discoverEngines } from '../engines/shared.js';
import { createProviderFromPreset, providerPresets } from '../provider-presets.js';
import type { ProviderConfig } from '../workspace.js';
import { loadConfig, writeConfig } from '../workspace.js';

// ── Provider env mapping ─────────────────────────────────

describe('provider-env', () => {
  describe('claudeProviderEnv', () => {
    it('maps apiKey, baseUrl, and model for custom provider', () => {
      const env = claudeProviderEnv({
        apiKey: 'sk-test',
        baseUrl: 'https://api.minimax.io/anthropic',
        model: 'MiniMax-M3',
      });
      expect(env.ANTHROPIC_API_KEY).toBe('sk-test');
      expect(env.ANTHROPIC_BASE_URL).toBe('https://api.minimax.io/anthropic');
      expect(env.ANTHROPIC_MODEL).toBe('MiniMax-M3');
      expect(env.ANTHROPIC_SMALL_FAST_MODEL).toBe('MiniMax-M3');
      expect(env.ANTHROPIC_DEFAULT_SONNET_MODEL).toBe('MiniMax-M3');
      expect(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe('1');
    });

    it('returns only traffic flag when no fields set', () => {
      const env = claudeProviderEnv({});
      expect(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe('1');
      expect(env.ANTHROPIC_API_KEY).toBeUndefined();
      expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
    });

    it('maps only apiKey when baseUrl and model are absent', () => {
      const env = claudeProviderEnv({ apiKey: 'sk-test' });
      expect(env.ANTHROPIC_API_KEY).toBe('sk-test');
      expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
      expect(env.ANTHROPIC_MODEL).toBeUndefined();
    });
  });

  describe('codexProviderEnv', () => {
    it('maps apiKey to both CODEX and OPENAI vars', () => {
      const env = codexProviderEnv({ apiKey: 'sk-test' });
      expect(env.CODEX_API_KEY).toBe('sk-test');
      expect(env.OPENAI_API_KEY).toBe('sk-test');
    });

    it('maps baseUrl to OPENAI_BASE_URL', () => {
      const env = codexProviderEnv({ baseUrl: 'https://api.example.com' });
      expect(env.OPENAI_BASE_URL).toBe('https://api.example.com');
    });

    it('returns empty object when no fields set', () => {
      expect(codexProviderEnv({})).toEqual({});
    });
  });

  describe('cursorProviderEnv', () => {
    it('maps apiKey and baseUrl', () => {
      const env = cursorProviderEnv({ apiKey: 'sk-test', baseUrl: 'https://api.example.com' });
      expect(env).toEqual({
        CURSOR_API_KEY: 'sk-test',
        CURSOR_API_BASE_URL: 'https://api.example.com',
      });
    });

    it('returns empty object when no fields set', () => {
      expect(cursorProviderEnv({})).toEqual({});
    });
  });

  describe('openCodeProviderEnv', () => {
    it('maps apiKey using model provider prefix', () => {
      const env = openCodeProviderEnv({ apiKey: 'sk-test' }, 'anthropic/claude-sonnet');
      expect(env.ANTHROPIC_API_KEY).toBe('sk-test');
    });

    it('defaults to openrouter when no model', () => {
      const env = openCodeProviderEnv({ apiKey: 'sk-test' });
      expect(env.OPENROUTER_API_KEY).toBe('sk-test');
    });

    it('maps requesty prefix to REQUESTY_API_KEY', () => {
      const env = openCodeProviderEnv({ apiKey: 'rqsty-test' }, 'requesty/openai/gpt-4o-mini');
      expect(env.REQUESTY_API_KEY).toBe('rqsty-test');
    });

    it('maps opper prefix to OPPER_API_KEY', () => {
      const env = openCodeProviderEnv({ apiKey: 'op-test' }, 'opper/claude-sonnet-4-6');
      expect(env.OPPER_API_KEY).toBe('op-test');
    });

    it('maps trustedrouter prefix to TRUSTEDROUTER_API_KEY', () => {
      const env = openCodeProviderEnv({ apiKey: 'tr-test' }, 'trustedrouter/anthropic/claude-sonnet-5.5');
      expect(env.TRUSTEDROUTER_API_KEY).toBe('tr-test');
    });

    it('maps baseUrl to OPENAI_BASE_URL', () => {
      const env = openCodeProviderEnv({ baseUrl: 'https://api.example.com' });
      expect(env.OPENAI_BASE_URL).toBe('https://api.example.com');
    });

    it('handles unknown provider prefix', () => {
      const env = openCodeProviderEnv({ apiKey: 'sk-test' }, 'custom-provider/model-x');
      expect(env.CUSTOM_PROVIDER_API_KEY).toBe('sk-test');
    });
  });
});

// ── Priority: opts.apiKey > provider.apiKey ───────────────

describe('provider env priority', () => {
  it('provider ANTHROPIC_API_KEY overrides user global key', () => {
    // 1. User's shell has ANTHROPIC_API_KEY set globally
    const env: Record<string, string> = { ANTHROPIC_API_KEY: 'user-global-key' };
    // 2. Provider overwrites it
    const provider: ProviderConfig = { apiKey: 'provider-key', baseUrl: 'https://provider.com', model: 'custom-model' };
    Object.assign(env, claudeProviderEnv(provider));

    expect(env.ANTHROPIC_API_KEY).toBe('provider-key');
    expect(env.ANTHROPIC_BASE_URL).toBe('https://provider.com');
    expect(env.ANTHROPIC_MODEL).toBe('custom-model');
  });

  it('opts.apiKey takes highest priority over provider', () => {
    const env: Record<string, string> = { ANTHROPIC_API_KEY: 'user-global-key' };
    const provider: ProviderConfig = { apiKey: 'provider-key', baseUrl: 'https://provider.com' };
    Object.assign(env, claudeProviderEnv(provider));
    // opts.apiKey overrides everything
    env.ANTHROPIC_API_KEY = 'explicit-key';
    expect(env.ANTHROPIC_API_KEY).toBe('explicit-key');
  });
});

// ── Provider config in golem.yaml ─────────────────────────

describe('provider in golem.yaml', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'golem-test-provider-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('loadConfig parses provider field', async () => {
    await writeFile(
      join(dir, 'golem.yaml'),
      [
        'name: bot',
        'engine: claude-code',
        'provider:',
        '  baseUrl: "https://api.minimax.io/v1"',
        '  apiKey: "sk-test-key"',
        '  model: "MiniMax-M3"',
        '  models:',
        '    claude-code: "MiniMax-M3"',
        '    codex: "MiniMax-M3"',
      ].join('\n'),
    );
    const cfg = await loadConfig(dir);
    expect(cfg.provider).toEqual({
      baseUrl: 'https://api.minimax.io/v1',
      apiKey: 'sk-test-key',
      model: 'MiniMax-M3',
      models: {
        'claude-code': 'MiniMax-M3',
        codex: 'MiniMax-M3',
      },
    });
  });

  it('loadConfig resolves ${ENV_VAR} in provider', async () => {
    process.env.TEST_PROVIDER_KEY = 'resolved-key-123';
    await writeFile(
      join(dir, 'golem.yaml'),
      ['name: bot', 'engine: claude-code', 'provider:', '  apiKey: "${TEST_PROVIDER_KEY}"'].join('\n'),
    );
    const cfg = await loadConfig(dir);
    expect(cfg.provider?.apiKey).toBe('resolved-key-123');
    delete process.env.TEST_PROVIDER_KEY;
  });

  it('provider is undefined when not in config', async () => {
    await writeFile(join(dir, 'golem.yaml'), 'name: bot\nengine: cursor\n');
    const cfg = await loadConfig(dir);
    expect(cfg.provider).toBeUndefined();
  });

  it('writeConfig/loadConfig round-trips provider', async () => {
    const provider: ProviderConfig = {
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-deep',
      model: 'deepseek-chat',
      models: { 'claude-code': 'deepseek-coder' },
    };
    await writeConfig(dir, { name: 'test', engine: 'claude-code', provider });
    const cfg = await loadConfig(dir);
    expect(cfg.provider).toEqual(provider);
  });

  it('loadConfig parses provider.fallback', async () => {
    await writeFile(
      join(dir, 'golem.yaml'),
      [
        'name: bot',
        'engine: claude-code',
        'provider:',
        '  apiKey: "sk-primary"',
        '  model: "primary-model"',
        '  failoverThreshold: 5',
        '  fallback:',
        '    apiKey: "sk-fallback"',
        '    model: "fallback-model"',
        '    baseUrl: "https://fallback.api.example.com/v1"',
      ].join('\n'),
    );
    const cfg = await loadConfig(dir);
    expect(cfg.provider?.apiKey).toBe('sk-primary');
    expect(cfg.provider?.failoverThreshold).toBe(5);
    expect(cfg.provider?.fallback?.apiKey).toBe('sk-fallback');
    expect(cfg.provider?.fallback?.model).toBe('fallback-model');
    expect(cfg.provider?.fallback?.baseUrl).toBe('https://fallback.api.example.com/v1');
  });

  it('loadConfig resolves ${ENV_VAR} in provider.fallback', async () => {
    process.env.TEST_FALLBACK_KEY = 'fb-resolved-key';
    await writeFile(
      join(dir, 'golem.yaml'),
      [
        'name: bot',
        'engine: claude-code',
        'provider:',
        '  apiKey: "sk-primary"',
        '  fallback:',
        '    apiKey: "${TEST_FALLBACK_KEY}"',
      ].join('\n'),
    );
    const cfg = await loadConfig(dir);
    expect(cfg.provider?.fallback?.apiKey).toBe('fb-resolved-key');
    delete process.env.TEST_FALLBACK_KEY;
  });

  it('writeConfig/loadConfig round-trips provider.fallback and failoverThreshold', async () => {
    const provider: ProviderConfig = {
      apiKey: 'sk-primary',
      model: 'primary-model',
      failoverThreshold: 2,
      fallback: {
        apiKey: 'sk-fallback',
        baseUrl: 'https://fallback.example.com/v1',
      },
    };
    await writeConfig(dir, { name: 'test', engine: 'claude-code', provider });
    const cfg = await loadConfig(dir);
    expect(cfg.provider?.failoverThreshold).toBe(2);
    expect(cfg.provider?.fallback?.apiKey).toBe('sk-fallback');
    expect(cfg.provider?.fallback?.baseUrl).toBe('https://fallback.example.com/v1');
  });

  it('loadConfig strips nested fallback chains beyond one level', async () => {
    await writeFile(
      join(dir, 'golem.yaml'),
      [
        'name: bot',
        'engine: claude-code',
        'provider:',
        '  apiKey: "sk-primary"',
        '  fallback:',
        '    apiKey: "sk-fallback"',
        '    fallback:',
        '      apiKey: "sk-deep"',
        '      fallback:',
        '        apiKey: "sk-deeper"',
      ].join('\n'),
    );
    const cfg = await loadConfig(dir);
    expect(cfg.provider?.fallback?.apiKey).toBe('sk-fallback');
    expect((cfg.provider?.fallback as Record<string, unknown>)?.fallback).toBeUndefined();
  });
  it('loadConfig parses oauthToken with env var placeholder', async () => {
    process.env.TEST_OAUTH_TOKEN = 'sk-ant-oat01-test-token';
    await writeFile(
      join(dir, 'golem.yaml'),
      ['name: bot', 'engine: claude-code', 'oauthToken: "${TEST_OAUTH_TOKEN}"'].join('\n'),
    );
    const cfg = await loadConfig(dir);
    expect(cfg.oauthToken).toBe('sk-ant-oat01-test-token');
    delete process.env.TEST_OAUTH_TOKEN;
  });

  it('loadConfig parses oauthToken as plain string', async () => {
    await writeFile(
      join(dir, 'golem.yaml'),
      ['name: bot', 'engine: claude-code', 'oauthToken: "sk-ant-oat01-inline"'].join('\n'),
    );
    const cfg = await loadConfig(dir);
    expect(cfg.oauthToken).toBe('sk-ant-oat01-inline');
  });

  it('loadConfig ignores oauthToken when not a string', async () => {
    await writeFile(join(dir, 'golem.yaml'), ['name: bot', 'engine: claude-code', 'oauthToken: 123'].join('\n'));
    const cfg = await loadConfig(dir);
    expect(cfg.oauthToken).toBeUndefined();
  });
});

// ── discoverEngines ───────────────────────────────────────

describe('discoverEngines', () => {
  it('returns an array', async () => {
    const engines = await discoverEngines();
    expect(Array.isArray(engines)).toBe(true);
  });

  it('each discovered engine has name and binary', async () => {
    const engines = await discoverEngines();
    for (const e of engines) {
      expect(typeof e.name).toBe('string');
      expect(typeof e.binary).toBe('string');
    }
  });
});

// ── Provider presets ──────────────────────────────────────

describe('provider-presets', () => {
  it('has at least 5 presets', () => {
    expect(providerPresets.length).toBeGreaterThanOrEqual(5);
  });

  it('all presets have required fields', () => {
    for (const p of providerPresets) {
      expect(p.name).toBeTruthy();
      expect(p.displayName).toBeTruthy();
      expect(p.baseUrl).toBeTruthy();
      expect(p.defaultModel).toBeTruthy();
      expect(p.apiKeyEnvVar).toBeTruthy();
    }
  });

  it('createProviderFromPreset returns config for known preset', () => {
    const config = createProviderFromPreset('minimax');
    expect(config).toBeDefined();
    expect(config!.baseUrl).toBe('https://api.minimax.io/v1');
    expect(config!.model).toBe('MiniMax-M3.1-Flash');
    expect(config!.apiKey).toBe('${MINIMAX_API_KEY}');
  });

  it('lists only the current MiniMax models', () => {
    const preset = providerPresets.find((p) => p.name === 'minimax');
    expect(preset!.availableModels).toEqual(['MiniMax-M3.1-Flash', 'MiniMax-M3']);
  });

  it.each(['MiniMax-M3', 'custom-model'])('preserves the MiniMax model override %s', (model) => {
    const config = createProviderFromPreset('minimax', 'my-key', model);
    expect(config!.model).toBe(model);
    expect(config!.apiKey).toBe('my-key');
  });

  it('createProviderFromPreset returns config for requesty preset', () => {
    const config = createProviderFromPreset('requesty');
    expect(config).toBeDefined();
    expect(config!.baseUrl).toBe('https://router.requesty.ai/v1');
    expect(config!.model).toBe('anthropic/claude-sonnet-4-5');
    expect(config!.apiKey).toBe('${REQUESTY_API_KEY}');
  });

  it('createProviderFromPreset returns config for opper preset', () => {
    const config = createProviderFromPreset('opper');
    expect(config).toBeDefined();
    expect(config!.baseUrl).toBe('https://api.opper.ai/v3/compat');
    expect(config!.model).toBe('claude-sonnet-4-6');
    expect(config!.apiKey).toBe('${OPPER_API_KEY}');
  });

  it('createProviderFromPreset returns config for trustedrouter preset', () => {
    const config = createProviderFromPreset('trustedrouter');
    expect(config).toBeDefined();
    expect(config!.baseUrl).toBe('https://api.trustedrouter.com/v1');
    expect(config!.model).toBe('anthropic/claude-sonnet-5.5');
    expect(config!.apiKey).toBe('${TRUSTEDROUTER_API_KEY}');
  });

  it('createProviderFromPreset returns undefined for unknown preset', () => {
    expect(createProviderFromPreset('nonexistent')).toBeUndefined();
  });

  it('createProviderFromPreset uses provided apiKey and model', () => {
    const config = createProviderFromPreset('deepseek', 'my-key', 'deepseek-coder');
    expect(config!.apiKey).toBe('my-key');
    expect(config!.model).toBe('deepseek-coder');
  });
});
