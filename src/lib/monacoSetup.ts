import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor/editor';
import 'monaco-editor/features/register.all.js';
import 'monaco-editor/languages/definitions/sql/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';

// Both query routes use SQL. Keep the editor and its worker local, without
// registering unrelated languages or their language-service workers.
globalThis.MonacoEnvironment = { getWorker: () => new EditorWorker() };
loader.config({ monaco });

export { default as Editor, DiffEditor } from '@monaco-editor/react';
