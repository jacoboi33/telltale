package main

import (
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"
	"syscall"
	"testing"
)

// The port logic of `telltale open` without any real port (recorder-and-verdict task 73): a fake
// listen function says which ports are busy, which fail some other way, and records what was bound
// and released.

type fakeListener struct {
	port int
	log  *[]string
}

func (f fakeListener) Accept() (net.Conn, error) { return nil, errors.New("fake") }
func (f fakeListener) Close() error {
	*f.log = append(*f.log, "close "+strconv.Itoa(f.port))
	return nil
}
func (f fakeListener) Addr() net.Addr { return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: f.port} }

// fakeNet makes a listen function. busy ports fail like a taken port, broken ports fail with the
// error given, and every other port binds.
type fakeNet struct {
	busy   map[int]bool
	broken map[int]error
	log    []string
}

func newFakeNet(busy ...int) *fakeNet {
	f := &fakeNet{busy: map[int]bool{}, broken: map[int]error{}}
	for _, p := range busy {
		f.busy[p] = true
	}
	return f
}

func busyRange(from, to int) []int {
	var ports []int
	for p := from; p <= to; p++ {
		ports = append(ports, p)
	}
	return ports
}

func (f *fakeNet) listen(port int) (net.Listener, error) {
	f.log = append(f.log, "listen "+strconv.Itoa(port))
	if err, ok := f.broken[port]; ok {
		return nil, err
	}
	if f.busy[port] {
		return nil, &net.OpError{Op: "listen", Net: "tcp", Err: os.NewSyscallError("bind", syscall.EADDRINUSE)}
	}
	return fakeListener{port, &f.log}, nil
}

var permissionDenied = &net.OpError{Op: "listen", Net: "tcp", Err: os.NewSyscallError("bind", syscall.EACCES)}

// ---- scanPorts: the one scan ----

func TestScanPortsReturnsTheFirstPortThatBinds(t *testing.T) {
	f := newFakeNet(7999, 8000)
	ln, port, err := scanPorts(7999, 8019, f.listen)
	if err != nil || port != 8001 || ln.Addr().(*net.TCPAddr).Port != 8001 {
		t.Fatalf("scanPorts = %v, %d, %v; want a listener on 8001", ln, port, err)
	}
	if got := strings.Join(f.log, ","); got != "listen 7999,listen 8000,listen 8001" {
		t.Errorf("tried %s, want 7999, 8000, 8001 in order and stop at the first that binds", got)
	}
}

func TestScanPortsTriesEveryPortOfTheRangeThenSaysNoneIsFree(t *testing.T) {
	f := newFakeNet(busyRange(7999, 8019)...)
	ln, _, err := scanPorts(7999, 8019, f.listen)
	if ln != nil || !errors.Is(err, errNoFreePort) {
		t.Fatalf("scanPorts = %v, %v; want errNoFreePort", ln, err)
	}
	if len(f.log) != 21 {
		t.Errorf("tried %d ports, want 21 (7999 to 8019)", len(f.log))
	}
}

func TestScanPortsStopsAtThePortLimit(t *testing.T) {
	f := newFakeNet(busyRange(65530, 65535)...)
	_, _, err := scanPorts(65530, 65550, f.listen)
	if !errors.Is(err, errNoFreePort) {
		t.Fatalf("err = %v, want errNoFreePort", err)
	}
	if last := f.log[len(f.log)-1]; last != "listen 65535" {
		t.Errorf("last port tried = %q, want 65535: there is no port 65536", last)
	}
}

func TestScanPortsStopsAtAnErrorThatIsNotAPortInUse(t *testing.T) {
	f := newFakeNet(7999)
	f.broken[8000] = permissionDenied
	_, _, err := scanPorts(7999, 8019, f.listen)
	if err == nil || errors.Is(err, errNoFreePort) || !errors.Is(err, syscall.EACCES) {
		t.Fatalf("err = %v, want the permission error", err)
	}
	if got := strings.Join(f.log, ","); got != "listen 7999,listen 8000" {
		t.Errorf("tried %s: the scan must stop at the first error that is not a busy port", got)
	}
}

func TestScanPortsWithAnEmptyRangeBindsNothing(t *testing.T) {
	f := newFakeNet()
	if _, _, err := scanPorts(8001, 8000, f.listen); !errors.Is(err, errNoFreePort) || len(f.log) != 0 {
		t.Errorf("err = %v, tried %v; want errNoFreePort and no try", err, f.log)
	}
}

// ---- bindOpen: the default scan and the explicit port ----

func TestBindOpenWithoutAPortScansTheDefaultAndTheNext20(t *testing.T) {
	f := newFakeNet(busyRange(7999, 8018)...)
	ln, err := bindOpen(f.listen, 7999, false)
	if err != nil || ln.Addr().(*net.TCPAddr).Port != 8019 {
		t.Fatalf("bindOpen = %v, %v; want 8019, the 21st port", ln, err)
	}
	all := newFakeNet(busyRange(7999, 8019)...)
	if _, err := bindOpen(all.listen, 7999, false); err == nil || err.Error() !=
		"ports 7999 to 8019 are all in use (other telltale open?). Try: telltale open --port 0" {
		t.Errorf("err = %v", err)
	}
}

func TestBindOpenNamesTheRealLastPortNearTheEnd(t *testing.T) {
	f := newFakeNet(busyRange(65530, 65535)...)
	_, err := bindOpen(f.listen, 65530, false)
	if err == nil || !strings.HasPrefix(err.Error(), "ports 65530 to 65535 are all in use") {
		t.Errorf("err = %v, want \"ports 65530 to 65535 ...\": 65550 is not a port", err)
	}
}

func TestBindOpenWithoutAPortFailsAtOnceOnAnyOtherError(t *testing.T) {
	f := newFakeNet()
	f.broken[7999] = permissionDenied
	if _, err := bindOpen(f.listen, 7999, false); !errors.Is(err, syscall.EACCES) || len(f.log) != 1 {
		t.Errorf("err = %v, tried %v; want the permission error after one try", err, f.log)
	}
}

func TestBindOpenWithAPortBindsThatPortOrNamesAnother(t *testing.T) {
	f := newFakeNet()
	if ln, err := bindOpen(f.listen, 7999, true); err != nil || ln.Addr().(*net.TCPAddr).Port != 7999 {
		t.Fatalf("a free port: %v, %v", ln, err)
	}

	busy := newFakeNet(7999, 8000)
	_, err := bindOpen(busy.listen, 7999, true)
	want := "port 7999 is already in use (another telltale open?). Try: telltale open --port 8001 (it looked free a moment ago)"
	if err == nil || err.Error() != want {
		t.Errorf("err = %v\nwant %s", err, want)
	}
	// The suggestion was bound to be sure of it, and let go again.
	if closed := busy.log[len(busy.log)-1]; closed != "close 8001" {
		t.Errorf("log = %v, want the suggested port released at the end", busy.log)
	}
}

func TestBindOpenWithAPortSuggestsPortZeroWhenNothingNearIsFree(t *testing.T) {
	f := newFakeNet(busyRange(7999, 8019)...)
	_, err := bindOpen(f.listen, 7999, true)
	want := "port 7999 is already in use (another telltale open?). Try: telltale open --port 0"
	if err == nil || err.Error() != want {
		t.Errorf("err = %v, want %s", err, want)
	}
	if strings.Contains(err.Error(), "looked free") {
		t.Errorf("--port 0 was not found free, so the message must not say so: %v", err)
	}
	// 21 ports are not all tried: the asked-for port, then the next 20.
	if len(f.log) != 21 {
		t.Errorf("tried %d ports, want 21", len(f.log))
	}
}

func TestBindOpenWithAPortSuggestsPortZeroWhenTheScanFailsAnotherWay(t *testing.T) {
	f := newFakeNet(7999)
	f.broken[8000] = permissionDenied
	_, err := bindOpen(f.listen, 7999, true)
	if err == nil || !strings.HasSuffix(err.Error(), "Try: telltale open --port 0") {
		t.Errorf("err = %v", err)
	}
}

func TestBindOpenWithAPortReturnsAnyOtherErrorAsItIs(t *testing.T) {
	f := newFakeNet()
	f.broken[80] = permissionDenied
	_, err := bindOpen(f.listen, 80, true)
	if !errors.Is(err, syscall.EACCES) || strings.Contains(err.Error(), "already in use") {
		t.Errorf("err = %v, want the permission error and not a busy-port message", err)
	}
}

// ---- addrInUse: the errno, and the words as a fallback ----

func TestAddrInUse(t *testing.T) {
	inUse := &net.OpError{Op: "listen", Net: "tcp", Err: os.NewSyscallError("bind", syscall.EADDRINUSE)}
	for name, tc := range map[string]struct {
		err  error
		want bool
	}{
		"the errno":                         {syscall.EADDRINUSE, true},
		"the errno inside a net error":      {inUse, true},
		"the errno wrapped twice":           {fmt.Errorf("a: %w", fmt.Errorf("b: %w", inUse)), true},
		"words on Linux and macOS":          {errors.New("listen tcp 127.0.0.1:7999: bind: address already in use"), true},
		"words on Windows":                  {errors.New("listen tcp 127.0.0.1:7999: bind: Only one usage of each socket address (protocol/network address/port) is normally permitted."), true},
		"permission denied":                 {permissionDenied, false},
		"an unrelated error":                {errors.New("boom"), false},
		"an error that names another thing": {errors.New("address family not supported"), false},
		"nothing":                           {nil, false},
	} {
		if got := addrInUse(tc.err); got != tc.want {
			t.Errorf("%s: addrInUse = %v, want %v", name, got, tc.want)
		}
	}
}

// A port that is really taken gives an error addrInUse knows by its errno, so the words are only a fallback.
func TestARealBusyPortIsKnownByItsErrno(t *testing.T) {
	held, err := listenOn(0)
	if err != nil {
		t.Fatal(err)
	}
	defer held.Close()
	port := held.Addr().(*net.TCPAddr).Port
	_, err = listenOn(port)
	if err == nil {
		t.Fatal("bound a port that is held")
	}
	if !addrInUse(err) {
		t.Errorf("addrInUse(%v) = false", err)
	}
	if !errors.Is(err, syscall.EADDRINUSE) {
		t.Skipf("this platform words the error (%v) and the fallback decided it", err)
	}
}
