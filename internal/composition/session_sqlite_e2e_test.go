package composition

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/reina0721/neocloud/pkg/testkit"
)

func TestConsoleSessionReadsWhileSQLiteWriterHoldsLock(t *testing.T) {
	directory := testkit.PrivateTempDir(t)
	databasePath := filepath.Join(directory, "session.db")
	configPath := filepath.Join(directory, "config.yaml")
	config := generationConfig(directory, 120, 1<<20, databasePath)
	config = strings.Replace(config, "mode: development-anonymous", "mode: session", 1)
	const setupToken = "sqlite-writer-test-setup"
	writeGenerationConfig(t, configPath, "iam:\n  local:\n    setupToken: "+setupToken+"\n"+config)
	coordinator, _ := newGenerationTestCoordinator(t, configPath)
	if err := coordinator.Start(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := coordinator.Stop(ctx); err != nil {
			t.Error(err)
		}
	})

	client := &consoleTestClient{base: "http://" + coordinator.Diagnostics().BoundAddress, cookies: map[string]string{}}
	client.request(t, "GET", "/auth/csrf", nil, http.StatusOK)
	client.request(t, "POST", "/auth/setup", map[string]string{
		"setupToken": setupToken,
		"email":      "sqlite-writer@example.test",
		"name":       "SQLite writer fixture",
		"password":   "sqlite-writer-test-password",
	}, http.StatusOK)

	db, err := sql.Open("sqlite", "file:"+filepath.ToSlash(databasePath)+"?_txlock=immediate&_pragma=busy_timeout(0)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	var journal string
	if err := db.QueryRowContext(t.Context(), "PRAGMA journal_mode").Scan(&journal); err != nil || journal != "wal" {
		t.Fatalf("预期磁盘数据库使用 WAL，实际 %q，错误 %v", journal, err)
	}

	writer, err := db.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := writer.Rollback(); err != nil && !errors.Is(err, sql.ErrTxDone) {
			t.Error(err)
		}
	}()
	// 另一个写事务必须被拒绝，以确认请求期间确实持有写锁。
	if contender, err := db.BeginTx(t.Context(), nil); err == nil {
		if err := contender.Rollback(); err != nil {
			t.Error(err)
		}
		t.Fatal("第二个事务意外获得 SQLite 写锁")
	} else {
		var sqliteError interface{ Code() int }
		const sqliteBusy = 5
		if !errors.As(err, &sqliteError) || sqliteError.Code()&255 != sqliteBusy {
			t.Fatalf("预期 SQLite 写锁繁忙，实际 %v", err)
		}
	}

	client.request(t, "GET", "/auth/session", nil, http.StatusOK)

	// 原生业务路由在进入下载查询前仍要写入授权审计。
	if err := writer.Rollback(); err != nil {
		t.Fatal(err)
	}
	client.request(t, "GET", "/native/files/downloads", nil, http.StatusOK)
}
