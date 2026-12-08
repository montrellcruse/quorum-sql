import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';

// Use a child so real global OTel providers/instrumentations never leak into
// other tests. The collector is loopback-only and receives synthetic data.
test('configured tracing exports a real span and flushes it on SIGTERM', { timeout: 15000 }, async () => {
  const requests = [];
  const collector = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ path: req.url, contentType: req.headers['content-type'], body: Buffer.concat(chunks) });
    res.writeHead(200, { 'content-type': req.headers['content-type'] });
    res.end(req.headers['content-type']?.includes('json') ? '{}' : '');
  });
  await new Promise(resolve => collector.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${collector.address().port}`;
  const script = `
    const { initTracing, getTracingEnabled } = await import('./dist/observability/tracing.js');
    initTracing();
    if (!getTracingEnabled()) throw new Error('Tracing did not enable');
    const { trace } = await import('@opentelemetry/api');
    const span = trace.getTracer('synthetic-compatibility-check').startSpan('synthetic-held-upgrade');
    span.setAttribute('fixture.synthetic', true);
    span.end();
    process.emit('SIGTERM');
  `;
  const env = {
    OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
    OTEL_SERVICE_NAME: 'quorum-compatibility-fixture',
    OTEL_METRICS_EXPORTER: 'none',
    OTEL_LOGS_EXPORTER: 'none',
  };
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    cwd: new URL('../', import.meta.url), env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
  try {
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    assert.equal(code, 0, output);
    assert.match(output, /SDK shut down successfully/);
    assert.ok(requests.some(request => request.path === '/v1/traces'));
    const delivered = requests.find(request => request.path === '/v1/traces');
    assert.match(delivered.contentType, /application\/json/);
    const resources = JSON.parse(delivered.body.toString('utf8')).resourceSpans;
    assert.ok(resources.some(resource => resource.resource.attributes.some(attribute => attribute.key === 'service.name' && attribute.value.stringValue === 'quorum-compatibility-fixture')));
    const spans = resources.flatMap(resource => resource.scopeSpans ?? []).flatMap(scope => scope.spans ?? []);
    const span = spans.find(value => value.name === 'synthetic-held-upgrade');
    assert.ok(span, 'The actual exporter must deliver the synthetic span');
    assert.match(span.traceId, /^[a-f0-9]{32}$/i);
    assert.ok(span.attributes.some(attribute => attribute.key === 'fixture.synthetic' && attribute.value.boolValue === true));

  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) child.kill('SIGKILL');
    await new Promise(resolve => collector.close(resolve));
  }
});
