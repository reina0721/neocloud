package deployment

import (
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// publicUpgradeProgress 是公网凭条的最小投影。宿主日志和恢复点仍在受信维护页。
type publicUpgradeProgress struct {
	Expected, Target, Phase string
	Active                  bool
}

func (g *Gateway) publicUpgrade(w http.ResponseWriter, r *http.Request, origin string) {
	page := maintenancePage{PublicUpgrade: true}
	if r.Method == http.MethodPost {
		r.Body = http.MaxBytesReader(w, r.Body, 1024)
		if len(r.Header.Values("Origin")) != 1 || r.Header.Get("Origin") != origin ||
			!strings.HasPrefix(r.Header.Get("Content-Type"), "application/x-www-form-urlencoded") ||
			r.ParseForm() != nil || len(r.PostForm) != 1 || len(r.PostForm["action"]) != 1 ||
			r.PostForm.Get("action") != "request-upgrade" {
			page.Error = "请在本站维护页提交升级申请"
			g.render(w, http.StatusForbidden, page)
			return
		}
		intent, err := g.worker.RequestUpgrade(r.Context())
		if err != nil {
			status := http.StatusServiceUnavailable
			page.Error = "暂时无法创建升级申请，请稍后重试"
			switch {
			case errors.Is(err, ErrBusy):
				status, page.Error = http.StatusConflict, "正在执行维护任务，结束后可重新申请"
			case errors.Is(err, ErrRecovery):
				status, page.Error = http.StatusConflict, "实例需要恢复，请联系系统所有者"
			case errors.Is(err, ErrStale):
				status, page.Error = http.StatusConflict, "实例版本已变化，请刷新页面后重试"
			}
			g.render(w, status, page)
			return
		}
		if intent.ID == "" {
			page.NoUpgrade = true
			g.render(w, http.StatusOK, page)
			return
		}
		http.Redirect(w, r, publicUpgradeReceiptURL(intent.ID), http.StatusSeeOther)
		return
	}

	requests, hasRequest := r.URL.Query()["request"]
	if !hasRequest {
		g.render(w, http.StatusOK, page)
		return
	}
	// 凭条编号保留在本页面。申请表单沿用同源策略，让浏览器发送可校验的 Origin。
	w.Header().Set("Referrer-Policy", "no-referrer")
	if len(requests) == 1 && idPattern.MatchString(requests[0]) {
		state, err := g.worker.Status(r.Context())
		if err != nil {
			page.Error = "暂时无法读取升级进度，请稍后重试"
			page.PublicRetryURL = publicUpgradeReceiptURL(requests[0])
			g.render(w, http.StatusServiceUnavailable, page)
			return
		}
		page.PublicProgress = visibleUpgradeProgress(state, requests[0], time.Now())
	}
	if page.PublicProgress == nil {
		page.Error = "找不到此升级申请，可返回维护页重新申请"
		g.render(w, http.StatusNotFound, page)
		return
	}
	g.render(w, http.StatusOK, page)
}

func publicUpgradeReceiptURL(id string) string {
	location := url.URL{Path: MaintenancePath, RawQuery: url.Values{"request": {id}}.Encode()}
	return location.RequestURI()
}

func visibleUpgradeProgress(state State, id string, now time.Time) *publicUpgradeProgress {
	for _, job := range state.Jobs {
		if job.ID == id && job.PublicUpgrade {
			return &publicUpgradeProgress{Expected: job.Expected, Target: job.Target, Phase: job.Phase, Active: job.Finished == nil}
		}
	}
	intent := state.UpgradeIntent
	if intent == nil || intent.ID != id {
		return nil
	}
	progress := &publicUpgradeProgress{Expected: intent.Expected, Target: intent.Target}
	switch {
	case intent.Expected != state.Current:
		progress.Phase = "stale"
	case !now.Before(intent.ExpiresAt):
		progress.Phase = "expired"
	default:
		progress.Phase, progress.Active = "awaiting-approval", true
	}
	return progress
}

func (g *Gateway) approveUpgrade(w http.ResponseWriter, r *http.Request, origin string, secure, recovery bool) {
	if recovery {
		g.render(w, http.StatusForbidden, maintenancePage{Error: "请使用系统所有者会话批准升级申请"})
		return
	}
	id := r.PostForm.Get("id")
	if len(r.PostForm["id"]) != 1 || len(r.PostForm["confirm"]) != 1 || !idPattern.MatchString(id) || r.PostForm.Get("confirm") != "approve" {
		g.render(w, http.StatusBadRequest, maintenancePage{Error: "请确认目标版本和停服备份后批准"})
		return
	}
	actor := g.owner(r, origin, true)
	if actor == "" {
		g.render(w, http.StatusForbidden, maintenancePage{Error: "请使用系统所有者会话批准升级申请"})
		return
	}
	job, err := g.worker.ApproveUpgrade(r.Context(), id, actor)
	if err != nil {
		g.render(w, http.StatusConflict, maintenancePage{Error: "暂时无法批准升级申请，请刷新并核对版本和申请状态"})
		return
	}
	g.issue(w, "receipt", job.ID, origin, secure, 4*time.Hour)
	http.Redirect(w, r, MaintenancePath, http.StatusSeeOther)
}
