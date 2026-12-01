package deployment

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"time"
)

const repository = "reina0721/neocloud"
const releaseOrigin = "https://github.com/" + repository

type Releases struct {
	http *http.Client
}

func NewReleases() *Releases {
	return &Releases{http: &http.Client{
		Timeout: 30 * time.Minute,
		CheckRedirect: func(r *http.Request, via []*http.Request) error {
			switch r.URL.Host {
			case "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com":
				if r.URL.Scheme == "https" && len(via) < 5 {
					return nil
				}
			}
			return errors.New("Release 重定向不受信")
		},
	}}
}

// LatestVersion 只读取正式版标签，沿用在线安装入口的 GitHub 跳转契约。
func (s *Releases) LatestVersion(ctx context.Context) (string, error) {
	req, err := newReleaseRequest(ctx, http.MethodHead, releaseOrigin+"/releases/latest")
	if err != nil {
		return "", err
	}
	client := *s.http
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther, http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
	default:
		return "", releaseHTTPError("正式版标签", res)
	}
	location, err := res.Location()
	if err != nil || len(res.Header.Values("Location")) != 1 {
		return "", errors.New("正式版跳转地址无效")
	}
	tag := strings.TrimPrefix(location.Path, "/"+repository+"/releases/tag/")
	if !versionPattern.MatchString(tag) || location.String() != releaseOrigin+"/releases/tag/"+tag {
		return "", errors.New("正式版跳转地址不符合预期")
	}
	return tag, nil
}

func (s *Releases) Latest(ctx context.Context) (Release, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	var value struct {
		Tag        string `json:"tag_name"`
		Body       string `json:"body"`
		Draft      bool   `json:"draft"`
		Prerelease bool   `json:"prerelease"`
	}
	resp, err := s.get(ctx, "https://api.github.com/repos/"+repository+"/releases/latest", "发布说明")
	if err != nil {
		return Release{}, err
	}
	defer resp.Close()
	if err = json.NewDecoder(io.LimitReader(resp, 1<<20)).Decode(&value); err != nil ||
		value.Draft || value.Prerelease || !versionPattern.MatchString(value.Tag) {
		return Release{}, errors.New("最新正式版响应无效")
	}
	return Release{Version: value.Tag, Notes: value.Body, URL: releaseOrigin + "/releases/tag/" + value.Tag}, nil
}

func newReleaseRequest(ctx context.Context, method, address string) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, method, address, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "NeoCloud-Release")
	if req.URL.Host == "api.github.com" {
		req.Header.Set("Accept", "application/vnd.github+json")
		req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	}
	return req, nil
}

// Keep paths, redirected URLs and raw upstream headers out of status reports.
func releaseHTTPError(resource string, response *http.Response) error {
	if githubRateLimited(response) {
		return fmt.Errorf("%s请求失败，HTTP %d（GitHub 请求受限）", resource, response.StatusCode)
	}
	return fmt.Errorf("%s请求失败，HTTP %d", resource, response.StatusCode)
}

func githubRateLimited(response *http.Response) bool {
	return response.StatusCode == http.StatusTooManyRequests || (response.StatusCode == http.StatusForbidden &&
		(response.Header.Get("X-RateLimit-Remaining") == "0" || response.Header.Get("Retry-After") != ""))
}

func (s *Releases) get(ctx context.Context, address, resource string) (io.ReadCloser, error) {
	req, err := newReleaseRequest(ctx, http.MethodGet, address)
	if err != nil {
		return nil, err
	}
	response, err := s.http.Do(req)
	if err != nil {
		return nil, err
	}
	if response.StatusCode != http.StatusOK {
		return nil, errors.Join(releaseHTTPError(resource, response), response.Body.Close())
	}
	return response.Body, nil
}

func fileDigest(path string) (string, error) {
	// #nosec G304 -- 调用方仅传入管理目录的固定文件名或已限定格式的发布附件。
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	hash := sha256.New()
	_, err = io.Copy(hash, f)
	return hex.EncodeToString(hash.Sum(nil)), err
}

func VerifyRelease(ctx context.Context, dir, version string) error {
	_, err := verifyOnlineRelease(ctx, dir, version)
	return err
}

func verifyOnlineRelease(ctx context.Context, dir, version string) (signedOfflineRelease, error) {
	release := signedOfflineRelease{version: version}
	if !versionPattern.MatchString(version) {
		return release, errors.New("维护只接受正式版本")
	}
	source, err := openOfflineDir(dir)
	if err != nil {
		return release, err
	}
	defer source.Close()
	release.bundle, err = readOfflineFile(source, offlineBundle)
	if err != nil {
		return release, err
	}
	if err = verifyBundleFormat(release.bundle); err != nil {
		return release, err
	}
	release.checksums, err = readOfflineFile(source, offlineChecksums)
	if err != nil {
		return release, err
	}
	if err = verifyOnlineSignature(ctx, release); err != nil {
		return release, err
	}
	release.digests, err = parseReleaseDigests(release.checksums)
	return release, err
}

func verifyOnlineSignature(ctx context.Context, release signedOfflineRelease) error {
	staged, err := os.CreateTemp("", "neocloud-release-*.sigstore.json")
	if err != nil {
		return err
	}
	defer os.Remove(staged.Name())
	_, err = staged.Write(release.bundle)
	if err = errors.Join(err, staged.Close()); err != nil {
		return err
	}
	cosign := releaseCosign()
	// #nosec G204 G702 -- cosign 由安装者配置，证书身份的 tag 已限定格式，参数独立传递。
	command := exec.CommandContext(ctx, cosign, "verify-blob",
		"--bundle", staged.Name(),
		"--certificate-identity", releaseOrigin+"/.github/workflows/release.yml@refs/tags/"+release.version,
		"--certificate-oidc-issuer", "https://token.actions.githubusercontent.com",
		"--new-bundle-format",
		"-")
	command.Stdin = bytes.NewReader(release.checksums)
	if err := command.Run(); err != nil {
		return fmt.Errorf("正式发布签名验证失败: %w", err)
	}
	return nil
}

func VerifyAsset(dir, name string) error {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	f, err := root.Open("checksums.txt")
	if err != nil {
		return err
	}
	defer f.Close()
	asset, err := root.Open(name)
	if err != nil {
		return err
	}
	defer asset.Close()
	return verifyAsset(f, asset, name)
}

func verifyAsset(reader, asset io.Reader, name string) error {
	var want string
	scanner := bufio.NewScanner(reader)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) == 2 && strings.TrimPrefix(fields[1], "*") == name {
			if want != "" {
				return errors.New("产物校验条目重复")
			}
			want = fields[0]
		}
	}
	if err := scanner.Err(); err != nil {
		return err
	}
	hash := sha256.New()
	if _, err := io.Copy(hash, asset); err != nil {
		return err
	}
	if want != hex.EncodeToString(hash.Sum(nil)) {
		return errors.New("正式产物摘要不匹配")
	}
	return nil
}

func (s *Releases) Package(ctx context.Context, dir, version string) error {
	if !versionPattern.MatchString(version) {
		return errors.New("目标需要正式版本号")
	}
	const MB = 1 << 20
	for _, asset := range []string{"checksums.txt", "checksums.txt.sigstore.json"} {
		if err := s.download(ctx, dir, version, asset, MB); err != nil {
			return err
		}
	}
	release, err := verifyOnlineRelease(ctx, dir, version)
	if err != nil {
		return err
	}
	asset, err := release.dockerAsset(runtime.GOARCH)
	if err != nil {
		return err
	}
	if err := s.download(ctx, dir, version, asset, 6<<30); err != nil {
		return err
	}
	return release.verifyDockerDigest(ctx, dir, asset)
}

func (release signedOfflineRelease) verifyDockerDigest(ctx context.Context, dir, asset string) error {
	root, err := openOfflineDir(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	verified, err := release.openVerified(ctx, root, asset, offlineArchive)
	if err != nil {
		return err
	}
	return verified.Close()
}

func dockerAssetInChecksums(dir, version, arch string) (string, error) {
	root, err := openOfflineDir(dir)
	if err != nil {
		return "", err
	}
	defer root.Close()
	checksums, err := readOfflineFile(root, offlineChecksums)
	if err != nil {
		return "", err
	}
	digests, err := parseReleaseDigests(checksums)
	if err != nil {
		return "", err
	}
	return (signedOfflineRelease{version: version, digests: digests}).dockerAsset(arch)
}

func releaseCosign() string {
	if executable := os.Getenv("NEOCLOUD_COSIGN"); executable != "" {
		return executable
	}
	return "cosign"
}

func (s *Releases) download(ctx context.Context, dir, version, asset string, limit int64) error {
	remote := releaseOrigin + "/releases/download/" + url.PathEscape(version) + "/" + url.PathEscape(asset)
	resource := "发布归档"
	switch asset {
	case offlineChecksums:
		resource = "校验清单"
	case offlineBundle:
		resource = "签名附件"
	}
	body, err := s.get(ctx, remote, resource)
	if err != nil {
		return err
	}
	defer body.Close()
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	file, err := root.OpenFile(asset, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	written, err := io.Copy(file, io.LimitReader(body, limit+1))
	err = errors.Join(err, file.Close())
	if err == nil && written > limit {
		return errors.New("正式产物超过长度上限")
	}
	return err
}
