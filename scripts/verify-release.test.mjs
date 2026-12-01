import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  requiredAssets,
  selectDraft,
  verifyAssets,
} from "./verify-release.mjs";
const sha = "a".repeat(40),
  tag = "v0.1.0";

const readWorkflow = (name) =>
  readFile(new URL(`../.github/workflows/${name}.yml`, import.meta.url), "utf8")
    .then((contents) => contents.replace(/\r\n/g, "\n"));

function triggers(workflow) {
  const body = /^on:\n([\s\S]*?)(?=^\S)/m.exec(workflow)?.[1];
  assert.ok(body, "缺少工作流触发配置");
  return [...body.matchAll(/^  ([a-z_]+):/gm)].map((match) => match[1]);
}

test("主分支与候选分支推送及手动 Quality 共用完整门禁，PR 保留日常范围", async () => {
  const quality = await readWorkflow("quality");
  assert.deepEqual(triggers(quality), ["push", "pull_request", "workflow_dispatch"]);
  assert.match(quality, /^    branches: \[main, 'release-candidate\/\*\*'\]$/m);
  assert.match(
    quality,
    /^  VALIDATION_FULL: &full-quality \$\{\{ github\.event_name == 'workflow_dispatch' \|\| github\.event_name == 'push' \}\}$/m,
  );
  assert.match(quality, /^      - name: Test repository and release controls\n        if: \*full-quality$/m);
  const fullJobs = ["windows", "linux", "webui-windows", "webui-linux", "docs-windows", "docs-linux", "security"];
  for (const job of fullJobs) {
    assert.match(
      quality,
      new RegExp(`^  ${job}:\\n    if: \\*full-quality$`, "m"),
    );
  }
  assert.match(quality, /^  changes:\n    if: github\.event_name == 'pull_request'$/m);
  assert.match(quality, /oasdiff breaking/);
  assert.match(quality, /openapi-breaking:[\s\S]*?github\.event_name == 'pull_request'/);
  for (const name of ["database", "visual-review"]) {
    assert.deepEqual(triggers(await readWorkflow(name)), ["workflow_dispatch"]);
  }
});

test("公开 HTTP 维护验收由专用分支触发并使用已签名正式版", async () => {
  const container = await readWorkflow("container");
  assert.deepEqual(triggers(container), ["push", "workflow_dispatch"]);
  assert.match(container, /^    branches: \[maintenance-acceptance\/public-http, workspace-acceptance\/files, workspace-acceptance\/management\]$/m);
  for (const job of ["smoke", "web-smoke"]) {
    assert.match(
      container,
      new RegExp(`^  ${job}:\\n    if: github\\.event_name == 'workflow_dispatch'$`, "m"),
    );
  }
  const upgrade = /^  public-http-upgrade:\n([\s\S]+?)(?=^  files-acceptance:)/m.exec(container)?.[1] ?? "";
  assert.match(upgrade, /github\.event_name == 'push' && github\.ref == 'refs\/heads\/maintenance-acceptance\/public-http'/);
  assert.match(upgrade, /go-version-file: go\.mod/);
  assert.match(upgrade, /TestUpgradeIntentUnixApproval[\s\S]+gh release download/);
  assert.match(upgrade, /^      GH_REPO: reina0721\/neocloud\n      BASELINE_TAG: v0\.4\.3$/m);
  assert.match(upgrade, /gh release view[^\n]+--json tagName[\s\S]+\$target =~ [^\n]+\|\| \$target == "\$BASELINE_TAG"/);
  assert.match(upgrade, /printf 'TARGET_TAG=%s\\n' "\$target" >> "\$GITHUB_ENV"[\s\S]+for tag in "\$BASELINE_TAG" "\$TARGET_TAG"/);
  assert.match(upgrade, /sudo -- env[\s\S]+test-docker-maintenance\.mjs[\s\S]+--tool [^\n]+ --public-upgrade[\s\S]+--baseline-version[\s\S]+--version/);
});

test("真实文件工作区验收使用独立分支和隔离预览", async () => {
  const container = await readWorkflow("container");
  const files = /^  files-acceptance:\n([\s\S]+)$/m.exec(container)?.[1] ?? "";
  assert.match(files, /github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/heads\/workspace-acceptance\/'\)/);
  assert.match(files, /node scripts\/dev\.mjs --preview[\s\S]+auth\/setup-policy[\s\S]+playwright test --config playwright\.files\.config\.ts/);
  assert.match(files, /kill -TERM "\$preview_pid"[\s\S]+trap cleanup EXIT/);
  assert.match(files, /environment: development\n\s+level: info[\s\S]+addr: 127\.0\.0\.1:8120[\s\S]+addr: 127\.0\.0\.1:9120/);
  assert.match(files, /print_preview_diagnostics "\$exit_status"[\s\S]+print_preview_diagnostics timeout/);
  assert.match(files, /Buffer\.alloc\(Math\.min\(size, 16384\)\)/);
  assert.doesNotMatch(files, /\b(?:cat|tail)\s+"?\$(?:NEOCLOUD_FILE_TEST_ACCESS|preview_log)/);
  assert.deepEqual([...files.matchAll(/file-tests\/([\w-]+)\.spec\.ts/g)].map((match) => match[1]),
    ["management-density", "explorer", "density", "archives", "direct-links", "annotations", "downloads", "sharing-experience"]);
  assert.match(files, /specs=\('file-tests\/management-density\.spec\.ts'\)\n\s+if \[\[ "\$GITHUB_REF_NAME" == workspace-acceptance\/files \]\]; then/);
  assert.match(files, /"\$\{specs\[@\]\}"/);
  assert.match(files, /const location = result\?\.errorLocation \?\? result\?\.error\?\.location/);
  assert.doesNotMatch(files, /(?:result|location)\?*\.(?:message|stack|snippet)|\.error\?*\.(?:message|stack|snippet)/);
  assert.match(files, /\.stats\.skipped == 0/);
  assert.doesNotMatch(files, /upload-artifact/);
});

test("正式 tag 先验证源码，再构建和检查实际附件", async () => {
  const workflow = await readWorkflow("release");
  assert.deepEqual(triggers(workflow), ["push", "workflow_dispatch"]);
  assert.match(workflow, /^  push:\n    tags:\n      - "v\[0-9\]\+\.\[0-9\]\+\.\[0-9\]\+"$/m);
  assert.match(workflow, /options:\n          - demo\n          - full\n        default: demo/);

  const demoSource = /^  demo-source:\n([\s\S]+?)(?=^  demo:\n)/m.exec(workflow)?.[1];
  const demo = /^  demo:\n([\s\S]+?)(?=^  release:\n)/m.exec(workflow)?.[1];
  const release = /^  release:\n([\s\S]+)$/m.exec(workflow)?.[1];
  assert.ok(demoSource, "缺少 Demo 发布入口验证");
  assert.ok(demo, "缺少 Linux amd64 Demo 发布任务");
  assert.ok(release, "缺少全平台发布任务");
  assert.match(
    demoSource,
    /github\.event_name == 'push' && github\.ref_type == 'tag' && !github\.event\.deleted/,
  );
  assert.match(demoSource, /github\.event_name == 'workflow_dispatch' && inputs\.scope == 'demo'/);
  assert.match(demoSource, /git cat-file -t "\$GITHUB_REF"/);
  assert.match(demoSource, /git for-each-ref --format='%\(contents\)' "\$GITHUB_REF"/);
  assert.match(demoSource, /NeoCloud-Demo-Baseline: [\s\S]+NeoCloud-Demo-Baseline-Commit: /);
  assert.match(demoSource, /标签未声明 Demo 基线，跳过发布。\\n'\s+exit 0/);
  assert.doesNotMatch(demoSource, /build-managed-go-release|sign-blob|gh release/);
  assert.match(demo, /^    needs: demo-source\n    if: needs\.demo-source\.outputs\.baseline != ''$/m);
  assert.doesNotMatch(demo, /^      DEMO_RELEASE_DIR: .*runner\.temp/m);
  assert.match(demo, /DEMO_RELEASE_DIR=%s\\n' "\$latest" "\$RUNNER_TEMP\/demo-release" >> "\$GITHUB_ENV"/);
  assert.match(demo, /test "\$\(git rev-parse "\$target"\)" = "\$DEMO_TAG_OBJECT"/);
  assert.match(
    release,
    /^    if: github\.repository == 'reina0721\/neocloud' && github\.event_name == 'workflow_dispatch' && inputs\.scope == 'full'$/m,
  );
  assert.match(demo, /test "\$\(git rev-parse "\$baseline\^\{commit\}"\)" = "\$DEMO_BASELINE_COMMIT"/);
  assert.match(demo, /gh api "repos\/\$GITHUB_REPOSITORY\/releases\/tags\/\$DEMO_BASELINE"/);
  assert.match(demo, /build-managed-go-release\.mjs[\s\S]+--os linux --arch amd64[^\n]+--web-dir/);
  assert.match(demo, /--base-version "\$DEMO_BASELINE" --base-commit "\$DEMO_BASELINE_COMMIT"/);
  assert.equal([...demo.matchAll(/\bsign-blob\b/g)].length, 1);
  assert.match(demo, /--certificate-identity "https:\/\/github\.com\/\$GITHUB_REPOSITORY\/\.github\/workflows\/release\.yml@\$GITHUB_REF"/);
  assert.match(demo, /gh api --method POST "\$release_api"[\s\S]+-F draft=true -F prerelease=true -f make_latest=false/);
  assert.match(demo, /release_path="\$release_api\/\$release_id"[\s\S]+read_draft has_expected_assets/);
  assert.match(demo, /gh api --method PATCH "\$release_path" -F draft=false -F prerelease=true -f make_latest=false/);
  assert.match(demo, /gh api "\$release_api\/latest" --jq \.tag_name[\s\S]+\[\[ "\$latest" == "\$GENERAL_LATEST" \]\]/);
  assert.doesNotMatch(demo, /go test|goreleaser release|build-docker-|--apply-public-update/);
  assert.match(release, /git cat-file -t/);
  assert.match(release, /git merge-base --is-ancestor[^\n]+refs\/remotes\/origin\/main/);
  assert.match(release, /"\$GITHUB_REF_NAME" "\$GITHUB_SHA" >> "\$GITHUB_STEP_SUMMARY"/);
  assert.match(release, /contains\(github\.ref_name, '-'\) \|\| needs\.managed-go-bundles\.result == 'success'/);
  assert.doesNotMatch(
    release,
    /wait-release-gates|\/actions\/runs|managed-go-acceptance|test-offline-(?:release|transition)|test-docker-maintenance/,
  );
  assert.equal([...release.matchAll(/\bsign-blob\b/g)].length, 1);
  assert.equal([...release.matchAll(/\bgo test\b/g)].length, 2);
  assert.match(release, /Verify annotated tag[^\n]*[\s\S]+go test -p 2 \.\/\.\.\. -count=1\n[ \t]+node --test[^\n]+scripts\/verify-release\.test\.mjs[^\n]*\n[\s\S]+Build draft release/);
  const draftBuild = /- name: Build draft release\n([\s\S]+?)(?=\n      - name:)/.exec(release)?.[1];
  assert.match(draftBuild ?? "", /^\s+GORELEASER_CURRENT_TAG: \$\{\{ github\.ref_name \}\}$/m);
  assert.match(release, /go test[^\n]+TestSignedFullReleaseBoot/);
  assert.match(release, /\$env:NEOCLOUD_COSIGN = \$cosign[\s\S]+go test[^\n]+TestSignedFullReleaseBoot/);
  assert.equal([...release.matchAll(/test-docker-release\.mjs/g)].length, 1);
  assert.match(release, /test-docker-release\.mjs --artifact-smoke --release-dir/);
  assert.match(release, /build-docker-managed-release\.sh[^\n]+--arch/);
  assert.match(release, /sha256sum[^\n]+_docker-managed\.tar\.gz[\s\S]+sign-blob/);
  assert.match(release, /docker-acceptance:[\s\S]+test-docker-managed-release\.mjs --release-dir/);
  assert.match(release, /--pattern "neocloud-maintenance_\$\{PREVIOUS_STABLE\}_linux_\$\{ARCH\}"/);
  assert.doesNotMatch(release, /NEOCLOUD_RELEASE_PROFILE|clouddrive_/);
  const managed = /baseline_assets=([\s\S]*?)node scripts\/build-managed-go-release\.mjs/.exec(release)?.[1];
  assert.match(managed ?? "", /grep -Eq '\^neocloud_/);
  assert.match(managed ?? "", /for profile in managed-go managed-full/);

  const publish = /^  publish:\n([\s\S]+)$/m.exec(release)?.[1];
  assert.ok(publish, "缺少正式发布任务");
  assert.match(publish, /needs: \[release, docker-acceptance, managed-full-acceptance\]/);
  assert.match(publish, /!contains\(github\.ref_name, '-'\)/);
  assert.match(publish, /verify-release\.mjs assets[\s\S]+verify-blob[\s\S]+gh release edit/);
  assert.match(publish, /--certificate-identity "https:\/\/github\.com\/\$GITHUB_REPOSITORY\/\.github\/workflows\/release\.yml@\$GITHUB_REF"/);
  assert.match(publish, /gh release edit[^\n]+--draft=false[^\n]+--latest/);
  assert.doesNotMatch(publish, /playwright install|--apply-public-update|--public-installer/);
  assert.match(release, /public-acceptance:\n    needs: \[release, publish\][\s\S]+uses: \.\/\.github\/workflows\/managed-docker-acceptance\.yml[\s\S]+baseline: \$\{\{ needs\.release\.outputs\.previous-stable \}\}[\s\S]+target: \$\{\{ github\.ref_name \}\}/);
});

test("公开签名包验收可独立重跑且没有发布权限", async () => {
  const workflow = await readWorkflow("managed-docker-acceptance");
  assert.deepEqual(triggers(workflow), ["workflow_call", "workflow_dispatch"]);
  assert.match(workflow, /^permissions:\n  contents: read$/m);
  assert.doesNotMatch(workflow, /gh release (?:create|edit|upload)|sign-blob|contents: write|id-token:/);
  assert.match(workflow, /gh release view "\$tag" --json tagName,isDraft,isPrerelease[\s\S]+releases\/latest/);
  assert.match(workflow, /verify-blob[^\n]+--offline[\s\S]+cmp -- "[^"]+\/docker-target\/install\.sh" "[^"]+\/public-install\.sh"[\s\S]+test-docker-release\.mjs --artifact-smoke --public-installer/);
  assert.match(workflow, /for profile in managed-go managed-full[\s\S]+--stage-online/);
  assert.match(workflow, /playwright install --with-deps chromium[\s\S]+--apply-public-update --trace "\$RUNNER_TEMP\/docker-managed-public\.json"/);
  assert.match(workflow, /GITHUB_STEP_SUMMARY[\s\S]+upload-artifact[^\n]+\n\s+if: \$\{\{ always\(\) \}\}/);
});
test("从完整分页列表读取 draft，保留 REST 附件元数据", () => {
  const draft = {
    tag_name: tag,
    draft: true,
    prerelease: false,
    assets: [{ name: "install.sh", size: 42 }],
  };
  assert.equal(
    selectDraft([[{ tag_name: "v9.9.9", draft: false }], [], [draft]], tag),
    draft,
  );
});
test("缺失、重复、已发布或预发布 Release 均禁止提升 draft", () => {
  const draft = { tag_name: tag, draft: true, prerelease: false };
  assert.throws(() => selectDraft([[]], tag), /恰好找到一个/);
  assert.throws(() => selectDraft([[draft], [draft]], tag), /恰好找到一个/);
  assert.throws(
    () => selectDraft([[{ ...draft, draft: false }]], tag),
    /保持 draft/,
  );
  assert.throws(
    () => selectDraft([[{ ...draft, prerelease: true }]], tag),
    /预发布/,
  );
  assert.throws(() => selectDraft([draft], tag), /分页列表无效/);
  assert.throws(() => selectDraft([[draft]], "v0.1.0-rc.1"), /仅正式版本/);
});
test("draft CLI 仅输出可被后续附件门禁直接读取的 JSON", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "release-pages-unit-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const draft = { tag_name: tag, draft: true, prerelease: false, assets: [] };
  const path = join(directory, "pages.json");
  await writeFile(path, JSON.stringify([[], [draft]]));
  const output = execFileSync(
    process.execPath,
    ["scripts/verify-release.mjs", "draft", path, tag],
    { encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(output), draft);
});
test("预发布标签不能自动提升为正式版本", () => {
  assert.throws(() => requiredAssets("v0.1.0-rc.1"), /仅正式版本/);
});

async function fixture(
  t,
  { armSha = sha, layout = true, armToolMachine = 183, managedArmImage } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "release-assets-unit-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const installerPath = join(directory, "source-installer");
  await writeFile(installerPath, "#!/usr/bin/env bash\necho fixture\n");
  for (const name of requiredAssets(tag)) {
    let bytes = "fixture-archive";
    if (name.endsWith(".spdx.json"))
      bytes = JSON.stringify({
        spdxVersion: "SPDX-2.3",
        packages: [{ name: "fixture" }],
      });
    if (name.startsWith("neocloud-maintenance_")) {
      bytes = Buffer.alloc(20);
      bytes.set([127, 69, 76, 70, 2, 1, 1]);
      bytes.writeUInt16LE(name.endsWith("arm64") ? armToolMachine : 62, 18);
    }
    if (name === "install.sh") bytes = await readFile(installerPath);
    if (name === "version.txt") bytes = tag + "\n";
    await writeFile(join(directory, name), bytes);
  }
  for (const arch of ["amd64", "arm64"]) {
    const stage = join(directory, arch);
    await mkdir(stage);
    await writeFile(join(stage, "compose.yaml"), "services: {}\n");
    await writeFile(join(stage, "images.tar"), "fixture");
    await writeFile(join(stage, "install.sh"), await readFile(installerPath));
    await writeFile(
      join(stage, "images.env"),
      `API_IMAGE=neocloud-api:${tag}-${arch}\nWEB_IMAGE=neocloud-web:${tag}-${arch}\n`,
    );
    await writeFile(
      join(stage, "manifest.txt"),
      `FORMAT=1\n${layout ? "INSTANCE_LAYOUT=1\n" : ""}OFFLINE_MAINTENANCE=1\nVERSION=${tag}\nARCH=${arch}\nCOMMIT=${arch === "arm64" ? armSha : sha}\nAPI_ID=sha256:${"1".repeat(64)}\nWEB_ID=sha256:${"2".repeat(64)}\n`,
    );
    execFileSync("tar", [
      "-czf",
      join(directory, `neocloud_${tag}_linux_${arch}_docker.tar.gz`),
      "-C",
      stage,
      "compose.yaml",
      "images.env",
      "images.tar",
      "install.sh",
      "manifest.txt",
    ]);
    const image = `neocloud-managed:${tag}-${arch}`;
    await writeFile(join(stage, "images.env"), `MANAGED_IMAGE=${image}\n`);
    await writeFile(
      join(stage, "manifest.txt"),
      `FORMAT=1\nNETWORK=1\nENTRYPOINT=1\nINSTANCE_LAYOUT=1\nOFFLINE_MAINTENANCE=1\nVERSION=${tag}\nARCH=${arch}\nCOMMIT=${sha}\nMANAGED_IMAGE=${arch === "arm64" && managedArmImage ? managedArmImage : image}\nMANAGED_ID=sha256:${"3".repeat(64)}\n`,
    );
    execFileSync("tar", [
      "-czf",
      join(directory, `neocloud_${tag}_linux_${arch}_docker-managed.tar.gz`),
      "-C",
      stage,
      "compose.yaml",
      "images.env",
      "images.tar",
      "manifest.txt",
    ]);
  }
  const lines = [];
  for (const name of requiredAssets(tag))
    if (!["checksums.txt", "checksums.txt.sigstore.json"].includes(name))
      lines.push(
        createHash("sha256")
          .update(await readFile(join(directory, name)))
          .digest("hex") +
          "  " +
          name,
      );
  await writeFile(join(directory, "checksums.txt"), lines.join("\n") + "\n");
  const release = { tag_name: tag, draft: true, prerelease: false, assets: [] };
  for (const name of requiredAssets(tag))
    release.assets.push({
      name,
      size: (await stat(join(directory, name))).size,
      state: "uploaded",
    });
  return { release, directory, tag, sha, installerPath };
}
test("完整双架构产物及其清单可通过验收", async (t) =>
  verifyAssets(await fixture(t)));

test("拒绝旧命名的发行附件", async (t) => {
  const f = await fixture(t);
  const name = `clouddrive_${tag}_linux_amd64_docker.tar.gz`;
  await writeFile(join(f.directory, name), "mixed");
  f.release.assets.push({ name, size: 5, state: "uploaded" });
  await assert.rejects(verifyAssets(f), /不支持的发布附件/);
});

test("缺少自定义布局能力的草稿产物不能发布", async (t) => {
  await assert.rejects(verifyAssets(await fixture(t, { layout: false })), /INSTANCE_LAYOUT/);
});
for (const missing of [
  "checksums.txt.sigstore.json",
  "neocloud_v0.1.0_windows_amd64_managed-full.zip",
  `neocloud_${tag}_linux_arm64_docker.tar.gz`,
  `neocloud_${tag}_linux_arm64_docker-managed.tar.gz`,
  `neocloud-managed_${tag}_amd64.spdx.json`,
]) {
  test("缺少必要附件必须阻止发布：" + missing, async (t) => {
    const f = await fixture(t);
    f.release.assets = f.release.assets.filter((a) => a.name !== missing);
    await assert.rejects(verifyAssets(f), /缺少附件/);
  });
}
test("摘要损坏和未纳入签名清单的 SBOM 均阻止发布", async (t) => {
  const f = await fixture(t);
  await writeFile(
    join(f.directory, "install.sh"),
    "x".repeat(f.release.assets.find((a) => a.name === "install.sh").size),
  );
  await assert.rejects(verifyAssets(f), /摘要不符/);
  const g = await fixture(t);
  const checksumsPath = join(g.directory, "checksums.txt");
  await writeFile(
    checksumsPath,
    (await readFile(checksumsPath, "utf8"))
      .split("\n")
      .filter((x) => !x.endsWith("neocloud-api_v0.1.0_arm64.spdx.json"))
      .join("\n"),
  );
  g.release.assets.find((a) => a.name === "checksums.txt").size = (
    await stat(checksumsPath)
  ).size;
  await assert.rejects(verifyAssets(g), /未受校验清单保护/);
});
test("即使摘要正确，另一提交的镜像包仍不能发布", async (t) => {
  const f = await fixture(t, { armSha: "b".repeat(40) });
  await assert.rejects(verifyAssets(f), /配套镜像身份不符/);
});

test("即使摘要正确，架构标签不符的托管镜像包仍不能发布", async (t) => {
  const f = await fixture(t, { managedArmImage: `neocloud-managed:${tag}-amd64` });
  await assert.rejects(verifyAssets(f), /托管镜像身份不符：arm64\/MANAGED_IMAGE/);
});

test("即使摘要正确，架构错误的维护程序仍不能发布", async (t) => {
  const f = await fixture(t, { armToolMachine: 62 });
  await assert.rejects(verifyAssets(f), /架构/);
});
