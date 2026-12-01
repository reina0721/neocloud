#!/usr/bin/env node
// 使用原生 Linux Docker 和真实签名附件，只操作本次生成的独立 Compose 实例。
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    "release-dir": { type: "string" },
    version: { type: "string" },
    commit: { type: "string" },
    arch: { type: "string" },
    "previous-dir": { type: "string" },
    "previous-version": { type: "string" },
    "previous-commit": { type: "string" },
    "apply-public-update": { type: "boolean" },
    trace: { type: "string" },
  },
});

assert.equal(process.platform, "linux");
assert.equal({ x64: "amd64", arm64: "arm64" }[process.arch], values.arch);
assert.ok(values["release-dir"] && values["previous-dir"]);
assert.ok(
  process.env.NEOCLOUD_OFFLINE_TRUST_DIR && process.env.NEOCLOUD_COSIGN,
);
const trust = resolve(process.env.NEOCLOUD_OFFLINE_TRUST_DIR);
const release = {
  directory: resolve(values["release-dir"]),
  version: values.version,
  commit: values.commit,
};
const previous = {
  directory: resolve(values["previous-dir"]),
  version: values["previous-version"],
  commit: values["previous-commit"],
};
for (const item of [release, previous]) {
  assert.match(item.version, /^v\d+\.\d+\.\d+$/);
  assert.match(item.commit, /^[a-f0-9]{40}$/);
}
const tracePath = values.trace ? resolve(values.trace) : undefined;
const trace = {
  platform: { os: process.platform, arch: values.arch },
  previous: { version: previous.version, commit: previous.commit },
  target: { version: release.version, commit: release.commit },
  phase: "platform",
  switches: [],
};

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, {
    env,
    encoding: "utf8",
    timeout: 300_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  assert.equal(
    result.status,
    0,
    `${command} 失败：${result.error?.message ?? result.stderr}`,
  );
  return result.stdout.trim();
}

function docker(...args) {
  return run("docker", args);
}

function verifyPlatform() {
  const daemon = docker("info", "--format", "{{.OSType}}/{{.Architecture}}");
  const normalized = { "linux/x86_64": "amd64", "linux/aarch64": "arm64" }[
    daemon
  ];
  assert.equal(normalized ?? daemon.split("/")[1], values.arch);
  assert.match(daemon, /^linux\//);
  trace.platform.daemon = daemon;
}

async function verifyInstaller(item) {
  const manifest = join(item.directory, "checksums.txt");
  run(process.env.NEOCLOUD_COSIGN, [
    "verify-blob",
    "--offline",
    "--new-bundle-format",
    "--trusted-root",
    join(trust, "trusted_root.json"),
    "--bundle",
    join(item.directory, "checksums.txt.sigstore.json"),
    "--certificate-identity",
    `https://github.com/reina0721/neocloud/.github/workflows/release.yml@refs/tags/${item.version}`,
    "--certificate-oidc-issuer",
    "https://token.actions.githubusercontent.com",
    manifest,
  ]);
  const digest = createHash("sha256")
    .update(await readFile(join(item.directory, "install.sh")))
    .digest("hex");
  assert.match(
    await readFile(manifest, "utf8"),
    new RegExp(`^${digest}\\s+\\*?install\\.sh$`, "m"),
  );
}

const base = await mkdtemp(join(tmpdir(), "neocloud-docker-managed-"));
const fixtures = [];
const api = "/api/console/v1";
const update = api + "/deployment/native-update";

async function fixture(label) {
  const server = createServer();
  await new Promise((ready, fail) =>
    server.once("error", fail).listen(0, "127.0.0.1", ready),
  );
  const { port } = server.address();
  await new Promise((ready) => server.close(ready));
  const project = `neocloud-ci-${randomBytes(8).toString("hex")}`;
  const root = join(base, label);
  const data = join(base, label + "-data");
  fixtures.push({ project, root, data });
  const origin = `http://127.0.0.1:${port}`;
  const credentials = {
    email: "managed-release@neocloud.test",
    password: randomBytes(24).toString("base64url"),
  };
  const cookies = new Map();
  let csrf = "";

  async function request(path, method = "GET", json, timeoutMs = 10_000) {
    const response = await fetch(origin + path, {
      method,
      headers: {
        Origin: origin,
        Cookie: [...cookies.values()].join("; "),
        "X-CSRF-Token": csrf,
        "Sec-Fetch-Site": "same-origin",
        ...(json === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";", 1)[0];
      cookies.set(pair.slice(0, pair.indexOf("=")), pair);
    }
    return response;
  }

  async function checked(path, method, json) {
    const response = await request(path, method, json);
    assert.ok(
      response.ok,
      `${method ?? "GET"} ${path} 返回 HTTP ${response.status}`,
    );
    return response;
  }

  async function setup() {
    const setupToken = (
      await readFile(join(root, ".control/setup-token"), "utf8")
    ).trim();
    csrf = (await (await checked(api + "/auth/csrf")).json()).token;
    await checked(api + "/auth/setup", "POST", {
      ...credentials,
      name: "托管发布验收",
      setupToken,
    });
    await checked(api + "/auth/login", "POST", credentials);
    csrf = (await (await checked(api + "/auth/csrf")).json()).token;
  }

  return {
    root,
    data,
    project,
    port,
    origin,
    credentials,
    request,
    checked,
    setup,
  };
}

function install(f, source, command, ...options) {
  run(
    "bash",
    [
      join(source.directory, "install.sh"),
      command,
      "--dir",
      f.root,
      "--version",
      source.version,
      "--release-dir",
      source.directory,
      "--trust-dir",
      trust,
      ...options,
    ],
    f.ca ? { ...process.env, CURL_CA_BUNDLE: f.ca } : process.env,
  );
}

function initialOptions(f) {
  return [
    "--name",
    f.project,
    "--data-dir",
    f.data,
    "--bind",
    "127.0.0.1",
    "--port",
    String(f.port),
    "--public-url",
    f.origin,
    ...(f.ca ? [] : ["--allow-http"]),
  ];
}

function containerIdentity(f) {
  const running = docker(
    "ps",
    "--format",
    '{{.ID}} {{.Label "com.docker.compose.service"}}',
    "--filter",
    `label=com.docker.compose.project=${f.project}`,
  );
  assert.match(running, /^[0-9a-f]+ managed$/, "只应有一个托管服务容器运行");
  const [id] = running.split(" ");
  const fields = docker(
    "inspect",
    "--format",
    "{{.Id}} {{.State.StartedAt}} {{.State.Pid}}",
    id,
  );
  const matched = /^([0-9a-f]{64}) (\S+) ([1-9]\d*)$/.exec(fields);
  assert.ok(matched, "Docker 未返回运行中容器的有效身份");
  const [, fullID, startedAt, pid] = matched;
  assert.ok(Date.parse(startedAt) > 0, "Docker 未返回有效的启动时间");
  return { id: fullID, startedAt, pid: Number(pid) };
}

function recordIdentity({ id, startedAt }) {
  return { id, startedAt };
}

function verifyContainerIdentity(before, after) {
  assert.equal(after.id, before.id, "应用换版更换了托管容器");
  assert.equal(after.startedAt, before.startedAt, "应用换版重启了托管容器");
  assert.equal(after.pid, before.pid, "应用换版改变了容器在宿主机上的 PID");
}

function verifyDataMount(container, data) {
  const mounts = JSON.parse(
    docker("inspect", "--format", "{{json .Mounts}}", container),
  );
  const mountedData = mounts.filter(
    (mount) => mount.Destination === "/app/.data",
  );
  assert.equal(mountedData.length, 1, "容器须有唯一的数据挂载");
  const [mount] = mountedData;
  assert.equal(mount.Type, "bind");
  assert.equal(mount.Source, data, "容器没有沿用原数据目录");
  assert.equal(mount.RW, true);
}

async function verifyManaged(f, source) {
  const build = await (await f.checked("/management/build")).json();
  assert.equal(build.version, source.version);
  assert.equal(build.commit, source.commit);
  assert.equal(
    (await (await f.checked("/management/readyz")).json()).status,
    "pass",
  );
  assert.equal(
    (await (await f.checked("/api/host/v1/web-build")).json()).buildId,
    source.commit,
  );
  assert.match(
    await (await f.checked("/system-tools/update")).text(),
    /<html[\s>]/i,
  );
  const state = await (await f.checked(update)).json();
  assert.equal(state.current, source.version);
  assert.equal(state.webVersion, source.version);
  assert.equal(state.webBuildId, source.commit);
  assert.equal(state.canApply, true);
  return {
    goVersion: build.version,
    goCommit: build.commit,
    webVersion: state.webVersion,
    webBuildId: state.webBuildId,
  };
}

async function migrateBehindHTTPS() {
  const f = await fixture("https");
  const key = join(base, "proxy-key.pem");
  f.ca = join(base, "proxy-cert.pem");
  run("openssl", [
    "req",
    "-x509",
    "-nodes",
    "-newkey",
    "rsa:2048",
    "-days",
    "1",
    "-subj",
    "/CN=127.0.0.1",
    "-addext",
    "subjectAltName=IP:127.0.0.1",
    "-keyout",
    key,
    "-out",
    f.ca,
  ]);
  // 保持代理在独立进程中，安装器执行同步探测时仍能接收请求。
  const proxy = spawn(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
    import { readFileSync } from 'node:fs';
    import { request } from 'node:http';
    import { createServer } from 'node:https';
    const [key, cert, port] = process.argv.slice(1);
    const proxy = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
      const headers = { ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-for': req.socket.remoteAddress };
      delete headers.forwarded;
      delete headers['x-forwarded-host'];
      delete headers['x-forwarded-port'];
      const upstream = request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers }, (response) => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      });
      upstream.on('error', () => { res.writeHead(502); res.end(); });
      req.pipe(upstream);
    });
    proxy.listen(0, '127.0.0.1', () => process.send(proxy.address().port));
  `,
      key,
      f.ca,
      String(f.port),
    ],
    { stdio: ["ignore", "ignore", "inherit", "ipc"] },
  );
  try {
    const [port] = await once(proxy, "message", {
      signal: AbortSignal.timeout(10_000),
    });
    f.origin = `https://127.0.0.1:${port}`;
    const curl = (...args) =>
      run("curl", [
        "--silent",
        "--show-error",
        "--noproxy",
        "*",
        "--cacert",
        f.ca,
        "--max-time",
        "15",
        ...args,
      ]);
    install(f, previous, "install", ...initialOptions(f));
    assert.equal(
      JSON.parse(curl("--fail", f.origin + "/management/build")).commit,
      previous.commit,
    );
    install(
      f,
      release,
      "migrate-managed",
      "--initial-release-dir",
      previous.directory,
    );
    assert.equal(
      JSON.parse(curl("--fail", f.origin + "/api/host/v1/web-build")).buildId,
      previous.commit,
    );
    const csrfHeaders = join(base, "https-csrf-headers");
    const { token: csrf } = JSON.parse(
      curl(
        "--fail",
        "--dump-header",
        csrfHeaders,
        f.origin + api + "/auth/csrf",
      ),
    );
    assert.match(csrf, /^[a-f0-9]{64}$/);
    const cookie = /^set-cookie:[ \t]*([^;\r\n]+);/im.exec(
      await readFile(csrfHeaders, "utf8"),
    )?.[1];
    assert.ok(cookie?.endsWith(`=${csrf}`), "HTTPS 入口未发出 CSRF Cookie");
    assert.equal(
      curl(
        "--output",
        "/dev/null",
        "--write-out",
        "%{http_code}",
        "--header",
        `Origin: ${f.origin}`,
        "--cookie",
        cookie,
        "--header",
        `X-CSRF-Token: ${csrf}`,
        "--header",
        "Content-Type: application/json",
        "--data",
        "{}",
        f.origin + update + "/jobs",
      ),
      "401",
    );
    const forged = docker(
      "run",
      "--rm",
      "--pull",
      "never",
      "--network",
      `${f.project}_default`,
      `neocloud-web:${previous.version}-${values.arch}`,
      "node",
      "-e",
      `
        const [address, cookie, csrf] = process.argv.slice(1);
        const origin = new URL(address);
        require('node:http').request('http://managed:8080${update}/jobs', {
          method: 'POST', headers: { Host: origin.host, Origin: origin.origin, 'X-Forwarded-Proto': 'https',
            Cookie: cookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
        }, (res) => { console.log(res.statusCode); res.resume(); }).end('{}');
      `,
      f.origin,
      cookie,
      csrf,
    );
    assert.equal(forged, "403", "普通容器不能伪装成 HTTPS 反向代理");
  } finally {
    if (proxy.pid && proxy.exitCode === null && proxy.signalCode === null) {
      const exited = once(proxy, "exit");
      proxy.kill();
      await exited;
    }
  }
}

async function restartWithoutNetwork(f) {
  const { id: running } = containerIdentity(f);
  const [config] = JSON.parse(docker("inspect", running));
  const env = join(base, "offline.env");
  assert.ok(config.Config.Env.every((value) => !/[\r\n]/.test(value)));
  await writeFile(env, config.Config.Env.join("\n") + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  const mounts = [];
  for (const mount of config.Mounts) {
    assert.equal(mount.Type, "bind");
    assert.ok(mount.Source === f.data || mount.Source.startsWith(f.root + "/"));
    mounts.push(
      "--mount",
      `type=bind,source=${mount.Source},target=${mount.Destination}${mount.RW ? "" : ",readonly"}`,
    );
  }
  run("bash", [join(f.root, "install.sh"), "stop"]);
  const id = docker(
    "run",
    "--detach",
    "--pull",
    "never",
    "--network",
    "none",
    "--init",
    "--label",
    `com.docker.compose.project=${f.project}`,
    "--env-file",
    env,
    ...mounts,
    config.Image,
    "--full",
    "--root",
    "/app",
  );
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const status = spawnSync(
      "docker",
      ["exec", id, "/app/neocloud-host", "--build-info"],
      {
        encoding: "utf8",
        timeout: 10_000,
      },
    );
    if (status.error) throw status.error;
    if (status.status === 0) {
      const build = JSON.parse(status.stdout);
      assert.equal(build.version, release.version);
      assert.equal(build.commit, release.commit);
      docker("stop", id);
      docker("container", "rm", id);
      await rm(env);
      run("bash", [join(f.root, "install.sh"), "start"]);
      return verifyManaged(f, release);
    }
    await delay(1000);
  }
  assert.fail("隔离网络后的托管容器未能从已验签缓存启动");
}

async function createFixtureFile(f, name, text) {
  const file = await (
    await f.checked(api + "/native/files/text", "POST", {
      name,
      key: randomUUID(),
      parentId: "",
      text,
    })
  ).json();
  assert.ok(typeof file.id === "string" && file.id.length > 0);
  const content = Buffer.from(text, "utf8");
  return {
    path: api + "/native/files/" + file.id + "/content",
    content,
    sha256: createHash("sha256").update(content).digest("hex"),
  };
}

async function verifyFixtureFile(f, file) {
  const actual = Buffer.from(await (await f.checked(file.path)).arrayBuffer());
  const sha256 = createHash("sha256").update(actual).digest("hex");
  assert.ok(actual.equals(file.content), "验收文件内容发生变化");
  assert.equal(sha256, file.sha256, "验收文件 SHA-256 发生变化");
  return sha256;
}

const updateFailureStages = new Set(["preparing", "migrating", "handoff"]);
const updatePhases = new Set([
  ...updateFailureStages,
  "committed",
  "succeeded",
  "canceled",
  "failed",
  "interrupted",
]);

function publicJobEvidence(job) {
  return {
    jobPhase: updatePhases.has(job.phase) ? job.phase : "unknown",
    ...(updateFailureStages.has(job.failureStage)
      ? { failureStage: job.failureStage }
      : {}),
    targetRecorded: typeof job.target === "string" && job.target !== "",
  };
}

function classifyHostJobResult(result) {
  if (typeof result !== "string") return { category: "unclassified" };
  const requests = {
    正式版标签: "latest-tag",
    正式版列表: "release-list",
    发布说明: "release-notes",
    校验清单: "checksums",
    签名附件: "signature",
    发布归档: "archive",
    正式产物: "unknown",
  };
  const status = /^(正式版标签|正式版列表|发布说明|校验清单|签名附件|发布归档|正式产物)请求失败，HTTP ([1-5]\d{2})(（GitHub 请求受限）)?\r?$/m.exec(result);
  if (status)
    return {
      category: status[3] ? "release-rate-limit" : "release-http",
      request: requests[status[1]],
      httpStatus: Number(status[2]),
    };
  if (/^初始化 Sigstore 原生升级信任失败:/m.test(result))
    return { category: "trust-initialization" };
  if (/^正式(?:产物离线|发布)签名验证失败:/m.test(result))
    return { category: "signature-verification" };
  if (
    /^(?:已检查的发行包未声明从当前构建在线升级|上一个版本未通过当前发行版的兼容契约核对)/m.test(
      result,
    )
  )
    return { category: "compatibility" };
  if (
    /context deadline exceeded|i\/o timeout|TLS handshake timeout/.test(result)
  )
    return { category: "timeout" };
  if (/connection reset by peer|connection refused|no such host/.test(result))
    return { category: "transport" };
  return { category: "unclassified" };
}

function readHostJobDiagnostic(container, source, id) {
  try {
    // 只查询这次操作前核对过的容器，当前版本的 CLI 通过本机 socket 读取任务。
    const result = spawnSync(
      "docker",
      [
        "exec",
        container.id,
        `/app/.native-upgrade/versions/managed-full/${source.version}/neocloud`,
        "update",
        "status",
        "--root",
        "/app",
      ],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 8_000,
        maxBuffer: 64 * 1024,
        killSignal: "SIGKILL",
      },
    );
    if (result.status !== 0 || result.error) return { status: "unavailable" };
    const job = JSON.parse(result.stdout)?.job;
    if (job?.id !== id) return { status: "job-mismatch" };
    return {
      status: "matched",
      ...publicJobEvidence(job),
      ...classifyHostJobResult(job.result),
    };
  } catch {
    return { status: "unavailable" };
  }
}

async function waitForUpdateJob(f, id) {
  const deadline = performance.now() + 180_000;
  for (;;) {
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0) break;
    let response;
    let state;
    try {
      response = await f.request(
        update,
        "GET",
        undefined,
        Math.min(remaining, 10_000),
      );
      if (response.ok) state = await response.json();
      else await response.body?.cancel().catch(() => {});
    } catch (error) {
      if (
        !(error instanceof TypeError) &&
        error?.name !== "TimeoutError" &&
        error?.name !== "AbortError"
      )
        throw new Error("无法读取有效的原生更新状态");
    }
    // 交接期间允许短暂的传输中断或网关不可用，但失败仅在等待时限内重试。
    if (response && !response.ok && ![502, 503, 504].includes(response.status))
      throw new Error(`读取原生更新状态失败，HTTP ${response.status}`);
    if (state?.job?.id === id && state.job.done === true) return state;
    const pause = Math.min(1000, Math.ceil(deadline - performance.now()));
    if (pause > 0) await delay(pause);
  }
  throw new Error("未能在验收时限内读到匹配任务的结束状态");
}

async function exerciseBrowserUpdate(f, originalContainer, verifyRetainedData) {
  const fromFrontend = createRequire(
    new URL("../frontend/package.json", import.meta.url),
  );
  const { chromium, expect } = fromFrontend("@playwright/test");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      baseURL: f.origin,
      locale: "zh-CN",
    });
    const page = await context.newPage();
    const pagePath = "/system-tools/update";
    const session = async () => {
      const response = await page.request.get(api + "/auth/session");
      assert.equal(response.status(), 200);
      return (await response.json()).sessionId;
    };
    await page.goto(pagePath);
    await expect(page).toHaveURL(/\/login\?/);
    await page.getByLabel(/^(邮箱|Email)$/i).fill(f.credentials.email);
    await page.getByLabel(/^(密码|Password)$/i).fill(f.credentials.password);
    await page.getByRole("button", { name: /^(登录|Sign in)$/i }).click();
    await expect(page).toHaveURL(new URL(pagePath, f.origin).href);
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { name: /^(系统更新|System Update)$/i }),
    ).toBeVisible();
    const versionLabel = (version) =>
      main.getByText(`Go ${version} · Web ${version}`, { exact: true });
    await expect(versionLabel(previous.version)).toBeVisible();
    const originalSession = await session();
    assert.ok(
      typeof originalSession === "string" && originalSession.length > 0,
    );

    async function switchVersion(operation, label, source, target, newFile) {
      trace.phase = operation;
      const before = containerIdentity(f);
      verifyContainerIdentity(originalContainer, before);
      const evidence = {
        operation,
        from: { version: source.version, commit: source.commit },
        to: { version: target.version, commit: target.commit },
        before: recordIdentity(before),
      };
      trace.switches.push(evidence);
      await main.getByRole("button", { name: label }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      const [response] = await Promise.all([
        page.waitForResponse((res) => {
          const address = new URL(res.url());
          return (
            address.origin === f.origin &&
            address.pathname === update + "/jobs" &&
            res.request().method() === "POST"
          );
        }),
        dialog.getByRole("button", { name: label }).click(),
      ]);
      assert.equal(response.status(), 202);
      const accepted = await response.json().catch(() => null);
      const id = accepted?.id;
      assert.ok(
        typeof id === "string" && /^[a-f0-9]{32}$/.test(id),
        "更新提交未返回有效任务 ID",
      );
      try {
        const state = await waitForUpdateJob(f, id);
        Object.assign(evidence, publicJobEvidence(state.job));
        assert.equal(
          evidence.jobPhase,
          "succeeded",
          `${operation} 任务执行失败`,
        );
        assert.ok(
          state.current === target.version &&
            state.job.target === target.version &&
            state.job.action ===
              (operation === "upgrade" ? "apply" : "rollback"),
          `${operation} 完成后的任务或当前版本与预期不符`,
        );
      } catch (error) {
        evidence.hostDiagnostic = readHostJobDiagnostic(before, source, id);
        throw error;
      }
      await expect(versionLabel(target.version)).toBeVisible({
        timeout: 180_000,
      });
      assert.ok((await session()) === originalSession, "浏览器会话发生变化");
      const after = containerIdentity(f);
      evidence.after = recordIdentity(after);
      verifyContainerIdentity(before, after);
      evidence.build = await verifyManaged(f, target);
      evidence.retained = await verifyRetainedData(after, newFile);
      return evidence;
    }

    const applied = await switchVersion(
      "upgrade",
      /^(升级|Upgrade)$/i,
      previous,
      release,
    );
    await page.reload();
    await expect(versionLabel(release.version)).toBeVisible();
    assert.ok(
      (await session()) === originalSession,
      "升级后刷新更换了浏览器会话",
    );
    trace.phase = "write-after-upgrade";
    const upgradedFile = await createFixtureFile(
      f,
      "managed-release-upgraded.txt",
      "新版写入并由回退版本读取 " + randomUUID(),
    );
    applied.createdFileSha256 = await verifyFixtureFile(f, upgradedFile);
    await switchVersion(
      "rollback",
      /^(回退|Roll back)$/i,
      release,
      previous,
      upgradedFile,
    );
    await page.reload();
    await expect(versionLabel(previous.version)).toBeVisible();
    assert.ok(
      (await session()) === originalSession,
      "回退后刷新更换了浏览器会话",
    );
    verifyContainerIdentity(originalContainer, containerIdentity(f));
  } finally {
    await browser.close();
  }
}

let failure;
try {
  verifyPlatform();
  trace.phase = "signatures";
  await verifyInstaller(release);
  await verifyInstaller(previous);
  trace.phase = "fresh-install";
  const fresh = await fixture("fresh");
  install(
    fresh,
    release,
    "install",
    "--runtime",
    "managed",
    ...initialOptions(fresh),
  );
  assert.equal((await fresh.request(update)).status, 401);
  await fresh.setup();
  trace.fresh = { build: await verifyManaged(fresh, release) };
  trace.phase = "offline-restart";
  trace.fresh.offlineRestart = await restartWithoutNetwork(fresh);

  trace.phase = "legacy-install";
  const migrated = await fixture("migrated");
  install(migrated, previous, "install", ...initialOptions(migrated));
  await migrated.setup();
  const legacyBackend = docker(
    "ps",
    "--quiet",
    "--filter",
    `label=com.docker.compose.project=${migrated.project}`,
    "--filter",
    "label=com.docker.compose.service=backend",
  );
  assert.match(legacyBackend, /^[0-9a-f]+$/);
  verifyDataMount(legacyBackend, migrated.data);
  const configurationBefore = await readFile(
    join(migrated.root, "runtime.env"),
  );
  const owner = await (await migrated.checked(api + "/auth/session")).json();
  assert.ok(typeof owner.sessionId === "string" && owner.sessionId.length > 0);
  const originalFile = await createFixtureFile(
    migrated,
    "managed-release.txt",
    "迁移保留文件 " + randomUUID(),
  );
  trace.adoption = {
    originalFileSha256: await verifyFixtureFile(migrated, originalFile),
  };

  trace.phase = "adoption";
  install(
    migrated,
    release,
    "migrate-managed",
    "--initial-release-dir",
    previous.directory,
  );
  async function verifyRetainedData(container, upgradedFile) {
    const currentConfiguration = await readFile(
      join(migrated.root, "runtime.env"),
    );
    assert.ok(
      currentConfiguration.equals(configurationBefore),
      "runtime.env 发生变化",
    );
    assert.equal(
      (await readFile(join(migrated.root, ".control/project"), "utf8")).trim(),
      migrated.project,
    );
    assert.equal(
      (await readFile(join(migrated.root, ".control/data-dir"), "utf8")).trim(),
      migrated.data,
    );
    verifyDataMount(container.id, migrated.data);
    const session = await (
      await migrated.checked(api + "/auth/session")
    ).json();
    assert.ok(
      session.sessionId === owner.sessionId,
      "接管前的所有者会话发生变化",
    );
    return {
      runtimeEnvUnchanged: true,
      projectUnchanged: true,
      dataMountUnchanged: true,
      ownerSessionUnchanged: true,
      originalFileSha256: await verifyFixtureFile(migrated, originalFile),
      ...(upgradedFile && {
        upgradedFileSha256: await verifyFixtureFile(migrated, upgradedFile),
      }),
    };
  }
  const adoptedContainer = containerIdentity(migrated);
  trace.adoption.container = recordIdentity(adoptedContainer);
  trace.adoption.retained = await verifyRetainedData(adoptedContainer);
  trace.adoption.build = await verifyManaged(migrated, previous);

  if (values["apply-public-update"]) {
    trace.phase = "browser-login";
    await exerciseBrowserUpdate(migrated, adoptedContainer, verifyRetainedData);
  } else {
    trace.phase = "https-adoption";
    await migrateBehindHTTPS();
    trace.httpsAdoption = {
      trustedProxyVerified: true,
      forgedProxyRejected: true,
    };
  }
  trace.phase = "complete";
} catch (error) {
  failure = error;
}

try {
  for (const { project, root, data } of fixtures) {
    const filter = `label=com.docker.compose.project=${project}`;
    const containers = docker("ps", "-aq", "--filter", filter);
    if (containers)
      docker("container", "rm", "--force", ...containers.split(/\s+/));
    const networks = docker("network", "ls", "-q", "--filter", filter);
    if (networks) docker("network", "rm", ...networks.split(/\s+/));
    const reservation = project + "-instance";
    if (
      docker("volume", "ls", "--format", "{{.Name}}")
        .split("\n")
        .includes(reservation)
    ) {
      const owner = createHash("sha256")
        .update([root, project, data].join("\0"))
        .digest("hex");
      assert.equal(
        docker(
          "volume",
          "inspect",
          "--format",
          '{{index .Labels "io.neocloud.release.owner"}}',
          reservation,
        ),
        owner,
      );
      docker("volume", "rm", reservation);
    }
  }
  if (!failure) {
    // SQLite 和存储目录由镜像的非 root 账号拥有，清理限制在本次验收挂载。
    docker(
      "run",
      "--rm",
      "--pull",
      "never",
      "--user",
      "0:0",
      "--network",
      "none",
      "--mount",
      `type=bind,source=${base},target=/fixture`,
      `neocloud-web:${previous.version}-${values.arch}`,
      "node",
      "-e",
      'const fs=require("node:fs");for(const name of fs.readdirSync("/fixture"))fs.rmSync("/fixture/"+name,{recursive:true,force:true})',
    );
    await rm(base, { recursive: true, force: true });
  }
  trace.cleanup = failure ? "fixture-data-retained" : "removed";
} catch (error) {
  trace.cleanup = "failed";
  failure = failure
    ? new AggregateError([failure, error], "验收和清理均失败")
    : error;
}
if (tracePath) {
  try {
    trace.result = failure ? "failed" : "passed";
    await writeFile(tracePath, JSON.stringify(trace, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
  } catch (error) {
    failure = failure
      ? new AggregateError([failure, error], "验收和证据写入均失败")
      : error;
  }
}
if (failure) {
  console.error("验收目录：" + base);
  throw failure;
}
console.log(
  `签名 Docker 托管包验收通过 ${release.version} linux/${values.arch}，覆盖安装、无网络重启、旧实例接管${values["apply-public-update"] ? "和网页在线升级与回退" : "及 HTTPS 代理接管"}。`,
);
