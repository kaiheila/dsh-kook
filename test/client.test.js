import test from 'node:test';
import assert from 'node:assert/strict';
import { Context, Service } from '@deepseek-ai/cordis';
const FiberState = { ACTIVE: 2 };
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

async function createClient(t, modelService) {
  let client;
  vm.runInNewContext(await readFile(new URL('../src/client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load: module => { client = module.factory(() => ({})); } } },
  });
  const ctx = new Context();
  const remote = new Service(ctx, 'remote');
  const session = new Service(ctx, 'remote.session');
  const presets = new Service(ctx, 'remote.agentPresets');
  session.modelCatalog = async () => ({ ok: true, value: { groups: [{ id: 'legacy' }] } });
  if (modelService) {
    const models = new Service(ctx, 'remote.models');
    Object.assign(models, modelService);
    remote.models = models;
  }
  presets.list = async () => ({ ok: true, value: { presets: [{ id: 'standard' }] } });
  remote.session = session;
  remote.agentPresets = presets;
  let registration;
  ctx.provide('slots', {
    inject: (_name, callback) => callback(),
    register: options => { registration = options; },
  });
  ctx.provide('configForms', { get: () => ({}), describe: () => ({}) });
  ctx.provide('uiWorkspace', {});
  const fiber = ctx.plugin(client);
  await fiber;
  t.after(() => fiber.dispose());
  assert.equal(fiber.state, FiberState.ACTIVE);
  return registration.inject();
}

test('built client can read preset RPC through Cordis traced services', async t => {
  const props = await createClient(t);
  const response = await props.remote.agentPresets.list();
  assert.equal(response.value.presets[0].id, 'standard');
});

test('DSH 0.2 uses the session catalog when remote.models is absent', async t => {
  const props = await createClient(t);
  assert.equal((await props.loadModelCatalog()).value.groups[0].id, 'legacy');
});

test('an incomplete remote.models service still allows the legacy RPC', async t => {
  const props = await createClient(t, {});
  assert.equal((await props.loadModelCatalog()).value.groups[0].id, 'legacy');
});

test('DSH 0.3 prefers remote.models.catalog over the legacy RPC', async t => {
  const props = await createClient(t, {
    catalog: async () => ({ ok: true, value: { groups: [{ id: 'current' }] } }),
  });
  assert.equal((await props.loadModelCatalog()).value.groups[0].id, 'current');
});

test('a failed models.catalog call is not masked by a legacy retry', async t => {
  const props = await createClient(t, {
    catalog: async () => { throw new Error('catalog unavailable'); },
  });
  await assert.rejects(props.loadModelCatalog(), /catalog unavailable/);
});
