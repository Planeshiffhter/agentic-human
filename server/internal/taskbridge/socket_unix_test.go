//go:build unix

package taskbridge

import (
	"errors"
	"net"
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

func TestPrivateSocket(t *testing.T) {
	root := t.TempDir()
	private := filepath.Join(root, "p")
	if err := os.Mkdir(private, 0700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "l")
	if err := os.Symlink(private, link); err != nil {
		t.Fatal(err)
	}
	public := filepath.Join(root, "s")
	if err := os.Mkdir(public, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(public, 0755); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"relative.sock", filepath.Join(public, "t"), filepath.Join(link, "t")} {
		if ln, err := listenPrivate(path); err == nil || ln != nil {
			t.Fatal("accepted unsafe path")
		}
	}
	// In a sandbox forbidding AF_UNIX the service must refuse startup,
	// without falling back to an exposed TCP port.
	probe, err := net.Listen("unix", filepath.Join(private, "probe"))
	path := filepath.Join(private, "t")
	if errors.Is(err, syscall.EPERM) {
		if ln, err := listenPrivate(path); ln != nil || !errors.Is(err, syscall.EPERM) {
			t.Fatal("permission denial was not propagated")
		}
		if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatal("socket left on failed bind")
		}
		t.Log("AF_UNIX prohibited, verified fail-closed startup")
		return
	}
	if err != nil {
		t.Fatal(err)
	}
	_ = probe.Close()
	ln, err := listenPrivate(path)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	info, err := os.Stat(path)
	if err != nil || info.Mode()&os.ModeSocket == 0 || info.Mode().Perm() != 0600 {
		t.Fatal("socket must be private")
	}
	if ln.Addr().Network() != "unix" {
		t.Fatal("unexpected transport")
	}
	if err := ln.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("socket not removed on shutdown")
	}
}
