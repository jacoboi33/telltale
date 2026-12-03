package norm

import (
	"reflect"
	"testing"

	"github.com/jacoboi33/telltale/internal/store"
)

func ev(seq int, name, tool, input string) store.Event {
	e := store.Event{Seq: seq, HookEventName: name}
	if tool != "" {
		e.ToolName = &tool
	}
	if input != "" {
		e.ToolInputJSON = &input
	}
	return e
}

func TestPairEvents(t *testing.T) {
	const in = `{"command":"go test ./..."}`
	tests := []struct {
		name   string
		events []store.Event
		want   []Pairing
	}{
		{"pre then post", []store.Event{
			ev(1, "PreToolUse", "execute_bash", in), ev(2, "PostToolUse", "execute_bash", in)},
			[]Pairing{{1, 2}}},
		{"two sequential pairs", []store.Event{
			ev(1, "PreToolUse", "execute_bash", in), ev(2, "PostToolUse", "execute_bash", in),
			ev(3, "PreToolUse", "execute_bash", in), ev(4, "PostToolUse", "execute_bash", in)},
			[]Pairing{{1, 2}, {3, 4}}},
		{"post without pre", []store.Event{
			ev(1, "PostToolUse", "execute_bash", in)},
			nil},
		{"two pres one post pairs first", []store.Event{
			ev(1, "PreToolUse", "execute_bash", in), ev(2, "PreToolUse", "execute_bash", in),
			ev(3, "PostToolUse", "execute_bash", in)},
			[]Pairing{{1, 3}}},
		{"permission request ignored", []store.Event{
			ev(1, "PreToolUse", "str_replace", `{"path":"a"}`),
			ev(2, "PermissionRequest", "str_replace", `{"path":"a"}`),
			ev(3, "PostToolUse", "str_replace", `{"path":"a"}`)},
			[]Pairing{{1, 3}}},
		{"different input not paired", []store.Event{
			ev(1, "PreToolUse", "execute_bash", `{"command":"a"}`),
			ev(2, "PostToolUse", "execute_bash", `{"command":"b"}`)},
			nil},
		{"different tool not paired", []store.Event{
			ev(1, "PreToolUse", "read_file", in), ev(2, "PostToolUse", "execute_bash", in)},
			nil},
		{"interleaved tools", []store.Event{
			ev(1, "PreToolUse", "read_file", `{"path":"a"}`),
			ev(2, "PreToolUse", "execute_bash", in),
			ev(3, "PostToolUse", "execute_bash", in),
			ev(4, "PostToolUse", "read_file", `{"path":"a"}`)},
			[]Pairing{{2, 3}, {1, 4}}},
		{"unavailable input never paired", []store.Event{
			ev(1, "PreToolUse", "execute_bash", ""), ev(2, "PostToolUse", "execute_bash", "")},
			nil},
		{"unavailable tool name never paired", []store.Event{
			ev(1, "PreToolUse", "", in), ev(2, "PostToolUse", "", in)},
			nil},
		{"unsorted input is ordered by seq", []store.Event{
			ev(2, "PostToolUse", "execute_bash", in), ev(1, "PreToolUse", "execute_bash", in)},
			[]Pairing{{1, 2}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := PairEvents(tt.events)
			if !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("got %v, want %v", got, tt.want)
			}
		})
	}
}
