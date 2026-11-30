//go:build linux

package deployment

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestUpgradeIntentUnixApproval(t *testing.T) {
	const owner = "fixture-owner"
	w, root := fixture(t)
	var catalogCalls atomic.Int32
	w.engine.releases = &Releases{http: &http.Client{Transport: maintenanceSourceTransport(func(*http.Request) (*http.Response, error) {
		catalogCalls.Add(1)
		return upgradeMetadata(http.StatusOK, toVersion), nil
	})}}
	socket := filepath.Join(root, "maintenance.sock")
	listener, err := SocketListener(socket)
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: WorkerHandler(w)}
	serveDone := make(chan struct{})
	go func() {
		defer close(serveDone)
		_ = server.Serve(listener)
	}()
	t.Cleanup(func() {
		_ = server.Close()
		<-serveDone
		w.Wait()
	})
	client := NewClient(socket)
	t.Cleanup(client.http.CloseIdleConnections)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()

	// 模拟 IAM 上游。网关的 TCP、回环认证请求和 Worker 的 Unix RPC 使用真实连接。
	ownerCookie := &http.Cookie{Name: "fixture_session", Value: "owner"}
	iamToken := strings.Repeat("a", 64)
	iam := httptest.NewServer(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
		session, err := req.Cookie(ownerCookie.Name)
		if err != nil || session.Value != ownerCookie.Value {
			res.WriteHeader(http.StatusForbidden)
			return
		}
		switch req.Method + " " + req.URL.Path {
		case "GET /api/console/v1/auth/csrf":
			http.SetCookie(res, &http.Cookie{Name: "fixture_csrf", Value: iamToken})
			fmt.Fprintf(res, `{"token":%q}`, iamToken)
		case "POST " + OwnerPath:
			csrf, err := req.Cookie("fixture_csrf")
			if err != nil || csrf.Value != iamToken || req.Header.Get("X-CSRF-Token") != iamToken ||
				req.Header.Get("Origin") != "http://"+req.Host {
				res.WriteHeader(http.StatusForbidden)
				return
			}
			fmt.Fprintf(res, `{"owner":%q}`, owner)
		case "GET " + OwnerPath:
			fmt.Fprintf(res, `{"owner":%q}`, owner)
		default:
			res.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(iam.Close)
	cfg := w.engine.cfg
	cfg.Upstream = strings.TrimPrefix(iam.URL, "http://")
	gateway, err := NewGateway(cfg, make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	gateway.worker = client
	t.Cleanup(gateway.owners.CloseIdleConnections)
	front := httptest.NewServer(gateway)
	t.Cleanup(front.Close)
	httpClient := front.Client()
	httpClient.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	_, port, err := net.SplitHostPort(front.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	// 同一个 TCP 监听地址。公网 Host 别名和回环 Host 分别进入受限及受信入口。
	publicHost := "public.neo.test:" + port
	send := func(method, path, host string, form url.Values, cookies ...*http.Cookie) (*http.Response, string) {
		t.Helper()
		req, err := http.NewRequestWithContext(ctx, method, front.URL+path, strings.NewReader(form.Encode()))
		if err != nil {
			t.Fatal(err)
		}
		if host != "" {
			req.Host = host
		}
		if method == http.MethodPost {
			req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
			req.Header.Set("Origin", "http://"+req.Host)
		}
		for _, cookie := range cookies {
			req.AddCookie(cookie)
		}
		response, err := httpClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		body, err := io.ReadAll(response.Body)
		if err != nil {
			t.Fatal(err)
		}
		return response, string(body)
	}

	if err := client.call(ctx, http.MethodPost, "/upgrade-intent", map[string]string{"target": "v9.0.0"}, nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("request accepted a user-selected target: %v", err)
	}
	response, _ := send(http.MethodHead, MaintenancePath, publicHost, nil)
	if response.StatusCode != http.StatusOK || response.Header.Get("X-NeoCloud-Maintenance-Connection") != "restricted" ||
		response.Header.Get("X-NeoCloud-Maintenance-Upgrade-Request") != "1" {
		t.Fatalf("公网能力探测：HTTP %d，%v", response.StatusCode, response.Header)
	}
	response, page := send(http.MethodGet, MaintenancePath, publicHost, nil)
	if response.StatusCode != http.StatusOK || !strings.Contains(page, `value="request-upgrade"`) || strings.Contains(page, `value="approve-upgrade"`) {
		t.Fatalf("公网申请表单：HTTP %d", response.StatusCode)
	}
	request := url.Values{"action": {"request-upgrade"}}
	response, _ = send(http.MethodPost, MaintenancePath, publicHost, request)
	receipt, err := url.Parse(response.Header.Get("Location"))
	if err != nil || response.StatusCode != http.StatusSeeOther || response.Header.Get("Set-Cookie") != "" ||
		receipt.IsAbs() || receipt.Host != "" || receipt.Path != MaintenancePath {
		t.Fatalf("公网申请凭条：HTTP %d，%v，%v", response.StatusCode, response.Header, err)
	}
	intent, err := client.RequestUpgrade(ctx)
	if err != nil || !idPattern.MatchString(intent.ID) || receipt.Query().Get("request") != intent.ID ||
		intent.Expected != fromVersion || intent.Target != toVersion ||
		time.Until(intent.ExpiresAt) <= 0 || time.Until(intent.ExpiresAt) > upgradeIntentTTL {
		t.Fatalf("request: %+v, %v", intent, err)
	}
	response, _ = send(http.MethodPost, MaintenancePath, publicHost, request)
	if response.StatusCode != http.StatusSeeOther || response.Header.Get("Location") != receipt.RequestURI() || catalogCalls.Load() != 1 {
		t.Fatalf("重复公网申请没有复用凭条：HTTP %d，%v，目录查询 %d 次", response.StatusCode, response.Header, catalogCalls.Load())
	}
	response, page = send(http.MethodGet, receipt.RequestURI(), publicHost, nil)
	if response.StatusCode != http.StatusOK || response.Header.Get("Referrer-Policy") != "no-referrer" ||
		!strings.Contains(page, "等待系统所有者批准") || !strings.Contains(page, toVersion) {
		t.Fatalf("公网凭条未显示待批准：HTTP %d", response.StatusCode)
	}
	again, err := client.RequestUpgrade(ctx)
	if err != nil || again != intent {
		t.Fatalf("repeat request = %+v, %v; want %+v", again, err, intent)
	}
	saved, err := NewWorker(ctx, root, w.engine.cfg)
	if err != nil {
		t.Fatal(err)
	}
	state := saved.Status()
	if state.UpgradeIntent == nil || *state.UpgradeIntent != intent || len(state.Jobs) != 0 {
		t.Fatalf("request was not persisted as intent only: %+v", state)
	}
	if _, err := os.Stat(filepath.Join(root, "calls")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("a request invoked the deployment engine: %v", err)
	}

	if _, err := client.ApproveUpgrade(ctx, RandomID(), owner); !errors.Is(err, ErrUpgradeIntentNotFound) {
		t.Fatalf("unknown request: %v", err)
	}
	if _, err := client.ApproveUpgrade(ctx, intent.ID, "recovery"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("recovery actor authorized a request: %v", err)
	}
	if _, err := client.Submit(ctx, Request{ID: intent.ID, Expected: fromVersion, Target: toVersion, Action: "upgrade", Actor: owner}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("ordinary submission used the request ID: %v", err)
	}
	response, page = send(http.MethodGet, MaintenancePath, "", nil, ownerCookie)
	csrf := regexp.MustCompile(`name="csrf" value="([0-9a-f]{32})"`).FindStringSubmatch(page)
	var csrfCookie *http.Cookie
	for _, cookie := range response.Cookies() {
		if cookie.Name == cookiePrefix+"csrf" {
			csrfCookie = cookie
		}
	}
	if response.StatusCode != http.StatusOK || !strings.Contains(page, `value="approve-upgrade"`) ||
		!strings.Contains(page, `name="id" value="`+intent.ID+`"`) || csrfCookie == nil || len(csrf) != 2 {
		t.Fatalf("受信入口未显示 Owner 批准表单：HTTP %d", response.StatusCode)
	}
	approve := url.Values{"action": {"approve-upgrade"}, "id": {intent.ID}, "csrf": {csrf[1]}, "confirm": {"approve"}}
	response, _ = send(http.MethodPost, MaintenancePath, publicHost, approve, ownerCookie, csrfCookie)
	if response.StatusCode != http.StatusForbidden || len(w.Status().Jobs) != 0 {
		t.Fatalf("公网 HTTP 可以批准升级：HTTP %d", response.StatusCode)
	}
	response, _ = send(http.MethodPost, MaintenancePath, "", approve, csrfCookie)
	if response.StatusCode != http.StatusForbidden || len(w.Status().Jobs) != 0 {
		t.Fatalf("未认证的回环请求可以批准升级：HTTP %d", response.StatusCode)
	}
	response, _ = send(http.MethodPost, MaintenancePath, "", approve, ownerCookie, csrfCookie)
	if response.StatusCode != http.StatusSeeOther || response.Header.Get("Location") != MaintenancePath {
		t.Fatalf("受信 Owner 批准失败：HTTP %d", response.StatusCode)
	}
	w.Wait()
	state, err = client.Status(ctx)
	if err != nil || state.UpgradeIntent != nil || state.Current != toVersion || len(state.Jobs) != 1 {
		t.Fatalf("approved result: %+v, %v", state, err)
	}
	job := state.Jobs[0]
	if job.ID != intent.ID || job.Actor != owner || !job.PublicUpgrade || job.Target != toVersion || job.Phase != "succeeded" || job.Backup == "" {
		t.Fatalf("approved job: %+v", job)
	}
	response, page = send(http.MethodGet, receipt.RequestURI(), publicHost, nil)
	if response.StatusCode != http.StatusOK || !strings.Contains(page, "已完成") || !strings.Contains(page, toVersion) ||
		strings.Contains(page, owner) || strings.Contains(page, job.Backup) {
		t.Fatalf("公网凭条未正确显示完成状态或包含私有任务字段：HTTP %d", response.StatusCode)
	}
	job, err = client.ApproveUpgrade(ctx, intent.ID, owner)
	if err != nil || job.ID != intent.ID || job.Phase != "succeeded" {
		t.Fatalf("exact repeat approval: %+v, %v", job, err)
	}
	if _, err := client.ApproveUpgrade(ctx, intent.ID, "different-owner"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("approval replay by another actor: %v", err)
	}
}

func TestUpgradeIntentRejectsStaleReceipt(t *testing.T) {
	for _, test := range []struct {
		name   string
		modify func(*State)
		want   error
	}{
		{"expired", func(s *State) { s.UpgradeIntent.ExpiresAt = time.Now().Add(-time.Minute) }, ErrStale},
		{"current changed", func(s *State) { s.Current = toVersion }, ErrStale},
		{"recovery required", func(s *State) { s.Recovery = true }, ErrRecovery},
	} {
		t.Run(test.name, func(t *testing.T) {
			w, _ := fixture(t)
			intent := UpgradeIntent{ID: RandomID(), Expected: fromVersion, Target: toVersion, ExpiresAt: time.Now().Add(time.Minute)}
			if err := w.change(func(s *State) { s.UpgradeIntent = &intent; test.modify(s) }); err != nil {
				t.Fatal(err)
			}
			if _, err := w.ApproveUpgrade(intent.ID, "owner"); !errors.Is(err, test.want) {
				t.Fatalf("approval error = %v, want %v", err, test.want)
			}
			if len(w.Status().Jobs) != 0 {
				t.Fatal("unapproved receipt queued a job")
			}
		})
	}
}
