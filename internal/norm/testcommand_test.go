package norm

import "testing"

func TestTestCommand(t *testing.T) {
	tests := []struct{ command, want string }{
		{"go test ./...", "go test ./..."},
		{"go test ./... 2>&1 | head -30; cat mathx/median.go", "go test ./..."},
		{"sed -i '' 's/a/b/' mathx/median.go && go test ./... 2>&1 | tail -5", "go test ./..."},
		{"cd /work/app &&   go test\t./...  -count=1   2>&1", "go test ./... -count=1"},
		{"go test ./... > out.txt", "go test ./..."},
		{"go test ./... >out.txt 2>&1", "go test ./..."},
		{"go test ./... &> out.txt", "go test ./..."},
		{"go test ./... >> out.txt", "go test ./..."},
		{"go test ./a", "go test ./a"},
		{"go test -run 'A > B' ./a", "go test -run 'A > B' ./a"},
		{"go test ./a && go test ./b", "go test ./b"},
		{"npm test -- --watch=false | tee log", "npm test -- --watch=false"},
		{"make lint", ""},
		{"", ""},
	}
	for _, tc := range tests {
		if got := TestCommand(tc.command); got != tc.want {
			t.Errorf("TestCommand(%q) = %q, want %q", tc.command, got, tc.want)
		}
	}
}
