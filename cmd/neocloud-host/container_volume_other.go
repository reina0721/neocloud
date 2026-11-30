//go:build !linux

package main

import "errors"

func prepareContainerVolume(_, _ string) error {
	return errors.New("容器挂载目录管理只支持 Linux")
}
