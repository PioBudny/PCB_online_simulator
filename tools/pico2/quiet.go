// Package quiet stands in for log/slog, which would bring a scheduler and a third of a megabyte into the build:
// the chip's messages go nowhere. Copied by build.sh into rp2350sim's internal/quiet.
package quiet

type (
	Logger struct{}
	Attr   struct{}
)

var DiscardHandler struct{}

func New(any) *Logger                { return &Logger{} }
func (*Logger) Debug(string, ...any) {}
func (*Logger) Info(string, ...any)  {}
func (*Logger) Warn(string, ...any)  {}
func (*Logger) Error(string, ...any) {}
func Any(string, any) (a Attr)       { return }
func Bool(string, bool) (a Attr)     { return }
func Int(string, int) (a Attr)       { return }
func String(string, string) (a Attr) { return }
func Uint64(string, uint64) (a Attr) { return }
