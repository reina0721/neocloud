//go:build linux

package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"syscall"

	"golang.org/x/sys/unix"
)

const containerVolumePath = "/run/neocloud-volume"
const containerVolumeMarker = ".neocloud-installation"
const containerUserID = 65532
const containerVolumeOpenFlags = os.O_RDONLY | unix.O_DIRECTORY | unix.O_NOFOLLOW

var volumeOwnerPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

func prepareContainerVolume(mode, owner string) error {
	if mode != "initialize" && mode != "validate" {
		return errors.New("挂载目录操作必须为 initialize 或 validate")
	}
	if owner != "" && !volumeOwnerPattern.MatchString(owner) {
		return errors.New("挂载目录实例指纹格式无效")
	}
	if mode == "initialize" && os.Geteuid() != 0 {
		return errors.New("初始化新挂载目录要求容器内管理员权限")
	}
	directory, err := os.OpenFile(containerVolumePath, containerVolumeOpenFlags, 0)
	if err != nil {
		return fmt.Errorf("打开容器挂载目录: %w", err)
	}
	defer directory.Close()
	return checkContainerVolume(directory, mode == "initialize", owner, containerUserID, containerUserID)
}

func checkContainerVolume(directory *os.File, initialize bool, owner string, uid, gid int) error {
	info, err := directory.Stat()
	if err != nil {
		return err
	}
	if volumePermissions(info, uid, gid, 0700) {
		if owner == "" {
			return nil
		}
		err := verifyVolumeMarker(directory, owner, uid, gid)
		if err == nil || !initialize || !errors.Is(err, os.ErrNotExist) {
			return err
		}
	} else if !initialize {
		return errors.New("挂载目录必须由容器运行账号持有，权限为 0700")
	}
	if names, err := directory.Readdirnames(1); len(names) != 0 || !errors.Is(err, io.EOF) {
		return errors.Join(errors.New("只允许初始化空的挂载目录"), err)
	}
	if err := directory.Chmod(0700); err != nil {
		return err
	}
	if err := directory.Chown(uid, gid); err != nil {
		return err
	}
	if owner != "" {
		return writeVolumeMarker(directory, owner, uid, gid)
	}
	return nil
}

func volumePermissions(info os.FileInfo, uid, gid int, permissions os.FileMode) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	const special = os.ModeSetuid | os.ModeSetgid | os.ModeSticky
	return ok && int(stat.Uid) == uid && int(stat.Gid) == gid && info.Mode()&(os.ModePerm|special) == permissions
}

func verifyVolumeMarker(directory *os.File, owner string, uid, gid int) error {
	descriptor, err := unix.Openat(int(directory.Fd()), containerVolumeMarker, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return fmt.Errorf("读取挂载目录实例标记: %w", err)
	}
	marker := os.NewFile(uintptr(descriptor), containerVolumeMarker)
	defer marker.Close()
	info, err := marker.Stat()
	if err != nil {
		return err
	}
	// Older Docker installers wrote the marker as root before setting the directory owner.
	legacyMarker := os.Geteuid() == 0 && volumePermissions(info, 0, 0, 0600)
	if !info.Mode().IsRegular() || (!volumePermissions(info, uid, gid, 0600) && !legacyMarker) {
		return errors.New("挂载目录实例标记的权限或文件类型不符")
	}
	contents, err := io.ReadAll(io.LimitReader(marker, 65))
	if err != nil {
		return err
	}
	if string(contents) != owner {
		return errors.New("挂载目录属于其他实例")
	}
	return nil
}

func writeVolumeMarker(directory *os.File, owner string, uid, gid int) (resultErr error) {
	parent := int(directory.Fd())
	descriptor, err := unix.Openat(parent, containerVolumeMarker, unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0600)
	if err != nil {
		return err
	}
	marker := os.NewFile(uintptr(descriptor), containerVolumeMarker)
	defer func() {
		resultErr = errors.Join(resultErr, marker.Close())
		if resultErr != nil {
			resultErr = errors.Join(resultErr, unix.Unlinkat(parent, containerVolumeMarker, 0))
		}
	}()
	if _, err := marker.WriteString(owner); err != nil {
		return err
	}
	if err := marker.Chown(uid, gid); err != nil {
		return err
	}
	if err := marker.Sync(); err != nil {
		return err
	}
	return directory.Sync()
}
