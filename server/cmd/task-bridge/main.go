package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"

	"github.com/multica-ai/multica/server/internal/taskbridge"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := taskbridge.Serve(ctx, os.Getenv("R11_TASK_SOCKET"), os.Getenv("R11_TASK_ORIGIN")); err != nil {
		log.Fatal(err)
	}
}
