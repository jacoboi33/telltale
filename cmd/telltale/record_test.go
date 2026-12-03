package main

import (
	"bytes"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRecordValidSessionStart(t *testing.T) {
	root := t.TempDir()
	payload := event(t, "s1", root, "SessionStart", nil)
	code, out, errs := send(t, "record", t.TempDir(), payload)
	if code != 0 || out != "" || errs != "" {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, out, errs)
	}
	events, err := openStore(t, root).GetEvents("s1")
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 1 || events[0].Seq != 1 || events[0].HookEventName != "SessionStart" {
		t.Fatalf("events = %+v", events)
	}
	if !bytes.Equal(events[0].RawPayload, []byte(payload)) {
		t.Errorf("raw payload not verbatim: %q", events[0].RawPayload)
	}
	if events[0].ToolName != nil || events[0].ToolResponse != nil || events[0].ToolInputJSON != nil {
		t.Errorf("absent fields must be nil: %+v", events[0])
	}
}

func TestRecordProjectRootComesFromPayloadCwd(t *testing.T) {
	root, elsewhere := t.TempDir(), t.TempDir()
	send(t, "record", elsewhere, event(t, "s1", root, "SessionStart", nil))
	if _, err := os.Stat(filepath.Join(root, ".telltale", "telltale.db")); err != nil {
		t.Errorf("db not created under payload cwd: %v", err)
	}
	if _, err := os.Stat(filepath.Join(elsewhere, ".telltale")); err == nil {
		t.Error("process working directory must not get a .telltale directory")
	}
}

func TestRecordTwoEventsSameSession(t *testing.T) {
	root := t.TempDir()
	send(t, "record", root, event(t, "s1", root, "UserPromptSubmit", map[string]any{"prompt": "hi"}))
	send(t, "record", root, event(t, "s1", root, "SessionStart", nil))
	events, err := openStore(t, root).GetEvents("s1")
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 2 || events[0].Seq != 1 || events[1].Seq != 2 {
		t.Fatalf("events = %+v", events)
	}
}

func rejectCount(t *testing.T, root string) (n int, raw []byte, msg string) {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+dbPath(root))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.QueryRow(`SELECT COUNT(*) FROM rejects`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n > 0 {
		if err := db.QueryRow(`SELECT raw_input, error FROM rejects LIMIT 1`).Scan(&raw, &msg); err != nil {
			t.Fatal(err)
		}
	}
	return
}

func TestRecordBadInputIsRejectedNotFatal(t *testing.T) {
	for name, in := range map[string]string{
		"empty":        "",
		"invalid json": `{"session_id": "s1", "hook_ev`,
		"binary":       "\x00\xff\xfe\x01",
		"no session":   `{"hook_event_name":"Stop"}`,
	} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			code, out, errs := send(t, "record", root, in)
			if code != 0 || out != "" || errs != "" {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out, errs)
			}
			n, raw, msg := rejectCount(t, root)
			if n != 1 || string(raw) != in || msg == "" {
				t.Errorf("rejects=%d raw=%q error=%q", n, raw, msg)
			}
			events, err := openStore(t, root).GetSessions()
			if err != nil || len(events) != 0 {
				t.Errorf("no session expected: %v %v", events, err)
			}
		})
	}
}

func TestRecordMissingCwdIsStoredUnavailable(t *testing.T) {
	root := t.TempDir()
	send(t, "record", root, `{"session_id":"s1","hook_event_name":"SessionStart"}`)
	sessions, err := openStore(t, root).GetSessions()
	if err != nil || len(sessions) != 1 || sessions[0].Cwd != "unavailable" {
		t.Fatalf("sessions = %+v, err = %v", sessions, err)
	}
}

func TestRecordDatabaseFailureExitsNonZero(t *testing.T) {
	dir := t.TempDir()
	// A file where the .telltale directory should be makes the database unopenable.
	if err := os.WriteFile(filepath.Join(dir, ".telltale"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	code, out, errs := send(t, "record", dir, event(t, "s1", dir, "SessionStart", nil))
	if code != 1 || out != "" || !strings.HasPrefix(errs, "telltale:") {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, out, errs)
	}
}

func TestRunDispatch(t *testing.T) {
	var out, errb bytes.Buffer
	if code := run([]string{"bogus"}, strings.NewReader(""), &out, &errb); code != 1 || errb.Len() == 0 {
		t.Errorf("unknown command: code=%d stderr=%q", code, errb.String())
	}
	if code := run(nil, strings.NewReader(""), &out, &errb); code != 1 {
		t.Errorf("no args: code=%d", code)
	}
}

// A relative cwd names no project: it would resolve against wherever the hook happens to run.
func TestRecordRelativeCwdUsesTheProcessDirectory(t *testing.T) {
	for _, tc := range []struct{ name, payload string }{
		{"valid payload", event(t, "s1", "reldir-from-payload", "SessionStart", nil)},
		{"incomplete payload", `{"cwd": "reldir-from-payload", "hook_event_name": "SessionStart"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			process := t.TempDir()
			if code, _, errs := send(t, "record", process, tc.payload); code != 0 {
				t.Fatalf("exit %d: %s", code, errs)
			}
			if _, err := os.Stat(dbPath(process)); err != nil {
				t.Errorf("no database under the process directory: %v", err)
			}
			if _, err := os.Stat("reldir-from-payload"); err == nil {
				os.RemoveAll("reldir-from-payload")
				t.Error("a directory named by the relative cwd was created")
			}
		})
	}
}

func TestRecordKeepsTheRelativeCwdAsSent(t *testing.T) {
	process := t.TempDir()
	send(t, "record", process, event(t, "s1", "reldir-from-payload", "SessionStart", nil))
	rows, err := openStore(t, process).GetSessions()
	if err != nil || len(rows) != 1 || rows[0].Cwd != "reldir-from-payload" {
		t.Errorf("sessions = %+v, err = %v", rows, err)
	}
}
