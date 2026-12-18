import { expect, test } from 'bun:test';
import { getRemoteCommandDefinition, validateRemoteCommandArgs } from '../src/remote-command-registry';

test('mobile can read quotas, switch accounts and explicitly consume a reset with an idempotency key', () => {
  for (const channel of ['openai-accounts:list', 'openai-accounts:get-active']) {
    expect(getRemoteCommandDefinition(channel)?.risk).toBe('read');
    expect(validateRemoteCommandArgs(channel, []).ok).toBe(true);
  }
  expect(validateRemoteCommandArgs('openai-accounts:query-quota', [{ accountId: 'a' }]).ok).toBe(true);
  expect(getRemoteCommandDefinition('openai-accounts:set-active')?.risk).toBe('write_safe');
  expect(getRemoteCommandDefinition('openai-accounts:reset-quota')?.risk).toBe('execute');
  expect(validateRemoteCommandArgs('openai-accounts:reset-quota', [{ accountId: 'a' }]).ok).toBe(false);
  expect(validateRemoteCommandArgs('openai-accounts:reset-quota', [{ accountId: 'a', idempotencyKey: 'key' }]).ok).toBe(true);
  for (const suffix of ['get-auth-json', 'set-auth-json', 'get-details', 'import', 'start-login', 'delete']) {
    expect(getRemoteCommandDefinition(`openai-accounts:${suffix}`)).toBeUndefined();
  }
});

test('mobile can read Ultrafast models only with an explicit account', () => {
  const channel = 'openai-accounts:ultrafast-models';
  expect(getRemoteCommandDefinition(channel)).toMatchObject({
    risk: 'read',
    requiredCapabilities: ['rpc:invoke'],
    requiresConfirmation: false,
  });
  expect(validateRemoteCommandArgs(channel, [{ accountId: 'a' }]).ok).toBe(true);
  expect(validateRemoteCommandArgs(channel, []).ok).toBe(false);
  expect(validateRemoteCommandArgs(channel, [{}]).ok).toBe(false);
});

test('mobile can read the Codex model catalog over remote RPC', () => {
  const definition = getRemoteCommandDefinition('codex-model-catalog:get');
  expect(definition).toMatchObject({
    risk: 'read',
    requiredCapabilities: ['rpc:invoke'],
    requiresConfirmation: false,
  });
  expect(validateRemoteCommandArgs('codex-model-catalog:get', [])).toEqual({ ok: true });
  expect(validateRemoteCommandArgs('codex-model-catalog:get', [{}]).ok).toBe(false);
});

test('mobile can refresh the Codex model catalog without arguments', () => {
  const channel = 'codex-model-catalog:refresh';
  expect(getRemoteCommandDefinition(channel)).toMatchObject({
    risk: 'write_safe',
    requiredCapabilities: ['rpc:invoke'],
    requiresConfirmation: false,
  });
  expect(validateRemoteCommandArgs(channel, []).ok).toBe(true);
  expect(validateRemoteCommandArgs(channel, [{}]).ok).toBe(false);
});
