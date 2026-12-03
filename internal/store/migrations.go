package store

import (
	"database/sql"
	"time"
)

// currentVersion is the schema version this build writes. Version 2 added
// events.tree_state.
const currentVersion = 2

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
		has, err := hasColumn(conn, "events", "tree_state")
		if err != nil {
			return err
		}
		if !has {
			if _, err := conn.ExecContext(bg, `ALTER TABLE events ADD COLUMN tree_state TEXT`); err != nil {
				return err
			}
		}
		now := time.Now().UTC().Format(timeLayout)
		var n int
		if err := conn.QueryRowContext(bg, `SELECT COUNT(*) FROM schema_version`).Scan(&n); err != nil {
			return err
		}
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
