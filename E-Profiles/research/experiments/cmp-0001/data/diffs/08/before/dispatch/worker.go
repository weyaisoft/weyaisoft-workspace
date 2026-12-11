// Package dispatch publishes numbered bundles from the local staging area.
package dispatch

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
)

type Bundle struct {
	Depot    string
	Route    string
	Sequence uint64
	Object   string
}

// Source hands ownership of an open staging object to the caller.
type Source interface {
	Open(context.Context, string) (io.ReadCloser, error)
}

// Sink methods may be called by multiple workers. Commit makes a staged
// bundle visible to readers of the named route.
type Sink interface {
	Stage(context.Context, string, string, uint64, io.Reader) (string, error)
	Commit(context.Context, string, string, string) error
	Discard(string)
}

type Worker struct {
	source Source
	sink   Sink
}

func NewWorker(source Source, sink Sink) *Worker {
	return &Worker{
		source: source,
		sink:   sink,
	}
}

func (b Bundle) validate() error {
	if strings.TrimSpace(b.Depot) == "" {
		return errors.New("missing depot")
	}
	if strings.TrimSpace(b.Route) == "" {
		return errors.New("missing route")
	}
	if b.Sequence == 0 {
		return errors.New("missing sequence")
	}
	if b.Object == "" {
		return errors.New("missing staging object")
	}
	return nil
}

func (w *Worker) Publish(ctx context.Context, b Bundle) error {
	if err := b.validate(); err != nil {
		return err
	}

	body, err := w.source.Open(ctx, b.Object)
	if err != nil {
		return fmt.Errorf("open %s: %w", b.Object, err)
	}
	defer body.Close()

	token, err := w.sink.Stage(ctx, b.Depot, b.Route, b.Sequence, body)
	if err != nil {
		return fmt.Errorf("stage bundle %d: %w", b.Sequence, err)
	}
	if err := w.sink.Commit(ctx, b.Depot, b.Route, token); err != nil {
		w.sink.Discard(token)
		return fmt.Errorf("commit bundle %d: %w", b.Sequence, err)
	}
	return nil
}
