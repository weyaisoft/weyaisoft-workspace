package thumbs

import (
	"context"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	_ "image/png"
	"io"
	"log/slog"
	"time"

	"golang.org/x/image/draw"
)

// Job describes one source image that needs a thumbnail.
type Job struct {
	ID        string
	SourceKey string
	Width     int
}

// Store is the blob storage the worker reads sources from and writes thumbnails to.
type Store interface {
	Open(ctx context.Context, key string) (io.ReadCloser, error)
	Create(ctx context.Context, key string, contentType string) (io.WriteCloser, error)
}

// Result summarises a batch run.
type Result struct {
	Processed int
	Failed    []JobError
	Duration  time.Duration
}

// JobError records why one job failed.
type JobError struct {
	JobID string
	Err   error
}

func (e JobError) Error() string { return fmt.Sprintf("job %s: %v", e.JobID, e.Err) }

// ErrInvalidWidth is returned for jobs whose requested width is out of range.
var ErrInvalidWidth = errors.New("thumbnail width must be between 16 and 2048")

// Worker renders thumbnails.
type Worker struct {
	store  Store
	logger *slog.Logger
}

// NewWorker returns a Worker that reads and writes through store.
func NewWorker(store Store, logger *slog.Logger) *Worker {
	return &Worker{store: store, logger: logger}
}

// RunBatch processes every job in order and returns a summary.
func (w *Worker) RunBatch(ctx context.Context, jobs []Job) Result {
	start := time.Now()
	var res Result
	for _, job := range jobs {
		if err := ctx.Err(); err != nil {
			res.Failed = append(res.Failed, JobError{JobID: job.ID, Err: err})
			continue
		}
		if err := w.process(ctx, job); err != nil {
			w.logger.Warn("thumbnail failed", "job", job.ID, "err", err)
			res.Failed = append(res.Failed, JobError{JobID: job.ID, Err: err})
			continue
		}
		res.Processed++
	}
	res.Duration = time.Since(start)
	return res
}

func (w *Worker) process(ctx context.Context, job Job) error {
	if job.Width < 16 || job.Width > 2048 {
		return ErrInvalidWidth
	}
	src, err := w.store.Open(ctx, job.SourceKey)
	if err != nil {
		return fmt.Errorf("open source: %w", err)
	}
	defer src.Close()

	img, _, err := image.Decode(src)
	if err != nil {
		return fmt.Errorf("decode: %w", err)
	}

	thumb := resize(img, job.Width)

	dst, err := w.store.Create(ctx, thumbKey(job), "image/jpeg")
	if err != nil {
		return fmt.Errorf("create thumbnail: %w", err)
	}
	if err := jpeg.Encode(dst, thumb, &jpeg.Options{Quality: 82}); err != nil {
		dst.Close()
		return fmt.Errorf("encode: %w", err)
	}
	return dst.Close()
}

func resize(img image.Image, width int) image.Image {
	b := img.Bounds()
	height := b.Dy() * width / b.Dx()
	if height < 1 {
		height = 1
	}
	dst := image.NewRGBA(image.Rect(0, 0, width, height))
	draw.CatmullRom.Scale(dst, dst.Bounds(), img, b, draw.Over, nil)
	return dst
}

func thumbKey(job Job) string {
	return fmt.Sprintf("thumbs/%d/%s.jpg", job.Width, job.ID)
}
