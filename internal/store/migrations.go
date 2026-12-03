package store

import (
	"database/sql"
	"time"
)

// currentVersion is the schema version this build writes.
const currentVersion = 1

// migrate applies the schema once. It runs inside BEGIN IMMEDIATE so two
// processes opening a fresh database cannot both insert a version row.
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
		var n int
		if err := conn.QueryRowContext(bg, `SELECT COUNT(*) FROM schema_version`).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			return nil
		}
		_, err := conn.ExecContext(bg, `INSERT INTO schema_version (version, applied_at) VALUES (?, ?)`,
			currentVersion, time.Now().UTC().Format(timeLayout))
		return err
	})
}
