import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'vite';

test('native build keeps Monaco out of startup and within the chunk budget', async () => {
  const { output } = await build({
    configLoader: 'native',
    build: { write: false },
  });
  const chunks = new Map(
    output.filter((file) => file.type === 'chunk').map((file) => [file.fileName, file]),
  );
  const startup = new Set();
  function visit(chunk) {
    if (startup.has(chunk)) return;
    startup.add(chunk);
    for (const file of chunk.imports) {
      if (chunks.has(file)) visit(chunks.get(file));
    }
  }

  const entry = output.find((file) => file.type === 'chunk' && file.isEntry);
  assert.ok(entry, 'missing application entry');
  visit(entry);
  const editor = [...chunks.values()].filter((chunk) =>
    chunk.moduleIds.some((id) => id.includes('/node_modules/monaco-editor/')),
  );
  assert.ok(editor.length, 'missing local editor');
  for (const chunk of editor) {
    assert.ok(!startup.has(chunk), `eager editor import: ${chunk.fileName}`);
    assert.ok(Buffer.byteLength(chunk.code) <= 500_000, `oversized editor: ${chunk.fileName}`);
  }
});
