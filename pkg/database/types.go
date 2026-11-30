package database

import (
	"context"
	"reflect"
	"time"
)

// Stats 是与具体连接池实现无关的运行状态快照。
type Stats struct {
	MaxOpenConnections int
	OpenConnections    int
	InUse              int
	Idle               int
	WaitCount          int64
	WaitDuration       time.Duration
	MaxIdleClosed      int64
	MaxIdleTimeClosed  int64
	MaxLifetimeClosed  int64
}

// MigrationStatus 是独立 migration command 写入的版本表快照。
type MigrationStatus struct {
	Version uint
	Dirty   bool
	Empty   bool
}

// Tx 是事务作用域令牌，只能传给 Repository.WithTx 使用。
//
// 事务不暴露 Commit、Rollback 或第三方 session，提交责任始终属于事务入口。
type Tx interface {
	databaseTransaction()
}

// Client 是业务和仓储层可使用的稳定数据库能力，不包含共享资源关闭权。
type Client interface {
	WithinTx(context.Context, func(context.Context, Tx) error) error
	// WithinReadTx 请求驱动使用只读事务，回调只执行查询。
	WithinReadTx(context.Context, func(context.Context, Tx) error) error
	MigrationStatus(context.Context, string) (MigrationStatus, error)
}

// Resource 是数据库资源所有者使用的完整能力。
//
// Client 返回的非所有者视图与 Resource 不是同一个动态对象，调用方不能通过
// 类型断言重新取得连接池关闭权。
type Resource interface {
	Client() Client
	Ping(context.Context) error
	Stats() Stats
	Close() error
}

type sessionProvider interface {
	databaseSession(context.Context) (any, error)
}

func isNilProvider(provider sessionProvider) bool { return isNilValue(provider) }

func isNilValue(value any) bool {
	if value == nil {
		return true
	}
	reflected := reflect.ValueOf(value)
	switch reflected.Kind() {
	case reflect.Chan, reflect.Func, reflect.Interface, reflect.Map, reflect.Pointer, reflect.Slice:
		return reflected.IsNil()
	default:
		return false
	}
}
