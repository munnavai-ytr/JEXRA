import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  createRegistry,
  describeRegistryForPrompt,
  registerCoreModules,
  SAMPLE_ORBIT_CUBE,
  validateSpec,
} from '../lib/engine/index.ts';

test('registry rejects duplicate ids and invalid id format', () => {
  const reg = createRegistry();
  registerCoreModules(reg);

  assert.throws(() => registerCoreModules(reg), /Duplicate module id/);
  assert.throws(
    () =>
      reg.register({
        id: 'Bad-Id!',
        kind: 'node',
        version: 1,
        schema: z.object({}).strict(),
        defaults: {},
        docs: { summary: 'bad', props: '', example: {} },
        cost: () => ({}),
        tags: [],
        packId: 'test',
      }),
    /Invalid module id/
  );
});

test('fake pack module extends registry without editing core and validates cleanly', () => {
  const reg = createRegistry();
  registerCoreModules(reg);
  reg.register({
    id: 'pack.chart_bar',
    kind: 'node',
    version: 1,
    schema: z.object({ value: z.number().min(0).max(100), color: z.string() }).strict(),
    defaults: { value: 50, color: '$0' },
    docs: {
      summary: 'Animated bar chart column from a custom pack.',
      props: 'value(0..100); color',
      example: { value: 75, color: '$0' },
    },
    cost: () => ({ nodes: 1, triangles: 12, draws: 1 }),
    tags: ['pack'],
    packId: 'demo_pack',
  });

  const spec = structuredClone(SAMPLE_ORBIT_CUBE);
  spec.scenes[0].nodes.push({
    id: 'bar1',
    module: 'pack.chart_bar',
    props: { value: 80, color: '$1' },
  });

  const res = validateSpec(spec, reg);
  assert.equal(res.ok, true);
  assert.equal(res.fixed.length, 0);
});

test('describeRegistryForPrompt is deterministic, <= 3500 chars for core, and never cuts mid-line', () => {
  const reg = createRegistry();
  registerCoreModules(reg);

  const d1 = describeRegistryForPrompt(reg, { maxChars: 3500 });
  const d2 = describeRegistryForPrompt(reg, { maxChars: 3500 });
  assert.equal(d1, d2);
  assert.ok(d1.length <= 3500);
  console.log(`REGISTRY_PROMPT_CHARS=${d1.length}`);

  const truncated = describeRegistryForPrompt(reg, { maxChars: 300 });
  assert.ok(truncated.length <= 300);
  assert.equal(truncated.endsWith('}'), true);
});
