package store

import (
	"database/sql"
	"time"
)

// currentVersion is the schema version this build writes. Version 2 added events.tree_state.
// Version 3 added the index that serves "the newest sessions first" (idx_sessions_first_seen).
const currentVersion = 3

// migration is one step from the version before it. A database is given the steps newer than the
// version it holds and no others. A step is written so that running it twice does no harm, because a
// crash between a step and the version row must not strand the database.
type migration struct {
	version int
	apply   func(conn *sql.Conn) error
}

var migrations = []migration{
	{2, addTreeState},
	{3, addSessionsFirstSeenIndex},
}

func addTreeState(conn *sql.Conn) error {
	has, err := hasColumn(conn, "events", "tree_state")
	if err != nil || has {
		return err
	}
	_, err = conn.ExecContext(bg, `ALTER TABLE events ADD COLUMN tree_state TEXT`)
	return err
}

// addSessionsFirstSeenIndex serves GetSessionStates and GetSessions' order, `first_seen DESC, rowid
// DESC`: an index on first_seen carries the rowid, so the newest few sessions are read from its end
// and nothing is sorted. The page asks for them every two seconds.
func addSessionsFirstSeenIndex(conn *sql.Conn) error {
	_, err := conn.ExecContext(bg, `CREATE INDEX IF NOT EXISTS idx_sessions_first_seen ON sessions(first_seen)`)
	return err
}

// migrate brings the database to currentVersion. It runs inside BEGIN
// IMMEDIATE so two processes opening an old or fresh file cannot both alter it.
// schema_version keeps one row, set to the current version.
func migrate(db *sql.DB) error {
	conn, err := db.Conn(bg)
	if err != nil {
		return err
	}
	defer conn.Close()
	return inImmediateTx(conn, func() error {
		if _, err := conn.ExecContext(bg, schemaV1); err != nil {
			return err
		}
		var n, stored int
		if err := conn.QueryRowContext(bg, `SELECT COUNT(*), COALESCE(MAX(version), 0) FROM schema_version`).Scan(&n, &stored); err != nil {
			return err
		}
		for _, m := range migrations {
			if m.version <= stored {
				continue
			}
			if err := m.apply(conn); err != nil {
				return err
			}
		}
		now := time.Now().UTC().Format(timeLayout)
		if n == 0 {
			_, err = conn.ExecContext(bg, `INSERT INTO schema_version (version, applied_at) VALUES (?, ?)`, currentVersion, now)
			return err
		}
		_, err = conn.ExecContext(bg, `UPDATE schema_version SET version = ?, applied_at = ? WHERE version < ?`, currentVersion, now, currentVersion)
		return err
	})
}

func hasColumn(conn *sql.Conn, table, column string) (bool, error) {
	rows, err := conn.QueryContext(bg, `SELECT name FROM pragma_table_info(?)`, table)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return false, err
		}
		if name == column {
			return true, nil
		}
	}
	return false, rows.Err()
}
