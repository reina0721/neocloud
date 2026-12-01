package httpbinding

import "net/http"

// The host gateway asks for a current owner decision using the Console's own
// cookie, security-revision and write-origin checks.
func (h *Handler) authorizeDeployment(w http.ResponseWriter, r *http.Request) {
	account := current(r).Identity.AccountID
	if h.requireDeploymentOwner(w, r, account) {
		reply(w, map[string]string{"owner": account})
	}
}

func (h *Handler) serveReleasePreflight(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		failure(w, http.StatusMethodNotAllowed, "method-not-allowed", "")
		return
	}
	if !h.requireDeploymentOwner(w, r, current(r).Identity.AccountID) {
		return
	}
	if h.releaseByTag == nil {
		failure(w, http.StatusServiceUnavailable, "upstream", "")
		return
	}
	h.releaseByTag.ServeHTTP(w, r)
}

func (h *Handler) requireDeploymentOwner(w http.ResponseWriter, r *http.Request, account string) bool {
	if h.deploymentOwner == nil || account == "" {
		failure(w, http.StatusForbidden, "forbidden", "")
		return false
	}
	allowed, err := h.deploymentOwner(r.Context(), account)
	if err != nil {
		problem(w, err)
		return false
	}
	if !allowed {
		failure(w, http.StatusForbidden, "forbidden", "")
		return false
	}
	return true
}
