package norm

import (
	"reflect"
	"testing"

	"github.com/jacoboi33/telltale/internal/store"
)

func stepEv(seq int, name string) NormEvent {
	return NormEvent{Event: store.Event{Seq: seq, HookEventName: name}}
}

func TestSteps(t *testing.T) {
	tests := []struct {
		name     string
		events   []NormEvent
		pairings []Pairing
		want     map[int]int
	}{
		{"nothing", nil, nil, map[int]int{}},
		{"lifecycle events are their own steps", []NormEvent{stepEv(1, "UserPromptSubmit"), stepEv(2, "SessionStart"), stepEv(3, "Stop")}, nil,
			map[int]int{1: 1, 2: 2, 3: 3}},
		{"a pair shares one step", []NormEvent{stepEv(1, "UserPromptSubmit"), stepEv(2, "PreToolUse"), stepEv(3, "PostToolUse"), stepEv(4, "Stop")},
			[]Pairing{{2, 3}}, map[int]int{1: 1, 2: 2, 3: 2, 4: 3}},
		{"unpaired pre and post are separate steps", []NormEvent{stepEv(1, "PreToolUse"), stepEv(2, "PostToolUse")}, nil,
			map[int]int{1: 1, 2: 2}},
		{"events are taken in seq order whatever the slice order", []NormEvent{stepEv(3, "Stop"), stepEv(1, "SessionStart"), stepEv(2, "UserPromptSubmit")}, nil,
			map[int]int{1: 1, 2: 2, 3: 3}},
		{"an interleaved pair keeps its place at the pre", []NormEvent{stepEv(1, "PreToolUse"), stepEv(2, "PreToolUse"), stepEv(3, "PostToolUse"), stepEv(4, "PostToolUse")},
			[]Pairing{{1, 4}, {2, 3}}, map[int]int{1: 1, 2: 2, 3: 2, 4: 1}},
		{"a permission request takes the step before it", []NormEvent{stepEv(1, "PreToolUse"), stepEv(2, "PermissionRequest"), stepEv(3, "PostToolUse"), stepEv(4, "Stop")},
			[]Pairing{{1, 3}}, map[int]int{1: 1, 2: 1, 3: 1, 4: 2}},
		{"a permission request first takes the first step", []NormEvent{stepEv(1, "PermissionRequest"), stepEv(2, "Stop")}, nil,
			map[int]int{1: 1, 2: 1}},
		{"a pairing that the events do not support is ignored", []NormEvent{stepEv(1, "PostToolUse"), stepEv(2, "PreToolUse"), stepEv(3, "Stop")},
			[]Pairing{{2, 1}, {9, 10}, {2, 3}}, map[int]int{1: 1, 2: 2, 3: 3}},
		{"a pre is paired once", []NormEvent{stepEv(1, "PreToolUse"), stepEv(2, "PostToolUse"), stepEv(3, "PostToolUse")},
			[]Pairing{{1, 2}, {1, 3}}, map[int]int{1: 1, 2: 1, 3: 2}},
	}
	for _, tc := range tests {
		if got := Steps(tc.events, tc.pairings); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: Steps = %v, want %v", tc.name, got, tc.want)
		}
	}
}
