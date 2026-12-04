import assert from 'node:assert/strict';
import test from 'node:test';
import { toolDefinitions } from '../src/runtime/tools.ts';

type Schema = {
  type?: string;
  enum?: string[];
  anyOf?: Schema[];
  properties?: Record<string, Schema>;
};

test('literal unions serialize as a plain enum without anyOf', () => {
  const action = toolDefinitions.skills.parameters.properties.action;
  assert.deepEqual(action.enum, ['list', 'read', 'save', 'patch']);
  assert.equal('anyOf' in action, false);

  // Gemini rejects anyOf beside type/enum on the same node, so no tool property may carry both.
  for (const [name, tool] of Object.entries(toolDefinitions)) {
    for (const [key, property] of Object.entries((tool.parameters as Schema).properties ?? {})) {
      if (property.anyOf)
        assert.equal('type' in property || 'enum' in property, false, `${name}.${key}`);
    }
  }
});
