import { afterEach, describe, expect, it, vi } from 'vitest';
import { canOpenMaintenance } from '@neocloud/surface/administration';
import { createRuntimePort } from '../administration/runtime-backend';

const metadata = () => Promise.resolve({ configuration: [], capabilities: [] });
const build = {
  version: 'dev',
  commit: 'unknown',
  buildTime: 'unknown',
  goVersion: 'go1.26.10',
  dirty: true,
};
function response(value: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(value), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

describe('独立运行信息读取', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('只有同源维护网关和所有者响应均通过才返回维护入口', async () => {
    vi.stubGlobal('location', new URL('http://drive.test:4180/system/update'));
    for (const status of [404, 200]) {
      const request = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(null, {
          status,
          headers: {
            'X-NeoCloud-Maintenance-Connection': 'restricted',
            'X-NeoCloud-Maintenance-Upgrade-Request': '1',
          },
        }),
      );
      const port = createRuntimePort(metadata, () => 'account', request);
      await expect(port.maintenanceAccess()).resolves.toBe('gateway-unavailable');
      expect(request).toHaveBeenCalledTimes(1);
    }
    const failedGateway = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 503 }));
    await expect(
      createRuntimePort(metadata, () => 'account', failedGateway).maintenanceAccess(),
    ).rejects.toMatchObject({ code: 'unavailable' });
    expect(failedGateway).toHaveBeenCalledTimes(1);
    vi.stubGlobal('location', new URL('https://drive.test:4180/system/update'));
    for (const [status, outcome] of [
      [200, 'owner-verified'],
      [403, 'owner-required'],
      [401, 'unauthenticated'],
      [503, 'unavailable'],
    ] as const) {
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(null, {
            headers: {
              'X-NeoCloud-Maintenance': '1',
              'X-NeoCloud-Maintenance-Connection': 'allowed',
            },
          }),
        )
        .mockResolvedValueOnce(new Response(null, { status }));
      const port = createRuntimePort(metadata, () => 'account', request);
      if (status === 200 || status === 403)
        await expect(port.maintenanceAccess()).resolves.toBe(outcome);
      else await expect(port.maintenanceAccess()).rejects.toMatchObject({ code: outcome });
      expect(request).toHaveBeenNthCalledWith(1, '/maintenance', {
        method: 'HEAD',
        cache: 'no-store',
      });
      expect(request).toHaveBeenNthCalledWith(2, '/api/console/v1/deployment/owner', {
        cache: 'no-store',
      });
    }
  });
  it.each([
    ['http://drive.test:4180', undefined, 200, 'connection-restricted', 1],
    ['http://192.0.2.4:4180', 'allowed', 200, 'connection-restricted', 1],
    ['https://drive.test:4180', 'restricted', 200, 'connection-restricted', 1],
    ['https://drive.test:4180', undefined, 200, 'connection-unverified', 2],
    ['https://drive.test:4180', 'allowed, restricted', 200, 'connection-unverified', 2],
    ['https://drive.test:4180', undefined, 403, 'owner-required', 2],
    ['http://localhost:4180', undefined, 200, 'connection-unverified', 2],
    ['http://127.0.0.2:4180', 'allowed', 200, 'owner-verified', 2],
    ['http://[::1]:4180', undefined, 200, 'connection-unverified', 2],
    ['http://[::ffff:127.0.0.1]:4180', 'allowed', 200, 'owner-verified', 2],
    ['http://localhost.drive.test:4180', undefined, 200, 'connection-restricted', 1],
    [undefined, 'allowed', 200, 'connection-restricted', 1],
  ] as const)(
    '按浏览器地址 %s 和连接标记 %s 核对维护入口',
    async (address, connection, ownerStatus, expected, requests) => {
      vi.stubGlobal('location', address ? new URL(address) : undefined);
      const headers = new Headers({ 'X-NeoCloud-Maintenance': '1' });
      if (connection) headers.set('X-NeoCloud-Maintenance-Connection', connection);
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { headers }))
        .mockResolvedValueOnce(new Response(null, { status: ownerStatus }));
      await expect(
        createRuntimePort(metadata, () => 'owner', request).maintenanceAccess(),
      ).resolves.toBe(expected);
      expect(request).toHaveBeenCalledTimes(requests);
    },
  );
  it.each([
    ['http://drive.test:4180', 'restricted', '1', 'public-upgrade-request'],
    ['http://drive.test:4180', 'restricted', '1, 0', 'connection-restricted'],
    ['http://drive.test:4180', 'allowed', '1', 'connection-restricted'],
    ['http://localhost:4180', 'restricted', '1', 'connection-restricted'],
    ['https://drive.test:4180', 'restricted', '1', 'connection-restricted'],
    [undefined, 'restricted', '1', 'connection-restricted'],
  ] as const)(
    '仅在非回环 HTTP %s 上接受明确的升级申请能力',
    async (address, connection, upgradeRequest, expected) => {
      vi.stubGlobal('location', address ? new URL(address) : undefined);
      const request = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(null, {
          headers: {
            'X-NeoCloud-Maintenance': '1',
            'X-NeoCloud-Maintenance-Connection': connection,
            'X-NeoCloud-Maintenance-Upgrade-Request': upgradeRequest,
          },
        }),
      );
      const access = await createRuntimePort(
        metadata,
        () => 'account',
        request,
      ).maintenanceAccess();
      expect(access).toBe(expected);
      expect(canOpenMaintenance(access)).toBe(false);
      expect(request.mock.calls.map(([path]) => path)).toEqual(['/maintenance']);
    },
  );
  it('503 的合法 fail 是探针结果，其他 HTTP 错误、无效协议与矛盾结果保留失败语义', async () => {
    for (const [status, body, expected] of [
      [200, { status: 'pass' }, 'pass'],
      [503, { status: 'fail' }, 'fail'],
      [200, { status: 'fail' }, 'protocol'],
      [503, { status: 'pass' }, 'protocol'],
      [503, {}, 'protocol'],
      [403, { status: 'fail' }, 'forbidden'],
      [401, {}, 'unauthenticated'],
      [500, {}, 'unavailable'],
    ] as const) {
      const request = vi.fn<typeof fetch>(async () => response(body, status));
      const port = createRuntimePort(metadata, () => 'owner', request);
      if (expected === 'pass' || expected === 'fail')
        expect(await port.probe('readiness')).toEqual({ status: expected });
      else await expect(port.probe('readiness')).rejects.toMatchObject({ code: expected });
      expect(request).toHaveBeenCalledWith(
        '/management/readyz',
        expect.objectContaining({ credentials: 'include', cache: 'no-store' }),
      );
    }
  });
  it('各读取使用实际 typed 端点，原始文本只由显式读取调用', async () => {
    const request = vi.fn<typeof fetch>(async (input) => {
      if (input === '/management/build') return response(build);
      if (input === '/management/metrics-summary')
        return response({
          items: [{ key: 'go_goroutines', value: 8, unit: 'count' }],
          asOf: '2026-11-11T12:00:00Z',
        });
      if (input === '/management/metrics') return new Response('# HELP sample\nsample 8\n');
      return response({ status: 'pass' });
    });
    const port = createRuntimePort(metadata, () => 'owner', request);
    expect(await port.build()).toEqual(build);
    expect((await port.metrics()).items[0]?.value).toBe(8);
    expect(await port.probe('liveness')).toEqual({ status: 'pass' });
    expect(request.mock.calls.map((call) => call[0])).toEqual([
      '/management/build',
      '/management/metrics-summary',
      '/management/livez',
    ]);
    expect(await port.metricsText()).toContain('sample 8');
  });
  it('响应内容受限且须校验，错误不伪装为零值或空列表', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() =>
        response({ items: [{ key: 'x', value: '8', unit: 'count' }], asOf: 'invalid' }),
      )
      .mockResolvedValueOnce(new Response('{broken'))
      .mockResolvedValueOnce(new Response('x'.repeat(1024 * 1024 + 1)));
    const port = createRuntimePort(metadata, () => 'owner', request);
    await expect(port.metrics()).rejects.toMatchObject({ code: 'protocol' });
    await expect(port.diagnostics()).rejects.toMatchObject({ code: 'protocol' });
    await expect(port.metricsText()).rejects.toMatchObject({ code: 'limit' });
    await expect(
      createRuntimePort(() => Promise.resolve({ configuration: null })).metadata(),
    ).rejects.toMatchObject({ code: 'protocol' });
  });
  it('账号变化后不交付旧响应或旧错误，未登录不发送请求', async () => {
    let owner: string | null = null;
    const request = vi.fn<typeof fetch>();
    const port = createRuntimePort(metadata, () => owner, request);
    await expect(port.build()).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(request).not.toHaveBeenCalled();
    owner = 'first';
    request.mockImplementationOnce(async () => {
      owner = 'second';
      return response(build);
    });
    await expect(port.build()).rejects.toMatchObject({ code: 'unauthenticated' });
    request.mockImplementationOnce(async () => {
      owner = null;
      return response({}, 403);
    });
    await expect(port.build()).rejects.toMatchObject({ code: 'unauthenticated' });
  });
  it('调用方取消传到网络层，元数据也接收同一取消信号', async () => {
    const controller = new AbortController();
    const request = vi.fn<typeof fetch>((_input, init) => {
      expect(init?.signal).toBeDefined();
      controller.abort();
      expect(init?.signal?.aborted).toBe(true);
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    });
    const readMetadata = vi.fn(metadata);
    const port = createRuntimePort(readMetadata, () => 'owner', request);
    await expect(port.build(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    const metadataSignal = new AbortController().signal;
    await port.metadata(metadataSignal);
    expect(readMetadata).toHaveBeenCalledWith(metadataSignal);
    await expect(port.probe('liveness', controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
