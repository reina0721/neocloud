package deployment

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestPublicUpgradeRequestAndReceipt(t *testing.T) {
	const origin = "http://drive.test:4180"
	intent := UpgradeIntent{ID: RandomID(), Expected: "v1.2.3", Target: "v1.3.0", ExpiresAt: time.Now().Add(time.Hour)}
	privateID := RandomID()
	state := State{Current: intent.Expected, UpgradeIntent: &intent, Jobs: []Job{{Request: Request{ID: privateID, Action: "upgrade"}}}}
	var called []string
	gateway := &Gateway{worker: &Client{http: &http.Client{Transport: maintenanceSourceTransport(func(r *http.Request) (*http.Response, error) {
		called = append(called, r.Method+" "+r.URL.Path)
		if r.URL.Path == "/upgrade-intent" {
			return upgradeTestJSON(http.StatusAccepted, intent)
		}
		return upgradeTestJSON(http.StatusOK, state)
	})}}}
	send := func(method, path, form, originHeader string) *httptest.ResponseRecorder {
		t.Helper()
		request := httptest.NewRequest(method, origin+path, strings.NewReader(form))
		request.RemoteAddr = "192.0.2.11:6789"
		request.Header.Set("Origin", originHeader)
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		request.Header.Set("X-Forwarded-Proto", "https")
		request.AddCookie(&http.Cookie{Name: cookiePrefix + "recovery", Value: "ignored"})
		response := httptest.NewRecorder()
		gateway.ServeHTTP(response, request)
		return response
	}
	head := send(http.MethodHead, MaintenancePath, "", "")
	if head.Header().Get("X-NeoCloud-Maintenance-Connection") != "restricted" ||
		head.Header().Get("X-NeoCloud-Maintenance-Upgrade-Request") != "1" {
		t.Fatalf("错误的公网能力探测：%v", head.Header())
	}
	for _, tc := range []struct{ form, site string }{
		{"action=request-upgrade", "https://other.test"},
		{"action=request-upgrade&target=v9.9.9", origin},
		{"action=request-upgrade&action=backup", origin},
		{"action=approve-upgrade&id=" + intent.ID + "&confirm=approve", origin},
	} {
		if response := send(http.MethodPost, MaintenancePath, tc.form, tc.site); response.Code != http.StatusForbidden {
			t.Fatalf("意外放行 %s：HTTP %d", tc.form, response.Code)
		}
	}
	if len(called) != 0 {
		t.Fatalf("能力探测或拒绝的请求访问了 Worker：%v", called)
	}
	form := send(http.MethodGet, MaintenancePath, "", "")
	if form.Code != http.StatusOK || form.Header().Get("Referrer-Policy") != "same-origin" {
		t.Fatalf("申请表单必须允许浏览器发送可校验的 Origin：HTTP %d %v", form.Code, form.Header())
	}

	submitted := send(http.MethodPost, MaintenancePath, "action=request-upgrade", origin)
	receipt := MaintenancePath + "?request=" + intent.ID
	if submitted.Code != http.StatusSeeOther || submitted.Header().Get("Location") != receipt ||
		submitted.Header().Get("Set-Cookie") != "" || strings.Join(called, ",") != "POST /upgrade-intent" {
		t.Fatalf("公网申请响应不符合预期：HTTP %d %v，Worker 请求 %v", submitted.Code, submitted.Header(), called)
	}
	assertProgress := func(want string) {
		t.Helper()
		response := send(http.MethodGet, receipt, "", "")
		if response.Code != http.StatusOK || response.Header().Get("Referrer-Policy") != "no-referrer" ||
			!strings.Contains(response.Body.String(), want) || !strings.Contains(response.Body.String(), intent.Target) {
			t.Fatalf("公网凭条未显示预期状态 %q：HTTP %d", want, response.Code)
		}
		for _, private := range []string{"fixture-owner", "fixture-backup", "/host/private", "恢复访问", "停服创建完整备份"} {
			if strings.Contains(response.Body.String(), private) {
				t.Errorf("公网凭条泄露 %q", private)
			}
		}
	}
	assertProgress("等待系统所有者批准")
	state.UpgradeIntent = nil
	state.Serving = false
	state.Jobs = append(state.Jobs, Job{
		Request: Request{ID: intent.ID, Action: "upgrade", Expected: intent.Expected, Target: intent.Target},
		Phase:   "snapshot", Actor: "fixture-owner", Backup: "fixture-backup", Result: "/host/private", PublicUpgrade: true,
	})
	assertProgress("正在备份")
	private := send(http.MethodGet, MaintenancePath+"?request="+privateID, "", "")
	if private.Code != http.StatusNotFound {
		t.Fatalf("非公开任务应返回 404，实际 %d", private.Code)
	}
}

func TestUpgradeIntentApprovalRequiresOwnerAndConfirmation(t *testing.T) {
	const origin, csrf = "https://drive.test:4180", "test-maintenance-csrf"
	id := RandomID()
	var approved []string
	var owner string
	gateway := &Gateway{key: make([]byte, 32)}
	gateway.cfg.Upstream = "127.0.0.1:44173"
	gateway.owners = &http.Client{Transport: maintenanceSourceTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/api/console/v1/auth/csrf" {
			return upgradeTestJSON(http.StatusOK, map[string]string{"token": strings.Repeat("1", 64)})
		}
		if r.Method != http.MethodPost || r.URL.Path != OwnerPath || r.Header.Get("Origin") != origin || r.Header.Get("X-CSRF-Token") == "" {
			t.Fatalf("意外的 Owner 请求 %s %s", r.Method, r.URL.Path)
		}
		return upgradeTestJSON(http.StatusOK, map[string]string{"owner": owner})
	})}
	gateway.worker = &Client{http: &http.Client{Transport: maintenanceSourceTransport(func(r *http.Request) (*http.Response, error) {
		var input struct{ ID, Actor string }
		if r.URL.Path != "/upgrade-intent/approve" || json.NewDecoder(r.Body).Decode(&input) != nil {
			t.Fatalf("意外的 Worker 请求 %s %s", r.Method, r.URL.Path)
		}
		approved = append(approved, input.ID, input.Actor)
		return upgradeTestJSON(http.StatusAccepted, Job{Request: Request{ID: id}})
	})}}
	send := func(confirm string, recovery bool) *httptest.ResponseRecorder {
		t.Helper()
		form := url.Values{"action": {"approve-upgrade"}, "csrf": {csrf}, "id": {id}, "confirm": {confirm}, "actor": {"forged"}}
		request := httptest.NewRequest(http.MethodPost, origin+MaintenancePath, strings.NewReader(form.Encode()))
		request.Header.Set("Origin", origin)
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		request.AddCookie(&http.Cookie{Name: cookiePrefix + "csrf", Value: gateway.makeToken("csrf", csrf, origin, time.Minute)})
		if recovery {
			request.AddCookie(&http.Cookie{Name: cookiePrefix + "recovery", Value: gateway.makeToken("recovery", "authorized", origin, time.Minute)})
		}
		response := httptest.NewRecorder()
		gateway.ServeHTTP(response, request)
		return response
	}
	if send("approve", false).Code != http.StatusForbidden || send("approve", true).Code != http.StatusForbidden || len(approved) != 0 {
		t.Fatal("没有 Owner 时不应调用批准接口")
	}
	owner = "fixture-owner"
	if send("", false).Code != http.StatusBadRequest || len(approved) != 0 {
		t.Fatal("缺少确认时不应调用批准接口")
	}
	response := send("approve", false)
	if response.Code != http.StatusSeeOther || response.Header().Get("Set-Cookie") == "" || strings.Join(approved, ":") != id+":"+owner {
		t.Fatalf("批准未绑定当前 Owner：HTTP %d，%v", response.Code, approved)
	}
}

func upgradeTestJSON(status int, value any) (*http.Response, error) {
	body, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	return &http.Response{StatusCode: status, Body: io.NopCloser(bytes.NewReader(body))}, nil
}
