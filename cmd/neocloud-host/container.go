package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"time"
)

func probeContainer(ctx context.Context, buildInfo bool) error {
	client := &http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	data, err := probeContainerBuild(ctx, client, "http://127.0.0.1:9090", "http://127.0.0.1:8080", buildInfo)
	if err == nil && buildInfo {
		_, err = os.Stdout.Write(data)
	}
	return err
}

func probeContainerBuild(ctx context.Context, client *http.Client, management, web string, buildInfo bool) ([]byte, error) {
	if _, _, err := readContainerEndpoint(ctx, client, http.MethodGet, management+"/readyz"); err != nil || !buildInfo {
		return nil, err
	}
	backend, _, err := readContainerEndpoint(ctx, client, http.MethodGet, management+"/build")
	if err != nil {
		return nil, err
	}
	var build struct{ Version, Commit string }
	if err := json.Unmarshal(backend, &build); err != nil || build.Version == "" || build.Commit == "" {
		return nil, errors.Join(errors.New("业务程序的构建信息不完整"), err)
	}
	frontend, _, err := readContainerEndpoint(ctx, client, http.MethodGet, web+"/api/host/v1/web-build")
	if err != nil {
		return nil, err
	}
	var site struct{ BuildID string }
	if err := json.Unmarshal(frontend, &site); err != nil || site.BuildID != build.Commit {
		return nil, errors.Join(errors.New("Web 构建与 Go 程序的提交不一致"), err)
	}
	_, headers, err := readContainerEndpoint(ctx, client, http.MethodHead, web+"/login")
	if err != nil {
		return nil, err
	}
	if contentType, _, err := mime.ParseMediaType(headers.Get("Content-Type")); err != nil || contentType != "text/html" {
		return nil, errors.Join(errors.New("登录页未返回 HTML"), err)
	}
	return backend, nil
}

func readContainerEndpoint(ctx context.Context, client *http.Client, method, address string) ([]byte, http.Header, error) {
	request, err := http.NewRequestWithContext(ctx, method, address, nil)
	if err != nil {
		return nil, nil, err
	}
	response, err := client.Do(request)
	if err != nil {
		return nil, nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, nil, fmt.Errorf("容器接口 %s 返回 HTTP %d", request.URL.Path, response.StatusCode)
	}
	const limit = 64 << 10
	data, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if len(data) > limit {
		return nil, nil, fmt.Errorf("容器接口 %s 响应过大", request.URL.Path)
	}
	return data, response.Header, err
}
