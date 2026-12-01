package service

import (
	"context"
	"errors"

	"github.com/reina0721/neocloud/internal/module/iam/model"
	iampermission "github.com/reina0721/neocloud/internal/module/iam/permission"
	"github.com/reina0721/neocloud/internal/module/iam/repo"
	permissioncatalog "github.com/reina0721/neocloud/internal/permission"
)

var ErrRegistrationClosed = errors.New("public registration is disabled")

type RegistrationRoleReason string

const (
	registrationRoleProtected  RegistrationRoleReason = "protected-role"
	registrationRoleInactive   RegistrationRoleReason = "inactive-role"
	registrationRoleRestricted RegistrationRoleReason = "restricted-permissions"
	registrationRoleMissing    RegistrationRoleReason = "missing-role"
)

type RegistrationRoleError struct {
	Reason RegistrationRoleReason
	cause  error
}

func (e *RegistrationRoleError) Error() string { return string(e.Reason) + ": " + e.cause.Error() }
func (e *RegistrationRoleError) Unwrap() error { return e.cause }

type RegistrationRoleOption struct {
	ID, Name       string
	PermissionKeys []string
	Ineligible     RegistrationRoleReason
}

type RegistrationView struct {
	repo.RegistrationSettings
	Available bool
}

// Registration 在只读事务中返回已保存的策略与当前可注册状态。
func (s *Service) Registration(ctx context.Context) (RegistrationView, error) {
	var result RegistrationView
	err := s.store.WithinReadTx(ctx, func(txCtx context.Context, r *repo.Unit) error {
		var err error
		result.RegistrationSettings, err = r.Registration(txCtx)
		if err != nil || !result.Enabled {
			return err
		}
		if err := s.registrationRole(txCtx, r, result.DefaultRoleID); err != nil {
			var roleError *RegistrationRoleError
			if errors.As(err, &roleError) {
				return nil
			}
			return err
		}
		result.Available = true
		return nil
	})
	return result, err
}

// RegistrationWithRoleOptions 返回设置界面所需的当前策略和角色判断。
func (s *Service) RegistrationWithRoleOptions(ctx context.Context) (RegistrationView, []RegistrationRoleOption, error) {
	var result RegistrationView
	var roles []repo.RegistrationRoleRecord
	err := s.store.WithinReadTx(ctx, func(txCtx context.Context, r *repo.Unit) error {
		var err error
		result.RegistrationSettings, err = r.Registration(txCtx)
		if err != nil {
			return err
		}
		roles, err = r.ListRegistrationRoles(txCtx, result.DefaultRoleID)
		return err
	})
	if err != nil {
		return RegistrationView{}, nil, err
	}
	options := make([]RegistrationRoleOption, len(roles))
	for i, item := range roles {
		reason := s.registrationRoleReason(item.Role, item.PermissionKeys)
		options[i] = RegistrationRoleOption{
			ID: item.Role.ID, Name: item.Role.Name, PermissionKeys: item.PermissionKeys,
			Ineligible: reason,
		}
		if result.Enabled && item.Role.ID == result.DefaultRoleID && reason == "" {
			result.Available = true
		}
	}
	return result, options, nil
}

// UpdateRegistration 仅在关闭注册时允许保留后来失效的现有角色。
func (s *Service) UpdateRegistration(ctx context.Context, value repo.RegistrationSettings) error {
	if value.Enabled && value.DefaultRoleID == "" {
		return model.ErrInvalidID
	}
	return s.store.WithinTx(ctx, func(txCtx context.Context, r *repo.Unit) error {
		validateRole := value.DefaultRoleID != ""
		if validateRole && !value.Enabled {
			current, err := r.Registration(txCtx)
			if err != nil {
				return err
			}
			validateRole = current.DefaultRoleID != value.DefaultRoleID
		}
		if validateRole {
			if err := s.registrationRole(txCtx, r, value.DefaultRoleID); err != nil {
				return err
			}
		}
		value.UpdatedAt = s.clock.Now().UTC()
		return r.UpdateRegistration(txCtx, value)
	})
}

func (s *Service) registrationRole(ctx context.Context, r *repo.Unit, id string) error {
	role, err := r.RoleByID(ctx, id)
	if errors.Is(err, repo.ErrNotFound) {
		return &RegistrationRoleError{Reason: registrationRoleMissing, cause: err}
	}
	if err != nil {
		return err
	}
	permissions, err := r.ListRolePermissions(ctx, id, true)
	if err != nil {
		return err
	}
	keys := make([]string, len(permissions))
	for i, grant := range permissions {
		keys[i] = grant.PermissionKey
	}
	if reason := s.registrationRoleReason(role, keys); reason != "" {
		return &RegistrationRoleError{Reason: reason, cause: ErrImmutableOwner}
	}
	return nil
}

func (s *Service) registrationRoleReason(role repo.RoleRecord, keys []string) RegistrationRoleReason {
	if role.System {
		return registrationRoleProtected
	}
	if role.Archived || !role.Active {
		return registrationRoleInactive
	}
	for _, key := range keys {
		definition, ok := s.catalog.Lookup(permissioncatalog.Key(key))
		if !ok || (definition.Risk != permissioncatalog.RiskStandard && definition.Key != iampermission.SelfPasswordWrite && definition.Key != iampermission.SelfArchive) {
			return registrationRoleRestricted
		}
	}
	return ""
}
