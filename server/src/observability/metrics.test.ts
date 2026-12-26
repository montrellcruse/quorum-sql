import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';

describe('Metrics Module', () => {
  beforeEach(async () => {
    vi.resetModules();
    // Clear prom-client's global registry to avoid "already registered" errors
    const client = await import('prom-client');
    client.register.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('setupMetrics', () => {
    it('does nothing when metrics are disabled', async () => {
      vi.doMock('../config.js', () => ({
        observabilityConfig: {
          metricsEnabled: false,
          metricsAuthToken: null,
        },
      }));

      const { setupMetrics } = await import('./metrics.js');

      const addHook = vi.fn();
      const get = vi.fn();
      const mockFastify = { addHook, get } as unknown as FastifyInstance;

      setupMetrics(mockFastify);

      // When metrics are disabled, no hooks should be registered
      expect(addHook).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
    });

    it('records the elapsed time of an injected Fastify request', async () => {
      vi.doMock('../config.js', () => ({
        observabilityConfig: { metricsEnabled: true, metricsAuthToken: null },
      }));
      const { setupMetrics } = await import('./metrics.js');
      const app = Fastify();
      try {
        setupMetrics(app);
        let elapsed: number | undefined;
        app.addHook('onResponse', async (_req, reply) => {
          elapsed ??= reply.elapsedTime;
        });
        app.get('/items/:id', async () => ({ ok: true }));

        const response = await app.inject({ method: 'GET', url: '/items/42' });
        expect(response.statusCode).toBe(200);
        expect(elapsed).toBeGreaterThanOrEqual(0);
        const missing = await app.inject({ method: 'GET', url: '/missing?search=private-text' });
        expect(missing.statusCode).toBe(404);

        const metrics = await app.inject({ method: 'GET', url: '/metrics' });
        expect(metrics.statusCode).toBe(200);
        const labels = '{method="GET",route="/items/:id",status_code="200"}';
        expect(metrics.body).toContain(`http_request_duration_ms_count${labels} 1\n`);
        expect(metrics.body).toContain(`http_request_duration_ms_sum${labels} ${elapsed}\n`);
        expect(metrics.body).toContain('route="unmatched",status_code="404"');
        expect(metrics.body).not.toContain('/missing');
        expect(metrics.body).not.toContain('private-text');
      } finally {
        await app.close();
      }
    });

    it('rejects requests that only provide token in query string', async () => {
      vi.doMock('../config.js', () => ({
        observabilityConfig: {
          metricsEnabled: true,
          metricsAuthToken: 'secret-token',
        },
      }));

      const { setupMetrics } = await import('./metrics.js');

      const addHook = vi.fn();
      const get = vi.fn();
      const mockFastify = { addHook, get } as unknown as FastifyInstance;

      setupMetrics(mockFastify);

      const [, , handler] = get.mock.calls[0];
      const req = {
        headers: {},
        query: { token: 'secret-token' },
      };
      const reply = {
        code: vi.fn().mockReturnThis(),
        send: vi.fn().mockReturnThis(),
        header: vi.fn().mockReturnThis(),
      };

      await handler(req, reply);

      expect(reply.code).toHaveBeenCalledWith(401);
      expect(reply.send).toHaveBeenCalledWith({ error: 'Unauthorized' });
      expect(reply.header).not.toHaveBeenCalled();
    });

    it('accepts metrics token from Authorization header', async () => {
      vi.doMock('../config.js', () => ({
        observabilityConfig: {
          metricsEnabled: true,
          metricsAuthToken: 'secret-token',
        },
      }));

      const { setupMetrics } = await import('./metrics.js');

      const addHook = vi.fn();
      const get = vi.fn();
      const mockFastify = { addHook, get } as unknown as FastifyInstance;

      setupMetrics(mockFastify);

      const [, , handler] = get.mock.calls[0];
      const req = {
        headers: { authorization: 'Bearer secret-token' },
        query: { token: 'wrong-token' },
      };
      const reply = {
        code: vi.fn().mockReturnThis(),
        send: vi.fn().mockReturnThis(),
        header: vi.fn().mockReturnThis(),
      };

      const body = await handler(req, reply);

      expect(reply.code).not.toHaveBeenCalled();
      expect(reply.send).not.toHaveBeenCalled();
      expect(reply.header).toHaveBeenCalledWith('Content-Type', expect.any(String));
      expect(typeof body).toBe('string');
      expect(body).toContain('http_request_duration_ms');
    });
  });
});
