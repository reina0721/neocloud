package composition

import (
	"context"
	"fmt"

	databaseapp "github.com/reina0721/neocloud/internal/kernel/app/database"
	iamrepo "github.com/reina0721/neocloud/internal/module/iam/repo"
	"github.com/reina0721/neocloud/internal/module/todo/repo"
	"github.com/reina0721/neocloud/pkg/database"
)

// databaseAccessAdapter 将 Kernel 租约装配到模块各自需要的数据库契约。
type databaseAccessAdapter struct{ access databaseapp.Access }

func adaptDatabaseAccess(access databaseapp.Access) (databaseAccessAdapter, error) {
	if access == nil {
		return databaseAccessAdapter{}, fmt.Errorf("application database access is nil")
	}
	return databaseAccessAdapter{access: access}, nil
}

func (a databaseAccessAdapter) Use(ctx context.Context, use func(database.Client) error) error {
	if use == nil {
		return database.ErrNilClientFunc
	}
	return a.access.Use(ctx, func(client databaseapp.Client) error { return use(client) })
}

func (a databaseAccessAdapter) WithinTx(
	ctx context.Context,
	use func(context.Context, database.Client, database.Tx) error,
) error {
	if use == nil {
		return database.ErrNilTransactionFunc
	}
	return a.access.WithinTx(ctx, func(txCtx context.Context, client databaseapp.Client, tx database.Tx) error {
		return use(txCtx, client, tx)
	})
}

func (a databaseAccessAdapter) WithinReadTx(
	ctx context.Context,
	use func(context.Context, database.Client, database.Tx) error,
) error {
	if use == nil {
		return database.ErrNilTransactionFunc
	}
	return a.access.WithinReadTx(ctx, func(txCtx context.Context, client databaseapp.Client, tx database.Tx) error {
		return use(txCtx, client, tx)
	})
}

var _ repo.Access = databaseAccessAdapter{}
var _ iamrepo.Access = databaseAccessAdapter{}
