package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/reina0721/neocloud/internal/nativeupgrade"
)

func main() {
	root := flag.String("root", ".", "已准备配置与数据的原生实例目录")
	initial := flag.String("initial", "", "首次启动的已发布正式版本")
	releaseDir := flag.String("release-dir", "", "可选的本地签名发布目录")
	trustDir := flag.String("trust-dir", "", "独立准备的 Sigstore 信任目录")
	full := flag.Bool("full", false, "首次启动原生 Go 与 Web 整包")
	adopt := flag.Bool("adopt-full", false, "接管已有 Go-only 实例并启动签名整包")
	prepare := flag.Bool("prepare-full", false, "提前验签整包并只读检查实例")
	initialize := flag.Bool("initialize-full", false, "验签首个整包并执行新实例的数据库迁移")
	webAddress := flag.String("web-addr", "", "沿用已有站点的监听地址，默认使用 Go 业务地址")
	serviceName := flag.String("service-name", "", "Windows 服务注册名，默认 NeoCloudNative")
	healthcheck := flag.Bool("healthcheck", false, "检查容器内管理端口的就绪状态")
	buildInfo := flag.Bool("build-info", false, "输出容器内业务程序的构建信息")
	volume := flag.String("container-volume", "", "校验或初始化固定容器挂载目录：validate、initialize")
	volumeOwner := flag.String("container-volume-owner", "", "容器挂载目录的实例指纹")
	flag.Parse()
	if flag.NArg() != 0 || (*prepare && *initialize) || (*healthcheck && *buildInfo) ||
		((*prepare || *initialize) && (*healthcheck || *buildInfo)) ||
		(*volume != "" && (*prepare || *initialize || *healthcheck || *buildInfo)) ||
		(*volume == "" && *volumeOwner != "") {
		flag.Usage()
		os.Exit(2)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if *volume != "" {
		if err := prepareContainerVolume(*volume, *volumeOwner); err != nil {
			_, _ = fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if *healthcheck || *buildInfo {
		if err := probeContainer(ctx, *buildInfo); err != nil {
			_, _ = fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	bootstrap := nativeupgrade.Bootstrap{
		Version: *initial, ReleaseDirectory: *releaseDir, TrustDirectory: *trustDir,
		Full: *full, AdoptFull: *adopt, WebAddress: *webAddress,
	}
	if *prepare || *initialize {
		operation := nativeupgrade.PrepareFull
		if *initialize {
			operation = nativeupgrade.InitializeFull
		}
		result, err := operation(ctx, *root, bootstrap)
		if err == nil {
			err = json.NewEncoder(os.Stdout).Encode(result)
		}
		if err != nil {
			_, _ = fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if err := runService(ctx, *serviceName, func(ctx context.Context) error { return nativeupgrade.Run(ctx, *root, bootstrap) }); err != nil {
		_, _ = fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
