package nativeupgrade

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

// InitializeFull applies the verified first release's migrations before the host takes over the instance.
func InitializeFull(ctx context.Context, root string, initial Bootstrap) (_ FullPreparation, resultErr error) {
	if err := validateReleaseInput(initial); err != nil {
		return FullPreparation{}, err
	}
	if initial.Version == "" || initial.AdoptFull {
		return FullPreparation{}, errors.New("首次迁移需要指定 --initial 正式版本")
	}
	if err := validateWebAddress(initial.WebAddress); err != nil {
		return FullPreparation{}, err
	}
	root, err := canonicalRoot(root)
	if err != nil {
		return FullPreparation{}, err
	}
	directory := filepath.Join(root, controlDirectory)
	if err := ensurePrivateDirectory(directory); err != nil {
		return FullPreparation{}, err
	}
	lock, err := lockInstance(directory)
	if err != nil {
		return FullPreparation{}, err
	}
	defer func() { resultErr = errors.Join(resultErr, lock.Close()) }()
	journal, state, err := openJournal(ctx, filepath.Join(directory, "state.db"))
	if err != nil {
		return FullPreparation{}, err
	}
	defer func() { resultErr = errors.Join(resultErr, journal.db.Close()) }()
	if state.Current != "" {
		return FullPreparation{}, errors.New("实例已由宿主托管，请使用托管更新入口")
	}
	target, err := stageFull(ctx, root, initial)
	if err != nil {
		return FullPreparation{}, err
	}
	// #nosec G204 -- The executable is the fixed entry from the verified full archive.
	command := exec.CommandContext(ctx, target.Executable, "db", "migrate", "up")
	command.Dir = root
	command.Stdout, command.Stderr = os.Stderr, os.Stderr
	if err := command.Run(); err != nil {
		return FullPreparation{}, fmt.Errorf("首次迁移失败: %w", errors.Join(err, ctx.Err()))
	}
	// The worker's prepare step reads back migration compatibility before startup.
	return probeFull(ctx, root, initial, target)
}
